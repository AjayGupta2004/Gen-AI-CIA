/** Groups items by key in one pass (O(n)), replacing repeated filter() scans that cost O(groups x n). */
export function groupBy<T, K>(items: readonly T[], key: (t: T) => K): Map<K, T[]> {
  const m = new Map<K, T[]>();
  for (const it of items) {
    const k = key(it);
    const bucket = m.get(k);
    if (bucket) bucket.push(it); else m.set(k, [it]);
  }
  return m;
}
