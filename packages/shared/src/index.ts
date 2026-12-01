import { z } from 'zod';

// Frozen after P1: changes here ripple through server and web.

export const STATUSES = ['backlog', 'todo', 'in_progress', 'done'] as const;
export const StatusSchema = z.enum(STATUSES);
export type Status = z.infer<typeof StatusSchema>;

export const STATUS_LABELS: Record<Status, string> = {
  backlog: 'Backlog',
  todo: 'Todo',
  in_progress: 'In Progress',
  done: 'Done',
};

export const PRIORITIES = ['low', 'medium', 'high'] as const;
export const PrioritySchema = z.enum(PRIORITIES);
export type Priority = z.infer<typeof PrioritySchema>;

/** BRIEF.md Task + `version` (server counter, +1 on every write). */
export const TaskSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  description: z.string(),
  priority: PrioritySchema,
  assignee: z.string(),
  status: StatusSchema,
  position: z.number(),
  updatedAt: z.iso.datetime(),
  version: z.number().int().nonnegative(),
});
export type Task = z.infer<typeof TaskSchema>;

const title = z.string().trim().min(1).max(200);
const description = z.string().max(10_000);
const assignee = z.string().trim().max(100);
const position = z.number().finite();

/** POST /api/tasks body. The client generates the id so optimistic creates need no id swap. */
export const TaskCreateSchema = z.strictObject({
  id: z.uuid(),
  title,
  description: description.default(''),
  priority: PrioritySchema.default('medium'),
  assignee: assignee.default(''),
  status: StatusSchema,
  position,
});
export type TaskCreate = z.input<typeof TaskCreateSchema>;

/** PATCH /api/tasks/:id body: only the changed fields, at least one. */
export const TaskPatchSchema = z
  .strictObject({
    title: title.optional(),
    description: description.optional(),
    priority: PrioritySchema.optional(),
    assignee: assignee.optional(),
    status: StatusSchema.optional(),
    position: position.optional(),
  })
  .refine((p) => Object.values(p).some((v) => v !== undefined), {
    message: 'At least one field is required',
  });
export type TaskPatch = z.infer<typeof TaskPatchSchema>;

export const BoardSchema = z.object({ tasks: z.array(TaskSchema) });
export type Board = z.infer<typeof BoardSchema>;

export const ErrorBodySchema = z.object({ error: z.string() });
export type ErrorBody = z.infer<typeof ErrorBodySchema>;

/** Header carrying the tab's id; echoed back as `originClientId` so a tab can skip its own events. */
export const CLIENT_ID_HEADER = 'x-client-id';

const origin = { originClientId: z.string().nullable() };

/** SSE payloads on GET /api/events. Delete carries the tombstone version. */
export const BoardEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('task.created'), task: TaskSchema, ...origin }),
  z.object({ type: z.literal('task.updated'), task: TaskSchema, ...origin }),
  z.object({
    type: z.literal('task.deleted'),
    id: z.uuid(),
    version: z.number().int().nonnegative(),
    ...origin,
  }),
]);
export type BoardEvent = z.infer<typeof BoardEventSchema>;

/**
 * Fractional index between two neighbours (either may be missing).
 * ponytail: no rebalancing; floats run out after ~50 inserts into the same gap.
 */
export function positionBetween(before?: number, after?: number): number {
  if (before === undefined) return after === undefined ? 1 : after - 1;
  if (after === undefined) return before + 1;
  return (before + after) / 2;
}
