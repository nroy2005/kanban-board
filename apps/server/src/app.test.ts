import { randomUUID } from 'node:crypto';
import http from 'node:http';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  BoardEventSchema,
  BoardSchema,
  TaskSchema,
  type BoardEvent,
  type Task,
} from '@kanban/shared';
import { buildApp } from './app';
import { EventBus } from './bus';

// In-memory Postgres (WASM): real SQL, no Neon or Docker needed in CI.
const db = drizzle(new PGlite());
await migrate(db, { migrationsFolder: fileURLToPath(new URL('../drizzle', import.meta.url)) });
const bus = new EventBus();
const app = await buildApp({ db, bus });
beforeAll(() => app.listen({ port: 0, host: '127.0.0.1' }));
afterAll(() => app.close());

const api = () => request(app.server);
const newTask = (over: Record<string, unknown> = {}) => ({
  id: randomUUID(),
  title: 'Write tests',
  status: 'todo',
  position: 1,
  ...over,
});
async function create(over: Record<string, unknown> = {}): Promise<Task> {
  const res = await api().post('/api/tasks').send(newTask(over)).expect(201);
  return TaskSchema.parse(res.body);
}

describe('misc', () => {
  it('GET /api/health', async () => {
    const res = await api().get('/api/health').expect(200);
    expect(res.body).toEqual({ ok: true });
  });

  it('unknown /api route is a JSON 404', async () => {
    const res = await api().get('/api/nope').expect(404);
    expect(res.body).toEqual({ error: 'Not found' });
  });

  it('sets helmet security headers', async () => {
    const res = await api().get('/api/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it('rejects oversized bodies with 413', async () => {
    const res = await api()
      .post('/api/tasks')
      .send(newTask({ description: 'x'.repeat(70_000) }));
    expect(res.status).toBe(413);
  });
});

describe('GET /api/board', () => {
  it('returns tasks matching the shared schema', async () => {
    const t = await create();
    const res = await api().get('/api/board').expect(200);
    const board = BoardSchema.parse(res.body);
    expect(board.tasks.find((x) => x.id === t.id)).toEqual(t);
  });
});

describe('POST /api/tasks', () => {
  it('creates with defaults, version 1, and the client id', async () => {
    const body = newTask({ status: 'backlog' });
    const res = await api().post('/api/tasks').send(body).expect(201);
    expect(res.body).toMatchObject({
      id: body.id,
      title: 'Write tests',
      description: '',
      priority: 'medium',
      assignee: '',
      status: 'backlog',
      version: 1,
    });
    expect(TaskSchema.safeParse(res.body).success).toBe(true);
  });

  it('appends at max(position in column) + 1024', async () => {
    const a = await create({ status: 'done', position: 999 });
    const b = await create({ status: 'done' });
    expect(b.position).toBe(a.position + 1024);
  });

  it('400 with field errors on invalid body', async () => {
    const res = await api()
      .post('/api/tasks')
      .send({ id: 'nope', title: '', status: 'later', position: 1 })
      .expect(400);
    expect(Object.keys(res.body.fields).sort()).toEqual(['id', 'status', 'title']);
  });

  it('400 on unknown keys and over-long strings', async () => {
    await api()
      .post('/api/tasks')
      .send(newTask({ hack: 1 }))
      .expect(400);
    const res = await api()
      .post('/api/tasks')
      .send(newTask({ title: 'x'.repeat(201) }))
      .expect(400);
    expect(res.body.fields).toHaveProperty('title');
  });

  it('409 on duplicate id', async () => {
    const t = await create();
    await api()
      .post('/api/tasks')
      .send(newTask({ id: t.id }))
      .expect(409);
  });
});

describe('PATCH /api/tasks/:id', () => {
  it('updates only the sent field, bumps version and updatedAt', async () => {
    const t = await create({ description: 'keep me', priority: 'high', assignee: 'Asha' });
    const res = await api().patch(`/api/tasks/${t.id}`).send({ title: 'Renamed' }).expect(200);
    const updated = TaskSchema.parse(res.body);
    expect(updated).toMatchObject({
      ...t,
      title: 'Renamed',
      version: 2,
      updatedAt: expect.any(String),
    });
    expect(Date.parse(updated.updatedAt)).toBeGreaterThanOrEqual(Date.parse(t.updatedAt));

    const again = await api().patch(`/api/tasks/${t.id}`).send({ status: 'done', position: 0.5 });
    expect(again.body).toMatchObject({
      title: 'Renamed',
      status: 'done',
      position: 0.5,
      version: 3,
    });
  });

  it('400 on empty patch', async () => {
    const t = await create();
    const res = await api().patch(`/api/tasks/${t.id}`).send({}).expect(400);
    expect(res.body.error).toMatch(/at least one field/i);
  });

  it('400 on invalid field and on non-uuid id', async () => {
    const t = await create();
    const res = await api().patch(`/api/tasks/${t.id}`).send({ priority: 'urgent' }).expect(400);
    expect(res.body.fields).toHaveProperty('priority');
    await api().patch('/api/tasks/123').send({ title: 'x' }).expect(400);
  });

  it('404 on unknown id', async () => {
    const res = await api().patch(`/api/tasks/${randomUUID()}`).send({ title: 'x' }).expect(404);
    expect(res.body).toEqual({ error: 'Task not found' });
  });
});

describe('DELETE /api/tasks/:id', () => {
  it('deletes, then 404s', async () => {
    const t = await create();
    await api().delete(`/api/tasks/${t.id}`).expect(204);
    await api().delete(`/api/tasks/${t.id}`).expect(404);
    const board = BoardSchema.parse((await api().get('/api/board')).body);
    expect(board.tasks.some((x) => x.id === t.id)).toBe(false);
  });

  it('400 on non-uuid id', async () => {
    await api().delete('/api/tasks/abc').expect(400);
  });
});

describe('static web app caching', () => {
  it('no-cache for index.html and the SPA fallback; immutable for hashed /assets', async () => {
    // A fixture shaped like `vite build` output.
    const dist = await mkdtemp(join(tmpdir(), 'web-dist-'));
    await mkdir(join(dist, 'assets'));
    await writeFile(join(dist, 'index.html'), '<!doctype html><div id="root"></div>');
    await writeFile(join(dist, 'assets', 'index-abc123.js'), 'console.log(1)');
    await writeFile(join(dist, 'favicon.svg'), '<svg/>');
    const web = await buildApp({ db, webDist: dist });
    await web.ready();
    try {
      const get = (path: string) => request(web.server).get(path).expect(200);
      for (const path of ['/', '/index.html', '/board/some/client/route']) {
        const res = await get(path);
        expect(res.headers['content-type'], path).toMatch(/^text\/html/);
        expect(res.headers['cache-control'], path).toBe('no-cache');
      }
      const asset = await get('/assets/index-abc123.js');
      expect(asset.headers['cache-control']).toBe('public, max-age=31536000, immutable');
      // Unhashed files outside assets/ revalidate too.
      expect((await get('/favicon.svg')).headers['cache-control']).toBe('no-cache');
      // API 404s stay JSON, never the SPA.
      const api404 = await request(web.server).get('/api/nope').expect(404);
      expect(api404.body).toEqual({ error: 'Not found' });
    } finally {
      await web.close();
      await rm(dist, { recursive: true, force: true });
    }
  });
});

describe('client IP for rate limiting', () => {
  // An invalid body is rejected (400) after the rate limiter counted it, so nothing is written.
  const hit = (target: Awaited<ReturnType<typeof buildApp>>, ip?: string) =>
    target.inject({
      method: 'POST',
      url: '/api/tasks',
      payload: {},
      headers: ip ? { 'cf-connecting-ip': ip } : {},
    });
  const remaining = (r: { headers: Record<string, unknown> }) =>
    Number(r.headers['x-ratelimit-remaining']);

  it('keys on the trusted proxy header when configured, generously', async () => {
    const proxied = await buildApp({ db, clientIpHeader: 'cf-connecting-ip' });
    try {
      const a1 = await hit(proxied, '203.0.113.7');
      expect(a1.statusCode).toBe(400);
      expect(a1.headers['x-ratelimit-limit']).toBe('600');
      expect(remaining(a1)).toBe(599);
      expect(remaining(await hit(proxied, '203.0.113.7'))).toBe(remaining(a1) - 1);
      // Another visitor behind the same proxy has their own bucket.
      expect(remaining(await hit(proxied, '2001:db8::1'))).toBe(remaining(a1));
      // Not an IP: falls back to the socket peer, not a bucket the client picks.
      const junk = await hit(proxied, 'not-an-ip');
      const peer = await hit(proxied);
      expect(remaining(peer)).toBe(remaining(junk) - 1);
    } finally {
      await proxied.close();
    }
  });

  it('ignores the header when not configured, so clients cannot pick their bucket', async () => {
    const direct = await buildApp({ db });
    try {
      const first = await hit(direct, '203.0.113.7');
      expect(remaining(first)).toBe(599);
      expect(remaining(await hit(direct, '198.51.100.9'))).toBe(remaining(first) - 1);
    } finally {
      await direct.close();
    }
  });
});

describe('failure injection', () => {
  it('fails mutations with 503 unless X-No-Fail: 1; never fails GET', async () => {
    const flaky = await buildApp({ db, failureRate: 1 });
    await flaky.ready();
    try {
      const res = await request(flaky.server).post('/api/tasks').send(newTask()).expect(503);
      expect(res.body).toEqual({ error: 'Injected failure' });
      await request(flaky.server).get('/api/board').expect(200);
      await request(flaky.server)
        .post('/api/tasks')
        .set('X-No-Fail', '1')
        .send(newTask())
        .expect(201);
    } finally {
      await flaky.close();
    }
  });
});

/** Raw HTTP SSE client: collects parsed `data:` events and the SSE `id:` lines. */
function openStream() {
  const { port } = app.server.address() as AddressInfo;
  const events: BoardEvent[] = [];
  const sseIds: number[] = [];
  let buf = '';
  let req: http.ClientRequest | undefined;
  const ready = new Promise<http.IncomingMessage>((resolve, reject) => {
    req = http.get({ port, host: '127.0.0.1', path: '/api/events' }, (res) => {
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => {
        buf += chunk;
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const frame = buf.slice(0, i);
          buf = buf.slice(i + 2);
          for (const line of frame.split('\n')) {
            if (line.startsWith('id: ')) sseIds.push(Number(line.slice(4)));
            if (line.startsWith('data: '))
              events.push(BoardEventSchema.parse(JSON.parse(line.slice(6))));
          }
        }
      });
      resolve(res);
    });
    req.on('error', reject);
  });
  const stream = {
    events,
    sseIds,
    ready,
    close: () => req?.destroy(),
    waitFor: (n: number) => vi.waitFor(() => expect(events.length).toBeGreaterThanOrEqual(n)),
  };
  return stream;
}

