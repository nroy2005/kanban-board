import { useEffect, useId, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  PRIORITIES,
  PrioritySchema,
  STATUSES,
  STATUS_LABELS,
  StatusSchema,
  positionBetween,
  type Task,
} from '@kanban/shared';
import { deleteTask, onRemoteDelete, selectView, updateTask, useBoard } from './store';

const field = 'mt-1 w-full rounded-md border border-slate-300 px-2 py-1';

const TEXT_KEYS = ['title', 'description', 'assignee'] as const;
type TextKey = (typeof TEXT_KEYS)[number];

/**
 * Native modal <dialog>: inert background (focus stays inside), Esc closes.
 * Text fields keep a local draft while dirty: remote updates fill only untouched fields,
 * and the user's value wins (no prompt). A draft commits on blur or close and PATCHes only
 * that field; selects commit on change.
 */
export function TaskDrawer({ task, onClose }: { task: Task; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [drafts, setDrafts] = useState<Partial<Record<TextKey, string>>>({});

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);

  useEffect(
    () =>
      onRemoteDelete((id) => {
        if (id !== task.id) return;
        toast.warning(`"${task.title}" was deleted by someone else.`);
        onClose();
      }),
    [task.id, task.title, onClose],
  );

  const value = (k: TextKey) => drafts[k] ?? task[k];

  const commit = (k: TextKey) => {
    const draft = drafts[k];
    if (draft === undefined) return;
    setDrafts((d) => Object.fromEntries(Object.entries(d).filter(([key]) => key !== k)));
    const v = k === 'description' ? draft : draft.trim();
    if (v === task[k] || (k === 'title' && !v)) return; // unchanged, or an empty title reverts
    void updateTask(task.id, { [k]: v });
  };

  const textProps = (k: TextKey) => ({
    value: value(k),
    onChange: (e: { target: { value: string } }) =>
      setDrafts((d) => ({ ...d, [k]: e.target.value })),
    onBlur: () => commit(k),
    className: field,
  });

  return (
    <dialog
      ref={ref}
      onClose={() => {
        TEXT_KEYS.forEach(commit); // Esc or Close while typing still saves
        onClose();
      }}
      aria-labelledby={titleId}
      className="m-0 ml-auto h-full max-h-none w-full max-w-md bg-white p-6 shadow-xl backdrop:bg-black/30"
    >
      <div className="flex items-center justify-between">
        <h2 id={titleId} className="text-lg font-semibold">
          Task details
        </h2>
        <button
          aria-label="Close"
          onClick={() => ref.current?.close()}
          className="text-2xl leading-none"
        >
          ×
        </button>
      </div>
      <div className="mt-4 flex flex-col gap-4">
        <label>
          Title
          <input required maxLength={200} {...textProps('title')} />
        </label>
        <label>
          Description
          {/* Plain text only: rendered as a textarea value, never as HTML. */}
          <textarea rows={6} maxLength={10_000} {...textProps('description')} />
        </label>
        <label>
          Priority
          <select
            value={task.priority}
            onChange={(e) =>
              void updateTask(task.id, { priority: PrioritySchema.parse(e.target.value) })
            }
            className={field}
          >
            {PRIORITIES.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </label>
        <label>
          Assignee
          <input maxLength={100} {...textProps('assignee')} />
        </label>
        <label>
          Status
          <select
            value={task.status}
            onChange={(e) => {
              const status = StatusSchema.parse(e.target.value);
              // Move to the end of the target column.
              const last = selectView(useBoard.getState())[status].at(-1)?.position;
              void updateTask(task.id, { status, position: positionBetween(last) });
            }}
            className={field}
          >
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABELS[s]}
              </option>
            ))}
          </select>
        </label>
        <button
          onClick={() => {
            if (!confirm(`Delete "${task.title}"?`)) return;
            void deleteTask(task.id);
            onClose();
          }}
          className="self-start rounded-md bg-red-600 px-3 py-1 text-white"
        >
          Delete task
        </button>
      </div>
    </dialog>
  );
}
