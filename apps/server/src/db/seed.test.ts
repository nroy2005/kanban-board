import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { expect, it } from 'vitest';
import { STATUSES } from '@kanban/shared';
import { tasks } from './schema';
import { seedIfEmpty } from './seed';

// WASM Postgres boot + migrations at module level, outside the 5 s per-test timeout (as in app.test.ts).
const db = drizzle(new PGlite());
await migrate(db, { migrationsFolder: fileURLToPath(new URL('../../drizzle', import.meta.url)) });

it('seeds 12 tasks across all columns once, then skips', async () => {
  expect(await seedIfEmpty(db)).toBe(12);
  expect(await seedIfEmpty(db)).toBe(0);
  const rows = await db.select().from(tasks);
  expect(rows).toHaveLength(12);
  expect(new Set(rows.map((r) => r.status))).toEqual(new Set(STATUSES));
  expect(new Set(rows.map((r) => r.assignee)).size).toBe(4);
});
