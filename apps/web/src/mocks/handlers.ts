// Temporary: stands in for apps/server until feat/api merges. Delete this folder after the merge.
import { http, HttpResponse } from 'msw';
import {
  BoardSchema,
  TaskCreateSchema,
  TaskPatchSchema,
  TaskSchema,
  type ErrorBody,
  type Task,
} from '@kanban/shared';

export const db = new Map<string, Task>();
/** Fraction of mutations that fail with 500, like the server's FAILURE_RATE. */
export const mockConfig = { failureRate: 0 };

const err = (status: number, error: string) => HttpResponse.json<ErrorBody>({ error }, { status });
const injectFailure = () => Math.random() < mockConfig.failureRate;

export const handlers = [
  http.get('/api/board', () => HttpResponse.json(BoardSchema.parse({ tasks: [...db.values()] }))),

  http.post('/api/tasks', async ({ request }) => {
    if (injectFailure()) return err(500, 'Injected failure');
    const body = TaskCreateSchema.safeParse(await request.json());
    if (!body.success) return err(400, body.error.message);
    if (db.has(body.data.id)) return err(409, 'Task already exists');
    const task = TaskSchema.parse({
      ...body.data,
      updatedAt: new Date().toISOString(),
      version: 1,
    });
    db.set(task.id, task);
    return HttpResponse.json(task, { status: 201 });
  }),

  http.patch('/api/tasks/:id', async ({ request, params }) => {
    if (injectFailure()) return err(500, 'Injected failure');
    const cur = db.get(String(params.id));
    if (!cur) return err(404, 'Task not found');
    const body = TaskPatchSchema.safeParse(await request.json());
    if (!body.success) return err(400, body.error.message);
    const fields = Object.fromEntries(Object.entries(body.data).filter(([, v]) => v !== undefined));
    const task = TaskSchema.parse({
      ...cur,
      ...fields,
      updatedAt: new Date().toISOString(),
      version: cur.version + 1,
    });
    db.set(task.id, task);
    return HttpResponse.json(task);
  }),

  http.delete('/api/tasks/:id', ({ params }) => {
    if (injectFailure()) return err(500, 'Injected failure');
    if (!db.delete(String(params.id))) return err(404, 'Task not found');
    return new HttpResponse(null, { status: 204 });
  }),
];
