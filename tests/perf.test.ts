import { describe, expect, it } from 'vitest';
import { MaxHeap, topK } from '../server/lib/heap';
import { TtlLru } from '../server/lib/cache';
import { groupBy } from '../server/lib/collections';
import { isValidTimeZone, localDate, tzOffsetMs, zonedToUtcMs } from '../server/lib/time';

describe('MaxHeap and topK', () => {
  it('pops in priority order', () => {
    const h = new MaxHeap<number>((a, b) => a > b);
    [5, 1, 9, 3, 9, 7, 2].forEach((n) => h.push(n));
    const out: number[] = [];
    while (h.size) out.push(h.pop()!);
    expect(out).toEqual([9, 9, 7, 5, 3, 2, 1]);
    expect(h.pop()).toBeUndefined();
  });

  it('topK matches sort-and-slice', () => {
    const rng = mulberry32(7);
    for (let n = 0; n < 40; n++) {
      const arr = Array.from({ length: Math.floor(rng() * 60) }, () => Math.floor(rng() * 1000));
      for (const k of [0, 1, 6, 100]) {
        expect(topK(arr, k, (a, b) => a < b)).toEqual([...arr].sort((a, b) => a - b).slice(0, k));
      }
    }
  });
});

describe('TtlLru', () => {
  it('expires entries', () => {
    const c = new TtlLru<number>(10, 1000);
    c.set('a', 1, 1000, 0);
    expect(c.get('a', 999)).toBe(1);
    expect(c.get('a', 1000)).toBeUndefined();
    expect(c.size).toBe(0);
  });

  it('evicts the least recently used entry when full', () => {
    const c = new TtlLru<number>(2, 1000);
    c.set('a', 1); c.set('b', 2);
    c.get('a'); // a is now the most recently used
    c.set('c', 3);
    expect(c.get('b')).toBeUndefined();
    expect(c.get('a')).toBe(1);
    expect(c.get('c')).toBe(3);
  });

  it('never stores with a non-positive ttl', () => {
    const c = new TtlLru<number>(2, 1000);
    c.set('a', 1, 0);
    expect(c.get('a')).toBeUndefined();
  });
});

describe('groupBy', () => {
  it('groups in one pass and keeps order', () => {
    const m = groupBy([{ k: 'a', v: 1 }, { k: 'b', v: 2 }, { k: 'a', v: 3 }], (x) => x.k);
    expect(m.get('a')!.map((x) => x.v)).toEqual([1, 3]);
    expect(m.get('b')!.map((x) => x.v)).toEqual([2]);
  });
});

function mulberry32(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('memoised time zone helpers', () => {
  it('give the same answers on repeated calls', () => {
    for (let i = 0; i < 3; i++) {
      expect(zonedToUtcMs(2026, 11, 16, 540, 'Asia/Kolkata')).toBe(Date.UTC(2026, 10, 16, 3, 30));
      expect(tzOffsetMs(Date.UTC(2026, 6, 1), 'America/New_York')).toBe(-4 * 3600_000);
      expect(localDate(Date.UTC(2026, 10, 15, 20, 0), 'Asia/Kolkata')).toMatchObject({ d: 16, weekday: 1 });
    }
    expect(isValidTimeZone('Asia/Kolkata')).toBe(true);
    expect(isValidTimeZone('Mars/Olympus')).toBe(false);
  });
});
