/** Binary max-heap. `higher(a, b)` is true when a must come out before b. push and pop are O(log n), peek is O(1). */
export class MaxHeap<T> {
  private a: T[] = [];

  constructor(private higher: (a: T, b: T) => boolean) {}

  get size() { return this.a.length; }
  peek(): T | undefined { return this.a[0]; }

  push(v: T): void {
    const a = this.a;
    a.push(v);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!this.higher(a[i]!, a[p]!)) break;
      [a[i], a[p]] = [a[p]!, a[i]!];
      i = p;
    }
  }

  pop(): T | undefined {
    const a = this.a;
    if (a.length === 0) return undefined;
    const top = a[0]!;
    const last = a.pop()!;
    if (a.length > 0) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && this.higher(a[l]!, a[m]!)) m = l;
        if (r < a.length && this.higher(a[r]!, a[m]!)) m = r;
        if (m === i) break;
        [a[i], a[m]] = [a[m]!, a[i]!];
        i = m;
      }
    }
    return top;
  }
}

/** The k highest-priority items in order, in O(n log k) using a bounded heap instead of sorting everything. */
export function topK<T>(items: Iterable<T>, k: number, before: (a: T, b: T) => boolean): T[] {
  if (k <= 0) return [];
  // The heap keeps the WORST of the current best k at the top, so it can be evicted in O(log k).
  const worst = new MaxHeap<T>((a, b) => before(b, a));
  for (const it of items) {
    if (worst.size < k) worst.push(it);
    else if (before(it, worst.peek()!)) { worst.pop(); worst.push(it); }
  }
  const out: T[] = [];
  while (worst.size) out.push(worst.pop()!);
  return out.reverse();
}
