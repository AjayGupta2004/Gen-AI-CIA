import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import { placeCard, type Box } from '../lib/tourLayout';
import type { TourStep } from '../lib/tourSteps';
import { Button } from './ui';

const PAD = 8;

const sameBox = (a: Box | null, b: Box | null) =>
  a === b || (!!a && !!b && Math.abs(a.top - b.top) < 1 && Math.abs(a.left - b.left) < 1 && Math.abs(a.width - b.width) < 1 && Math.abs(a.height - b.height) < 1);

function findTarget(names?: string[]): HTMLElement | null {
  for (const n of names ?? []) {
    const el = document.querySelector<HTMLElement>(`[data-tour="${n}"]`);
    if (!el) continue;
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) return el;
  }
  return null;
}

/** Scrolls only when the target is not comfortably on screen (the sidebar never scrolls). */
function ensureVisible(el: HTMLElement) {
  const r = el.getBoundingClientRect();
  const vh = window.innerHeight;
  const mobile = window.innerWidth < 640;
  if (r.top >= 72 && r.bottom <= vh - (mobile ? 280 : 120)) return;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const top = mobile ? 96 : Math.max(96, (vh - r.height) / 2 - 40);
  window.scrollTo({ top: window.scrollY + r.top - top, behavior: reduce ? 'auto' : 'smooth' });
}

/** Waits for the highlighted element (pages are lazy-loaded) and keeps its rectangle fresh. */
function useTarget(names: string[] | undefined, stepId: string) {
  const [box, setBox] = useState<Box | null>(null);
  const [searching, setSearching] = useState(Boolean(names));

  useEffect(() => {
    setBox(null);
    if (!names) { setSearching(false); return; }
    setSearching(true);
    let el: HTMLElement | null = null;
    let ticks = 0;
    const measure = () => {
      if (!el || !el.isConnected) { el = null; return; }
      const r = el.getBoundingClientRect();
      const next = { top: r.top, left: r.left, width: r.width, height: r.height };
      setBox((prev) => (sameBox(prev, next) ? prev : next));
    };
    const timer = setInterval(() => {
      ticks++;
      if (!el) {
        el = findTarget(names);
        if (el) { ensureVisible(el); setSearching(false); }
        else if (ticks > 20) setSearching(false); // give up: show the card centred
      }
      measure();
    }, 120);
    const onMove = () => measure();
    window.addEventListener('scroll', onMove, true);
    window.addEventListener('resize', onMove);
    return () => { clearInterval(timer); window.removeEventListener('scroll', onMove, true); window.removeEventListener('resize', onMove); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stepId]);

  return { box, searching };
}

interface Props { step: TourStep; index: number; total: number; onNext: () => void; onBack: () => void; onSkip: () => void }

export default function Tour({ step, index, total, onNext, onBack, onSkip }: Props) {
  const { box, searching } = useTarget(step.target, step.id);
  const cardRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 360, h: 230 });
  const [vp, setVp] = useState({ w: window.innerWidth, h: window.innerHeight });

  useLayoutEffect(() => {
    const r = cardRef.current?.getBoundingClientRect();
    if (r) setSize((s) => (s.w === r.width && s.h === r.height ? s : { w: r.width, h: r.height }));
  });
  useEffect(() => {
    const on = () => setVp({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  useEffect(() => { if (!searching) cardRef.current?.focus({ preventScroll: true }); }, [step.id, searching]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onSkip();
      else if (e.key === 'ArrowRight') onNext();
      else if (e.key === 'ArrowLeft' && index > 0) onBack();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onNext, onBack, onSkip, index]);

  const mobile = vp.w < 640;
  const spot = box ? { top: box.top - PAD, left: box.left - PAD, width: box.width + PAD * 2, height: box.height + PAD * 2 } : null;
  const pos = placeCard(spot, size, vp, { prefer: step.prefer });
  const first = index === 0;
  const last = index === total - 1;

  return (
    <div className="fixed inset-0 z-[70]" data-tour-overlay>
      {spot ? (
        <div aria-hidden className="pointer-events-none fixed rounded-2xl transition-[top,left,width,height] duration-300 ease-out"
          style={{ ...spot, boxShadow: '0 0 0 9999px rgba(31,29,69,.6), 0 0 0 3px var(--color-lemon)' }} />
      ) : (
        <div aria-hidden className="fixed inset-0 bg-ink/60" />
      )}

      {!searching && (
        <div ref={cardRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="tour-title" aria-describedby="tour-body"
          className={clsx('fixed rounded-2xl border border-line bg-white p-5 shadow-2xl outline-none', mobile ? 'inset-x-3 bottom-3' : 'w-[360px] max-w-[calc(100vw-24px)]')}
          style={mobile ? undefined : { top: pos.top, left: pos.left }}>
          <div className="mb-3 flex items-center gap-1.5" aria-hidden>
            {Array.from({ length: total }, (_, i) => <span key={i} className={clsx('h-1.5 flex-1 rounded-full', i <= index ? 'bg-ink' : 'bg-ink/15')} />)}
          </div>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">Step {index + 1} of {total}</p>
          <h2 id="tour-title" className="mt-1 text-xl font-bold">{step.title}</h2>
          <p id="tour-body" className="mt-2 text-sm leading-relaxed text-muted">{step.body}</p>
          <div className="mt-5 flex items-center justify-between gap-2">
            {last ? <span /> : <button onClick={onSkip} className="text-sm font-semibold text-muted hover:text-ink">{first ? 'Skip' : 'Skip tour'}</button>}
            <div className="flex gap-2">
              {!first && <Button variant="soft" size="sm" onClick={onBack}>Back</Button>}
              <Button size="sm" onClick={onNext}>{step.next ?? 'Next'}</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
