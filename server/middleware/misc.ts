import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';
import { admin } from '../lib/supabase';
import { Errors } from '../lib/errors';
import { sha256 } from '../lib/crypto';
import { logger } from '../lib/logger';
import { background } from '../lib/background';

export const requestId: RequestHandler = (req, res, next) => {
  const incoming = req.headers['x-request-id'];
  req.id = typeof incoming === 'string' && /^[\w-]{8,64}$/.test(incoming) ? incoming : randomUUID();
  res.setHeader('X-Request-Id', req.id);
  next();
};

/** Adds a Server-Timing header (visible in the browser's Network tab) so slow requests can be measured. */
export const serverTiming: RequestHandler = (_req, res, next) => {
  const start = performance.now();
  const writeHead = res.writeHead.bind(res) as (...a: unknown[]) => typeof res;
  (res as any).writeHead = (...args: unknown[]) => {
    if (!res.headersSent) {
      const auth = typeof res.locals.authMs === 'number' ? `auth;dur=${res.locals.authMs.toFixed(1)}, ` : '';
      res.setHeader('Server-Timing', `${auth}total;dur=${(performance.now() - start).toFixed(1)}`);
    }
    return writeHead(...args);
  };
  next();
};

export const requestLog: RequestHandler = (req, res, next) => {
  const started = Date.now();
  res.on('finish', () => {
    logger.info({ request_id: req.id, method: req.method, path: req.originalUrl.split('?')[0], status: res.statusCode, ms: Date.now() - started }, 'request');
  });
  next();
};

/** Safe retries for POST requests: replays the stored response when the same Idempotency-Key is reused. */
export const idempotency: RequestHandler = async (req, res, next) => {
  const key = req.header('Idempotency-Key');
  if (req.method !== 'POST' || !key) return next();
  if (!/^[\w.:-]{1,128}$/.test(key)) throw Errors.badRequest('Idempotency-Key must be 1-128 characters: letters, digits, . _ : -');

  const userId = req.auth.userId;
  const hash = sha256(`${req.originalUrl}|${JSON.stringify(req.body ?? {})}`);
  const { data: existing } = await admin.from('idempotency_keys').select('*').eq('user_id', userId).eq('key', key).maybeSingle();
  if (existing) {
    if (existing.request_hash !== hash) throw Errors.conflict('This Idempotency-Key was already used with a different request');
    if (existing.response_status) {
      res.setHeader('Idempotent-Replay', 'true');
      res.status(existing.response_status).json(existing.response_body);
      return;
    }
    throw Errors.conflict('A request with this Idempotency-Key is still being processed');
  }
  const ins = await admin.from('idempotency_keys').insert({ user_id: userId, key, request_hash: hash });
  if (ins.error) throw Errors.conflict('A request with this Idempotency-Key is still being processed');

  const json = res.json.bind(res);
  res.json = (body: unknown) => {
    const table = () => admin.from('idempotency_keys');
    const scope = { user_id: userId, key };
    background(
      res.statusCode < 500
        ? table().update({ response_status: res.statusCode, response_body: body as object }).match(scope)
        : table().delete().match(scope),
    );
    return json(body);
  };
  next();
};

