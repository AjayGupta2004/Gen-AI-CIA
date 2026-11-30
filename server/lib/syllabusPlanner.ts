import type { PlannedItem, Window } from './scheduler';

/**
 * Syllabus-aware study planner.
 *
 * Every subject is a queue of topics in syllabus order (module 1 before module 2). Each topic has a deadline: the
 * first upcoming exam that covers it. For every study session the engine picks the subject with the least slack,
 * that is the largest ratio of (study time still needed before its deadline) to (free time left before it).
 * Free time is answered in O(log W) with prefix sums over the availability windows and a binary search.
 * A session holds up to `sessionMin` minutes of one subject, so several short topics can share a session.
 */

const MIN = 60_000;
const DAY = 86_400_000;

export interface CourseInput { id: string; name: string; credits: number }
export interface TopicInput { id: string; course_id: string; title: string; module: string | null; position: number; status: string; confidence: number; est_minutes: number | null }
export interface ExamInput { id: string; course_id: string | null; title: string; due_ms: number; exam_type: string | null; covers_modules: string[]; est_minutes: number | null }
export interface TaskInput { id: string; course_id: string | null; title: string; priority: string; due_ms: number | null; est_minutes: number | null }

export interface EngineInput {
  windows: Window[]; courses: CourseInput[]; topics: TopicInput[]; exams: ExamInput[]; tasks: TaskInput[];
  nowMs: number; sessionMin: number; breakMin: number;
  courseWeights?: Map<string, number>;
  dayKey: (ms: number) => string;
}
export interface Unscheduled { course_id: string; course: string; topics: string[]; deadline_ms: number | null; deadline_title: string | null }
export interface EngineResult { items: PlannedItem[]; unscheduled: Unscheduled[]; sessions: number }

/** "Module 2", "Unit 2: Joins" and "2" all mean the same module. */
export function sameModule(a: string, b: string): boolean {
  const na = a.match(/\d+/);
  const nb = b.match(/\d+/);
  if (na && nb) return na[0] === nb[0];
  const x = a.toLowerCase().trim();
  const y = b.toLowerCase().trim();
  return x === y || x.includes(y) || y.includes(x);
}

export function topicMinutes(t: TopicInput): number {
  const base = t.est_minutes ?? 30 + (5 - t.confidence) * 10;
  const factor = t.status === 'revising' ? 0.6 : t.status === 'learning' ? 0.8 : 1;
  return Math.max(15, Math.ceil((base * factor) / 5) * 5);
}

/** The first upcoming exam that covers a topic. Exams without a module list cover everything only when they are end-sem style exams. */
export function topicDeadline(t: TopicInput, exams: ExamInput[], nowMs: number): ExamInput | null {
  const upcoming = exams.filter((e) => e.course_id === t.course_id && e.due_ms > nowMs).sort((a, b) => a.due_ms - b.due_ms);
  return upcoming.find((e) => (e.covers_modules.length
    ? t.module !== null && e.covers_modules.some((m) => sameModule(m, t.module!))
    : e.exam_type === 'end_sem' || e.exam_type === 'other' || e.exam_type === null)) ?? null;
}

interface Job {
  seq: number; label: string; title: string; reason: (cursor: number) => string;
  course_id: string | null; topic_id: string | null; task_id: string | null;
  remaining: number; deadline: number | null; deadlineTitle: string | null;
  release: number; boost: number; queue: string | null; dead: boolean;
}

const PRIORITY_BOOST: Record<string, number> = { low: 0.8, medium: 1, high: 1.3 };

