import { addDays, localDate, zonedToUtcMs } from './time';
import { MaxHeap } from './heap';

export interface Slot { weekday: number; start_minute: number; end_minute: number }
export interface Window { start: number; end: number } // epoch ms

export interface WorkItem {
  key: string;
  title: string;
  course_id: string | null;
  topic_id: string | null;
  task_id: string | null;
  need_min: number;
  weight: number;
  reason: string;
  due_ms?: number;
}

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
      if (end - start >= 25 * MIN) out.push({ start, end });
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

interface CourseLite { id: string; name: string; credits: number }
interface TopicLite { id: string; course_id: string; title: string; status: string; confidence: number }
interface TaskLite {
  id: string; course_id: string | null; title: string; kind: string; priority: string;
  due_at: string | null; estimated_minutes: number | null; status: string;
}

const PRIORITY: Record<string, number> = { low: 1, medium: 2, high: 3 };

export function buildWorkItems(input: { courses: CourseLite[]; topics: TopicLite[]; tasks: TaskLite[]; nowMs: number }): WorkItem[] {
  const courseById = new Map(input.courses.map((c) => [c.id, c]));
  const items: WorkItem[] = [];

  for (const t of input.tasks) {
    if (t.status === 'done') continue;
    const dueMs = t.due_at ? Date.parse(t.due_at) : undefined;
    if (dueMs !== undefined && dueMs < input.nowMs) continue;
    const days = dueMs ? Math.max(0.25, (dueMs - input.nowMs) / 86_400_000) : 14;
    const isExam = t.kind === 'exam';
    items.push({
      key: `task:${t.id}`,
      title: isExam ? `Prepare: ${t.title}` : t.title,
      course_id: t.course_id,
      topic_id: null,
      task_id: t.id,
      need_min: t.estimated_minutes ?? (isExam ? 180 : 60),
      weight: (PRIORITY[t.priority] ?? 2) * (12 / (days + 1)) * (isExam ? 1.5 : 1),
      reason: dueMs ? `${isExam ? 'Exam' : 'Due'} in ${Math.ceil(days)} day${Math.ceil(days) === 1 ? '' : 's'}` : 'No deadline set',
      due_ms: dueMs,
    });
  }

  const topicItems: WorkItem[] = [];
  for (const t of input.topics) {
    if (t.status === 'mastered') continue;
    const course = courseById.get(t.course_id);
    const need = (6 - t.confidence) * 20;
    const statusFactor = t.status === 'not_started' ? 1.2 : t.status === 'revising' ? 0.8 : 1;
    topicItems.push({
      key: `topic:${t.id}`,
      title: `Study: ${t.title}`,
      course_id: t.course_id,
      topic_id: t.id,
      task_id: null,
      need_min: need,
      weight: (6 - t.confidence) * ((course?.credits ?? 3) / 3) * statusFactor,
      reason: `Confidence ${t.confidence}/5${course ? ` in ${course.name}` : ''}`,
    });
  }
  topicItems.sort((a, b) => b.weight - a.weight);
  return [...items, ...topicItems.slice(0, 30)];
}

/**
 * Deterministic greedy scheduler used as fallback. The next item to schedule is the one with the highest
 * priority score, kept in a max-heap: each pick costs O(log n) instead of rescanning every item (O(n)).
 * Ties go to the earlier item, exactly like a linear scan would.
 */
export function fallbackSchedule(windows: Window[], items: WorkItem[], opts: { blockMin?: number; breakMin?: number } = {}): PlannedItem[] {
  const block = (opts.blockMin ?? 50) * MIN;
  const gap = (opts.breakMin ?? 10) * MIN;
  interface Entry { item: WorkItem; idx: number; remaining: number; used: number; score: number }
  const heap = new MaxHeap<Entry>((a, b) => (a.score !== b.score ? a.score > b.score : a.idx < b.idx));
  items.forEach((item, idx) => {
    if (item.need_min > 0) heap.push({ item, idx, remaining: item.need_min, used: 0, score: item.weight });
  });
  const out: PlannedItem[] = [];

  for (const w of windows) {
    let cursor = w.start;
    while (w.end - cursor >= 25 * MIN) {
      const room = Math.min(block, w.end - cursor);
      let best: Entry | undefined;
      while (heap.size) {
        const top = heap.pop()!;
        // Time only moves forward, so an item that can no longer finish before its deadline never can again.
        if (top.item.due_ms !== undefined && cursor + 25 * MIN > top.item.due_ms) continue;
        best = top;
        break;
      }
      if (!best) break;
      let dur = Math.min(room, Math.max(25 * MIN, best.remaining * MIN));
      if (best.item.due_ms !== undefined) dur = Math.min(dur, best.item.due_ms - cursor);
      if (dur < 15 * MIN) continue; // too little time before the deadline: drop this item
      out.push({
        title: best.item.title, course_id: best.item.course_id, topic_id: best.item.topic_id, task_id: best.item.task_id,
        start_ms: cursor, end_ms: cursor + dur, reason: best.item.reason,
      });
      best.remaining -= dur / MIN;
      best.used += 1;
      cursor += dur + gap;
      if (best.remaining > 0) {
        best.score = best.item.weight / (1 + 0.6 * best.used);
        heap.push(best);
      }
    }
  }
  return out;
}

export interface AiItem {
  title: string; course_id?: string | null; topic_id?: string | null; task_id?: string | null;
  start: string; duration_minutes: number; reason: string;
}

/** Keeps only AI items that are inside availability, reference real records, respect due dates and do not overlap. */
export function validateAiItems(
  raw: AiItem[],
  windows: Window[],
  known: { courses: Set<string>; topics: Set<string>; tasks: Set<string>; dueByTask: Map<string, number> },
): { valid: PlannedItem[]; dropped: number } {
  const candidates: PlannedItem[] = [];
  let dropped = 0;
  for (const r of raw) {
    const start = Date.parse(r.start);
    if (!Number.isFinite(start)) { dropped++; continue; }
    const end = start + r.duration_minutes * MIN;
    const inside = windows.some((w) => start >= w.start && end <= w.end);
    const taskId = r.task_id && known.tasks.has(r.task_id) ? r.task_id : null;
    const due = taskId ? known.dueByTask.get(taskId) : undefined;
    if (!inside || (due !== undefined && end > due)) { dropped++; continue; }
    candidates.push({
      title: r.title.slice(0, 120),
      course_id: r.course_id && known.courses.has(r.course_id) ? r.course_id : null,
      topic_id: r.topic_id && known.topics.has(r.topic_id) ? r.topic_id : null,
      task_id: taskId,
      start_ms: start, end_ms: end, reason: r.reason.slice(0, 200),
    });
  }
  candidates.sort((a, b) => a.start_ms - b.start_ms);
  const valid: PlannedItem[] = [];
  for (const c of candidates) {
    const prev = valid[valid.length - 1];
    if (prev && c.start_ms < prev.end_ms) { dropped++; continue; }
    valid.push(c);
  }
  return { valid, dropped };
}
