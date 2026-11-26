import { describe, expect, it } from 'vitest';
import { assertSafeWebhookUrl, isPrivateIp } from '../server/lib/ssrf';

describe('isPrivateIp', () => {
  it.each(['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0',
    '::1', '::', 'fc00::1', 'fd12:3456::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:7f00:1', 'ff02::1'])('blocks %s', (ip) => {
    expect(isPrivateIp(ip)).toBe(true);
  });

  it.each(['8.8.8.8', '1.1.1.1', '172.32.0.1', '203.0.114.5', '2606:4700:4700::1111'])('allows %s', (ip) => {
    expect(isPrivateIp(ip)).toBe(false);
  });
});

describe('assertSafeWebhookUrl', () => {
  it('accepts public https URLs', async () => {
    await expect(assertSafeWebhookUrl('https://8.8.8.8/hook')).resolves.toBeInstanceOf(URL);
  });

  it.each([
    'not a url', 'ftp://example.com/x', 'http://example.com/x', 'https://127.0.0.1/x', 'https://192.168.0.10/x',
    'https://[::1]/x', 'https://169.254.169.254/latest/meta-data', 'https://user:pass@8.8.8.8/x', 'https://printer.local/x',
  ])('rejects %s', async (url) => {
    await expect(assertSafeWebhookUrl(url)).rejects.toMatchObject({ status: 422 });
  });

  it('allows plain http to localhost outside production', async () => {
    await expect(assertSafeWebhookUrl('http://localhost:4000/hook')).resolves.toBeInstanceOf(URL);
  });
});
