import { describe, expect, it } from 'vitest';
import { placeCard } from '../src/lib/tourLayout';

const vp = { w: 1280, h: 800 };
const card = { w: 360, h: 220 };

describe('placeCard', () => {
  it('centres the card when there is no target', () => {
    const p = placeCard(null, card, vp);
    expect(p.placement).toBe('center');
    expect(p.left).toBe((vp.w - card.w) / 2);
  });

  it('places the card below a target near the top', () => {
    const p = placeCard({ top: 100, left: 500, width: 200, height: 40 }, card, vp);
    expect(p.placement).toBe('below');
    expect(p.top).toBe(100 + 40 + 14);
  });

  it('places the card above a target near the bottom', () => {
    expect(placeCard({ top: 700, left: 500, width: 200, height: 40 }, card, vp).placement).toBe('above');
  });

  it('prefers the right side for tall targets such as the sidebar', () => {
    const p = placeCard({ top: 0, left: 0, width: 260, height: 800 }, card, vp, { prefer: 'right' });
    expect(p.placement).toBe('right');
    expect(p.left).toBe(260 + 14);
  });

  it('falls back to the side when a tall target leaves no room above or below', () => {
    expect(placeCard({ top: 10, left: 20, width: 240, height: 780 }, card, vp).placement).toBe('right');
  });

  it('always keeps the card inside the viewport', () => {
    for (const left of [0, 300, 1100, 1270]) {
      for (const top of [0, 300, 780]) {
        const p = placeCard({ top, left, width: 120, height: 36 }, card, vp);
        expect(p.left).toBeGreaterThanOrEqual(12);
        expect(p.left + card.w).toBeLessThanOrEqual(vp.w - 12);
        expect(p.top).toBeGreaterThanOrEqual(12);
        expect(p.top + card.h).toBeLessThanOrEqual(vp.h - 12);
      }
    }
  });
});
