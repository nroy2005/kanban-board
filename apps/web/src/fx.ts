import { create } from 'zustand';
import { useBoard, type BoardState } from './store';

/**
 * Visual cues derived from store transitions, without touching store logic.
 * Values are a sequence number so a repeat cue restarts its animation (used as a React key).
 */
type Fx = { flash: Record<string, number>; shake: Record<string, number> };
export const useFx = create<Fx>()(() => ({ flash: {}, shake: {} }));

export const FLASH_MS = 1200;
export const SHAKE_MS = 300;

let seq = 0;
function mark(kind: keyof Fx, ids: string[], ms: number) {
  if (!ids.length) return;
  const n = ++seq;
  useFx.setState((s) => ({
    [kind]: { ...s[kind], ...Object.fromEntries(ids.map((id) => [id, n])) },
  }));
  setTimeout(() => {
    useFx.setState((s) => ({
      [kind]: Object.fromEntries(Object.entries(s[kind]).filter(([, v]) => v !== n)),
    }));
  }, ms);
}

/**
 * - Remote change: a `server` entry changed without one of our mutations for it settling in
 *   the same update. Own echoes never reach `server` (applyEvent skips them), so what is left
 *   is another client's create/update, or a reconnect refetch catching up on them.
 * - Rollback: one of our mutations left `pending` while `server` for that task stayed the same.
 *   ponytail: a success whose response is older than a remote event also leaves `server` as is
 *   and shakes once; tell them apart only if the store ever exposes the failure itself.
 */
export function diffFx(prev: BoardState, next: BoardState): { flash: string[]; shake: string[] } {
  if (prev.status !== 'ready') return { flash: [], shake: [] }; // first load: nothing is "new"
  const settled = prev.pending.filter((m) => !next.pending.includes(m));
  const own = new Set(settled.map((m) => m.taskId));
  const flash =
    next.server === prev.server
      ? []
      : Object.keys(next.server).filter(
          (id) => next.server[id] !== prev.server[id] && !own.has(id),
        );
  const shake = settled
    .filter((m) => m.kind !== 'create' && next.server[m.taskId] === prev.server[m.taskId])
    .map((m) => m.taskId);
  return { flash, shake };
}

useBoard.subscribe((next, prev) => {
  const { flash, shake } = diffFx(prev, next);
  mark('flash', flash, FLASH_MS);
  mark('shake', shake, SHAKE_MS);
});
