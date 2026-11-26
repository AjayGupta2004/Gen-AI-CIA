/**
 * Bounded cache with per-entry expiry and least-recently-used eviction.
 * A Map iterates in insertion order, so moving a key to the end on every read keeps the
 * least recently used key at the front: get, set and evict are all O(1).
 */
export class TtlLru<V> {
  private map = new Map<string, { v: V; exp: number }>();

  constructor(private max: number, private defaultTtlMs: number) {}

  get size() { return this.map.size; }

  get(key: string, now = Date.now()): V | undefined {
    const e = this.map.get(key);
    if (!e) return undefined;
    if (e.exp <= now) { this.map.delete(key); return undefined; }
    this.map.delete(key);
    this.map.set(key, e); // mark as most recently used
    return e.v;
  }

  set(key: string, v: V, ttlMs = this.defaultTtlMs, now = Date.now()): void {
    if (ttlMs <= 0) return;
    this.map.delete(key);
    this.map.set(key, { v, exp: now + ttlMs });
    if (this.map.size > this.max) this.map.delete(this.map.keys().next().value as string);
  }

  delete(key: string) { this.map.delete(key); }
  clear() { this.map.clear(); }
}