describe('GET /api/events', () => {
  it('streams CRUD events with increasing ids, clientId and mutationId', async () => {
    const s = openStream();
    const res = await s.ready;
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('text/event-stream');
    expect(res.headers['cache-control']).toBe('no-cache');
    expect(res.headers['x-accel-buffering']).toBe('no');
    await s.waitFor(1);
    expect(s.events[0]?.type).toBe('board.resync');

    const body = newTask();
    const hdr = (m: string) => ({ 'X-Client-Id': 'tab-1', 'X-Mutation-Id': m });
    await api().post('/api/tasks').set(hdr('m1')).send(body).expect(201);
    await api().patch(`/api/tasks/${body.id}`).set(hdr('m2')).send({ title: 'B' }).expect(200);
    await api().delete(`/api/tasks/${body.id}`).set(hdr('m3')).expect(204);
    await s.waitFor(4);
    s.close();

    const [, created, updated, deleted] = s.events;
    expect(created).toMatchObject({
      type: 'task.created',
      clientId: 'tab-1',
      mutationId: 'm1',
      task: { id: body.id, version: 1 },
    });
    expect(updated).toMatchObject({
      type: 'task.updated',
      mutationId: 'm2',
      task: { title: 'B', version: 2 },
    });
    expect(deleted).toMatchObject({
      type: 'task.deleted',
      mutationId: 'm3',
      taskId: body.id,
      version: 3,
    });

    const ids = s.events.map((e) => e.id);
    expect(ids).toEqual([...ids].sort((a, b) => a - b));
    expect(new Set(ids).size).toBe(ids.length);
    expect(s.sseIds).toEqual(ids);
  });

  it('does not publish failed or rejected mutations; missing headers become null', async () => {
    const s = openStream();
    await s.ready;
    await s.waitFor(1);
    await api().patch(`/api/tasks/${randomUUID()}`).send({ title: 'x' }).expect(404);
    await api().post('/api/tasks').send({}).expect(400);
    await create();
    await s.waitFor(2);
    s.close();
    expect(s.events.map((e) => e.type)).toEqual(['board.resync', 'task.created']);
    expect(s.events[1]).toMatchObject({ clientId: null, mutationId: null });
  });

  it('removes the listener when the client disconnects', async () => {
    await vi.waitFor(() => expect(bus.listeners.size).toBe(0));
    const a = openStream();
    const b = openStream();
    await Promise.all([a.ready, b.ready]);
    await vi.waitFor(() => expect(bus.listeners.size).toBe(2));
    a.close();
    await vi.waitFor(() => expect(bus.listeners.size).toBe(1));
    b.close();
    await vi.waitFor(() => expect(bus.listeners.size).toBe(0));
  });

  it('caps streams per IP at 20 and frees slots on disconnect', async () => {
    await vi.waitFor(() => expect(bus.listeners.size).toBe(0));
    const open = Array.from({ length: 20 }, openStream);
    await Promise.all(open.map((s) => s.ready));
    const extra = openStream();
    expect((await extra.ready).statusCode).toBe(429);
    extra.close();
    open.forEach((s) => s.close());
    await vi.waitFor(() => expect(bus.listeners.size).toBe(0));
    const again = openStream();
    expect((await again.ready).statusCode).toBe(200);
    again.close();
  });
});
