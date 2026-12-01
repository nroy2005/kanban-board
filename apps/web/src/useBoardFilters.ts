import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useSearchParams } from 'react-router';
import { parseFilters, writeFilters, type Filters } from './filters';

/**
 * The URL is the source of truth. Writes use `replace` so typing doesn't spam history.
 *
 * React Router hands `setSearchParams(prev => …)` the params from the last *render*, and
 * BrowserRouter applies navigations in a transition, so two quick writes (a chip click,
 * then the debounced search) could each start from stale params and drop the other's
 * change. `latest` chains writes on the last value written instead.
 */
export function useBoardFilters() {
  const [params, setParams] = useSearchParams();
  const latest = useRef(params);
  useEffect(() => {
    latest.current = params; // external changes: back/forward, a pasted URL
  }, [params]);
  const filters = useMemo(() => parseFilters(params), [params]);
  const setFilters = useCallback(
    (patch: Partial<Filters>) => {
      const next = writeFilters(latest.current, { ...parseFilters(latest.current), ...patch });
      latest.current = next;
      setParams(next, { replace: true });
    },
    [setParams],
  );
  return [filters, setFilters] as const;
}
