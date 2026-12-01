import { create } from 'zustand';
import { onRollback, useBoard, type BoardState } from './store';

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
 * Remote change: a `server` entry changed without one of our mutations for it settling in
 * the same update. Own echoes never reach `server` (applyEvent skips them), so what is left
 * is another client's create/update, or a reconnect refetch catching up on them.
 */
export function remoteChanges(prev: BoardState, next: BoardState): string[] {
  if (prev.status !== 'ready' || next.server === prev.server) return []; // first load: nothing is "new"
  const own = new Set(prev.pending.filter((m) => !next.pending.includes(m)).map((m) => m.taskId));
  return Object.keys(next.server).filter(
    (id) => next.server[id] !== prev.server[id] && !own.has(id),
  );
}

useBoard.subscribe((next, prev) => mark('flash', remoteChanges(prev, next), FLASH_MS));

// Shake only on a real failure + rollback, signalled by the store's failure path.
// A failed create has no card left to shake.
onRollback((m) => {
  if (m.kind !== 'create') mark('shake', [m.taskId], SHAKE_MS);
});
