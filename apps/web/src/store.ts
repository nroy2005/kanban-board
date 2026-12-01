import {
  BoardEventSchema,
  STATUSES,
  TaskCreateSchema,
  type BoardEvent,
  type Status,
  type Task,
  type TaskCreate,
  type TaskPatch,
} from '@kanban/shared';
import { create } from 'zustand';
import { toast } from 'sonner';
import { api, clientId } from './api';

export type Mutation =
  | { mutationId: string; kind: 'create'; taskId: string; fields: ParsedCreate }
  | { mutationId: string; kind: 'patch'; taskId: string; fields: TaskPatch }
  | { mutationId: string; kind: 'delete'; taskId: string; fields: Record<string, never> };

/** A create body after defaults are applied. */
type ParsedCreate = ReturnType<typeof TaskCreateSchema.parse>;

export type BoardState = {
  /** Last-known server truth. */
  server: Record<string, Task>;
  /** In-flight mutations, oldest first. */
  pending: Mutation[];
  /** Highest version seen per task id; kept after a delete as a tombstone. */
  known: Record<string, number>;
  /** The event stream is open. */
  live: boolean;
  status: 'loading' | 'error' | 'ready';
};

export const useBoard = create<BoardState>()(() => ({
  server: {},
  pending: [],
  known: {},
  live: false,
  status: 'loading',
}));

export type BoardView = Record<Status, Task[]>;

// Placeholder for optimistic creates until the server responds.
const EPOCH = new Date(0).toISOString();

/** Drops keys whose value is undefined so a spread never blanks a field. */
type Defined<T> = { [K in keyof T]?: Exclude<T[K], undefined> };
function defined<T extends object>(o: T): Defined<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Defined<T>;
}

/** `server` with `pending` folded over it in order, grouped by status, sorted by position. */
export function selectView({ server, pending }: Pick<BoardState, 'server' | 'pending'>): BoardView {
  const tasks = new Map(Object.entries(server));
  for (const m of pending) {
    const cur = tasks.get(m.taskId);
    if (m.kind === 'delete') tasks.delete(m.taskId);
    // A create the server already knows about: server wins.
    else if (m.kind === 'create') {
      if (!cur) tasks.set(m.taskId, { ...m.fields, updatedAt: EPOCH, version: 0 });
    } else if (cur) tasks.set(m.taskId, { ...cur, ...defined(m.fields) });
  }
  const view = Object.fromEntries(STATUSES.map((s) => [s, [] as Task[]])) as BoardView;
  for (const t of tasks.values()) view[t.status].push(t);
  for (const s of STATUSES) {
    view[s].sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
  }
  return view;
}

type ServerSlice = Pick<BoardState, 'server' | 'known'>;

/** Version-guarded write of one task (`null` = deleted). Unchanged state if not newer than known. */
function put(s: ServerSlice, id: string, version: number, task: Task | null): ServerSlice {
  if (version <= (s.known[id] ?? -1)) return s;
  const known = { ...s.known, [id]: version };
  if (task) return { known, server: { ...s.server, [id]: task } };
  return { known, server: Object.fromEntries(Object.entries(s.server).filter(([k]) => k !== id)) };
}

/** Tombstone version for a delete we made: the server uses the deleted row's version + 1. */
const deletedVersion = (s: ServerSlice, id: string) =>
  (s.server[id]?.version ?? s.known[id] ?? 0) + 1;

/**
 * Fetches the board and merges it per task, version-guarded, so events that arrived
 * during the fetch are not overwritten by an older snapshot.
 */
export async function loadBoard(): Promise<void> {
  const before = useBoard.getState();
  if (before.status !== 'ready') useBoard.setState({ status: 'loading' });
  try {
    const tasks = await api.board();
    useBoard.setState((s) => {
      // Tasks missing from the snapshot were deleted, unless an event wrote them during the fetch.
      const server = Object.fromEntries(
        Object.entries(s.server).filter(([id, t]) => t !== before.server[id]),
      );
      const known = { ...s.known };
      for (const t of tasks) {
        if (t.version > (known[t.id] ?? -1)) {
          server[t.id] = t;
          known[t.id] = t.version;
        } else {
          const cur = s.server[t.id]; // ours is as new or newer; absent = tombstoned
          if (cur) server[t.id] = cur;
        }
      }
      return { server, known, status: 'ready' };
    });
  } catch {
    // Keep showing a loaded board on a failed refetch; the stream retries and resyncs.
    if (useBoard.getState().status !== 'ready') useBoard.setState({ status: 'error' });
  }
}

