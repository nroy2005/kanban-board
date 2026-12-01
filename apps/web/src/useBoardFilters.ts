import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router';
import { parseFilters, writeFilters, type Filters } from './filters';

/** The URL is the source of truth. Writes use `replace` so typing doesn't spam history. */
export function useBoardFilters() {
  const [params, setParams] = useSearchParams();
  const filters = useMemo(() => parseFilters(params), [params]);
  const setFilters = useCallback(
    (patch: Partial<Filters>) =>
      setParams((prev) => writeFilters(prev, { ...parseFilters(prev), ...patch }), {
        replace: true,
      }),
    [setParams],
  );
  return [filters, setFilters] as const;
}
