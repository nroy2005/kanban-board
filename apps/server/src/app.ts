import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { asc, eq, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import {
  TaskCreateSchema,
  TaskPatchSchema,
  TaskSchema,
  type Board,
  type ErrorBody,
  type Task,
} from '@kanban/shared';
import { tasks } from './db/schema';

export type Db = PgDatabase<PgQueryResultHKT>;

// apps/server/{src,dist} -> apps/web/dist in both dev and the Docker image.
const webDist = fileURLToPath(new URL('../../web/dist', import.meta.url));

const IdParams = z.object({ id: z.uuid() });
const toTask = (row: typeof tasks.$inferSelect): Task =>
  TaskSchema.parse({ ...row, updatedAt: row.updatedAt.toISOString() });
const notFound: ErrorBody = { error: 'Task not found' };

export async function buildApp({ db, failureRate = 0 }: { db: Db; failureRate?: number }) {
  // Trust exactly one proxy hop (Render), so req.ip is the real client and X-Forwarded-For can't be spoofed.
  const app = Fastify({
    logger: process.env.NODE_ENV === 'production',
    bodyLimit: 64 * 1024,
    trustProxy: (_addr, hop) => hop < 1,
  });

  await app.register(helmet);
  await app.register(rateLimit, { global: false });
  const limited = { rateLimit: { max: 120, timeWindow: '1 minute' } };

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
    return reply.code(201).send(toTask(row));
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
    return toTask(row);
  });

  app.delete('/api/tasks/:id', { config: limited }, async (req, reply) => {
    const { id } = IdParams.parse(req.params);
    const [row] = await db.delete(tasks).where(eq(tasks.id, id)).returning({ id: tasks.id });
    if (!row) return reply.code(404).send(notFound);
    return reply.code(204).send();
  });

  const serveWeb = existsSync(webDist);
  if (serveWeb) await app.register(fastifyStatic, { root: webDist });

  app.setNotFoundHandler((req, reply) => {
    if (serveWeb && req.method === 'GET' && !req.url.startsWith('/api/')) {
      return reply.sendFile('index.html'); // SPA fallback
    }
    const body: ErrorBody = { error: 'Not found' };
    return reply.code(404).send(body);
  });

  return app;
}
