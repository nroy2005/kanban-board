import { useEffect, useId, useMemo, useState } from 'react';
import { Toaster } from 'sonner';
import { STATUSES, STATUS_LABELS, positionBetween, type Status, type Task } from '@kanban/shared';
import { connectEvents, createTask, loadBoard, selectView, useBoard } from './store';
import { TaskDrawer } from './TaskDrawer';

const PRIORITY_STYLES: Record<Task['priority'], string> = {
  low: 'bg-slate-100 text-slate-700',
  medium: 'bg-amber-100 text-amber-800',
  high: 'bg-red-100 text-red-800',
};

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join('');

export function App() {
  const status = useBoard((s) => s.status);
  const server = useBoard((s) => s.server);
  const pending = useBoard((s) => s.pending);
  const view = useMemo(() => selectView({ server, pending }), [server, pending]);
  const [openId, setOpenId] = useState<string | null>(null);

  // The stream's board.resync triggers the (re)load, so no event can fall into the gap.
  useEffect(() => connectEvents(), []);

  const openTask = openId
    ? STATUSES.flatMap((s) => view[s]).find((t) => t.id === openId)
    : undefined;

  return (
    <main className="min-h-screen bg-slate-100 p-6">
      <h1 className="mb-4 text-2xl font-semibold text-slate-900">Kanban Board</h1>
      {status === 'error' ? (
        <div role="alert" className="rounded-lg bg-red-50 p-4 text-red-800">
          Couldn&apos;t load the board.{' '}
          <button className="font-medium underline" onClick={() => void loadBoard()}>
            Retry
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
          {STATUSES.map((s) => (
            <Column
              key={s}
              status={s}
              tasks={view[s]}
              loading={status === 'loading'}
              onOpen={setOpenId}
            />
          ))}
        </div>
      )}
      {openTask && <TaskDrawer task={openTask} onClose={() => setOpenId(null)} />}
      <Toaster richColors closeButton />
    </main>
  );
}

function Column(props: {
  status: Status;
  tasks: Task[];
  loading: boolean;
  onOpen: (id: string) => void;
}) {
  const headingId = useId();
  const label = STATUS_LABELS[props.status];
  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-3 rounded-lg bg-white p-4 shadow-sm"
    >
      <header className="flex items-center justify-between">
        <h2 id={headingId} className="font-medium text-slate-700">
          {label}
        </h2>
        {!props.loading && (
          <span
            className="rounded-full bg-slate-100 px-2 text-sm text-slate-600"
            aria-label={`${props.tasks.length} tasks`}
          >
            {props.tasks.length}
          </span>
        )}
      </header>
      {props.loading ? (
        <div aria-busy="true" aria-label={`Loading ${label}`} className="flex flex-col gap-2">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-14 animate-pulse rounded-md bg-slate-200" />
          ))}
        </div>
      ) : (
        <>
          <ul className="flex flex-col gap-2">
            {props.tasks.map((t) => (
              <li key={t.id}>
                <TaskCard task={t} onOpen={props.onOpen} />
              </li>
            ))}
          </ul>
          <NewTaskForm status={props.status} lastPosition={props.tasks.at(-1)?.position} />
        </>
      )}
    </section>
  );
}

function TaskCard({ task, onOpen }: { task: Task; onOpen: (id: string) => void }) {
  return (
    <button
      onClick={() => onOpen(task.id)}
      className="flex w-full flex-col gap-2 rounded-md border border-slate-200 p-3 text-left hover:border-slate-400 focus:outline-2 focus:outline-blue-500"
    >
      <span className="font-medium text-slate-900">{task.title}</span>
      <span className="flex items-center justify-between">
        <span className={`rounded px-1.5 text-xs font-medium ${PRIORITY_STYLES[task.priority]}`}>
          {task.priority}
        </span>
        {task.assignee && (
          <span
            title={task.assignee}
            aria-label={`Assignee ${task.assignee}`}
            className="flex size-6 items-center justify-center rounded-full bg-blue-100 text-xs font-semibold text-blue-800"
          >
            {initials(task.assignee)}
          </span>
        )}
      </span>
    </button>
  );
}

function NewTaskForm({
  status,
  lastPosition,
}: {
  status: Status;
  lastPosition: number | undefined;
}) {
  const [title, setTitle] = useState('');
  return (
    <form
      className="flex gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        const t = title.trim();
        if (!t) return;
        void createTask({
          id: crypto.randomUUID(),
          title: t,
          status,
          position: positionBetween(lastPosition),
        });
        setTitle('');
      }}
    >
      <label className="flex-1">
        <span className="sr-only">New task in {STATUS_LABELS[status]}</span>
        <input
          value={title}
          maxLength={200}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="New task"
          className="w-full rounded-md border border-slate-300 px-2 py-1 text-sm"
        />
      </label>
      <button className="rounded-md bg-slate-800 px-3 py-1 text-sm text-white">Add</button>
    </form>
  );
}
