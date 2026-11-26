import { lookup } from 'node:dns/promises';
import net from 'node:net';
import { isProd } from '../config';
import { Errors } from './errors';

function v4ToInt(ip: string): number {
  return ip.split('.').reduce((acc, o) => acc * 256 + Number(o), 0);
}

const V4_BLOCKS: Array<[string, number]> = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
];

function isPrivateV4(ip: string): boolean {
  const n = v4ToInt(ip);
  return V4_BLOCKS.some(([base, bits]) => {
    const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
    return ((n & mask) >>> 0) === ((v4ToInt(base) & mask) >>> 0);
  });
}

function expandV6(ip: string): number[] | null {
  let s = ip.toLowerCase().split('%')[0]!;
  const dotted = s.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) {
    const n = v4ToInt(dotted[1]!);
    s = s.replace(dotted[1]!, `${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`);
  }
  const [head, tail] = s.split('::');
  const h = head ? head.split(':') : [];
  const t = tail !== undefined && tail ? tail.split(':') : [];
  const fill = s.includes('::') ? 8 - h.length - t.length : 0;
  const groups = [...h, ...Array(Math.max(fill, 0)).fill('0'), ...t].map((g) => parseInt(g || '0', 16));
  return groups.length === 8 && groups.every((g) => Number.isFinite(g)) ? groups : null;
}

export function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) return isPrivateV4(ip);
  if (net.isIPv6(ip)) {
    const g = expandV6(ip);
    if (!g) return true;
    if (g.slice(0, 7).every((x) => x === 0) && (g[7] === 0 || g[7] === 1)) return true; // :: and ::1
    if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) {
      return isPrivateV4(`${g[6]! >> 8}.${g[6]! & 255}.${g[7]! >> 8}.${g[7]! & 255}`); // IPv4-mapped
    }
    if ((g[0]! & 0xfe00) === 0xfc00) return true; // fc00::/7
    if ((g[0]! & 0xffc0) === 0xfe80) return true; // fe80::/10
    if ((g[0]! & 0xff00) === 0xff00) return true; // multicast
    if (g[0] === 0x2001 && g[1] === 0x0db8) return true; // documentation
    return false;
  }
  return true;
}

/** Validates a webhook target: https only, no credentials, no private/internal addresses. */
export async function assertSafeWebhookUrl(raw: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw Errors.unprocessable('Webhook URL is not a valid URL', undefined, 'invalid_webhook_url');
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const devLocal = !isProd && url.protocol === 'http:' && (host === 'localhost' || host === '127.0.0.1');
  if (devLocal) return url;
  if (url.protocol !== 'https:') {
    throw Errors.unprocessable('Webhook URL must use https', undefined, 'invalid_webhook_url');
  }
  if (url.username || url.password) {
    throw Errors.unprocessable('Webhook URL must not contain credentials', undefined, 'invalid_webhook_url');
  }
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    throw Errors.unprocessable('Webhook URL must point to a public host', undefined, 'invalid_webhook_url');
  }
  const addrs = net.isIP(host) ? [{ address: host }] : await lookup(host, { all: true }).catch(() => []);
  if (addrs.length === 0) {
    throw Errors.unprocessable('Webhook host could not be resolved', undefined, 'invalid_webhook_url');
  }
  if (addrs.some((a) => isPrivateIp(a.address))) {
    throw Errors.unprocessable('Webhook URL resolves to a private or internal address', undefined, 'invalid_webhook_url');
  }
  return url;
}
