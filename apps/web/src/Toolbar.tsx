import { useEffect, useState } from 'react';
import { PRIORITIES } from '@kanban/shared';
import { NO_FILTERS, isFiltered, type Filters } from './filters';

export const SEARCH_DEBOUNCE_MS = 200;

const toggle = <T,>(list: T[], v: T) =>
  list.includes(v) ? list.filter((x) => x !== v) : [...list, v];

export function Toolbar({
  filters,
  setFilters,
  assignees,
}: {
  filters: Filters;
  setFilters: (patch: Partial<Filters>) => void;
  /** Assignee options, taken from the current tasks. */
  assignees: string[];
}) {
  // Local text so typing stays instant; the URL is written after a pause.
  const [text, setText] = useState(filters.q);
  // Follow URL changes (Clear, back/forward) without eating a trailing space mid-typing.
  // Adjusting state during render (not in an effect) is React's recommended pattern here.
  const [urlQ, setUrlQ] = useState(filters.q);
  if (urlQ !== filters.q) {
    setUrlQ(filters.q);
    if (text.trim() !== filters.q) setText(filters.q);
  }
  useEffect(() => {
    if (text.trim() === filters.q) return;
    const t = setTimeout(() => setFilters({ q: text }), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [text, filters.q, setFilters]);

  // Keep a selected assignee checkable even if no task has it any more.
  const options = [...new Set([...assignees.filter(Boolean), ...filters.assignee])].sort();

  return (
    <div
      role="search"
      className="mb-4 flex flex-wrap items-center gap-x-6 gap-y-3 rounded-lg bg-white p-3 shadow-sm"
    >
      <label className="flex items-center gap-2">
        <span className="text-sm text-slate-600">Search</span>
        <input
          type="search"
          value={text}
          maxLength={200}
          onChange={(e) => setText(e.target.value)}
          placeholder="Task title"
          className="w-56 rounded-md border border-slate-300 px-2 py-1 text-sm"
        />
      </label>
      <Chips
        legend="Priority"
        options={PRIORITIES}
        selected={filters.priority}
        onToggle={(p) => setFilters({ priority: toggle(filters.priority, p) })}
      />
      {options.length > 0 && (
        <Chips
          legend="Assignee"
          options={options}
          selected={filters.assignee}
          onToggle={(a) => setFilters({ assignee: toggle(filters.assignee, a) })}
        />
      )}
      {(isFiltered(filters) || text !== '') && (
        <button
          onClick={() => {
            setText('');
            setFilters(NO_FILTERS);
          }}
          className="rounded-md px-2 py-1 text-sm text-slate-600 underline hover:text-slate-900"
        >
          Clear
        </button>
      )}
    </div>
  );
}

/** A multi-select as native checkboxes styled as chips (keyboard and screen-reader friendly). */
function Chips<T extends string>(props: {
  legend: string;
  options: readonly T[];
  selected: T[];
  onToggle: (v: T) => void;
}) {
  return (
    <fieldset className="flex flex-wrap items-center gap-1.5">
      <legend className="float-left mr-1 text-sm text-slate-600">{props.legend}</legend>
      {props.options.map((o) => (
        <label
          key={o}
          className="cursor-pointer rounded-full border border-slate-300 px-2 py-0.5 text-sm text-slate-700 has-checked:border-slate-800 has-checked:bg-slate-800 has-checked:text-white has-focus-visible:outline-2 has-focus-visible:outline-blue-500"
        >
          <input
            type="checkbox"
            className="sr-only"
            checked={props.selected.includes(o)}
            onChange={() => props.onToggle(o)}
          />
          {o}
        </label>
      ))}
    </fieldset>
  );
}
