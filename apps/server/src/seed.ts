import { randomUUID } from 'node:crypto';
import { count } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { type Priority, type Status } from '@kanban/shared';
import { tasks } from './db/schema';

const seed: [Status, Priority, string, string, string][] = [
  ['backlog', 'low', 'Asha', 'Dark mode', 'Add a theme toggle that respects prefers-color-scheme.'],
  [
    'backlog',
    'medium',
    'Ravi',
    'Export board to CSV',
    'One row per task, columns match the Task type.',
  ],
  [
    'backlog',
    'low',
    'Meera',
    'Keyboard shortcuts',
    'n = new task, / = focus search, Esc = close drawer.',
  ],
  [
    'todo',
    'high',
    'Karan',
    'Rate-limit login endpoint',
    'Lock out after 5 failed attempts per 15 minutes.',
  ],
  [
    'todo',
    'medium',
    'Asha',
    'Empty-state illustrations',
    'Show a friendly hint when a column has no tasks.',
  ],
  ['todo', 'medium', 'Ravi', 'Audit log table', 'Record who changed what, for compliance review.'],
  [
    'in_progress',
    'high',
    'Meera',
    'Fix drag flicker on Safari',
    'Cards jump one frame when dropped into Done.',
  ],
  [
    'in_progress',
    'medium',
    'Karan',
    'Debounce search input',
    'Wait 200 ms before filtering and updating the URL.',
  ],
  [
    'in_progress',
    'low',
    'Asha',
    'Upgrade Tailwind',
    'Check that the purge config still finds every class.',
  ],
  ['done', 'high', 'Ravi', 'Set up CI pipeline', 'Lint, typecheck, test and build on every PR.'],
  ['done', 'medium', 'Meera', 'Scaffold monorepo', 'pnpm workspaces: web, server, shared.'],
  [
    'done',
    'low',
    'Karan',
    'Write contributing guide',
    'Branch naming, commit style, PR checklist.',
  ],
];

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is required');
const client = postgres(url);
const db = drizzle(client);

const [existing] = await db.select({ n: count() }).from(tasks);
if (existing && existing.n > 0) {
  console.log(`tasks already has ${existing.n} rows; skipping seed`);
} else {
  const perColumn = new Map<Status, number>();
  await db.insert(tasks).values(
    seed.map(([status, priority, assignee, title, description]) => {
      const position = (perColumn.get(status) ?? 0) + 1024;
      perColumn.set(status, position);
      return { id: randomUUID(), status, priority, assignee, title, description, position };
    }),
  );
  console.log(`seeded ${seed.length} tasks`);
}
await client.end();
