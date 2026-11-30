import { describe, expect, it } from 'vitest';
import { addDays, isoDate, localDate, zonedToUtcMs } from '../server/lib/time';
import { buildWindows } from '../server/lib/scheduler';
import { planSyllabus, sameModule, topicDeadline, topicMinutes, type EngineInput, type ExamInput, type TopicInput } from '../server/lib/syllabusPlanner';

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
const TZ = 'Asia/Kolkata';
const MIN = 60_000;

describe('buildWindows', () => {
  const slots = [{ weekday: 1, start_minute: 540, end_minute: 660 }, { weekday: 0, start_minute: 1200, end_minute: 1320 }];

  it('expands weekly slots into concrete UTC windows', () => {
    expect(buildWindows(slots, TZ, NOW, 3)).toEqual([
      { start: Date.UTC(2026, 10, 15, 14, 30), end: Date.UTC(2026, 10, 15, 16, 30) },
      { start: Date.UTC(2026, 10, 16, 3, 30), end: Date.UTC(2026, 10, 16, 5, 30) },
    ]);
  });

  it('drops the part of a window that is already in the past', () => {
    expect(buildWindows(slots, TZ, Date.UTC(2026, 10, 15, 15, 0), 1)[0]!.start).toBe(Date.UTC(2026, 10, 15, 15, 0));
  });

  it('merges overlapping slots so free time is never counted twice', () => {
    const w = buildWindows([{ weekday: 1, start_minute: 540, end_minute: 660 }, { weekday: 1, start_minute: 600, end_minute: 720 }, { weekday: 1, start_minute: 900, end_minute: 960 }], TZ, NOW, 2);
    expect(w).toEqual([
      { start: Date.UTC(2026, 10, 16, 3, 30), end: Date.UTC(2026, 10, 16, 6, 30) },
      { start: Date.UTC(2026, 10, 16, 9, 30), end: Date.UTC(2026, 10, 16, 10, 30) },
    ]);
  });
});

describe('modules and deadlines', () => {
  it('matches module names loosely', () => {
    expect(sameModule('1', 'Module 1: Introduction')).toBe(true);
    expect(sameModule('Unit 2', 'Module 2')).toBe(true);
    expect(sameModule('1', 'Module 10')).toBe(false);
    expect(sameModule('Normalisation', 'normalisation basics')).toBe(true);
  });

  const topic = (module: string | null): TopicInput => ({ id: 't', course_id: 'c1', title: 'x', module, position: 0, status: 'not_started', confidence: 3, est_minutes: null });
  const exam = (id: string, days: number, type: string, covers: string[] = []): ExamInput => ({ id, course_id: 'c1', title: id, due_ms: NOW + days * 86_400_000, exam_type: type, covers_modules: covers, est_minutes: null });

  it('uses the end-sem for everything and a covering internal exam for its modules', () => {
    const exams = [exam('cia', 10, 'internal', ['1']), exam('end', 30, 'end_sem')];
    expect(topicDeadline(topic('Module 1'), exams, NOW)?.id).toBe('cia');
    expect(topicDeadline(topic('Module 2'), exams, NOW)?.id).toBe('end');
    expect(topicDeadline(topic(null), exams, NOW)?.id).toBe('end');
  });

  it('ignores exams in the past and internal exams that list no modules', () => {
    expect(topicDeadline(topic('Module 1'), [exam('old', -2, 'end_sem'), exam('cia', 5, 'internal')], NOW)).toBeNull();
  });

  it('estimates minutes from confidence and progress', () => {
    expect(topicMinutes({ ...topic(null), confidence: 1 })).toBe(70);
    expect(topicMinutes({ ...topic(null), confidence: 5, status: 'revising' })).toBe(20);
    expect(topicMinutes({ ...topic(null), est_minutes: 90, status: 'learning' })).toBe(75);
  });
});

// ---------- the planning engine ----------
const DAY = 86_400_000;
const daily = (days: number) => buildWindows(Array.from({ length: 7 }, (_, d) => ({ weekday: d, start_minute: 18 * 60, end_minute: 21 * 60 })), TZ, NOW, days);
const dayKey = (ms: number) => isoDate(localDate(ms, TZ));

function base(over: Partial<EngineInput> = {}): EngineInput {
  const mk = (cid: string, prefix: string): TopicInput[] => ['Module 1', 'Module 1', 'Module 2', 'Module 2'].map((m, i) => ({
    id: `${prefix}${i}`, course_id: cid, title: `${prefix} topic ${i}`, module: m, position: i, status: 'not_started', confidence: 3, est_minutes: 60,
  }));
  return {
    windows: daily(25),
    courses: [{ id: 'c1', name: 'DBMS', credits: 4 }, { id: 'c2', name: 'OS', credits: 3 }],
    topics: [...mk('c1', 'd'), ...mk('c2', 'o')],
    exams: [
      { id: 'e1', course_id: 'c1', title: 'DBMS end-sem', due_ms: Date.UTC(2026, 11, 15, 4, 0), exam_type: 'end_sem', covers_modules: [], est_minutes: null },
      { id: 'e2', course_id: 'c2', title: 'OS end-sem', due_ms: Date.UTC(2026, 11, 10, 4, 0), exam_type: 'end_sem', covers_modules: [], est_minutes: null },
    ],
    tasks: [], nowMs: NOW, sessionMin: 60, breakMin: 10, dayKey, ...over,
  };
}

