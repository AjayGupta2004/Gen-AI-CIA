import type { Request, RequestHandler } from 'express';
import { admin, userClient } from '../lib/supabase';
import { Errors, fromPg } from '../lib/errors';
import { KEY_PATTERN, hashApiKey, safeEqual, sha256 } from '../lib/crypto';
import { TtlLru } from '../lib/cache';
import { background } from '../lib/background';

const GROUPS = ['courses', 'grades', 'tasks', 'sessions', 'planner', 'notes', 'analytics', 'webhooks'] as const;
export const ALL_SCOPES: string[] = [...GROUPS.flatMap((g) => [`${g}:read`, `${g}:write`]), 'ai:generate'];

// Verifying a session or API key costs a network round trip to Supabase, so verified results are kept for a short time.
// Trade-off: a revoked key or signed-out session can still work for up to the TTL (10 s for API keys, 60 s for sessions).
interface Ident { userId: string; email?: string }
interface KeyInfo { id: string; user_id: string; scopes: string[]; expires_at: string | null }
const sessionCache = new TtlLru<Ident>(2000, 60_000);
const keyCache = new TtlLru<KeyInfo>(1000, 10_000);
const recentlyTouched = new TtlLru<true>(2000, 60_000);
export const clearApiKeyCache = () => keyCache.clear();

/** Checks the session token's signature locally (cached public keys) where possible; falls back to asking Supabase. */
async function verifySession(token: string): Promise<{ id: string; email?: string; exp?: number } | null> {
  try {
    const { data, error } = await admin.auth.getClaims(token);
    const claims = data?.claims;
    if (!error && claims?.sub) return { id: claims.sub, email: typeof claims.email === 'string' ? claims.email : undefined, exp: claims.exp };
  } catch { /* fall through to the server check */ }
  const { data, error } = await admin.auth.getUser(token);
  return error || !data.user ? null : { id: data.user.id, email: data.user.email ?? undefined };
}

export const authenticate: RequestHandler = async (req, res, next) => {
  const t0 = performance.now();
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) throw Errors.unauthorized('Missing "Authorization: Bearer <token>" header');
  const token = header.slice(7).trim();
  const cacheKey = sha256(token);

  if (token.startsWith('sp_live_')) {
    const match = KEY_PATTERN.exec(token);
    if (!match) throw Errors.unauthorized('Invalid API key', 'invalid_api_key');
    let key = keyCache.get(cacheKey);
    if (!key) {
      const { data, error } = await admin
        .from('api_keys').select('id,user_id,key_hash,scopes,expires_at')
        .eq('prefix', match[1]!).is('revoked_at', null).maybeSingle();
      if (error) throw fromPg(error);
      if (!data || !safeEqual(data.key_hash, hashApiKey(token))) throw Errors.unauthorized('Invalid API key', 'invalid_api_key');
      key = { id: data.id, user_id: data.user_id, scopes: data.scopes, expires_at: data.expires_at };
      keyCache.set(cacheKey, key);
    }
    if (key.expires_at && Date.parse(key.expires_at) < Date.now()) throw Errors.unauthorized('API key has expired', 'api_key_expired');

    req.auth = { userId: key.user_id, via: 'api_key', scopes: key.scopes, keyId: key.id };
    req.db = admin; // service role: handlers always filter by req.auth.userId
    if (!recentlyTouched.get(key.id)) {
      recentlyTouched.set(key.id, true);
      background(admin.from('api_keys').update({ last_used_at: new Date().toISOString() }).eq('id', key.id));
    }
    const started = Date.now();
    res.on('finish', () =>
      background(
        admin.from('api_request_log').insert({
          key_id: key.id, user_id: key.user_id, method: req.method,
          path: (req.baseUrl + req.path).slice(0, 200), status: res.statusCode, duration_ms: Date.now() - started,
        }),
      ),
    );
  } else {
    let ident = sessionCache.get(cacheKey);
    if (!ident) {
      const v = await verifySession(token);
      if (!v) throw Errors.unauthorized('Invalid or expired session', 'invalid_token');
      ident = { userId: v.id, email: v.email };
      sessionCache.set(cacheKey, ident, v.exp ? Math.min(60_000, v.exp * 1000 - Date.now()) : 60_000);
    }
    req.auth = { userId: ident.userId, via: 'jwt', scopes: '*', email: ident.email };
    req.db = userClient(token); // RLS applies on top of the explicit user_id filters
  }
  res.locals.authMs = performance.now() - t0;
  next();
};

export function hasScope(auth: Request['auth'], scope: string): boolean {
  return auth.scopes === '*' || auth.scopes.includes(scope);
}

export function assertScopes(req: Request, ...scopes: string[]): void {
  const missing = scopes.filter((s) => !hasScope(req.auth, s));
  if (missing.length) throw Errors.forbidden(`This API key is missing the required scope: ${missing.join(', ')}`, 'insufficient_scope');
}

export const requireScope = (scope: string): RequestHandler => (req, _res, next) => {
  assertScopes(req, scope);
  next();
};

/** Account-level actions (keys, calendar, deleting the account) are only available to the signed-in app. */
export const requireJwt: RequestHandler = (req, _res, next) => {
  if (req.auth.via !== 'jwt') {
    return next(Errors.forbidden('This action is only available from the signed-in app, not with an API key', 'jwt_required'));
  }
  next();
};
