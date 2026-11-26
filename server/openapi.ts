import { z } from 'zod';
import { OpenAPIRegistry, OpenApiGeneratorV31, extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { APP_VERSION, env } from './config';
import { WEBHOOK_EVENTS } from './lib/webhooks';

extendZodWithOpenApi(z);

export const registry = new OpenAPIRegistry();
registry.registerComponent('securitySchemes', 'bearerAuth', {
  type: 'http', scheme: 'bearer',
  description: 'Either an API key (`sp_live_...`, created in Settings) or a Supabase session JWT used by the web app.',
});

export const ErrorEnvelope = z.object({
  error: z.object({ code: z.string(), message: z.string(), details: z.any().optional(), request_id: z.string() }),
});
export const Meta = z.object({ limit: z.number().int(), next_cursor: z.string().nullable(), has_more: z.boolean() });

export interface RouteDoc {
  method: 'get' | 'post' | 'patch' | 'delete';
  path: string; // express style, relative to /api/v1, e.g. "/tasks/:id"
  tag: string;
  summary: string;
  description?: string;
  scope?: string;
  jwtOnly?: boolean;
  body?: z.ZodTypeAny;
  query?: z.ZodObject<any>;
  response?: z.ZodTypeAny;
  status?: number;
}

export function doc(r: RouteDoc): void {
  const names = [...r.path.matchAll(/:(\w+)/g)].map((m) => m[1]!);
  const params = names.length ? z.object(Object.fromEntries(names.map((n) => [n, z.string().uuid()]))) : undefined;
  const status = r.status ?? 200;
  const notes = [r.description, r.scope ? `Required API key scope: \`${r.scope}\`.` : null, r.jwtOnly ? 'Signed-in app only (API keys are rejected).' : null].filter(Boolean).join('\n\n');
  const err = (d: string) => ({ description: d, content: { 'application/json': { schema: ErrorEnvelope } } });
  registry.registerPath({
    method: r.method,
    path: `/api/v1${r.path.replace(/:(\w+)/g, '{$1}')}`,
    summary: r.summary,
    description: notes || undefined,
    tags: [r.tag],
    security: [{ bearerAuth: [] }],
    request: {
      params,
      query: r.query,
      body: r.body ? { required: true, content: { 'application/json': { schema: r.body } } } : undefined,
    },
    responses: {
      [status]: status === 204 ? { description: 'No content' } : { description: 'Success', content: r.response ? { 'application/json': { schema: r.response } } : undefined },
      400: err('Malformed request'), 401: err('Missing or invalid credentials'), 403: err('Missing scope or action not allowed'),
      404: err('Not found'), 422: err('Validation failed'), 429: err('Rate limit exceeded'),
    },
  });
}

const DESCRIPTION = `
REST API for the Personal Study Planner and Academic Progress Tracker. Every resource available in the web app is available here.

## Authentication
Create an API key in **Settings > API keys** and send it as \`Authorization: Bearer sp_live_<prefix>_<secret>\`.
Keys are shown once, stored only as a peppered hash, can be scoped (for example \`tasks:read\`, \`tasks:write\`, \`ai:generate\`), may expire, and can be revoked at any time.
Account-level actions (key management, calendar connection, account deletion) are not available to API keys.

## Conventions
- JSON everywhere. Success: \`{ "data": ..., "meta": ... }\`. Failure: \`{ "error": { "code", "message", "details?", "request_id" } }\`.
- Status codes: 200, 201 (created), 204 (deleted), 400, 401, 403, 404, 409 (conflict), 422 (validation), 429 (rate limited), 502 (AI upstream).
- Lists are cursor-paginated: \`?limit=50&cursor=<next_cursor>\`, newest first.
- Rate limits are returned in \`RateLimit-Limit\`, \`RateLimit-Remaining\`, \`RateLimit-Reset\`; \`429\` includes \`Retry-After\`.
- \`POST\` accepts an \`Idempotency-Key\` header (1-128 characters). Retrying with the same key and body replays the first response (\`Idempotent-Replay: true\`).
- Every response includes \`X-Request-Id\`; quote it when reporting problems.

## Webhooks
Register an HTTPS endpoint under **Webhooks**. Events: ${WEBHOOK_EVENTS.map((e) => `\`${e}\``).join(', ')} (or \`*\`).
Each delivery is a \`POST\` with a JSON body \`{ "id", "type", "created_at", "data" }\` and these headers: \`X-Webhook-Event\`, \`X-Webhook-Event-Id\`, \`X-Webhook-Delivery-Id\`, \`X-Webhook-Timestamp\` (unix seconds) and \`X-Webhook-Signature\` (\`sha256=<hex>\`).
Verify the signature: \`HMAC_SHA256(secret, timestamp + "." + rawBody)\`, compare in constant time and reject timestamps older than 5 minutes.
Respond with any \`2xx\` within 8 seconds. Failures are retried with exponential backoff (1 min, 5 min, 30 min, 2 h, 12 h). Endpoints that keep failing are disabled automatically. Use \`event_id\` to deduplicate.

\`\`\`js
const crypto = require('crypto');
function verify(secret, headers, rawBody) {
  const ts = Number(headers['x-webhook-timestamp']);
  if (Math.abs(Date.now() / 1000 - ts) > 300) return false;
  const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(ts + '.' + rawBody).digest('hex');
  const a = Buffer.from(expected), b = Buffer.from(headers['x-webhook-signature'] || '');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
\`\`\`
`;

let cached: unknown;
export function buildDocument(): unknown {
  cached ??= new OpenApiGeneratorV31(registry.definitions).generateDocument({
    openapi: '3.1.0',
    info: { title: 'Study Planner API', version: APP_VERSION, description: DESCRIPTION },
    servers: [{ url: env.APP_URL }],
  });
  return cached;
}
