import { Router } from 'express';
import { z } from 'zod';
import { admin } from '../lib/supabase';
import { clearApiKeyCache, requireJwt } from '../middleware/auth';
import { ALL_SCOPES } from '../middleware/auth';
import { Errors, check, fromPg, must } from '../lib/errors';
import { generateApiKey } from '../lib/crypto';
import { doc } from '../openapi';

export const apiKeys = Router();
apiKeys.use(requireJwt);

const uuid = z.string().uuid();
const COLUMNS = 'id,name,prefix,scopes,expires_at,revoked_at,last_used_at,created_at';
const createBody = z.object({
  name: z.string().min(1).max(60),
  scopes: z.array(z.enum(ALL_SCOPES as [string, ...string[]])).min(1).max(ALL_SCOPES.length),
  expires_in_days: z.number().int().min(1).max(365).nullish(),
}).strict();

apiKeys.get('/', async (req, res) => {
  const { data, error } = await admin.from('api_keys').select(COLUMNS).eq('user_id', req.auth.userId).order('created_at', { ascending: false });
  if (error) throw fromPg(error);
  res.json({ data, meta: { available_scopes: ALL_SCOPES } });
});
doc({ method: 'get', path: '/api-keys', tag: 'API keys', summary: 'List API keys', jwtOnly: true });

apiKeys.post('/', async (req, res) => {
  const body = createBody.parse(req.body);
  const uid = req.auth.userId;
  const active = await admin.from('api_keys').select('id', { count: 'exact', head: true }).eq('user_id', uid).is('revoked_at', null);
  check(active);
  if ((active.count ?? 0) >= 10) throw Errors.conflict('You can have at most 10 active API keys. Revoke one first.');
  const { key, prefix, hash } = generateApiKey();
  const { data, error } = await admin.from('api_keys').insert({
    user_id: uid, name: body.name, prefix, key_hash: hash, scopes: [...new Set(body.scopes)],
    expires_at: body.expires_in_days ? new Date(Date.now() + body.expires_in_days * 86_400_000).toISOString() : null,
  }).select(COLUMNS).single();
  if (error) throw fromPg(error);
  res.status(201).json({ data: { ...data, key }, meta: { notice: 'Copy this key now. It cannot be shown again.' } });
});
doc({ method: 'post', path: '/api-keys', tag: 'API keys', summary: 'Create an API key', jwtOnly: true, body: createBody, status: 201,
  description: 'The full key is returned once, in `data.key`. Only a hash is stored.' });

apiKeys.delete('/:id', async (req, res) => {
  const id = uuid.parse(req.params.id);
  must(await admin.from('api_keys').update({ revoked_at: new Date().toISOString() }).eq('id', id).eq('user_id', req.auth.userId).is('revoked_at', null).select('id').maybeSingle());
  clearApiKeyCache();
  res.status(204).end();
});
doc({ method: 'delete', path: '/api-keys/:id', tag: 'API keys', summary: 'Revoke an API key', jwtOnly: true, status: 204 });

apiKeys.get('/:id/usage', async (req, res) => {
  const id = uuid.parse(req.params.id);
  must(await admin.from('api_keys').select('id').eq('id', id).eq('user_id', req.auth.userId).maybeSingle());
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const { data, error } = await admin.from('api_request_log').select('status,created_at,path,method').eq('key_id', id).gte('created_at', since).order('created_at', { ascending: false }).limit(1000);
  if (error) throw fromPg(error);
  const rows = data ?? [];
  const day = Date.now() - 86_400_000;
  res.json({ data: {
    requests_24h: rows.filter((r) => Date.parse(r.created_at) >= day).length,
    requests_7d: rows.length,
    errors_7d: rows.filter((r) => r.status >= 400).length,
    recent: rows.slice(0, 15),
  } });
});
doc({ method: 'get', path: '/api-keys/:id/usage', tag: 'API keys', summary: 'Request counts for a key', jwtOnly: true });