const remoteDeleteListeners = new Set<(taskId: string) => void>();

/** Subscribe to deletes made by someone else (e.g. to close a drawer showing that task). */
export function onRemoteDelete(fn: (taskId: string) => void): () => void {
  remoteDeleteListeners.add(fn);
  return () => remoteDeleteListeners.delete(fn);
}

/** Applies one SSE event to `server` only. */
export function applyEvent(e: BoardEvent): void {
  if (e.type === 'board.resync') return void loadBoard();
  if (e.clientId === clientId) return; // our own echo: the HTTP response already applied it
  if (e.type !== 'task.deleted') {
    useBoard.setState((s) => put(s, e.task.id, e.task.version, e.task));
    return;
  }
  const { taskId, version } = e;
  if (version <= (useBoard.getState().known[taskId] ?? -1)) return; // stale
  // Notify first, while a drawer showing the task is still mounted.
  for (const fn of remoteDeleteListeners) fn(taskId);
  // The remote delete wins: our in-flight edits to it are dropped (their responses are ignored).
  useBoard.setState((s) => ({
    ...put(s, taskId, version, null),
    pending: s.pending.filter((p) => p.taskId !== taskId),
  }));
}

const RECONNECT_MS = 5000;

/** Opens GET /api/events; returns a cleanup. EventSource retries on its own unless the server refused. */
export function connectEvents(): () => void {
  let es: EventSource;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const open = () => {
    es = new EventSource('/api/events');
    es.onopen = () => useBoard.setState({ live: true });
    es.onmessage = (m: MessageEvent<string>) => {
      try {
        const e = BoardEventSchema.safeParse(JSON.parse(m.data));
        if (e.success) applyEvent(e.data);
      } catch {
        // malformed JSON: ignore the frame
      }
    };
    es.onerror = () => {
      useBoard.setState({ live: false });
      // Stream unavailable before the first load: fall back to plain REST so the board still shows.
      if (useBoard.getState().status === 'loading') void loadBoard();
      // A non-200 (e.g. 429) closes the stream for good; retry ourselves.
      if (es.readyState === EventSource.CLOSED) timer = setTimeout(open, RECONNECT_MS);
    };
  };
  open();
  return () => {
    clearTimeout(timer);
    es.close();
    useBoard.setState({ live: false });
  };
}

const rollbackListeners = new Set<(m: Mutation) => void>();

/** Subscribe to mutations that failed and were rolled back (only the failure path emits). */
export function onRollback(fn: (m: Mutation) => void): () => void {
  rollbackListeners.add(fn);
  return () => rollbackListeners.delete(fn);
}

const dropPending = (s: BoardState, id: string) => s.pending.filter((p) => p.mutationId !== id);

async function run(
  m: Mutation,
  call: () => Promise<Task | null>,
  label: string,
  retry: () => void,
): Promise<void> {
  useBoard.setState((s) => ({ pending: [...s.pending, m] }));
  try {
    const task = await call();
    useBoard.setState((s) => ({
      ...(task
        ? put(s, task.id, task.version, task)
        : put(s, m.taskId, deletedVersion(s, m.taskId), null)),
      pending: dropPending(s, m.mutationId),
    }));
  } catch (e) {
    // Already gone from pending: a remote delete superseded it, and that has its own notice.
    if (!useBoard.getState().pending.includes(m)) return;
    useBoard.setState((s) => ({ pending: dropPending(s, m.mutationId) }));
    for (const fn of rollbackListeners) fn(m);
    toast.error(`${label} failed: ${e instanceof Error ? e.message : 'unknown error'}`, {
      action: { label: 'Retry', onClick: retry },
    });
  }
}

export function createTask(input: TaskCreate): Promise<void> {
  const fields = TaskCreateSchema.parse(input);
  const mutationId = crypto.randomUUID();
  return run(
    { mutationId, kind: 'create', taskId: fields.id, fields },
    () => api.create(fields, mutationId),
    'Create',
    () => void createTask(input),
  );
}

export function updateTask(id: string, fields: TaskPatch, label = 'Update'): Promise<void> {
  const mutationId = crypto.randomUUID();
  return run(
    { mutationId, kind: 'patch', taskId: id, fields },
    () => api.patch(id, fields, mutationId),
    label,
    () => void updateTask(id, fields, label),
  );
}

export function deleteTask(id: string): Promise<void> {
  const mutationId = crypto.randomUUID();
  return run(
    { mutationId, kind: 'delete', taskId: id, fields: {} },
    () => api.remove(id, mutationId),
    'Delete',
    () => void deleteTask(id),
  );
}
