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
      className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ${
        live ? 'bg-green-100 text-green-800' : 'bg-amber-100 text-amber-800'
      }`}
    >
      <span aria-hidden className="relative flex size-2">
        {live && (
          <span className="absolute inline-flex size-full rounded-full bg-green-400 opacity-75 motion-safe:animate-ping" />
        )}
        <span
          className={`relative inline-flex size-2 rounded-full ${live ? 'bg-green-500' : 'bg-amber-500'}`}
        />
      </span>
      {live ? 'Live' : 'Reconnecting…'}
    </span>
  );
}
