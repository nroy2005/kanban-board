import { useId, useMemo, useState } from 'react';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCorners,
  defaultDropAnimationSideEffects,
  useDndContext,
  useDroppable,
  useSensor,
  useSensors,
  type Announcements,
  type DropAnimation,
  type UniqueIdentifier,
} from '@dnd-kit/core';
import { AnimatePresence, MotionConfig, motion, useReducedMotion } from 'motion/react';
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
import { useFx } from './fx';
import { LivePill, useEventStream } from './live';
import { createTask, loadBoard, selectView, updateTask, useBoard } from './store';
import { TaskDrawer } from './TaskDrawer';
import { Toolbar } from './Toolbar';
import { useBoardFilters } from './useBoardFilters';

const PRIORITY_STYLES: Record<Task['priority'], string> = {
  low: 'bg-slate-100 text-slate-700',
  medium: 'bg-amber-100 text-amber-800',
  high: 'bg-rose-100 text-rose-800',
};

const PRIORITY_STRIPE: Record<Task['priority'], string> = {
  low: 'border-l-slate-300',
  medium: 'border-l-amber-400',
  high: 'border-l-rose-500',
};

const COLUMN_DOT: Record<Status, string> = {
  backlog: 'bg-slate-400',
  todo: 'bg-sky-500',
  in_progress: 'bg-amber-500',
  done: 'bg-emerald-500',
};

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join('');

/** A stable hue per name, so the same assignee always gets the same avatar colour. */
const avatarStyle = (name: string) => {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 360;
  return { backgroundColor: `hsl(${h} 70% 88%)`, color: `hsl(${h} 55% 28%)` };
};

const DROP_ANIMATION: DropAnimation = {
  duration: 220,
  easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
  sideEffects: defaultDropAnimationSideEffects({ styles: { active: { opacity: '0.4' } } }),
};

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
  const [overStatus, setOverStatus] = useState<Status | null>(null);
  const reduceMotion = useReducedMotion();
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

  const statusOf = (id: UniqueIdentifier) =>
    STATUSES.find((s) => columnDropId(s) === id) ?? find(id)?.status ?? null;
  const endDrag = () => {
    setDragId(null);
    setOverStatus(null);
  };

  return (
    // reducedMotion="user": motion skips transform and layout animations under prefers-reduced-motion.
    <MotionConfig reducedMotion="user">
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
            onDragOver={({ over }) => setOverStatus(over ? statusOf(over.id) : null)}
            onDragCancel={endDrag}
            onDragEnd={({ active, over }) => {
              endDrag();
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
                  isTarget={dragId !== null && overStatus === s}
                  onOpen={setOpenId}
                />
              ))}
            </div>
            <DragOverlay dropAnimation={reduceMotion ? null : DROP_ANIMATION}>
              {dragTask && (
                // Lifted look: fixed overlay, so no layout shift in the columns.
                <div className="scale-[1.03] rotate-2 cursor-grabbing rounded-md shadow-2xl">
                  <TaskCard task={dragTask} />
                </div>
              )}
            </DragOverlay>
          </DndContext>
        )}
        {openTask && <TaskDrawer task={openTask} onClose={() => setOpenId(null)} />}
        <Toaster richColors closeButton />
      </main>
    </MotionConfig>
  );
}

