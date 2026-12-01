import { useEffect, useId, useRef } from 'react';
import {
  PRIORITIES,
  PrioritySchema,
  STATUSES,
  STATUS_LABELS,
  StatusSchema,
  positionBetween,
  type Task,
} from '@kanban/shared';
import { deleteTask, selectView, updateTask, useBoard } from './store';

const field = 'mt-1 w-full rounded-md border border-slate-300 px-2 py-1';

/**
 * Native modal <dialog>: inert background (focus stays inside), Esc closes.
 * Each field commits on blur/change and PATCHes only that field.
 * ponytail: text inputs are keyed by their value, so a rollback or remote change
 * resets them; a remote change mid-typing also drops the draft (P6 fixes that).
 */
export function TaskDrawer({ task, onClose }: { task: Task; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);

  const commitText = (key: 'title' | 'description' | 'assignee', value: string) => {
    const v = key === 'description' ? value : value.trim();
    if (v === task[key] || (key === 'title' && !v)) return;
    void updateTask(task.id, { [key]: v });
  };

  return (
    <dialog
      ref={ref}
      onClose={onClose}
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
          <input
            key={task.title}
            defaultValue={task.title}
            required
            maxLength={200}
            onBlur={(e) => commitText('title', e.target.value)}
            className={field}
          />
        </label>
        <label>
          Description
          {/* Plain text only: rendered as a textarea value, never as HTML. */}
          <textarea
            key={task.description}
            defaultValue={task.description}
            rows={6}
            maxLength={10_000}
            onBlur={(e) => commitText('description', e.target.value)}
            className={field}
          />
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
          <input
            key={task.assignee}
            defaultValue={task.assignee}
            maxLength={100}
            onBlur={(e) => commitText('assignee', e.target.value)}
            className={field}
          />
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
