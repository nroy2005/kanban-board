import { existsSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import { isIP } from 'node:net';
import { relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify, { type FastifyRequest } from 'fastify';
import fastifyStatic from '@fastify/static';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { asc, eq, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import {
  CLIENT_ID_HEADER,
  MUTATION_ID_HEADER,
  TaskCreateSchema,
  TaskPatchSchema,
  TaskSchema,
  type Board,
  type BoardEvent,
  type ErrorBody,
  type Task,
} from '@kanban/shared';
import { EventBus, type Origin } from './bus';
import { tasks } from './db/schema';

export type Db = PgDatabase<PgQueryResultHKT>;

// apps/server/{src,dist} -> apps/web/dist in both dev and the Docker image.
const defaultWebDist = fileURLToPath(new URL('../../web/dist', import.meta.url));

// Vite content-hashes everything under assets/, so it can be cached forever; index.html must revalidate.
const IMMUTABLE = 'public, max-age=31536000, immutable';

const IdParams = z.object({ id: z.uuid() });
const toTask = (row: typeof tasks.$inferSelect): Task =>
  TaskSchema.parse({ ...row, updatedAt: row.updatedAt.toISOString() });
const notFound: ErrorBody = { error: 'Task not found' };

const HeaderId = z.string().min(1).max(100);
const origin = (headers: Record<string, string | string[] | undefined>): Origin => ({
  clientId: HeaderId.safeParse(headers[CLIENT_ID_HEADER]).data ?? null,
  mutationId: HeaderId.safeParse(headers[MUTATION_ID_HEADER]).data ?? null,
});

const HEARTBEAT_MS = 15_000;
const MAX_STREAMS_PER_IP = 20;
// Per client IP. Two people dragging fast is ~2 writes/s; this allows 10/s sustained.
const WRITES_PER_MINUTE = 600;

export async function buildApp({
  db,
  failureRate = 0,
  bus = new EventBus(),
  webDist = defaultWebDist,
  clientIpHeader,
}: {
  db: Db;
  failureRate?: number;
  bus?: EventBus;
  /** Built web app to serve; tests point this at a fixture. */
  webDist?: string;
  /**
   * Header holding the real client IP, set by a proxy we trust (Cloudflare's `cf-connecting-ip`
   * on Render). Only enable it behind that proxy: anywhere else a client could set it itself.
   */
  clientIpHeader?: string;
}) {
  // X-Forwarded-For: trust only the immediate proxy hop. Render appends to (never resets) the header,
  // so trusting more would let a client spoof its IP. The real client IP comes from clientIp() below.
  const app = Fastify({
    logger: process.env.NODE_ENV === 'production',
    bodyLimit: 64 * 1024,
    trustProxy: (_addr, hop) => hop < 1,
  });

  await app.register(helmet);
  /** The real client: the trusted proxy's header when configured and valid, else the socket peer. */
  const clientIp = (req: FastifyRequest): string => {
    const v = clientIpHeader ? req.headers[clientIpHeader] : undefined;
    return typeof v === 'string' && isIP(v) ? v : req.ip;
  };

  await app.register(rateLimit, { global: false, keyGenerator: clientIp });
  const limited = { rateLimit: { max: WRITES_PER_MINUTE, timeWindow: '1 minute' } };

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof z.ZodError) {
      const { formErrors, fieldErrors } = z.flattenError(err);
      return reply
        .code(400)
        .send({ error: formErrors.join('; ') || 'Validation failed', fields: fieldErrors });
    }
    const code =
      typeof err === 'object' && err !== null && 'statusCode' in err ? Number(err.statusCode) : 500;
    if (code >= 500) req.log.error(err);
    const body: ErrorBody = {
      error: code < 500 && err instanceof Error ? err.message : 'Internal server error',
    };
    return reply.code(code).send(body);
  });

  // Failure injection to exercise client rollback. X-No-Fail: 1 opts out (tests).
  app.addHook('onRequest', async (req, reply) => {
    if (
      req.method !== 'GET' &&
      req.url.startsWith('/api/') &&
      req.headers['x-no-fail'] !== '1' &&
      Math.random() < failureRate
    ) {
      const body: ErrorBody = { error: 'Injected failure' };
      return reply.code(503).send(body);
    }
  });

  app.get('/api/health', () => ({ ok: true }));

  app.get('/api/board', async (): Promise<Board> => {
    const rows = await db.select().from(tasks).orderBy(asc(tasks.status), asc(tasks.position));
    return { tasks: rows.map(toTask) };
  });

  // ponytail: client `position` is ignored; server appends. No rebalancing, midpoints only.
  app.post('/api/tasks', { config: limited }, async (req, reply) => {
    const input = TaskCreateSchema.parse(req.body);
    const [row] = await db
      .insert(tasks)
      .values({
        ...input,
        position: sql`(select coalesce(max(${tasks.position}), 0) + 1024 from ${tasks} where ${tasks.status} = ${input.status})`,
      })
      .onConflictDoNothing({ target: tasks.id })
      .returning();
    if (!row) return reply.code(409).send({ error: 'Task id already exists' } satisfies ErrorBody);
    const task = toTask(row);
    bus.publish({ type: 'task.created', task }, origin(req.headers));
    return reply.code(201).send(task);
  });

  app.patch('/api/tasks/:id', { config: limited }, async (req, reply) => {
    const { id } = IdParams.parse(req.params);
    const patch = TaskPatchSchema.parse(req.body);
    const row = await db.transaction(async (tx) => {
      const [updated] = await tx
        .update(tasks)
        .set({ ...patch, version: sql`${tasks.version} + 1`, updatedAt: sql`now()` })
        .where(eq(tasks.id, id))
        .returning();
      return updated;
    });
    if (!row) return reply.code(404).send(notFound);
    const task = toTask(row);
    bus.publish({ type: 'task.updated', task }, origin(req.headers)); // after commit
    return task;
  });

  app.delete('/api/tasks/:id', { config: limited }, async (req, reply) => {
    const { id } = IdParams.parse(req.params);
    const [row] = await db
      .delete(tasks)
      .where(eq(tasks.id, id))
      .returning({ version: tasks.version });
    if (!row) return reply.code(404).send(notFound);
    // Tombstone version: a delete is a write, so clients drop older events for this id.
    bus.publish(
      { type: 'task.deleted', taskId: id, version: row.version + 1 },
      origin(req.headers),
    );
    return reply.code(204).send();
  });

  // SSE. No replay buffer: each (re)connect gets board.resync and refetches the board.
  const streams = new Set<ServerResponse>();
  const perIp = new Map<string, number>();
  app.addHook('preClose', async () => {
    for (const res of streams) res.end();
  });

  app.get('/api/events', (req, reply) => {
    const ip = clientIp(req);
    const count = perIp.get(ip) ?? 0;
    if (count >= MAX_STREAMS_PER_IP) {
      return reply.code(429).send({ error: 'Too many event streams' } satisfies ErrorBody);
    }
    perIp.set(ip, count + 1);

    reply.hijack();
    const res = reply.raw;
    for (const [k, v] of Object.entries(reply.getHeaders()))
      if (v !== undefined) res.setHeader(k, v); // helmet
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    const send = (e: BoardEvent) => res.write(`id: ${e.id}\ndata: ${JSON.stringify(e)}\n\n`);
    send(bus.stamp({ type: 'board.resync' }, { clientId: null, mutationId: null }));
    const unsubscribe = bus.subscribe(send);
    const heartbeat = setInterval(() => res.write(': ping\n\n'), HEARTBEAT_MS);
    streams.add(res);

    req.raw.once('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
      streams.delete(res);
      const left = (perIp.get(ip) ?? 1) - 1;
      if (left > 0) perIp.set(ip, left);
      else perIp.delete(ip);
    });
  });

  const serveWeb = existsSync(webDist);
  if (serveWeb) {
    await app.register(fastifyStatic, {
      root: webDist,
      cacheControl: false, // set below instead of the default `public, max-age=0`
      // Applies to direct hits and to reply.sendFile, so the SPA fallback gets no-cache too.
      setHeaders: (reply, path) => {
        const hashed = relative(webDist, path).split(/[\\/]/)[0] === 'assets';
        reply.header('Cache-Control', hashed ? IMMUTABLE : 'no-cache');
      },
    });
  }

  app.setNotFoundHandler((req, reply) => {
    if (serveWeb && req.method === 'GET' && !req.url.startsWith('/api/')) {
      return reply.sendFile('index.html'); // SPA fallback
    }
    const body: ErrorBody = { error: 'Not found' };
    return reply.code(404).send(body);
  });

  return app;
}
