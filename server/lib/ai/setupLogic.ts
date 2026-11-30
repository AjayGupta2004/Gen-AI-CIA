import { z } from 'zod';
import { zonedToUtcMs } from '../time';

/**
 * Pure logic for the AI setup interview. The draft lives in the browser, the model only extracts structured
 * changes ("ops") from free-text answers or from the uploaded syllabus, and this code decides what is still missing
 * and what to ask next. That keeps the interview complete and predictable no matter what the model says.
 */

const num = (min: number, max: number) => z.coerce.number().min(min).max(max);
const text = (max: number) => z.string().trim().min(1).max(max);
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const TASK_KINDS = ['assignment', 'exam', 'lab', 'quiz', 'project', 'other'] as const;
export const EXAM_TYPES = ['internal', 'mid_sem', 'end_sem', 'practical', 'other'] as const;
const COMPONENT_KINDS = ['cia', 'exam', 'assignment', 'lab', 'other'] as const;
export const EXAM_LABEL: Record<(typeof EXAM_TYPES)[number], string> = {
  internal: 'Internal exam', mid_sem: 'Mid-sem exam', end_sem: 'End-sem exam', practical: 'Practical exam', other: 'Exam',
};

export const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

const topic = z.object({
  title: text(160), module: z.string().trim().max(160).nullish(), est_minutes: num(5, 1200).nullish(),
  confidence: z.number().int().min(1).max(5).default(3),
});
const component = z.object({
  name: text(80), weight_pct: num(0.01, 100), max_score: num(0.01, 10000).default(100),
  kind: z.enum(COMPONENT_KINDS).default('other'), score: num(0, 10000).nullish(),
});
const course = z.object({
  name: text(120), code: z.string().max(20).nullish(), credits: num(0, 12).nullish(), target_pct: num(0, 100).nullish(),
  topics: z.array(topic).max(400).default([]), components: z.array(component).max(12).default([]),
  topics_done: z.boolean().default(false), components_done: z.boolean().default(false), exams_done: z.boolean().default(false),
});
const exam = z.object({
  title: text(160), course: text(120), exam_type: z.enum(EXAM_TYPES).default('other'),
  date: dateStr, time: hhmm.nullish(), covers: z.array(text(160)).max(30).default([]),
});
const task = z.object({
  title: text(160), course: z.string().max(120).nullish(), kind: z.enum(TASK_KINDS).default('assignment'),
  priority: z.enum(['low', 'medium', 'high']).default('medium'), due_date: dateStr.nullish(), due_time: hhmm.nullish(),
  estimated_minutes: z.coerce.number().int().min(5).max(2400).nullish(),
});
const slot = z.object({ weekday: z.coerce.number().int().min(0).max(6), start: hhmm, end: hhmm })
  .refine((s) => toMin(s.end) - toMin(s.start) >= 15, 'A slot must be at least 15 minutes long');

export const draftSchema = z.object({
  expected_courses: z.coerce.number().int().min(1).max(12).nullish(),
  courses: z.array(course).max(12).default([]),
  exams: z.array(exam).max(60).default([]),
  tasks: z.array(task).max(40).default([]),
  tasks_done: z.boolean().default(false),
  availability: z.array(slot).max(28).default([]),
  session_minutes: z.coerce.number().int().min(15).max(180).nullish(),
  break_minutes: z.coerce.number().int().min(0).max(60).nullish(),
  daily_goal_minutes: z.coerce.number().int().min(15).max(960).nullish(),
});
export type Draft = z.infer<typeof draftSchema>;
export type DraftCourse = Draft['courses'][number];
export const emptyDraft = (): Draft => draftSchema.parse({});

