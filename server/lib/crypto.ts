import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { env } from '../config';

const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** Unbiased random alphanumeric string (rejection sampling). */
export function randomString(len: number): string {
  let out = '';
  while (out.length < len) {
    for (const b of randomBytes(len * 2)) {
      if (b < 248 && out.length < len) out += ALPHABET[b % 62];
    }
  }
  return out;
}

export const KEY_PATTERN = /^sp_live_([A-Za-z0-9]{8})_([A-Za-z0-9]{32})$/;

export function hashApiKey(key: string): string {
  return createHmac('sha256', env.API_KEY_PEPPER).update(key).digest('hex');
}

export function generateApiKey() {
  const prefix = randomString(8);
  const key = `sp_live_${prefix}_${randomString(32)}`;
  return { key, prefix, hash: hashApiKey(key) };
}

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

// ---- AES-256-GCM for secrets stored at rest (OAuth refresh tokens, webhook secrets) ----
const encKey = () => Buffer.from(env.TOKEN_ENCRYPTION_KEY, 'base64');

export function encrypt(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encKey(), iv);
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), ct.toString('base64url')].join('.');
}

export function decrypt(token: string): string {
  const [v, iv, tag, ct] = token.split('.');
  if (v !== 'v1' || !iv || !tag || !ct) throw new Error('Unsupported ciphertext format');
  const decipher = createDecipheriv('aes-256-gcm', encKey(), Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(ct, 'base64url')), decipher.final()]).toString('utf8');
}

// ---- Webhook signatures: HMAC-SHA256 over `${timestamp}.${body}` ----
export const generateWebhookSecret = () => `whsec_${randomBytes(24).toString('base64url')}`;

export function signWebhook(secret: string, timestamp: number, body: string): string {
  return 'sha256=' + createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
}

export function verifyWebhookSignature(
  secret: string,
  timestamp: number,
  body: string,
  signature: string,
  toleranceSec = 300,
  nowMs = Date.now(),
): boolean {
  if (Math.abs(nowMs / 1000 - timestamp) > toleranceSec) return false;
  return safeEqual(signWebhook(secret, timestamp, body), signature);
}

// ---- Signed OAuth state (binds the Google callback to the user who started it) ----
export function signState(userId: string, nowMs = Date.now()): string {
  const payload = Buffer.from(`${userId}.${nowMs}`).toString('base64url');
  const sig = createHmac('sha256', env.API_KEY_PEPPER).update(`oauth-state|${payload}`).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyState(state: string, maxAgeMs = 10 * 60_000, nowMs = Date.now()): string | null {
  const [payload, sig] = state.split('.');
  if (!payload || !sig) return null;
  const expected = createHmac('sha256', env.API_KEY_PEPPER).update(`oauth-state|${payload}`).digest('base64url');
  if (!safeEqual(sig, expected)) return null;
  const [userId, ts] = Buffer.from(payload, 'base64url').toString().split('.');
  if (!userId || !ts || nowMs - Number(ts) > maxAgeMs) return null;
  return userId;
}
