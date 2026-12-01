import {
  STATUSES,
  TaskCreateSchema,
  type Status,
  type Task,
  type TaskCreate,
  type TaskPatch,
} from '@kanban/shared';
import { create } from 'zustand';
import { toast } from 'sonner';
import { api } from './api';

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
  status: 'loading' | 'error' | 'ready';
};

export const useBoard = create<BoardState>()(() => ({
  server: {},
  pending: [],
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

export async function loadBoard(): Promise<void> {
  useBoard.setState({ status: 'loading' });
  try {
    const tasks = await api.board();
    useBoard.setState({ server: Object.fromEntries(tasks.map((t) => [t.id, t])), status: 'ready' });
  } catch {
    useBoard.setState({ status: 'error' });
  }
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
    useBoard.setState((s) => {
      let server = s.server;
      if (m.kind === 'delete') {
        server = Object.fromEntries(Object.entries(server).filter(([k]) => k !== m.taskId));
      } else if (task && task.version > (server[task.id]?.version ?? -1)) {
        server = { ...server, [task.id]: task };
      }
      return { server, pending: dropPending(s, m.mutationId) };
    });
  } catch (e) {
    useBoard.setState((s) => ({ pending: dropPending(s, m.mutationId) }));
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

export function updateTask(id: string, fields: TaskPatch): Promise<void> {
  const mutationId = crypto.randomUUID();
  return run(
    { mutationId, kind: 'patch', taskId: id, fields },
    () => api.patch(id, fields, mutationId),
    'Update',
    () => void updateTask(id, fields),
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
