import type { Status, Task } from '@kanban/shared';
import { describe, expect, it } from 'vitest';
import { columnDropId, computeDrop } from './drop';
import type { BoardView } from './store';

const t = (id: string, status: Status, position: number) => ({ id, status, position }) as Task;
const board = (): BoardView => ({
  backlog: [t('a', 'backlog', 1024), t('b', 'backlog', 2048), t('c', 'backlog', 3072)],
  todo: [t('x', 'todo', 1024)],
  in_progress: [],
  done: [],
});

describe('computeDrop', () => {
  it('drops into an empty column at one gap', () => {
    expect(computeDrop(board(), 'a', columnDropId('done'))).toEqual({
      status: 'done',
      position: 1024,
    });
  });

  it('drops on a column to append after its last card', () => {
    expect(computeDrop(board(), 'a', columnDropId('todo'))).toEqual({
      status: 'todo',
      position: 2048,
    });
  });

  it('moves to the top of the same column', () => {
    expect(computeDrop(board(), 'c', 'a')).toEqual({ position: 0 });
  });

  it('moves to the bottom of the same column', () => {
    expect(computeDrop(board(), 'a', 'c')).toEqual({ position: 4096 });
  });

  it('moves down one place to the midpoint of the new neighbours', () => {
    expect(computeDrop(board(), 'a', 'b')).toEqual({ position: 2560 });
  });

  it('moves up one place to the midpoint of the new neighbours', () => {
    expect(computeDrop(board(), 'c', 'b')).toEqual({ position: 1536 });
  });

  it('inserts before the hovered card in another column', () => {
    expect(computeDrop(board(), 'b', 'x')).toEqual({ status: 'todo', position: 0 });
  });

  it('returns null for the same spot (no request)', () => {
    expect(computeDrop(board(), 'b', 'b')).toBeNull();
    expect(computeDrop(board(), 'c', columnDropId('backlog'))).toBeNull();
  });

  it('returns null for unknown ids', () => {
    expect(computeDrop(board(), 'nope', 'a')).toBeNull();
    expect(computeDrop(board(), 'a', 'nope')).toBeNull();
  });
});
