import { describe, expect, it } from 'vitest';
import { BoardEventSchema, TaskCreateSchema, TaskPatchSchema, positionBetween } from './index';

const id = '7c9e6679-7425-40de-944b-e07fc1f90ae7';

describe('TaskPatchSchema', () => {
  it('accepts a single field', () => {
    expect(TaskPatchSchema.parse({ position: 1.5 })).toEqual({ position: 1.5 });
  });
  it('rejects an empty patch', () => {
    expect(TaskPatchSchema.safeParse({}).success).toBe(false);
  });
  it('rejects unknown fields', () => {
    expect(TaskPatchSchema.safeParse({ version: 3 }).success).toBe(false);
  });
});

describe('TaskCreateSchema', () => {
  it('fills defaults', () => {
    expect(TaskCreateSchema.parse({ id, title: ' x ', status: 'todo', position: 1 })).toEqual({
      id,
      title: 'x',
      description: '',
      priority: 'medium',
      assignee: '',
      status: 'todo',
      position: 1,
    });
  });
  it('rejects a blank title and unknown status', () => {
    expect(
      TaskCreateSchema.safeParse({ id, title: ' ', status: 'todo', position: 1 }).success,
    ).toBe(false);
    expect(
      TaskCreateSchema.safeParse({ id, title: 'x', status: 'nope', position: 1 }).success,
    ).toBe(false);
  });
});

describe('BoardEventSchema', () => {
  it('parses a delete tombstone', () => {
    const e = {
      type: 'task.deleted',
      id: 7,
      taskId: id,
      version: 4,
      clientId: null,
      mutationId: 'm1',
    };
    expect(BoardEventSchema.parse(e)).toEqual(e);
  });
});

describe('positionBetween', () => {
  it('starts an empty column at one gap', () => {
    expect(positionBetween()).toBe(1024);
  });
  it('goes one gap above the top card', () => {
    expect(positionBetween(undefined, 1024)).toBe(0);
    expect(positionBetween(undefined, -5)).toBe(-1029);
  });
  it('goes one gap below the bottom card', () => {
    expect(positionBetween(2048)).toBe(3072);
  });
  it('takes the midpoint between neighbours, including fractional ones', () => {
    expect(positionBetween(1024, 2048)).toBe(1536);
    expect(positionBetween(1, 1.5)).toBe(1.25);
  });
});