// ---------- Ops (what the model may do) ----------
const name = text(120);
const moduleSchema = z.object({ title: text(160), hours: num(0, 200).nullish(), topics: z.array(text(160)).min(1).max(40) });
const opSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('set_course_count'), count: z.coerce.number().int().min(1).max(12) }),
  z.object({ op: z.literal('upsert_course'), name, code: z.string().max(20).nullish(), credits: num(0, 12).nullish(), target_pct: num(0, 100).nullish() }),
  z.object({ op: z.literal('remove_course'), name }),
  z.object({ op: z.literal('add_topics'), course: name, topics: z.array(text(160)).min(1).max(60) }),
  z.object({ op: z.literal('add_modules'), course: name, modules: z.array(moduleSchema).min(1).max(15) }),
  z.object({ op: z.literal('add_components'), course: name, components: z.array(component).min(1).max(12) }),
  z.object({ op: z.literal('add_exams'), exams: z.array(z.object({
    course: name, title: z.string().trim().max(160).nullish(), exam_type: z.enum(EXAM_TYPES).default('other'),
    date: dateStr, time: hhmm.nullish(), covers: z.array(text(160)).max(30).default([]),
  })).min(1).max(40) }),
  z.object({ op: z.literal('remove_exam'), course: name, exam_type: z.enum(EXAM_TYPES).nullish(), title: z.string().max(160).nullish() }),
  z.object({ op: z.literal('add_tasks'), tasks: z.array(task).min(1).max(40) }),
  z.object({ op: z.literal('remove_task'), title: text(160) }),
  z.object({ op: z.literal('set_availability'), slots: z.array(slot).max(28) }),
  z.object({ op: z.literal('set_goal'), minutes: z.coerce.number().int().min(15).max(960) }),
  z.object({ op: z.literal('set_session'), minutes: z.coerce.number().int().min(15).max(180), break_minutes: z.coerce.number().int().min(0).max(60).nullish() }),
  z.object({ op: z.literal('mark_done'), what: z.enum(['topics', 'components', 'tasks', 'exams']), course: z.string().max(120).nullish() }),
]);

export function findCourse(d: Pick<Draft, 'courses'>, query?: string | null) {
  const n = query?.trim().toLowerCase();
  if (!n) return undefined;
  return d.courses.find((c) => c.name.toLowerCase() === n)
    ?? d.courses.find((c) => c.name.toLowerCase().includes(n) || n.includes(c.name.toLowerCase()));
}

/** Hours listed for a module are shared between its topics, in 5-minute steps (at least 15, at most 240 minutes each). */
function minutesFor(hours: number | null | undefined, topics: number): number | null {
  if (!hours || hours <= 0) return null;
  return Math.min(240, Math.max(15, Math.round((hours * 60) / topics / 5) * 5));
}