function Column(props: {
  status: Status;
  /** Visible (filtered) cards. */
  tasks: Task[];
  /** The full column: totals and new-task positions ignore filters. */
  all: Task[];
  loading: boolean;
  /** The pointer (or keyboard drag) is over this column. */
  isTarget: boolean;
  onOpen: (id: string) => void;
}) {
  const headingId = useId();
  const label = STATUS_LABELS[props.status];
  const shownCount = props.tasks.length;
  const total = props.all.length;
  const countText = shownCount === total ? String(total) : `${shownCount}/${total}`;
  // The list itself is droppable, so an empty column still accepts cards.
  const { setNodeRef } = useDroppable({ id: columnDropId(props.status) });
  return (
    <section
      aria-labelledby={headingId}
      // The dashed border is always there (transparent), so highlighting never shifts layout.
      className={`flex flex-col gap-3 rounded-lg border-2 border-dashed p-4 shadow-sm transition-colors ${
        props.isTarget ? 'border-sky-300 bg-sky-50' : 'border-transparent bg-white'
      }`}
    >
      <header className="flex items-center justify-between">
        <h2 id={headingId} className="flex items-center gap-2 font-medium text-slate-700">
          <span aria-hidden className={`size-2.5 rounded-full ${COLUMN_DOT[props.status]}`} />
          {label}
        </h2>
        {!props.loading && (
          // aria-label isn't reliably read on a plain span: show the short form, read the long one.
          <span
            // Re-keyed on change so the pop replays.
            key={countText}
            className="inline-block rounded-full bg-slate-100 px-2 text-sm text-slate-600 motion-safe:animate-pop"
          >
            <span aria-hidden="true">{countText}</span>
            <span className="sr-only">
              {shownCount === total ? `${total} tasks` : `${shownCount} of ${total} tasks shown`}
            </span>
          </span>
        )}
      </header>
      {props.loading ? (
        <div aria-busy="true" className="flex flex-col gap-2">
          <span className="sr-only">Loading {label}…</span>
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="flex h-[4.5rem] flex-col justify-center gap-2 rounded-md border-l-4 border-l-slate-200 bg-white p-3 shadow-sm"
            >
              <div className="h-3 w-3/4 rounded bg-linear-to-r from-slate-200 via-slate-100 to-slate-200 bg-size-[200%_100%] motion-safe:animate-shimmer" />
              <div className="h-3 w-1/3 rounded bg-linear-to-r from-slate-200 via-slate-100 to-slate-200 bg-size-[200%_100%] motion-safe:animate-shimmer" />
            </div>
          ))}
        </div>
      ) : (
        <>
          <SortableContext
            items={props.tasks.map((t) => t.id)}
            strategy={verticalListSortingStrategy}
          >
            <div className="relative">
              <ul ref={setNodeRef} className="flex min-h-16 flex-col gap-2 rounded-md">
                <AnimatePresence initial={false}>
                  {props.tasks.map((t) => (
                    <SortableCard key={t.id} task={t} onOpen={props.onOpen} />
                  ))}
                </AnimatePresence>
              </ul>
              {shownCount === 0 && (
                // Overlaid on the (still droppable) empty list rather than being a list item.
                <p className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-slate-400">
                  {total === 0 ? 'Drop tasks here' : 'No matching tasks'}
                </p>
              )}
            </div>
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
  const { active } = useDndContext();
  const reduceMotion = useReducedMotion();
  const flashing = useFx((s) => task.id in s.flash);
  const shaking = useFx((s) => task.id in s.shake);
  return (
    // dnd-kit owns the <li> transform; motion only animates the inner wrapper (enter/exit/layout),
    // so the two never fight over the same element.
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
      <motion.div
        // No layout animation while any drag is running: dnd-kit is moving the cards then.
        layout={active ? false : 'position'}
        initial={{ opacity: 0, y: -8 }}
        animate={{ opacity: 1, y: 0 }}
        exit={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.9, height: 0 }}
        transition={{ duration: 0.2, ease: 'easeOut' }}
        className={`relative rounded-md ${shaking ? 'motion-safe:animate-shake' : ''} ${
          flashing ? 'motion-safe:animate-glow motion-reduce:ring-2 motion-reduce:ring-sky-300' : ''
        }`}
      >
        <TaskCard task={task} onOpen={onOpen} />
        {flashing && (
          <span
            aria-hidden
            className="absolute -top-2 left-3 rounded-full bg-sky-500 px-1.5 text-[10px] leading-4 font-medium text-white"
          >
            updated live
          </span>
        )}
        <button
          ref={setActivatorNodeRef}
          {...attributes}
          aria-label={`Move ${task.title}`}
          className="absolute top-2 right-2 cursor-grab rounded px-1 text-slate-400 hover:text-slate-700 focus:outline-2 focus:outline-blue-500"
        >
          ⠿
        </button>
      </motion.div>
    </li>
  );
}

function TaskCard({ task, onOpen }: { task: Task; onOpen?: (id: string) => void }) {
  return (
    <button
      onClick={() => onOpen?.(task.id)}
      className={`flex w-full flex-col gap-2 rounded-md border border-l-4 border-slate-200 bg-white p-3 pr-8 text-left shadow-sm transition hover:border-slate-300 hover:shadow-md focus:outline-2 focus:outline-blue-500 motion-safe:hover:-translate-y-0.5 ${PRIORITY_STRIPE[task.priority]}`}
    >
      <span className="font-medium text-slate-900">{task.title}</span>
      <span className="flex items-center justify-between">
        <span className={`rounded px-1.5 text-xs font-medium ${PRIORITY_STYLES[task.priority]}`}>
          {task.priority}
        </span>
        {task.assignee && (
          <span
            role="img"
            title={task.assignee}
            aria-label={`Assignee ${task.assignee}`}
            style={avatarStyle(task.assignee)}
            className="flex size-6 items-center justify-center rounded-full text-xs font-semibold"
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
