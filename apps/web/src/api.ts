import {
  BoardSchema,
  CLIENT_ID_HEADER,
  MUTATION_ID_HEADER,
  ErrorBodySchema,
  TaskSchema,
  type Task,
  type TaskCreate,
  type TaskPatch,
} from '@kanban/shared';

/** One id per tab; the server echoes it as the event's `clientId` so we can skip our own SSE events. */
export const clientId = crypto.randomUUID();

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

async function request(
  method: string,
  path: string,
  body?: unknown,
  mutationId?: string,
): Promise<unknown> {
  const headers: Record<string, string> = { [CLIENT_ID_HEADER]: clientId };
  if (mutationId) headers[MUTATION_ID_HEADER] = mutationId;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(new URL(path, location.href), {
    method,
    headers,
    body: body === undefined ? null : JSON.stringify(body),
  });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    // non-JSON body (e.g. a proxy error page): handled below
  }
  if (!res.ok) {
    const err = ErrorBodySchema.safeParse(json);
    throw new ApiError(res.status, err.success ? err.data.error : `Request failed (${res.status})`);
  }
  return json;
}

export const api = {
  board: async (): Promise<Task[]> => BoardSchema.parse(await request('GET', '/api/board')).tasks,
  create: async (task: TaskCreate, mutationId: string): Promise<Task> =>
    TaskSchema.parse(await request('POST', '/api/tasks', task, mutationId)),
  patch: async (id: string, patch: TaskPatch, mutationId: string): Promise<Task> =>
    TaskSchema.parse(await request('PATCH', `/api/tasks/${id}`, patch, mutationId)),
  remove: async (id: string, mutationId: string): Promise<null> => {
    await request('DELETE', `/api/tasks/${id}`, undefined, mutationId);
    return null;
  },
};