export function planSyllabus(inp: EngineInput): EngineResult {
  const { windows, nowMs } = inp;
  const sessionMs = inp.sessionMin * MIN;
  const breakMs = inp.breakMin * MIN;
  const minBlock = Math.max(15, Math.min(20, inp.sessionMin)) * MIN;
  const course = new Map(inp.courses.map((c) => [c.id, c]));
  const name = (id: string | null) => (id ? course.get(id)?.name ?? '' : '');

  // ---- prefix sums over windows: free(t) = free minutes before time t, O(log W) ----
  const cum: number[] = [];
  let totalFree = 0;
  for (const w of windows) { cum.push(totalFree); totalFree += w.end - w.start; }
  const free = (t: number): number => {
    let lo = 0, hi = windows.length - 1, idx = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (windows[mid]!.start <= t) { idx = mid; lo = mid + 1; } else hi = mid - 1;
    }
    if (idx < 0) return 0;
    const w = windows[idx]!;
    return cum[idx]! + Math.min(Math.max(t - w.start, 0), w.end - w.start);
  };

  // ---- jobs ----
  let seq = 0;
  const queueList = new Map<string, Job[]>();
  const standalone: Job[] = [];
  const daysLeft = (deadline: number | null, cursor: number) => (deadline === null ? null : Math.max(0, Math.ceil((deadline - cursor) / DAY)));

  const byCourse = new Map<string, TopicInput[]>();
  for (const t of inp.topics) { if (t.status !== 'mastered') (byCourse.get(t.course_id) ?? byCourse.set(t.course_id, []).get(t.course_id)!).push(t); }
  for (const [cid, list] of byCourse) {
    list.sort((a, b) => a.position - b.position || a.title.localeCompare(b.title));
    queueList.set(cid, list.map((t) => {
      const exam = topicDeadline(t, inp.exams, nowMs);
      return {
        seq: seq++, label: t.title, title: `${name(cid)}: ${t.title}`,
        reason: (cursor: number) => {
          const d = daysLeft(exam?.due_ms ?? null, cursor);
          return `${t.module ? `${t.module} · ` : ''}${d === null ? 'no exam date set' : `${d} day${d === 1 ? '' : 's'} before ${exam!.title}`}`;
        },
        course_id: cid, topic_id: t.id, task_id: null, remaining: topicMinutes(t),
        deadline: exam?.due_ms ?? null, deadlineTitle: exam?.title ?? null, release: 0, boost: 1, queue: cid, dead: false,
      };
    }));
  }
  for (const e of inp.exams) {
    if (e.due_ms <= nowMs) continue;
    const endSem = e.exam_type === 'end_sem';
    standalone.push({
      seq: seq++, label: e.title, title: `${name(e.course_id) ? `${name(e.course_id)}: ` : ''}Revise for ${e.title}`,
      reason: (c) => `Revision, ${daysLeft(e.due_ms, c)} day${daysLeft(e.due_ms, c) === 1 ? '' : 's'} before the exam`,
      course_id: e.course_id, topic_id: null, task_id: e.id, remaining: e.est_minutes ?? (endSem ? 240 : 120),
      deadline: e.due_ms, deadlineTitle: e.title, release: Math.max(nowMs, e.due_ms - (endSem ? 6 : 3) * DAY), boost: 1.25, queue: null, dead: false,
    });
  }
  for (const t of inp.tasks) {
    if (t.due_ms !== null && t.due_ms <= nowMs) continue;
    standalone.push({
      seq: seq++, label: t.title, title: t.title,
      reason: (c) => (t.due_ms === null ? 'No deadline set' : `Due in ${daysLeft(t.due_ms, c)} day${daysLeft(t.due_ms, c) === 1 ? '' : 's'}`),
      course_id: t.course_id, topic_id: null, task_id: t.id, remaining: t.est_minutes ?? 60,
      deadline: t.due_ms, deadlineTitle: t.title, release: 0, boost: PRIORITY_BOOST[t.priority] ?? 1, queue: null, dead: false,
    });
  }

  // ---- queue heads ----
  const ptr = new Map<string, number>();
  const alive = (j: Job) => !j.dead && j.remaining > 0;
  const advance = (q: string) => {
    const l = queueList.get(q)!;
    let p = ptr.get(q) ?? 0;
    while (p < l.length && !alive(l[p]!)) p++;
    ptr.set(q, p);
  };
  for (const q of queueList.keys()) advance(q);

  const candidates = (only?: string | null): Job[] => {
    const out: Job[] = [];
    for (const [q, l] of queueList) { const p = ptr.get(q)!; if (p < l.length && (only === undefined || l[p]!.course_id === only)) out.push(l[p]!); }
    for (const j of standalone) if (alive(j) && (only === undefined || j.course_id === only)) out.push(j);
    return out;
  };
  const kill = (j: Job) => { j.dead = true; if (j.queue) advance(j.queue); };

  const aheadNeed = (j: Job): number => {
    if (!j.queue) return j.remaining;
    const l = queueList.get(j.queue)!;
    let sum = 0;
    for (let i = ptr.get(j.queue)!; i < l.length; i++) {
      const x = l[i]!;
      if (alive(x) && (x === j || (x.deadline !== null && j.deadline !== null && x.deadline <= j.deadline))) sum += x.remaining;
    }
    return sum;
  };
  const restNeed = (j: Job): number => {
    if (!j.queue) return j.remaining;
    return queueList.get(j.queue)!.reduce((s, x) => (alive(x) && x.deadline === null ? s + x.remaining : s), 0);
  };

  const usedToday = new Map<string, number>();
  let lastDay = '';
  let lastCourse: string | null = null;

  const score = (j: Job, cursor: number): number => {
    const weight = (j.course_id ? inp.courseWeights?.get(j.course_id) : undefined) ?? 1;
    const ratio = j.deadline !== null
      ? (aheadNeed(j) * MIN) / Math.max(free(j.deadline) - free(cursor), MIN)
      : ((restNeed(j) * MIN) / Math.max(totalFree - free(cursor), MIN)) * 0.5;
    const variety = (1 / (1 + 0.35 * (usedToday.get(j.course_id ?? '') ?? 0))) * (j.course_id !== null && j.course_id === lastCourse ? 0.85 : 1);
    return ratio * weight * j.boost * variety - j.seq * 1e-9;
  };

  const pick = (cursor: number, only?: string | null): { job: Job | null; changed: boolean } => {
    let best: Job | null = null;
    let bestScore = -Infinity;
    let changed = false;
    for (const j of candidates(only)) {
      if (j.release > cursor) continue;
      if (j.deadline !== null && cursor + 15 * MIN > j.deadline) { kill(j); changed = true; continue; }
      const s = score(j, cursor);
      if (s > bestScore) { best = j; bestScore = s; }
    }
    return { job: best, changed };
  };

  // ---- schedule ----
  const items: PlannedItem[] = [];
  let sessions = 0;
  for (const w of windows) {
    let cursor = w.start;
    while (w.end - cursor >= minBlock) {
      const day = inp.dayKey(cursor);
      if (day !== lastDay) { usedToday.clear(); lastDay = day; }
      let { job, changed } = pick(cursor);
      if (!job) { if (changed) continue; break; }

      const sessionCourse = job.course_id;
      let left = Math.min(sessionMs, w.end - cursor);
      let scheduled = false;
      while (job && left >= 15 * MIN) {
        let dur = Math.min(left, Math.max(15 * MIN, Math.ceil(job.remaining / 5) * 5 * MIN));
        if (job.deadline !== null) dur = Math.min(dur, job.deadline - cursor);
        if (dur < 15 * MIN) { kill(job); job = pick(cursor, sessionCourse).job; continue; }
        items.push({
          title: job.title, course_id: job.course_id, topic_id: job.topic_id, task_id: job.task_id,
          start_ms: cursor, end_ms: cursor + dur, reason: job.reason(cursor),
        });
        job.remaining -= dur / MIN;
        if (job.remaining < 1) { job.remaining = 0; if (job.queue) advance(job.queue); }
        cursor += dur; left -= dur; scheduled = true;
        job = pick(cursor, sessionCourse).job; // keep filling the session with the same subject
      }
      if (scheduled) {
        sessions++;
        usedToday.set(sessionCourse ?? '', (usedToday.get(sessionCourse ?? '') ?? 0) + 1);
        lastCourse = sessionCourse;
        cursor += breakMs;
      }
    }
  }

  const unscheduled: Unscheduled[] = [];
  for (const [cid, l] of queueList) {
    const pending = l.filter((j) => j.remaining > 0);
    if (!pending.length) continue;
    const first = pending.find((j) => j.deadline !== null) ?? pending[0]!;
    unscheduled.push({ course_id: cid, course: name(cid), topics: pending.map((j) => j.label), deadline_ms: first.deadline, deadline_title: first.deadlineTitle });
  }
  return { items, unscheduled, sessions };
}
