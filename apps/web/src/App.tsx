import { useId, useMemo, useState } from 'react';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCorners,
  useDroppable,
  useSensor,
  useSensors,
  type Announcements,
  type UniqueIdentifier,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { Toaster } from 'sonner';
import { STATUSES, STATUS_LABELS, positionBetween, type Status, type Task } from '@kanban/shared';
import { columnDropId, computeDrop } from './drop';
import { filterTasks } from './filters';
import { LivePill, useEventStream } from './live';
import { createTask, loadBoard, selectView, updateTask, useBoard } from './store';
import { TaskDrawer } from './TaskDrawer';
import { Toolbar } from './Toolbar';
import { useBoardFilters } from './useBoardFilters';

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
  const [filters, setFilters] = useBoardFilters();
  const shown = useMemo(() => filterTasks(view, filters), [view, filters]);
  const assignees = useMemo(
    () => [...new Set(STATUSES.flatMap((s) => view[s].map((t) => t.assignee)))],
    [view],
  );
  const [openId, setOpenId] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const sensors = useSensors(
    // A small distance so a plain click still opens the drawer.
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const find = (id: UniqueIdentifier) => STATUSES.flatMap((s) => view[s]).find((t) => t.id === id);
  const name = (id: UniqueIdentifier) => {
    const column = STATUSES.find((s) => columnDropId(s) === id);
    return column ? STATUS_LABELS[column] : (find(id)?.title ?? 'card');
  };

  // The stream's board.resync triggers the (re)load, so no event can fall into the gap.
  useEventStream();

  const openTask = openId ? find(openId) : undefined;
  const dragTask = dragId ? find(dragId) : undefined;

  return (
    <main className="min-h-screen bg-slate-100 p-6">
      <div className="mb-4 flex items-center gap-3">
        <h1 className="text-2xl font-semibold text-slate-900">Kanban Board</h1>
        <LivePill />
      </div>
      <Toolbar filters={filters} setFilters={setFilters} assignees={assignees} />
      {status === 'error' ? (
        <div role="alert" className="rounded-lg bg-red-50 p-4 text-red-800">
          Couldn&apos;t load the board.{' '}
          <button className="font-medium underline" onClick={() => void loadBoard()}>
            Retry
          </button>
        </div>
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCorners}
          accessibility={{ announcements: announcements(name) }}
          onDragStart={(e) => setDragId(String(e.active.id))}
          onDragCancel={() => setDragId(null)}
          onDragEnd={({ active, over }) => {
            setDragId(null);
            if (!over) return;
            // `view` is the full fold, never a filtered one, so neighbours are the real ones.
            const patch = computeDrop(view, String(active.id), String(over.id));
            if (patch) void updateTask(String(active.id), patch, 'Move');
          }}
        >
          <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
            {STATUSES.map((s) => (
              <Column
                key={s}
                status={s}
                tasks={shown[s]}
                all={view[s]}
                loading={status === 'loading'}
                onOpen={setOpenId}
              />
            ))}
          </div>
          <DragOverlay>{dragTask && <TaskCard task={dragTask} />}</DragOverlay>
        </DndContext>
      )}
      {openTask && <TaskDrawer task={openTask} onClose={() => setOpenId(null)} />}
      <Toaster richColors closeButton />
    </main>
  );
}

function Column(props: {
  status: Status;
  /** Visible (filtered) cards. */
  tasks: Task[];
  /** The full column: totals and new-task positions ignore filters. */
  all: Task[];
  loading: boolean;
  onOpen: (id: string) => void;
}) {
  const headingId = useId();
  const label = STATUS_LABELS[props.status];
  const shownCount = props.tasks.length;
  const total = props.all.length;
  // The list itself is droppable, so an empty column still accepts cards.
  const { setNodeRef, isOver } = useDroppable({ id: columnDropId(props.status) });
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
            aria-label={
              shownCount === total ? `${total} tasks` : `${shownCount} of ${total} tasks shown`
            }
          >
            {shownCount === total ? total : `${shownCount}/${total}`}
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
          <SortableContext
            items={props.tasks.map((t) => t.id)}
            strategy={verticalListSortingStrategy}
          >
            <ul
              ref={setNodeRef}
              className={`flex min-h-16 flex-col gap-2 rounded-md ${isOver ? 'bg-blue-50' : ''}`}
            >
              {props.tasks.map((t) => (
                <SortableCard key={t.id} task={t} onOpen={props.onOpen} />
              ))}
            </ul>
          </SortableContext>
          <NewTaskForm status={props.status} lastPosition={props.all.at(-1)?.position} />
        </>
      )}
    </section>
  );
}

function SortableCard({ task, onOpen }: { task: Task; onOpen: (id: string) => void }) {
  const {
    setNodeRef,
    setActivatorNodeRef,
    listeners,
    attributes,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: task.id });
  return (
    // Pointer drags from anywhere on the card; keyboard drags start only on the handle,
    // so Enter/Space on the card still opens the drawer.
    <li
      ref={setNodeRef}
      {...listeners}
      style={{
        transform: transform ? `translate3d(${transform.x}px, ${transform.y}px, 0)` : undefined,
        transition,
      }}
      className={`relative ${isDragging ? 'opacity-40' : ''}`}
    >
      <TaskCard task={task} onOpen={onOpen} />
      <button
        ref={setActivatorNodeRef}
        {...attributes}
        aria-label={`Move ${task.title}`}
        className="absolute top-2 right-2 cursor-grab rounded px-1 text-slate-400 hover:text-slate-700 focus:outline-2 focus:outline-blue-500"
      >
        ⠿
      </button>
    </li>
  );
}

function TaskCard({ task, onOpen }: { task: Task; onOpen?: (id: string) => void }) {
  return (
    <button
      onClick={() => onOpen?.(task.id)}
      className="flex w-full flex-col gap-2 rounded-md border border-slate-200 bg-white p-3 pr-8 text-left hover:border-slate-400 focus:outline-2 focus:outline-blue-500"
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

/** Screen-reader announcements by title instead of dnd-kit's default raw ids. */
function announcements(name: (id: UniqueIdentifier) => string): Announcements {
  return {
    onDragStart: ({ active }) => `Picked up ${name(active.id)}.`,
    onDragOver: ({ active, over }) =>
      over
        ? `${name(active.id)} is over ${name(over.id)}.`
        : `${name(active.id)} is not over a drop area.`,
    onDragEnd: ({ active, over }) =>
      over
        ? `${name(active.id)} was dropped on ${name(over.id)}.`
        : `${name(active.id)} was dropped.`,
    onDragCancel: ({ active }) => `Moving ${name(active.id)} was cancelled.`,
  };
}
