import {
  doublePrecision,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { PRIORITIES, STATUSES } from '@kanban/shared';

export const priority = pgEnum('priority', PRIORITIES);
export const status = pgEnum('status', STATUSES);

export const tasks = pgTable(
  'tasks',
  {
    id: uuid('id').primaryKey(),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    priority: priority('priority').notNull().default('medium'),
    assignee: text('assignee').notNull().default(''),
    status: status('status').notNull(),
    position: doublePrecision('position').notNull(),
    version: integer('version').notNull().default(1),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('tasks_status_position_idx').on(t.status, t.position)],
);