export function applyOps(input: Draft, rawOps: unknown[]): { draft: Draft; applied: number; ignored: number } {
  const d = structuredClone(input);
  let applied = 0;
  let ignored = 0;

  for (const raw of rawOps) {
    const parsed = opSchema.safeParse(raw);
    if (!parsed.success) { ignored++; continue; }
    const op = parsed.data;
    let changed = false;

    switch (op.op) {
      case 'set_course_count':
        d.expected_courses = op.count;
        changed = true;
        break;
      case 'upsert_course': {
        const existing = findCourse(d, op.name);
        if (existing) {
          if (op.code != null) existing.code = op.code;
          if (op.credits != null) existing.credits = op.credits;
          if (op.target_pct != null) existing.target_pct = op.target_pct;
          changed = true;
        } else if (d.courses.length < 12) {
          d.courses.push(course.parse({ name: op.name, code: op.code, credits: op.credits, target_pct: op.target_pct }));
          changed = true;
        }
        break;
      }
      case 'remove_course': {
        const c = findCourse(d, op.name);
        if (c) {
          d.courses = d.courses.filter((x) => x !== c);
          d.tasks = d.tasks.map((t) => (t.course && t.course.toLowerCase() === c.name.toLowerCase() ? { ...t, course: null } : t));
          d.exams = d.exams.filter((e) => e.course.toLowerCase() !== c.name.toLowerCase());
          changed = true;
        }
        break;
      }
      case 'add_topics': {
        const c = findCourse(d, op.course);
        if (!c) break;
        const have = new Set(c.topics.map((t) => t.title.toLowerCase()));
        for (const title of op.topics) {
          if (c.topics.length >= 400 || have.has(title.toLowerCase())) continue;
          c.topics.push({ title, module: null, est_minutes: null, confidence: 3 });
          have.add(title.toLowerCase());
          changed = true;
        }
        break;
      }
      case 'add_modules': {
        const c = findCourse(d, op.course);
        if (!c) break;
        const have = new Set(c.topics.map((t) => `${(t.module ?? '').toLowerCase()}|${t.title.toLowerCase()}`));
        for (const m of op.modules) {
          for (const title of m.topics) {
            const k = `${m.title.toLowerCase()}|${title.toLowerCase()}`;
            if (c.topics.length >= 400 || have.has(k)) continue;
            c.topics.push({ title, module: m.title, est_minutes: minutesFor(m.hours, m.topics.length), confidence: 3 });
            have.add(k);
            changed = true;
          }
        }
        break;
      }
      case 'add_components': {
        const c = findCourse(d, op.course);
        if (!c) break;
        for (const comp of op.components) {
          const i = c.components.findIndex((x) => x.name.toLowerCase() === comp.name.toLowerCase());
          if (i >= 0) c.components[i] = comp;
          else if (c.components.length < 12) c.components.push(comp);
          changed = true;
        }
        break;
      }
      case 'add_exams': {
        for (const e of op.exams) {
          const c = findCourse(d, e.course);
          if (!c || d.exams.length >= 60) continue;
          const dup = d.exams.some((x) => x.course.toLowerCase() === c.name.toLowerCase() && x.exam_type === e.exam_type && x.date === e.date);
          if (dup) continue;
          d.exams.push({ title: e.title?.trim() || EXAM_LABEL[e.exam_type], course: c.name, exam_type: e.exam_type, date: e.date, time: e.time ?? null, covers: e.covers });
          changed = true;
        }
        break;
      }
      case 'remove_exam': {
        const c = findCourse(d, op.course);
        if (!c) break;
        const before = d.exams.length;
        const t = op.title?.toLowerCase();
        d.exams = d.exams.filter((e) => !(e.course.toLowerCase() === c.name.toLowerCase() && (op.exam_type ? e.exam_type === op.exam_type : true) && (t ? e.title.toLowerCase().includes(t) : true)));
        changed = d.exams.length !== before;
        break;
      }
      case 'add_tasks': {
        for (const t of op.tasks) {
          const linked = findCourse(d, t.course);
          const dup = d.tasks.some((x) => x.title.toLowerCase() === t.title.toLowerCase() && (x.due_date ?? '') === (t.due_date ?? ''));
          if (dup || d.tasks.length >= 40) continue;
          d.tasks.push({ ...t, course: linked ? linked.name : null });
          changed = true;
        }
        break;
      }
      case 'remove_task': {
        const before = d.tasks.length;
        const n = op.title.toLowerCase();
        d.tasks = d.tasks.filter((t) => !(t.title.toLowerCase() === n || t.title.toLowerCase().includes(n)));
        changed = d.tasks.length !== before;
        break;
      }
      case 'set_availability': {
        const seen = new Set<string>();
        d.availability = op.slots.filter((s) => { const k = `${s.weekday}-${s.start}-${s.end}`; if (seen.has(k)) return false; seen.add(k); return true; });
        changed = true;
        break;
      }
      case 'set_goal':
        d.daily_goal_minutes = op.minutes;
        changed = true;
        break;
      case 'set_session':
        d.session_minutes = op.minutes;
        d.break_minutes = op.break_minutes ?? d.break_minutes ?? 10;
        changed = true;
        break;
      case 'mark_done': {
        if (op.what === 'tasks') { d.tasks_done = true; changed = true; break; }
        const all = !op.course || op.course === '*' || op.course.toLowerCase() === 'all';
        const targets = all ? d.courses : [findCourse(d, op.course)].filter((c): c is DraftCourse => Boolean(c));
        for (const c of targets) {
          if (op.what === 'topics') c.topics_done = true;
          else if (op.what === 'components') c.components_done = true;
          else c.exams_done = true;
          changed = true;
        }
        break;
      }
    }
    if (changed) applied++; else ignored++;
  }
  return { draft: d, applied, ignored };
}

