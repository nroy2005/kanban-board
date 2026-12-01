import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { buildApp } from './app';

const app = buildApp();
beforeAll(() => app.ready());
afterAll(() => app.close());

describe('server', () => {
  it('GET /api/health', async () => {
    const res = await request(app.server).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
  });

  it('unknown /api route is a JSON 404', async () => {
    const res = await request(app.server).get('/api/nope');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Not found' });
  });
});
