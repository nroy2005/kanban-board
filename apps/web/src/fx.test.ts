import { http, HttpResponse } from 'msw';
import type { Task } from '@kanban/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { remoteChanges, useFx } from './fx';
import { updateTask, useBoard, type BoardState, type Mutation } from './store';
import { db } from './test-server';
import { server as msw } from './test-setup';

const task = (id: string, title = id, version = 1) =>
  ({ id, title, version, status: 'todo', position: 1 }) as Task;
const state = (over: Partial<BoardState>): BoardState => ({
  server: {},
  pending: [],
  known: {},
  live: true,
  status: 'ready',
  ...over,
});
const patch = (taskId: string): Mutation => ({
  mutationId: `m-${taskId}`,
  kind: 'patch',
  taskId,
  fields: { title: 'x' },
});

describe('remoteChanges (flash)', () => {
  const a = task('a');
  const b = task('b');
  const mine = patch('a');

  const cases: { name: string; prev: BoardState; next: BoardState; flash: string[] }[] = [
    {
      name: 'first load flashes nothing',
      prev: state({ status: 'loading' }),
      next: state({ server: { a } }),
      flash: [],
    },
    {
      name: 'remote create flashes the new card',
      prev: state({ server: { a } }),
      next: state({ server: { a, b } }),
      flash: ['b'],
    },
    {
      name: 'remote update flashes, even while I have a pending edit to it',
      prev: state({ server: { a }, pending: [mine] }),
      next: state({ server: { a: task('a', 'theirs', 2) }, pending: [mine] }),
      flash: ['a'],
    },
    {
      name: 'my own successful save does not flash',
      prev: state({ server: { a }, pending: [mine] }),
      next: state({ server: { a: task('a', 'x', 2) } }),
      flash: [],
    },
  ];

  it.each(cases)('$name', ({ prev, next, flash }) => {
    expect(remoteChanges(prev, next)).toEqual(flash);
  });
});

describe('rollback shake', () => {
  const id = '00000000-0000-4000-8000-000000000001';
  const base: Task = {
    id,
    title: 'Card',
    description: '',
    priority: 'medium',
    assignee: '',
    status: 'todo',
    position: 1024,
    updatedAt: '2026-12-01T00:00:00.000Z',
    version: 1,
  };

  beforeEach(() => {
    useFx.setState({ flash: {}, shake: {} });
    db.set(id, base);
    useBoard.setState({ server: { [id]: base }, known: { [id]: 1 }, status: 'ready' });
  });

  it('shakes when the request fails and the edit is rolled back', async () => {
    msw.use(
      http.patch('/api/tasks/:id', () =>
        HttpResponse.json({ error: 'Injected failure' }, { status: 503 }),
      ),
    );
    await updateTask(id, { title: 'Mine' }, 'Move');
    expect(useBoard.getState().pending).toEqual([]);
    expect(useFx.getState().shake).toHaveProperty(id);
  });

  it('does not shake when the save succeeded but a newer remote version already won', async () => {
    // A remote write (v5) lands while our PATCH is in flight; our response (v2) is older.
    useBoard.setState({
      server: { [id]: { ...base, title: 'Theirs', version: 5 } },
      known: { [id]: 5 },
    });
    msw.use(
      http.patch('/api/tasks/:id', () => HttpResponse.json({ ...base, title: 'Mine', version: 2 })),
    );
    await updateTask(id, { title: 'Mine' });
    const s = useBoard.getState();
    expect(s.pending).toEqual([]);
    expect(s.server[id]?.title).toBe('Theirs'); // server unchanged, which used to look like a rollback
    expect(useFx.getState().shake).toEqual({});
  });
});
