import { http, HttpResponse } from 'msw';
import {
  TaskCreateSchema,
  type BoardEvent,
  type Status,
  type Task,
  type TaskPatch,
} from '@kanban/shared';
import { toast } from 'sonner';
import { describe, expect, it, vi } from 'vitest';
import { db } from './test-server';
import { server as msw } from './test-setup';
import { clientId } from './api';
import {
  applyEvent,
  createTask,
  deleteTask,
  loadBoard,
  onRemoteDelete,
  selectView,
  updateTask,
  useBoard,
  type Mutation,
} from './store';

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
    useBoard.setState({
      server: byId(...ts),
      known: Object.fromEntries(ts.map((t) => [t.id, t.version])),
      status: 'ready',
    });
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
    useBoard.setState({
      server: byId(task(1, { title: 'Newer', version: 5 })),
      known: { [id(1)]: 5 },
    });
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

  it('a failed move snaps the card back', async () => {
    seed(task(1), task(2, { position: 2 }));
    msw.use(
      http.patch('/api/tasks/:id', () =>
        HttpResponse.json({ error: 'Injected failure' }, { status: 503 }),
      ),
    );
    const move = updateTask(id(1), { status: 'done', position: 1024 }, 'Move');
    expect(selectView(useBoard.getState()).done.map((t) => t.id)).toEqual([id(1)]); // where dropped
    await move;
    const v = selectView(useBoard.getState());
    expect(v.done).toEqual([]);
    expect(v.backlog.map((t) => t.id)).toEqual([id(1), id(2)]);
  });

  it('create and delete round-trip', async () => {
    await createTask({ id: id(7), title: 'Made', status: 'todo', position: 1 });
    expect(useBoard.getState().server[id(7)]).toMatchObject({ title: 'Made', version: 1 });
    await deleteTask(id(7));
    expect(useBoard.getState().server[id(7)]).toBeUndefined();
    expect(db.size).toBe(0);
  });
});

