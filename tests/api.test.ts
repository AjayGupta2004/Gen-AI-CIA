import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import app from '../server/app';

let server: Server;
let base = '';

beforeAll(async () => {
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((r) => server.close(r)));

const get = (path: string, init?: RequestInit) => fetch(base + path, init);

describe('public endpoints', () => {
  it('serves health with a request id and security headers', async () => {
    const res = await get('/api/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: 'ok' });
    expect(res.headers.get('x-request-id')).toBeTruthy();
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('x-powered-by')).toBeNull();
  });

  it('serves a complete OpenAPI 3.1 document', async () => {
    const doc: any = await (await get('/api/openapi.json')).json();
    expect(doc.openapi).toBe('3.1.0');
    const paths = Object.keys(doc.paths);
    for (const p of ['/api/v1/tasks', '/api/v1/tasks/{id}', '/api/v1/plans/generate', '/api/v1/ai/summarize', '/api/v1/webhooks', '/api/v1/api-keys', '/api/v1/analytics/overview', '/api/v1/courses/{id}/standing', '/api/v1/plans/coverage', '/api/v1/ai/setup/syllabus', '/api/v1/ai/topics', '/api/v1/courses/{id}/topics/bulk']) {
      expect(paths).toContain(p);
    }
    expect(doc.components.securitySchemes.bearerAuth.scheme).toBe('bearer');
    expect(doc.info.description).toContain('X-Webhook-Signature');
  });

  it('serves the interactive docs page', async () => {
    const res = await get('/docs');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    expect(await res.text()).toContain('/api/openapi.json');
  });
});

describe('authentication', () => {
  it('rejects requests without credentials', async () => {
    const res = await get('/api/v1/tasks');
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: { code: 'unauthorized' } });
    expect(res.headers.get('www-authenticate')).toBe('Bearer');
  });

  it('rejects malformed API keys without touching the database', async () => {
    const res = await get('/api/v1/tasks', { headers: { Authorization: 'Bearer sp_live_short' } });
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: { code: 'invalid_api_key' } });
  });

  it('protects cron endpoints with the shared secret', async () => {
    expect((await fetch(`${base}/api/internal/cron/webhooks`, { method: 'POST' })).status).toBe(401);
    const wrong = await fetch(`${base}/api/internal/cron/webhooks`, { method: 'POST', headers: { Authorization: 'Bearer wrong' } });
    expect(wrong.status).toBe(401);
  });
});

describe('error handling', () => {
  it('returns JSON errors for unknown routes', async () => {
    const res = await get('/api/nope');
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: { code: 'not_found' } });
  });

  it('returns 400 for invalid JSON bodies', async () => {
    const res = await get('/api/v1/tasks', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{bad' });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { code: 'invalid_json' } });
  });

  it('accepts large syllabus uploads only on the PDF routes', async () => {
    const big = JSON.stringify({ file_base64: 'A'.repeat(1_500_000) });
    const headers = { 'Content-Type': 'application/json' };
    expect((await get('/api/v1/ai/topics', { method: 'POST', headers, body: big })).status).toBe(401); // parsed, then rejected for missing credentials
    expect((await get('/api/v1/tasks', { method: 'POST', headers, body: big })).status).toBe(413);
  });

  it('answers CORS preflight for API consumers', async () => {
    const res = await get('/api/v1/tasks', { method: 'OPTIONS', headers: { Origin: 'https://example.org', 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'authorization' } });
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
  });
});
