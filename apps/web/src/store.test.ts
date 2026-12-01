import { http, HttpResponse } from 'msw';
import { TaskCreateSchema, type Task, type TaskPatch } from '@kanban/shared';
import { describe, expect, it } from 'vitest';
import { db } from './mocks/handlers';
import { server as msw } from './test-setup';
import { createTask, deleteTask, selectView, updateTask, useBoard, type Mutation } from './store';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const task = (n: number, over: Partial<Task> = {}): Task => ({
  id: id(n),
  title: `Task ${n}`,
  description: '',
  priority: 'medium',
  assignee: '',
  status: 'backlog',
  position: n,
  updatedAt: '2026-12-01T00:00:00.000Z',
  version: 1,
  ...over,
});

const byId = (...ts: Task[]) => Object.fromEntries(ts.map((t) => [t.id, t]));
let seq = 0;
const patch = (n: number, fields: TaskPatch): Mutation => ({
  mutationId: `m${++seq}`,
  kind: 'patch',
  taskId: id(n),
  fields,
});
const del = (n: number): Mutation => ({
  mutationId: `m${++seq}`,
  kind: 'delete',
  taskId: id(n),
  fields: {},
});
const add = (n: number, title = `New ${n}`): Mutation => ({
  mutationId: `m${++seq}`,
  kind: 'create',
  taskId: id(n),
  fields: TaskCreateSchema.parse({ id: id(n), title, status: 'todo', position: n }),
});
const titles = (ts: Task[]) => ts.map((t) => t.title);

describe('selectView', () => {
  it('returns all four columns, empty when there are no tasks', () => {
    expect(selectView({ server: {}, pending: [] })).toEqual({
      backlog: [],
      todo: [],
      in_progress: [],
      done: [],
    });
  });

  it('groups by status and sorts by position, ties by id', () => {
    const v = selectView({
      server: byId(
        task(1, { position: 3 }),
        task(2, { position: 1 }),
        task(3, { status: 'done', position: 2 }),
        task(4, { position: 1 }),
      ),
      pending: [],
    });
    expect(titles(v.backlog)).toEqual(['Task 2', 'Task 4', 'Task 1']);
    expect(titles(v.done)).toEqual(['Task 3']);
  });

  it('applies a pending create with defaults', () => {
    const v = selectView({ server: {}, pending: [add(1)] });
    expect(v.todo).toEqual([
      expect.objectContaining({
        id: id(1),
        title: 'New 1',
        description: '',
        priority: 'medium',
        assignee: '',
        version: 0,
      }),
    ]);
  });

  it('keeps the server copy when a create is already known to the server', () => {
    const v = selectView({
      server: byId(task(1, { title: 'Server' })),
      pending: [add(1, 'Local')],
    });
    expect(titles(v.backlog)).toEqual(['Server']);
    expect(v.todo).toEqual([]);
  });

  it('merges only the patched fields', () => {
    const v = selectView({
      server: byId(task(1, { assignee: 'Ada', priority: 'low' })),
      pending: [patch(1, { priority: 'high' })],
    });
    expect(v.backlog[0]).toMatchObject({ title: 'Task 1', assignee: 'Ada', priority: 'high' });
  });

  it('ignores undefined values in a patch', () => {
    const v = selectView({
      server: byId(task(1)),
      pending: [patch(1, { title: undefined, assignee: 'Bo' })],
    });
    expect(v.backlog[0]).toMatchObject({ title: 'Task 1', assignee: 'Bo' });
  });

  it('regroups and resorts when a patch moves a task', () => {
    const v = selectView({
      server: byId(task(1), task(2, { status: 'done', position: 5 })),
      pending: [patch(1, { status: 'done', position: 1 })],
    });
    expect(v.backlog).toEqual([]);
    expect(titles(v.done)).toEqual(['Task 1', 'Task 2']);
  });

  it('applies patches in order: the later one wins for the same field', () => {
    const v = selectView({
      server: byId(task(1)),
      pending: [patch(1, { title: 'A', priority: 'low' }), patch(1, { title: 'B' })],
    });
    expect(v.backlog[0]).toMatchObject({ title: 'B', priority: 'low' });
  });

  it('ignores a patch for an unknown task', () => {
    expect(selectView({ server: {}, pending: [patch(9, { title: 'x' })] }).backlog).toEqual([]);
  });

  it('removes a deleted task, including later patches to it', () => {
    const v = selectView({
      server: byId(task(1), task(2)),
      pending: [del(1), patch(1, { title: 'x' })],
    });
    expect(titles(v.backlog)).toEqual(['Task 2']);
  });

  it('folds create, then patch, then delete', () => {
    expect(
      selectView({ server: {}, pending: [add(1), patch(1, { title: 'Edited' })] }).todo[0]?.title,
    ).toBe('Edited');
    expect(
      selectView({ server: {}, pending: [add(1), patch(1, { title: 'x' }), del(1)] }).todo,
    ).toEqual([]);
  });

  it('does not mutate its input', () => {
    const state = { server: byId(task(1)), pending: [patch(1, { title: 'x' }), del(1)] };
    const copy = structuredClone(state);
    selectView(state);
    expect(state).toEqual(copy);
  });
});

describe('mutations', () => {
  const seed = (...ts: Task[]) => {
    ts.forEach((t) => db.set(t.id, t));
    useBoard.setState({ server: byId(...ts), status: 'ready' });
  };

  it('on success writes the response into server and drops the mutation', async () => {
    seed(task(1));
    const p = updateTask(id(1), { title: 'New' });
    expect(useBoard.getState().pending).toHaveLength(1);
    await p;
    const s = useBoard.getState();
    expect(s.pending).toEqual([]);
    expect(s.server[id(1)]).toMatchObject({ title: 'New', version: 2 });
  });

  it('does not overwrite server with an older response version', async () => {
    seed(task(1));
    msw.use(
      http.patch('/api/tasks/:id', () =>
        HttpResponse.json(task(1, { title: 'Stale', version: 1 })),
      ),
    );
    useBoard.setState({ server: byId(task(1, { title: 'Newer', version: 5 })) });
    await updateTask(id(1), { title: 'x' });
    expect(useBoard.getState().server[id(1)]?.title).toBe('Newer');
  });

  it('rollback removes only the failed mutation; other pending edits survive', async () => {
    seed(task(1));
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    msw.use(
      http.patch('/api/tasks/:id', async ({ request }) => {
        const body = (await request.clone().json()) as Record<string, unknown>;
        if ('priority' in body) {
          await gate;
          return HttpResponse.json({ error: 'boom' }, { status: 500 });
        }
        await new Promise(() => {}); // title edit stays in flight
        return HttpResponse.json({});
      }),
    );
    const failing = updateTask(id(1), { priority: 'high' });
    void updateTask(id(1), { title: 'Still pending' });
    expect(selectView(useBoard.getState()).backlog[0]).toMatchObject({
      priority: 'high',
      title: 'Still pending',
    });
    release();
    await failing;
    const s = useBoard.getState();
    expect(s.pending.map((m) => m.kind)).toEqual(['patch']);
    expect(selectView(s).backlog[0]).toMatchObject({ priority: 'medium', title: 'Still pending' });
  });

  it('create and delete round-trip', async () => {
    await createTask({ id: id(7), title: 'Made', status: 'todo', position: 1 });
    expect(useBoard.getState().server[id(7)]).toMatchObject({ title: 'Made', version: 1 });
    await deleteTask(id(7));
    expect(useBoard.getState().server[id(7)]).toBeUndefined();
    expect(db.size).toBe(0);
  });
});
