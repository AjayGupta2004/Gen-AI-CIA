import type { Request, RequestHandler } from 'express';
import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';
import { env } from '../config';
import { Errors } from './errors';
import { logger } from './logger';

const redis = env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN
  ? new Redis({ url: env.UPSTASH_REDIS_REST_URL, token: env.UPSTASH_REDIS_REST_TOKEN })
  : null;

if (!redis && env.NODE_ENV === 'production') {
  logger.warn('UPSTASH_REDIS_REST_URL not set: rate limiting is per-instance only');
}

const upstash = new Map<string, Ratelimit>();
const memory = new Map<string, number[]>();

interface Outcome { success: boolean; limit: number; remaining: number; resetMs: number }

async function hit(name: string, limit: number, windowSec: number, key: string): Promise<Outcome> {
  if (redis) {
    const id = `${name}:${limit}:${windowSec}`;
    let rl = upstash.get(id);
    if (!rl) {
      rl = new Ratelimit({ redis, limiter: Ratelimit.slidingWindow(limit, `${windowSec} s`), prefix: `rl:${name}`, analytics: false });
      upstash.set(id, rl);
    }
    const r = await rl.limit(key);
    return { success: r.success, limit: r.limit, remaining: r.remaining, resetMs: r.reset };
  }
  const now = Date.now();
  const k = `${name}:${key}`;
  const recent = (memory.get(k) ?? []).filter((t) => now - t < windowSec * 1000);
  const success = recent.length < limit;
  if (success) recent.push(now);
  memory.set(k, recent);
  if (memory.size > 5000) for (const [mk, v] of memory) if (v.length === 0 || now - v[v.length - 1]! > windowSec * 1000) memory.delete(mk);
  return { success, limit, remaining: Math.max(0, limit - recent.length), resetMs: (recent[0] ?? now) + windowSec * 1000 };
}

export const byIp = (req: Request) => `ip:${req.ip ?? 'unknown'}`;
export const byPrincipal = (req: Request) => (req.auth?.keyId ? `key:${req.auth.keyId}` : `user:${req.auth?.userId ?? req.ip}`);

export function rateLimit(name: string, limit: number, windowSec: number, keyFn: (req: Request) => string = byIp): RequestHandler {
  return async (req, res, next) => {
    let out: Outcome;
    try {
      out = await hit(name, limit, windowSec, keyFn(req));
    } catch (err) {
      logger.error({ err }, 'rate limiter unavailable, failing open');
      return next();
    }
    res.setHeader('RateLimit-Limit', String(out.limit));
    res.setHeader('RateLimit-Remaining', String(out.remaining));
    res.setHeader('RateLimit-Reset', String(Math.max(0, Math.ceil((out.resetMs - Date.now()) / 1000))));
    if (!out.success) return next(Errors.tooMany(Math.ceil((out.resetMs - Date.now()) / 1000)));
    next();
  };
}
