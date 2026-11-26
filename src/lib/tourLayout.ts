/** Pure placement maths for the guided-tour popover (kept free of DOM types so it can be unit tested). */
export interface Box { top: number; left: number; width: number; height: number }
export interface Size { w: number; h: number }
export type Placement = 'below' | 'above' | 'right' | 'left' | 'overlay' | 'center';

export function placeCard(
  target: Box | null,
  card: Size,
  vp: Size,
  opts: { prefer?: 'right' | 'below'; gap?: number; margin?: number } = {},
): { top: number; left: number; placement: Placement } {
  const gap = opts.gap ?? 14;
  const m = opts.margin ?? 12;
  const clampX = (x: number) => Math.max(m, Math.min(x, vp.w - card.w - m));
  const clampY = (y: number) => Math.max(m, Math.min(y, vp.h - card.h - m));

  if (!target) return { top: clampY((vp.h - card.h) / 2), left: clampX((vp.w - card.w) / 2), placement: 'center' };

  const cx = target.left + target.width / 2 - card.w / 2;
  const cy = target.top + target.height / 2 - card.h / 2;
  const below = target.top + target.height + gap;
  const above = target.top - gap - card.h;
  const right = target.left + target.width + gap;
  const left = target.left - gap - card.w;

  const tries: Array<() => { top: number; left: number; placement: Placement } | null> = [
    () => (below + card.h <= vp.h - m ? { top: below, left: clampX(cx), placement: 'below' } : null),
    () => (above >= m ? { top: above, left: clampX(cx), placement: 'above' } : null),
    () => (right + card.w <= vp.w - m ? { top: clampY(cy), left: right, placement: 'right' } : null),
    () => (left >= m ? { top: clampY(cy), left, placement: 'left' } : null),
  ];
  if (opts.prefer === 'right') tries.unshift(tries.splice(2, 1)[0]!);

  for (const t of tries) {
    const r = t();
    if (r) return r;
  }
  return { top: clampY(vp.h - card.h - m), left: clampX(cx), placement: 'overlay' };
}
