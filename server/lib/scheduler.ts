import { addDays, localDate, zonedToUtcMs } from './time';

export interface Slot { weekday: number; start_minute: number; end_minute: number }
export interface Window { start: number; end: number } // epoch ms

export interface PlannedItem {
  title: string;
  course_id: string | null;
  topic_id: string | null;
  task_id: string | null;
  start_ms: number;
  end_ms: number;
  reason: string;
}

const MIN = 60_000;

/** Expand weekly availability into concrete UTC windows for the next `days` days, starting at `fromMs`. */
export function buildWindows(slots: Slot[], tz: string, fromMs: number, days: number): Window[] {
  const today = localDate(fromMs, tz);
  const out: Window[] = [];
  const earliest = Math.ceil(fromMs / (5 * MIN)) * 5 * MIN;
  for (let i = 0; i < days; i++) {
    const day = addDays(today.y, today.m, today.d, i);
    for (const s of slots.filter((x) => x.weekday === day.weekday)) {
      const start = Math.max(zonedToUtcMs(day.y, day.m, day.d, s.start_minute, tz), earliest);
      const end = zonedToUtcMs(day.y, day.m, day.d, s.end_minute, tz);
      if (end - start >= 15 * MIN) out.push({ start, end });
    }
  }
  out.sort((a, b) => a.start - b.start);
  // Merge overlapping or touching windows so the same free time is never counted or booked twice.
  const merged: Window[] = [];
  for (const w of out) {
    const last = merged[merged.length - 1];
    if (last && w.start <= last.end) last.end = Math.max(last.end, w.end);
    else merged.push({ ...w });
  }
  return merged;
}
