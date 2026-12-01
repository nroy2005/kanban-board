import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import type { ErrorBody } from '@kanban/shared';

// apps/server/{src,dist} -> apps/web/dist in both dev and the Docker image.
const webDist = fileURLToPath(new URL('../../web/dist', import.meta.url));

export function buildApp() {
  const app = Fastify({ logger: process.env.NODE_ENV === 'production' });

  app.get('/api/health', () => ({ ok: true }));

  const serveWeb = existsSync(webDist);
  if (serveWeb) app.register(fastifyStatic, { root: webDist });

  app.setNotFoundHandler((req, reply) => {
    if (serveWeb && req.method === 'GET' && !req.url.startsWith('/api/')) {
      return reply.sendFile('index.html'); // SPA fallback
    }
    const body: ErrorBody = { error: 'Not found' };
    return reply.code(404).send(body);
  });

  return app;
}
