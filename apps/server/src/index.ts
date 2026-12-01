import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { buildApp } from './app';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is required');

const db = drizzle(postgres(url));
// src/ and dist/ both sit one level below apps/server/drizzle (the Dockerfile ships it).
await migrate(db, { migrationsFolder: fileURLToPath(new URL('../drizzle', import.meta.url)) });

const app = await buildApp({ db, failureRate: Number(process.env.FAILURE_RATE ?? 0) });
await app.listen({ port: Number(process.env.PORT ?? 3000), host: '0.0.0.0' });
