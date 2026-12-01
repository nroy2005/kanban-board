import { describe, expect, it } from 'vitest';
import { STATUSES, type Task } from '@kanban/shared';
import { computeDrop } from './drop';
import { NO_FILTERS, filterTasks, parseFilters, writeFilters } from './filters';
import type { BoardView } from './store';

const task = (title: string, over: Partial<Task> = {}): Task => ({
  id: crypto.randomUUID(),
  title,
  description: '',
  priority: 'medium',
  assignee: 'Asha',
  status: 'todo',
  position: 1,
  updatedAt: new Date(0).toISOString(),
  version: 1,
  ...over,
});
const board = (tasks: Task[]): BoardView => {
  const v = Object.fromEntries(STATUSES.map((s) => [s, [] as Task[]])) as BoardView;
  for (const t of tasks) v[t.status].push(t);
  return v;
};
const titles = (v: BoardView) => STATUSES.flatMap((s) => v[s].map((t) => t.title));

describe('parseFilters', () => {
  it('reads q, priority and assignee lists', () => {
    const p = new URLSearchParams('q=%20Fix%20&priority=high,medium&assignee=Asha,Ravi');
    expect(parseFilters(p)).toEqual({
      q: 'Fix',
      priority: ['medium', 'high'],
      assignee: ['Asha', 'Ravi'],
    });
  });

  it('defaults to no filters and drops unknown priorities, blanks and duplicates', () => {
    expect(parseFilters(new URLSearchParams())).toEqual(NO_FILTERS);
    const p = new URLSearchParams('priority=urgent,high,,high&assignee=,Asha,Asha');
    expect(parseFilters(p)).toEqual({ q: '', priority: ['high'], assignee: ['Asha'] });
  });
});

describe('writeFilters', () => {
  it('serialises lists with commas, omits empty values and keeps other params', () => {
    const out = writeFilters(new URLSearchParams('task=abc&q=old'), {
      q: '',
      priority: ['high', 'low'],
      assignee: ['Asha'],
    });
    expect(Object.fromEntries(out)).toEqual({
      task: 'abc',
      priority: 'low,high',
      assignee: 'Asha',
    });
  });

  it('round-trips through parseFilters', () => {
    const f = { q: 'drag', priority: ['low' as const], assignee: ['Asha', 'Karan Mehta'] };
    expect(parseFilters(writeFilters(new URLSearchParams(), f))).toEqual(f);
  });
});

describe('filterTasks', () => {
  const view = board([
    task('Fix drag flicker', { priority: 'high', assignee: 'Meera' }),
    task('fix login', { priority: 'high', assignee: 'Karan', status: 'done' }),
    task('Fix CSV export', { priority: 'low', assignee: 'Meera' }),
    task('Dark mode', { priority: 'high', assignee: 'Meera', status: 'backlog' }),
  ]);

  it('returns the same view when nothing is filtered', () => {
    expect(filterTasks(view, NO_FILTERS)).toBe(view);
  });

  it('matches titles case-insensitively', () => {
    expect(titles(filterTasks(view, { ...NO_FILTERS, q: 'FIX' }))).toEqual([
      'Fix drag flicker',
      'Fix CSV export',
      'fix login',
    ]);
  });

  it('combines search, priority and assignee with AND (any-of within a filter)', () => {
    const f = { q: 'fix', priority: ['high' as const], assignee: ['Meera', 'Karan'] };
    expect(titles(filterTasks(view, f))).toEqual(['Fix drag flicker', 'fix login']);
    expect(titles(filterTasks(view, { ...f, assignee: ['Meera'] }))).toEqual(['Fix drag flicker']);
    expect(titles(filterTasks(view, { ...f, q: 'nothing' }))).toEqual([]);
  });
});

describe('drag while filtered', () => {
  // Visible: A, C, D. B is hidden by the filter, between A and C.
  const a = task('A', { position: 1, priority: 'high' });
  const b = task('B', { position: 2, priority: 'low' });
  const c = task('C', { position: 3, priority: 'high' });
  const d = task('D', { position: 4, priority: 'high' });
  const full = board([a, b, c, d]);
  const shown = filterTasks(full, { ...NO_FILTERS, priority: ['high'] });

  it('positions against the full column, not the filtered one', () => {
    expect(titles(shown)).toEqual(['A', 'C', 'D']);
    // Dropping D on C: just above C, i.e. between hidden B and C.
    expect(computeDrop(full, d.id, c.id)).toEqual({ position: 2.5 });
    // The filtered view would compute A/C's midpoint, colliding with hidden B.
    expect(computeDrop(shown, d.id, c.id)).toEqual({ position: b.position });
  });
});
