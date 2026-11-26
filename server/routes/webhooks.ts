import { Router } from 'express';
import { z } from 'zod';
import { admin } from '../lib/supabase';
import { requireScope } from '../middleware/auth';
import { Errors, check, fromPg, must } from '../lib/errors';
import { encrypt, generateWebhookSecret } from '../lib/crypto';
import { assertSafeWebhookUrl } from '../lib/ssrf';
import { WEBHOOK_EVENTS, redeliver, sendTestEvent } from '../lib/webhooks';
import { doc } from '../openapi';

export const webhooks = Router();
const uuid = z.string().uuid();
const COLUMNS = 'id,url,description,events,active,failure_count,created_at';
const SUBSCRIBABLE = WEBHOOK_EVENTS.filter((e) => e !== 'webhook.test');
const eventsSchema = z.array(z.enum([...SUBSCRIBABLE, '*'] as unknown as [string, ...string[]])).min(1);
const read = requireScope('webhooks:read');
const write = requireScope('webhooks:write');

webhooks.get('/events', read, (_req, res) => {
  res.json({ data: SUBSCRIBABLE.map((type) => ({ type })) });
});
doc({ method: 'get', path: '/webhooks/events', tag: 'Webhooks', summary: 'Event types you can subscribe to', scope: 'webhooks:read' });

webhooks.get('/', read, async (req, res) => {
  const { data, error } = await admin.from('webhook_endpoints').select(COLUMNS).eq('user_id', req.auth.userId).order('created_at', { ascending: false });
  if (error) throw fromPg(error);
  res.json({ data });
});
doc({ method: 'get', path: '/webhooks', tag: 'Webhooks', summary: 'List webhook endpoints', scope: 'webhooks:read' });

const createBody = z.object({ url: z.string().url().max(500), description: z.string().max(120).nullish(), events: eventsSchema }).strict();

webhooks.post('/', write, async (req, res) => {
  const body = createBody.parse(req.body);
  await assertSafeWebhookUrl(body.url);
  const count = await admin.from('webhook_endpoints').select('id', { count: 'exact', head: true }).eq('user_id', req.auth.userId);
  check(count);
  if ((count.count ?? 0) >= 10) throw Errors.conflict('You can have at most 10 webhook endpoints.');
  const secret = generateWebhookSecret();
  const { data, error } = await admin.from('webhook_endpoints')
    .insert({ user_id: req.auth.userId, url: body.url, description: body.description ?? null, events: [...new Set(body.events)], secret_enc: encrypt(secret) })
    .select(COLUMNS).single();
  if (error) throw fromPg(error);
  res.status(201).json({ data: { ...data, secret }, meta: { notice: 'Store the signing secret now. It cannot be shown again; rotate it if lost.' } });
});
doc({ method: 'post', path: '/webhooks', tag: 'Webhooks', summary: 'Register a webhook endpoint', scope: 'webhooks:write', body: createBody, status: 201,
  description: 'The URL must be https and public. The signing secret is returned once in `data.secret`.' });

const own = async (req: any) => must(await admin.from('webhook_endpoints').select(COLUMNS).eq('id', uuid.parse(req.params.id)).eq('user_id', req.auth.userId).maybeSingle());

webhooks.get('/:id', read, async (req, res) => res.json({ data: await own(req) }));
doc({ method: 'get', path: '/webhooks/:id', tag: 'Webhooks', summary: 'Get a webhook endpoint', scope: 'webhooks:read' });

const patchBody = z.object({ url: z.string().url().max(500), description: z.string().max(120).nullable(), events: eventsSchema, active: z.boolean() }).partial().strict();

webhooks.patch('/:id', write, async (req, res) => {
  const prev = await own(req);
  const patch = patchBody.parse(req.body) as Record<string, unknown>;
  if (Object.keys(patch).length === 0) throw Errors.unprocessable('Provide at least one field to update');
  if (typeof patch.url === 'string') await assertSafeWebhookUrl(patch.url);
  if (patch.events) patch.events = [...new Set(patch.events as string[])];
  if (patch.active === true && !prev.active) patch.failure_count = 0;
  const { data, error } = await admin.from('webhook_endpoints').update(patch).eq('id', prev.id).eq('user_id', req.auth.userId).select(COLUMNS).single();
  if (error) throw fromPg(error);
  res.json({ data });
});
doc({ method: 'patch', path: '/webhooks/:id', tag: 'Webhooks', summary: 'Update or re-enable a webhook endpoint', scope: 'webhooks:write', body: patchBody });

webhooks.delete('/:id', write, async (req, res) => {
  const prev = await own(req);
  check(await admin.from('webhook_endpoints').delete().eq('id', prev.id).eq('user_id', req.auth.userId));
  res.status(204).end();
});
doc({ method: 'delete', path: '/webhooks/:id', tag: 'Webhooks', summary: 'Delete a webhook endpoint', scope: 'webhooks:write', status: 204 });

webhooks.post('/:id/test', write, async (req, res) => {
  const ep = await own(req);
  res.json({ data: await sendTestEvent(req.auth.userId, ep.id) });
});
doc({ method: 'post', path: '/webhooks/:id/test', tag: 'Webhooks', summary: 'Send a test event now', scope: 'webhooks:write',
  description: 'Delivers a signed `webhook.test` event synchronously and returns the delivery result.' });

webhooks.post('/:id/rotate-secret', write, async (req, res) => {
  const ep = await own(req);
  const secret = generateWebhookSecret();
  check(await admin.from('webhook_endpoints').update({ secret_enc: encrypt(secret) }).eq('id', ep.id).eq('user_id', req.auth.userId));
  res.json({ data: { id: ep.id, secret }, meta: { notice: 'The previous secret stops working immediately.' } });
});
doc({ method: 'post', path: '/webhooks/:id/rotate-secret', tag: 'Webhooks', summary: 'Rotate the signing secret', scope: 'webhooks:write' });

webhooks.get('/:id/deliveries', read, async (req, res) => {
  const ep = await own(req);
  const limit = Math.min(Math.max(parseInt(String(req.query.limit ?? '30'), 10) || 30, 1), 100);
  let q = admin.from('webhook_deliveries').select('id,status,attempts,last_status_code,last_error,last_response_ms,next_attempt_at,delivered_at,created_at,webhook_events(id,type)')
    .eq('endpoint_id', ep.id).eq('user_id', req.auth.userId);
  if (typeof req.query.status === 'string' && ['pending', 'success', 'failed'].includes(req.query.status)) q = q.eq('status', req.query.status);
  const { data, error } = await q.order('created_at', { ascending: false }).limit(limit);
  if (error) throw fromPg(error);
  res.json({ data });
});
doc({ method: 'get', path: '/webhooks/:id/deliveries', tag: 'Webhooks', summary: 'Delivery log for an endpoint', scope: 'webhooks:read' });

webhooks.post('/deliveries/:id/redeliver', write, async (req, res) => {
  res.json({ data: await redeliver(req.auth.userId, uuid.parse(req.params.id)) });
});
doc({ method: 'post', path: '/webhooks/deliveries/:id/redeliver', tag: 'Webhooks', summary: 'Send a past event again', scope: 'webhooks:write' });
