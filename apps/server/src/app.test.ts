import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BoardSchema, TaskSchema, type Task } from '@kanban/shared';
import { buildApp } from './app';

// In-memory Postgres (WASM): real SQL, no Neon or Docker needed in CI.
const db = drizzle(new PGlite());
await migrate(db, { migrationsFolder: fileURLToPath(new URL('../drizzle', import.meta.url)) });
const app = await buildApp({ db });
beforeAll(() => app.ready());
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
