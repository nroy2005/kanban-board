import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { seedIfEmpty } from './seed';

/** Connects, runs migrations, seeds an empty table. Used by the server and the db:seed script. */
export async function connect(migrationsFolder: string) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');
  const client = postgres(url, { onnotice: () => {} }); // drizzle's IF NOT EXISTS notices
  const db = drizzle(client);
  await migrate(db, { migrationsFolder });
  const seeded = await seedIfEmpty(db);
  console.log(seeded ? `seeded ${seeded} sample tasks` : 'tasks not empty; skipped seed');
  return { db, client };
}
