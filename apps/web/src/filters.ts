import { PRIORITIES, STATUSES, type Priority, type Task } from '@kanban/shared';
import type { BoardView } from './store';

export type Filters = { q: string; priority: Priority[]; assignee: string[] };
export const NO_FILTERS: Filters = { q: '', priority: [], assignee: [] };

const list = (v: string | null) =>
  [...new Set((v ?? '').split(',').map((s) => s.trim()))].filter(Boolean);

/**
 * URL -> filters. Unknown priorities are dropped, so a hand-edited URL can't break the board.
 * ponytail: comma-separated lists, so an assignee name containing a comma can't be filtered on.
 */
export function parseFilters(params: URLSearchParams): Filters {
  return {
    q: (params.get('q') ?? '').trim(),
    priority: PRIORITIES.filter((p) => list(params.get('priority')).includes(p)),
    assignee: list(params.get('assignee')),
  };
}

/** Filters -> URL. Empty values are removed; other params (e.g. a future ?task=) are kept. */
export function writeFilters(params: URLSearchParams, f: Filters): URLSearchParams {
  const next = new URLSearchParams(params);
  const set = (key: string, value: string) => (value ? next.set(key, value) : next.delete(key));
  set('q', f.q.trim());
  set('priority', PRIORITIES.filter((p) => f.priority.includes(p)).join(','));
  set('assignee', f.assignee.join(','));
  return next;
}

export const isFiltered = (f: Filters) =>
  f.q !== '' || f.priority.length > 0 || f.assignee.length > 0;

/** Case-insensitive title search AND priority (any of) AND assignee (any of). */
export function matches(t: Task, f: Filters): boolean {
  return (
    (!f.q || t.title.toLowerCase().includes(f.q.toLowerCase())) &&
    (f.priority.length === 0 || f.priority.includes(t.priority)) &&
    (f.assignee.length === 0 || f.assignee.includes(t.assignee))
  );
}

/** The visible board. Keep using the unfiltered view for drop positions. */
export function filterTasks(view: BoardView, f: Filters): BoardView {
  if (!isFiltered(f)) return view;
  return Object.fromEntries(
    STATUSES.map((s) => [s, view[s].filter((t) => matches(t, f))]),
  ) as BoardView;
}
