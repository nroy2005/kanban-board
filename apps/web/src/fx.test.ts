import type { Task } from '@kanban/shared';
import { describe, expect, it } from 'vitest';
import { diffFx } from './fx';
import type { BoardState, Mutation } from './store';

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

describe('diffFx', () => {
  const a = task('a');
  const b = task('b');
  const mine = patch('a');

  const cases: {
    name: string;
    prev: BoardState;
    next: BoardState;
    flash: string[];
    shake: string[];
  }[] = [
    {
      name: 'first load flashes nothing',
      prev: state({ status: 'loading' }),
      next: state({ server: { a } }),
      flash: [],
      shake: [],
    },
    {
      name: 'remote create flashes the new card',
      prev: state({ server: { a } }),
      next: state({ server: { a, b } }),
      flash: ['b'],
      shake: [],
    },
    {
      name: 'remote update flashes, even while I have a pending edit to it',
      prev: state({ server: { a }, pending: [mine] }),
      next: state({ server: { a: task('a', 'theirs', 2) }, pending: [mine] }),
      flash: ['a'],
      shake: [],
    },
    {
      name: 'my successful edit neither flashes nor shakes',
      prev: state({ server: { a }, pending: [mine] }),
      next: state({ server: { a: task('a', 'x', 2) } }),
      flash: [],
      shake: [],
    },
    {
      name: 'my failed edit shakes the card',
      prev: state({ server: { a }, pending: [mine] }),
      next: state({ server: { a } }),
      flash: [],
      shake: ['a'],
    },
    {
      name: 'my failed create does not shake (the card is gone)',
      prev: state({
        pending: [
          {
            ...mine,
            kind: 'create',
            fields: { ...a, description: '', priority: 'low', assignee: '' },
          },
        ],
      }),
      next: state({}),
      flash: [],
      shake: [],
    },
    {
      name: 'a remote delete that drops my edit does not shake',
      prev: state({ server: { a, b }, pending: [mine] }),
      next: state({ server: { b } }),
      flash: [],
      shake: [],
    },
  ];

  it.each(cases)('$name', ({ prev, next, flash, shake }) => {
    expect(diffFx(prev, next)).toEqual({ flash, shake });
  });
});
