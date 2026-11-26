import { describe, expect, it } from 'vitest';
import { addDays, localDate, zonedToUtcMs } from '../server/lib/time';
import { buildWindows, buildWorkItems, fallbackSchedule, validateAiItems } from '../server/lib/scheduler';

describe('time zones', () => {
  it('converts wall-clock time in a fixed-offset zone', () => {
    expect(zonedToUtcMs(2026, 11, 16, 9 * 60, 'Asia/Kolkata')).toBe(Date.UTC(2026, 10, 16, 3, 30));
  });

  it('handles daylight saving transitions', () => {
    expect(zonedToUtcMs(2026, 3, 9, 9 * 60, 'America/New_York')).toBe(Date.UTC(2026, 2, 9, 13, 0));
    expect(zonedToUtcMs(2026, 3, 1, 9 * 60, 'America/New_York')).toBe(Date.UTC(2026, 2, 1, 14, 0));
  });

  it('finds the local date and weekday', () => {
    expect(localDate(Date.UTC(2026, 10, 15, 20, 0), 'Asia/Kolkata')).toMatchObject({ y: 2026, m: 11, d: 16, weekday: 1 });
    expect(addDays(2026, 12, 31, 1)).toMatchObject({ y: 2027, m: 1, d: 1 });
  });
});

const NOW = Date.UTC(2026, 10, 15, 10, 0); // Sun 15 Nov 2026, 15:30 IST
const slots = [{ weekday: 1, start_minute: 540, end_minute: 660 }, { weekday: 0, start_minute: 1200, end_minute: 1320 }];

describe('buildWindows', () => {
  it('expands weekly slots into concrete UTC windows', () => {
    const w = buildWindows(slots, 'Asia/Kolkata', NOW, 3);
    expect(w).toEqual([
      { start: Date.UTC(2026, 10, 15, 14, 30), end: Date.UTC(2026, 10, 15, 16, 30) },
      { start: Date.UTC(2026, 10, 16, 3, 30), end: Date.UTC(2026, 10, 16, 5, 30) },
    ]);
  });

  it('drops the part of a window that is already in the past', () => {
    const w = buildWindows(slots, 'Asia/Kolkata', Date.UTC(2026, 10, 15, 15, 0), 1);
    expect(w[0]!.start).toBe(Date.UTC(2026, 10, 15, 15, 0));
  });
});

const courses = [{ id: 'co1', name: 'Algorithms', credits: 4 }, { id: 'co2', name: 'Databases', credits: 3 }];
const topics = [
  { id: 't1', course_id: 'co1', title: 'Graphs', status: 'learning', confidence: 1 },
  { id: 't2', course_id: 'co2', title: 'Normalisation', status: 'revising', confidence: 4 },
  { id: 't3', course_id: 'co2', title: 'Indexes', status: 'mastered', confidence: 5 },
];
const tasks = [
  { id: 'k1', course_id: 'co1', title: 'Assignment 2', kind: 'assignment', priority: 'high', due_at: '2026-11-16T05:00:00Z', estimated_minutes: 60, status: 'todo' },
  { id: 'k2', course_id: 'co2', title: 'Old task', kind: 'assignment', priority: 'low', due_at: '2026-11-01T05:00:00Z', estimated_minutes: 60, status: 'todo' },
  { id: 'k3', course_id: 'co2', title: 'Finished', kind: 'assignment', priority: 'low', due_at: null, estimated_minutes: 60, status: 'done' },
];

describe('work items and fallback schedule', () => {
  const items = buildWorkItems({ courses, topics, tasks, nowMs: NOW });

  it('excludes mastered topics, completed tasks and overdue tasks', () => {
    const keys = items.map((i) => i.key).sort();
    expect(keys).toEqual(['task:k1', 'topic:t1', 'topic:t2']);
  });

  it('produces non-overlapping sessions inside the windows and before deadlines', () => {
    const windows = buildWindows(slots, 'Asia/Kolkata', NOW, 3);
    const plan = fallbackSchedule(windows, items);
    expect(plan.length).toBeGreaterThan(0);
    for (const p of plan) {
      expect(windows.some((w) => p.start_ms >= w.start && p.end_ms <= w.end)).toBe(true);
      if (p.task_id === 'k1') expect(p.end_ms).toBeLessThanOrEqual(Date.parse('2026-11-16T05:00:00Z'));
    }
    const sorted = [...plan].sort((a, b) => a.start_ms - b.start_ms);
    sorted.forEach((p, i) => { if (i) expect(p.start_ms).toBeGreaterThanOrEqual(sorted[i - 1]!.end_ms); });
    expect(plan[0]!.task_id).toBe('k1'); // urgent high-priority work goes first
  });

  it('returns nothing without windows', () => {
    expect(fallbackSchedule([], items)).toEqual([]);
  });
});

describe('validateAiItems', () => {
  const windows = [{ start: Date.parse('2026-11-16T03:30:00Z'), end: Date.parse('2026-11-16T05:30:00Z') }];
  const known = { courses: new Set(['co1']), topics: new Set(['t1']), tasks: new Set(['k1']), dueByTask: new Map([['k1', Date.parse('2026-11-16T04:30:00Z')]]) };
  const item = (start: string, mins: number, extra = {}) => ({ title: 'x', start, duration_minutes: mins, reason: '', ...extra });

  it('keeps valid items and drops out-of-window, overlapping, past-due and malformed ones', () => {
    const { valid, dropped } = validateAiItems([
      item('2026-11-16T03:30:00Z', 60, { course_id: 'co1' }),
      item('2026-11-16T04:00:00Z', 30), // overlaps the first
      item('2026-11-16T06:00:00Z', 30), // outside windows
      item('2026-11-16T04:30:00Z', 30, { task_id: 'k1' }), // would finish after the due time
      item('not a date', 30),
    ], windows, known);
    expect(valid).toHaveLength(1);
    expect(dropped).toBe(4);
  });

  it('nulls out ids that do not exist', () => {
    const { valid } = validateAiItems([item('2026-11-16T03:30:00Z', 30, { course_id: 'nope', topic_id: 't1' })], windows, known);
    expect(valid[0]).toMatchObject({ course_id: null, topic_id: 't1' });
  });
});