// ---------- Syllabus extracted from a PDF or pasted text ----------
export interface ExtractedSubject {
  name: string; matched_name?: string | null; code?: string | null; credits?: number | null;
  modules: Array<{ title: string; hours?: number | null; topics: string[] }>;
}

/**
 * Applies an extracted syllabus. Subjects are matched to the student's own subjects by name; unmatched subjects are
 * added as new courses. A subject's topics are REPLACED (the syllabus is the source of truth), keeping the
 * confidence the student already gave to topics with the same title.
 */
export function applySyllabus(input: Draft, subjects: ExtractedSubject[]) {
  const d = structuredClone(input);
  const found: Array<{ course: string; modules: number; topics: number; created: boolean }> = [];
  for (const s of subjects) {
    let c = findCourse(d, s.matched_name) ?? findCourse(d, s.name);
    let created = false;
    if (!c) {
      if (d.courses.length >= 12) continue;
      c = course.parse({ name: s.name, code: s.code, credits: s.credits });
      d.courses.push(c);
      created = true;
    } else {
      if (c.code == null && s.code) c.code = s.code;
      if (c.credits == null && s.credits != null) c.credits = s.credits;
    }
    const known = new Map(c.topics.map((t) => [t.title.toLowerCase(), t.confidence]));
    const topics: Draft['courses'][number]['topics'] = [];
    for (const m of s.modules) {
      for (const title of m.topics) {
        if (topics.length >= 400) break;
        topics.push({ title, module: m.title, est_minutes: minutesFor(m.hours, m.topics.length), confidence: known.get(title.toLowerCase()) ?? 3 });
      }
    }
    if (topics.length === 0) continue;
    c.topics = topics;
    c.topics_done = false;
    found.push({ course: c.name, modules: s.modules.length, topics: topics.length, created });
  }
  if (d.expected_courses && d.courses.length > d.expected_courses) d.expected_courses = d.courses.length;
  return { draft: d, found };
}

// ---------- What is still missing ----------
export type MissingKey = 'courses' | 'topics' | 'exams' | 'course_details' | 'components' | 'tasks' | 'availability' | 'sessions' | 'goal';
export interface Missing { key: MissingKey; courses?: string[]; have?: number; expected?: number }

export function computeMissing(d: Draft): Missing[] {
  const out: Missing[] = [];
  if (d.courses.length === 0) return [{ key: 'courses', expected: d.expected_courses ?? undefined, have: 0 }];
  if (d.expected_courses && d.courses.length < d.expected_courses) out.push({ key: 'courses', expected: d.expected_courses, have: d.courses.length });
  const names = (f: (c: DraftCourse) => boolean) => d.courses.filter(f).map((c) => c.name);

  const topics = names((c) => !c.topics_done && c.topics.length === 0);
  if (topics.length) out.push({ key: 'topics', courses: topics });
  const exams = names((c) => !c.exams_done && !d.exams.some((e) => e.course.toLowerCase() === c.name.toLowerCase()));
  if (exams.length) out.push({ key: 'exams', courses: exams });
  const details = names((c) => c.credits == null || c.target_pct == null);
  if (details.length) out.push({ key: 'course_details', courses: details });
  const comps = names((c) => !c.components_done && c.components.length === 0);
  if (comps.length) out.push({ key: 'components', courses: comps });
  if (!d.tasks_done && d.tasks.length === 0) out.push({ key: 'tasks' });
  if (d.availability.length === 0) out.push({ key: 'availability' });
  if (d.session_minutes == null) out.push({ key: 'sessions' });
  if (d.daily_goal_minutes == null) out.push({ key: 'goal' });
  return out;
}

