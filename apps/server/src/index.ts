import { fileURLToPath } from 'node:url';
import { buildApp } from './app';
import { connect } from './db/connect';

// src/ and dist/ both sit one level below apps/server/drizzle (the Dockerfile ships it).
const { db } = await connect(fileURLToPath(new URL('../drizzle', import.meta.url)));

const app = await buildApp({
  db,
  failureRate: Number(process.env.FAILURE_RATE ?? 0),
  ...(process.env.CLIENT_IP_HEADER
    ? { clientIpHeader: process.env.CLIENT_IP_HEADER.toLowerCase() }
    : {}),
});
await app.listen({ port: Number(process.env.PORT ?? 3000), host: '0.0.0.0' });
