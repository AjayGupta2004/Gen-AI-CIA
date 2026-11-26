import { describe, expect, it } from 'vitest';
import {
  KEY_PATTERN, decrypt, encrypt, generateApiKey, hashApiKey, signState, signWebhook, verifyState, verifyWebhookSignature,
} from '../server/lib/crypto';

describe('API keys', () => {
  it('generates well-formed, unique keys and a stable hash', () => {
    const a = generateApiKey();
    const b = generateApiKey();
    expect(a.key).toMatch(KEY_PATTERN);
    expect(a.key).not.toBe(b.key);
    expect(a.hash).toBe(hashApiKey(a.key));
    expect(a.hash).not.toContain(a.key);
    expect(a.key.split('_')[2]).toBe(a.prefix);
  });
});

describe('encryption at rest', () => {
  it('round-trips and uses a fresh IV each time', () => {
    const c1 = encrypt('refresh-token');
    expect(decrypt(c1)).toBe('refresh-token');
    expect(encrypt('refresh-token')).not.toBe(c1);
  });

  it('rejects tampered ciphertext', () => {
    const parts = encrypt('secret').split('.');
    parts[3] = Buffer.from('tampered').toString('base64url');
    expect(() => decrypt(parts.join('.'))).toThrow();
  });
});

describe('webhook signatures', () => {
  const secret = 'whsec_test';
  const body = JSON.stringify({ id: '1', type: 'task.created' });
  const ts = 1_800_000_000;
  const now = ts * 1000;

  it('verifies a valid signature', () => {
    expect(verifyWebhookSignature(secret, ts, body, signWebhook(secret, ts, body), 300, now)).toBe(true);
  });

  it('rejects tampered bodies, wrong secrets and stale timestamps', () => {
    const sig = signWebhook(secret, ts, body);
    expect(verifyWebhookSignature(secret, ts, body + ' ', sig, 300, now)).toBe(false);
    expect(verifyWebhookSignature('other', ts, body, sig, 300, now)).toBe(false);
    expect(verifyWebhookSignature(secret, ts, body, sig, 300, now + 301_000)).toBe(false);
  });
});

describe('OAuth state', () => {
  it('binds to the user and expires', () => {
    const t = Date.now();
    const state = signState('user-1', t);
    expect(verifyState(state, 600_000, t + 1000)).toBe('user-1');
    expect(verifyState(state, 600_000, t + 700_000)).toBeNull();
    expect(verifyState(state.replace(/.$/, 'x'), 600_000, t)).toBeNull();
    expect(verifyState('garbage')).toBeNull();
  });
});