describe('real-time events', () => {
  const other = 'other-tab';
  const meta = { id: 1, clientId: other, mutationId: null };
  const ready = (...ts: Task[]) =>
    useBoard.setState({
      server: byId(...ts),
      known: Object.fromEntries(ts.map((t) => [t.id, t.version])),
      status: 'ready',
    });
  const serverTask = (n: number) => useBoard.getState().server[id(n)];

  const updated = (n: number, over: Partial<Task>, from = other): BoardEvent => ({
    type: 'task.updated',
    task: task(n, over),
    ...meta,
    clientId: from,
  });
  const deleted = (n: number, version: number): BoardEvent => ({
    type: 'task.deleted',
    taskId: id(n),
    version,
    ...meta,
  });
  const move = (n: number, status: Status, position: number) => patch(n, { status, position });

  type Case = {
    name: string;
    given: Task[];
    pending?: Mutation[];
    events: BoardEvent[];
    /** Expected folded columns (only the ones listed are checked). */
    view: Partial<Record<Status, Partial<Task>[]>>;
    pendingLeft?: number;
    removed?: string[];
  };

  const cases: Case[] = [
    {
      name: 'remote create appears',
      given: [],
      events: [{ type: 'task.created', task: task(1), ...meta }],
      view: { backlog: [{ title: 'Task 1' }] },
    },
    {
      name: 'own echo is skipped',
      given: [task(1)],
      events: [updated(1, { title: 'Echo', version: 2 }, clientId)],
      view: { backlog: [{ title: 'Task 1' }] },
    },
    {
      name: 'stale version (<= known) is dropped',
      given: [task(1, { title: 'v3', version: 3 })],
      events: [updated(1, { title: 'v2', version: 2 }), updated(1, { title: 'v3b', version: 3 })],
      view: { backlog: [{ title: 'v3' }] },
    },
    {
      name: 'out-of-order updates: the newest version wins',
      given: [task(1)],
      events: [updated(1, { title: 'v3', version: 3 }), updated(1, { title: 'v2', version: 2 })],
      view: { backlog: [{ title: 'v3' }] },
    },
    {
      name: 'out-of-order update after a delete does not resurrect it (tombstone)',
      given: [task(1)],
      events: [deleted(1, 4), updated(1, { title: 'late', version: 3 })],
      view: { backlog: [] },
      removed: [id(1)],
    },
    {
      name: 'remote update during my pending drag: card stays where dropped, remote fields show',
      given: [task(1), task(2, { status: 'done', position: 5 })],
      pending: [move(1, 'done', 1)],
      events: [updated(1, { title: 'Remote', priority: 'high', version: 2 })],
      view: {
        backlog: [],
        done: [{ id: id(1), title: 'Remote', priority: 'high' }, { id: id(2) }],
      },
      pendingLeft: 1,
    },
    {
      name: 'remote update to the field I am editing: my pending value wins',
      given: [task(1)],
      pending: [patch(1, { title: 'Mine' })],
      events: [updated(1, { title: 'Theirs', assignee: 'Bo', version: 2 })],
      view: { backlog: [{ title: 'Mine', assignee: 'Bo' }] },
      pendingLeft: 1,
    },
    {
      name: 'remote delete during my edit: task removed and only its edits dropped',
      given: [task(1), task(2)],
      pending: [patch(1, { title: 'Mine' }), patch(2, { title: 'Other' })],
      events: [deleted(1, 2)],
      view: { backlog: [{ id: id(2), title: 'Other' }] },
      pendingLeft: 1,
      removed: [id(1)],
    },
    {
      name: 'stale delete is ignored and keeps my edit',
      given: [task(1, { version: 5 })],
      pending: [patch(1, { title: 'Mine' })],
      events: [deleted(1, 3)],
      view: { backlog: [{ title: 'Mine' }] },
      pendingLeft: 1,
    },
  ];

  it.each(cases)(
    '$name',
    ({ given, pending = [], events, view, pendingLeft = 0, removed = [] }) => {
      ready(...given);
      useBoard.setState({ pending });
      events.forEach(applyEvent);
      const s = useBoard.getState();
      const v = selectView(s);
      for (const [status, expected] of Object.entries(view)) {
        expect(v[status as Status]).toMatchObject(expected);
      }
      expect(s.pending).toHaveLength(pendingLeft);
      for (const r of removed) expect(s.server[r]).toBeUndefined();
    },
  );

  it('notifies remote-delete listeners, but not for own echoes or stale deletes', () => {
    ready(task(1, { version: 2 }));
    const seen: string[] = [];
    const off = onRemoteDelete((tid) => seen.push(tid));
    applyEvent({ ...deleted(1, 3), clientId });
    applyEvent(deleted(1, 2));
    applyEvent(deleted(1, 3));
    off();
    expect(seen).toEqual([id(1)]);
  });

  it('an edit dropped by a remote delete does not toast when its request then fails', async () => {
    ready(task(1));
    const toastError = vi.spyOn(toast, 'error');
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    msw.use(
      http.patch('/api/tasks/:id', async () => {
        await gate;
        return HttpResponse.json({ error: 'Task not found' }, { status: 404 });
      }),
    );
    const edit = updateTask(id(1), { title: 'Mine' });
    applyEvent(deleted(1, 2));
    release();
    await edit;
    expect(toastError).not.toHaveBeenCalled();
    toastError.mockRestore();
  });

  it('records a tombstone for our own successful delete', async () => {
    db.set(id(1), task(1));
    ready(task(1));
    await deleteTask(id(1));
    expect(useBoard.getState().known[id(1)]).toBe(2);
    applyEvent(updated(1, { version: 2 }));
    expect(serverTask(1)).toBeUndefined();
  });

  it('a board snapshot does not overwrite newer events received during the fetch', async () => {
    ready(task(1), task(2));
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    // Snapshot taken before the events below: task 1 at v1, task 2 present, no task 3.
    const snapshot = [task(1), task(2)];
    msw.use(
      http.get('/api/board', async () => {
        await gate;
        return HttpResponse.json({ tasks: snapshot });
      }),
    );
    const load = loadBoard();
    applyEvent({ type: 'task.updated', task: task(1, { title: 'Newer', version: 2 }), ...meta });
    applyEvent({ type: 'task.created', task: task(3), ...meta });
    applyEvent({ type: 'task.deleted', taskId: id(2), version: 2, ...meta });
    release();
    await load;
    const s = useBoard.getState();
    expect(s.server[id(1)]?.title).toBe('Newer');
    expect(s.server[id(3)]).toBeDefined();
    expect(s.server[id(2)]).toBeUndefined();
  });

  it('a board snapshot removes tasks deleted while disconnected', async () => {
    ready(task(1), task(2));
    db.set(id(2), task(2));
    await loadBoard();
    expect(Object.keys(useBoard.getState().server)).toEqual([id(2)]);
  });
});
