import { STATUSES, positionBetween, type Status, type TaskPatch } from '@kanban/shared';
import type { BoardView } from './store';

export const columnDropId = (s: Status) => `column:${s}`;

/**
 * The PATCH for dropping `activeId` on `overId` (a task id, or a column id = its end).
 * `view` must be the full, unfiltered board so neighbours are the real ones.
 * Returns null when nothing moves. `status` is only included when it changes.
 */
export function computeDrop(view: BoardView, activeId: string, overId: string): TaskPatch | null {
  const has = (s: Status, id: string) => view[s].some((t) => t.id === id);
  const from = STATUSES.find((s) => has(s, activeId));
  const to = STATUSES.find((s) => columnDropId(s) === overId || has(s, overId));
  if (!from || !to) return null;

  const rest = view[to].filter((t) => t.id !== activeId);
  let index: number;
  if (overId === columnDropId(to)) index = rest.length;
  // Same column: dnd-kit's arrayMove semantics, the card takes the hovered card's index.
  else if (to === from) index = view[to].findIndex((t) => t.id === overId);
  // Other column: insert before the hovered card.
  else index = rest.findIndex((t) => t.id === overId);

  if (to === from && view[from].findIndex((t) => t.id === activeId) === index) return null;
  const position = positionBetween(rest[index - 1]?.position, rest[index]?.position);
  return to === from ? { position } : { status: to, position };
}