const list = (names: string[]) => (names.length <= 2 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

export function nextQuestion(missing: Missing[]): { text: string; quick_replies: string[] } {
  const m = missing[0];
  if (!m) return { text: 'That is everything I need. Check the summary and press "Create my planner" when you are happy with it. You can still change anything by telling me or editing the summary.', quick_replies: [] };
  const names = m.courses ?? [];
  const one = names.length === 1;
  switch (m.key) {
    case 'courses':
      if (m.have && m.expected) return { text: `You said ${m.expected} subjects and I have ${m.have}. What are the other ${m.expected - m.have}?`, quick_replies: [] };
      return { text: 'How many subjects do you have this semester, and what are their names?', quick_replies: [] };
    case 'topics':
      return {
        text: one
          ? `Now the syllabus for ${names[0]}. Upload the syllabus PDF with the button below, or paste or list the modules and topics. You can also skip this for now.`
          : `Now the syllabus. Upload the syllabus PDF with the button below (one PDF with everything works), or paste the modules and topics for ${list(names)}. You can also skip this for now.`,
        quick_replies: ['Skip syllabus for now'],
      };
    case 'exams':
      return {
        text: `When are the exams${one ? ` for ${names[0]}` : ''}? For each subject tell me the exam type (internal or CIA, mid-sem, end-sem, practical), the date, and if you know which modules it covers. For example "DBMS end-sem on 12 December, CIA-1 on 25 November covers modules 1 and 2". Cover ${list(names)}, or skip for now.`,
        quick_replies: ['Skip exam dates for now'],
      };
    case 'course_details':
      return { text: one ? `How many credits is ${names[0]}, and what percentage are you aiming for?` : `Now the basics for ${list(names)}. How many credits is each, and what percentage are you aiming for in each?`, quick_replies: ['3 credits each, aiming for 75%'] };
    case 'components':
      return { text: one ? `How is ${names[0]} graded? For example "CIA 1 is 20%, CIA 2 is 20%, end-semester is 60%". Tell me any marks you already have too, or skip this for now.` : `How is each course graded? For example "CIA 1 is 20%, CIA 2 is 20%, end-semester is 60%". Cover ${list(names)}, add any marks you already have, or skip for now.`, quick_replies: ['CIA 1 20%, CIA 2 20%, End-sem 60%', 'Skip grading for now'] };
    case 'tasks':
      return { text: 'Do you have any upcoming assignments or labs? Give me the title, the course and the date, or say there are none.', quick_replies: ['No upcoming deadlines'] };
    case 'availability':
      return { text: 'When can you study in a typical week? For example "weekdays 6 to 9 pm and Saturday 10 am to 1 pm". The planner places study sessions only in these times.', quick_replies: ['Weekdays 6 to 9 pm', 'Weekdays 6 to 9 pm and weekends 10 am to 1 pm'] };
    case 'sessions':
      return { text: 'How long should each study session be, and how long a break between sessions? Pick one or give your own numbers, for example "40 minutes with a 5 minute break".', quick_replies: ['30 minutes', '45 minutes', '60 minutes', '90 minutes'] };
    case 'goal':
      return { text: 'How many minutes a day would you like to study on average?', quick_replies: ['60 minutes', '120 minutes', '180 minutes'] };
  }
}

export function greeting(): { text: string; quick_replies: string[] } {
  const q = nextQuestion([{ key: 'courses' }]);
  return {
    text: `Hi! I will ask a few quick questions, read your syllabus, and then build your whole study plan for you: subject by subject and topic by topic, in the time you are free, finishing before your exams. Answer in your own words or tap a suggestion.\n\n${q.text}`,
    quick_replies: q.quick_replies,
  };
}

/** The model's acknowledgement must never contain a question, because the next question comes from the code above. */
export function stripQuestions(s: string): string {
  return (s.match(/[^.!?]+[.!?]*/g) ?? []).map((x) => x.trim()).filter((x) => x && !x.endsWith('?')).join(' ').slice(0, 400);
}

/** Local date and time in the student's zone to an ISO instant. Missing time means end of day. */
export function resolveDue(date: string | null | undefined, time: string | null | undefined, tz: string): string | null {
  if (!date) return null;
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(zonedToUtcMs(y, m, d, toMin(time ?? '23:59'), tz)).toISOString();
}