describe('planSyllabus', () => {
  it('covers every topic before its exam, in syllabus order, inside free time, without overlaps', () => {
    const inp = base();
    const r = planSyllabus(inp);
    expect(r.unscheduled).toEqual([]);
    for (const it of r.items) {
      expect(inp.windows.some((w) => it.start_ms >= w.start && it.end_ms <= w.end)).toBe(true);
    }
    const sorted = [...r.items].sort((a, b) => a.start_ms - b.start_ms);
    sorted.forEach((it, i) => { if (i) expect(it.start_ms).toBeGreaterThanOrEqual(sorted[i - 1]!.end_ms); });

    for (const [cid, exam] of [['c1', inp.exams[0]!], ['c2', inp.exams[1]!]] as const) {
      const mine = r.items.filter((i) => i.course_id === cid && i.topic_id);
      expect(new Set(mine.map((i) => i.topic_id)).size).toBe(4);
      expect(Math.max(...mine.map((i) => i.end_ms))).toBeLessThanOrEqual(exam.due_ms);
      const order = mine.map((i) => i.topic_id!.slice(1)); // d0 d1 d2 d3 -> 0 1 2 3
      expect(order).toEqual([...order].sort());
    }
  });

  it('mixes subjects across the first days instead of finishing one subject first', () => {
    const r = planSyllabus(base());
    const firstDays = new Set(r.items.slice(0, 6).map((i) => i.course_id));
    expect(firstDays.has('c1') && firstDays.has('c2')).toBe(true);
  });

  it('packs short topics into sessions of the chosen length with breaks between sessions', () => {
    const inp = base({ sessionMin: 120 });
    const r = planSyllabus(inp);
    const first = r.items[0]!;
    const second = r.items[1]!;
    expect(second.course_id).toBe(first.course_id);
    expect(second.start_ms).toBe(first.end_ms); // same session, back to back
    expect(second.end_ms - first.start_ms).toBe(120 * MIN);
    const third = r.items[2]!;
    expect(third.start_ms - second.end_ms).toBe(10 * MIN); // break after the session
  });

  it('respects a shorter session length', () => {
    const r = planSyllabus(base({ sessionMin: 30, topics: base().topics.map((t) => ({ ...t, est_minutes: 90 })) }));
    expect(Math.max(...r.items.map((i) => i.end_ms - i.start_ms))).toBeLessThanOrEqual(30 * MIN);
  });

  it('adds revision sessions for each upcoming exam, only in the days before it', () => {
    const inp = base();
    const r = planSyllabus(inp);
    for (const e of inp.exams) {
      const rev = r.items.filter((i) => i.task_id === e.id);
      expect(rev.length).toBeGreaterThan(0);
      expect(Math.min(...rev.map((i) => i.start_ms))).toBeGreaterThanOrEqual(e.due_ms - 6 * DAY);
      expect(Math.max(...rev.map((i) => i.end_ms))).toBeLessThanOrEqual(e.due_ms);
    }
  });

  it('finishes the modules an internal exam covers before that exam', () => {
    const inp = base();
    const cia: ExamInput = { id: 'cia', course_id: 'c1', title: 'CIA-1', due_ms: Date.UTC(2026, 10, 28, 4, 0), exam_type: 'internal', covers_modules: ['1'], est_minutes: 60 };
    const r = planSyllabus({ ...inp, exams: [...inp.exams, cia] });
    const mod1 = r.items.filter((i) => i.course_id === 'c1' && ['d0', 'd1'].includes(i.topic_id ?? ''));
    expect(mod1.length).toBeGreaterThan(0);
    expect(Math.max(...mod1.map((i) => i.end_ms))).toBeLessThanOrEqual(cia.due_ms);
  });

  it('reports topics that cannot fit before the exam', () => {
    const r = planSyllabus(base({ windows: daily(25).slice(0, 2) }));
    expect(r.unscheduled.length).toBeGreaterThan(0);
    expect(r.unscheduled[0]!.topics.length).toBeGreaterThan(0);
  });

  it('gives more early time to a subject the AI weighted higher', () => {
    const inp = base({ exams: base().exams.map((e) => ({ ...e, due_ms: Date.UTC(2026, 11, 12, 4, 0) })) });
    const plain = planSyllabus(inp).items[0]!;
    const weighted = planSyllabus({ ...inp, courseWeights: new Map([['c2', 2]]) }).items[0]!;
    expect(plain.course_id).toBe('c1');
    expect(weighted.course_id).toBe('c2');
  });

  it('schedules assignments before their due date and skips overdue ones', () => {
    const inp = base({
      tasks: [
        { id: 'a1', course_id: 'c1', title: 'Lab record', priority: 'high', due_ms: NOW + 2 * DAY, est_minutes: 60 },
        { id: 'a2', course_id: 'c1', title: 'Old', priority: 'low', due_ms: NOW - DAY, est_minutes: 60 },
      ],
    });
    const r = planSyllabus(inp);
    const lab = r.items.filter((i) => i.task_id === 'a1');
    expect(lab.length).toBeGreaterThan(0);
    expect(Math.max(...lab.map((i) => i.end_ms))).toBeLessThanOrEqual(NOW + 2 * DAY);
    expect(r.items.some((i) => i.task_id === 'a2')).toBe(false);
  });

  it('returns nothing without windows or work', () => {
    expect(planSyllabus(base({ windows: [] })).items).toEqual([]);
    expect(planSyllabus(base({ topics: [], exams: [], tasks: [] })).items).toEqual([]);
  });
});
