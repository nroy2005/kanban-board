import { useEffect } from 'react';
import { connectEvents, useBoard } from './store';

/** Keeps the SSE stream open while mounted. Each (re)open sends board.resync, which refetches. */
export function useEventStream(): void {
  useEffect(() => connectEvents(), []);
}

export function LivePill() {
  const live = useBoard((s) => s.live);
  return (
    <span
      role="status"
      className={`rounded-full px-2 py-0.5 text-xs font-medium ${
        live ? 'bg-green-100 text-green-800' : 'bg-amber-100 text-amber-800'
      }`}
    >
      {live ? 'Live' : 'Reconnecting…'}
    </span>
  );
}
