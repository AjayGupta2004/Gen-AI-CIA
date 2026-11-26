import { z } from 'zod';
import { zonedToUtcMs } from '../time';

/**
 * Pure logic for the AI setup interview. The draft lives in the browser, the model only extracts structured
 * changes ("ops") from free-text answers, and this code decides what is still missing and what to ask next.
 * That keeps the interview complete and predictable no matter what the model says.
 */

const num = (min: number, max: number) => z.coerce.number().min(min).max(max);
const text = (max: number) => z.string().trim().min(1).max(max);
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const TASK_KINDS = ['assignment', 'exam', 'lab', 'quiz', 'project', 'other'] as const;
const COMPONENT_KINDS = ['cia', 'exam', 'assignment', 'lab', 'other'] as const;

export const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

const topic = z.object({ title: text(160), confidence: z.number().int().min(1).max(5).default(3) });
const component = z.object({
  name: text(80), weight_pct: num(0.01, 100), max_score: num(0.01, 10000).default(100),
  kind: z.enum(COMPONENT_KINDS).default('other'), score: num(0, 10000).nullish(),
});
const course = z.object({
  name: text(120), code: z.string().max(20).nullish(), credits: num(0, 12).nullish(), target_pct: num(0, 100).nullish(),
  topics: z.array(topic).max(60).default([]), components: z.array(component).max(12).default([]),
  topics_done: z.boolean().default(false), components_done: z.boolean().default(false),
});
const task = z.object({
  title: text(160), course: z.string().max(120).nullish(), kind: z.enum(TASK_KINDS).default('assignment'),
  priority: z.enum(['low', 'medium', 'high']).default('medium'), due_date: dateStr.nullish(), due_time: hhmm.nullish(),
  estimated_minutes: z.coerce.number().int().min(5).max(2400).nullish(),
});
const slot = z.object({ weekday: z.coerce.number().int().min(0).max(6), start: hhmm, end: hhmm })
  .refine((s) => toMin(s.end) - toMin(s.start) >= 15, 'A slot must be at least 15 minutes long');

export const draftSchema = z.object({
  courses: z.array(course).max(12).default([]),
  tasks: z.array(task).max(40).default([]),
  tasks_done: z.boolean().default(false),
  availability: z.array(slot).max(28).default([]),
  daily_goal_minutes: z.coerce.number().int().min(15).max(960).nullish(),
});
export type Draft = z.infer<typeof draftSchema>;
export const emptyDraft = (): Draft => draftSchema.parse({});

// ---------- Ops (what the model may do) ----------
const name = text(120);
const opSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('upsert_course'), name, code: z.string().max(20).nullish(), credits: num(0, 12).nullish(), target_pct: num(0, 100).nullish() }),
  z.object({ op: z.literal('remove_course'), name }),
  z.object({ op: z.literal('add_topics'), course: name, topics: z.array(text(160)).min(1).max(60) }),
  z.object({ op: z.literal('add_components'), course: name, components: z.array(component).min(1).max(12) }),
  z.object({ op: z.literal('add_tasks'), tasks: z.array(task).min(1).max(40) }),
  z.object({ op: z.literal('remove_task'), title: text(160) }),
  z.object({ op: z.literal('set_availability'), slots: z.array(slot).max(28) }),
  z.object({ op: z.literal('set_goal'), minutes: z.coerce.number().int().min(15).max(960) }),
  z.object({ op: z.literal('mark_done'), what: z.enum(['topics', 'components', 'tasks']), course: z.string().max(120).nullish() }),
]);

export function findCourse(d: Draft, query?: string | null) {
  const n = query?.trim().toLowerCase();
  if (!n) return undefined;
  return d.courses.find((c) => c.name.toLowerCase() === n)
    ?? d.courses.find((c) => c.name.toLowerCase().includes(n) || n.includes(c.name.toLowerCase()));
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
          d.tasks = d.tasks.map((t) => (t.course && findCourse({ ...d, courses: [c] }, t.course) ? { ...t, course: null } : t));
          changed = true;
        }
        break;
      }
      case 'add_topics': {
        const c = findCourse(d, op.course);
        if (!c) break;
        const have = new Set(c.topics.map((t) => t.title.toLowerCase()));
        for (const title of op.topics) {
          if (c.topics.length >= 60 || have.has(title.toLowerCase())) continue;
          c.topics.push({ title, confidence: 3 });
          have.add(title.toLowerCase());
          changed = true;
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
      case 'mark_done': {
        if (op.what === 'tasks') { d.tasks_done = true; changed = true; break; }
        const all = !op.course || op.course === '*' || op.course.toLowerCase() === 'all';
        const targets = all ? d.courses : [findCourse(d, op.course)].filter((c): c is NonNullable<typeof c> => Boolean(c));
        for (const c of targets) { if (op.what === 'topics') c.topics_done = true; else c.components_done = true; changed = true; }
        break;
      }
    }
    if (changed) applied++; else ignored++;
  }
  return { draft: d, applied, ignored };
}

// ---------- What is still missing ----------
export type MissingKey = 'courses' | 'course_details' | 'topics' | 'components' | 'tasks' | 'availability' | 'goal';
export interface Missing { key: MissingKey; courses?: string[] }

export function computeMissing(d: Draft): Missing[] {
  const out: Missing[] = [];
  if (d.courses.length === 0) return [{ key: 'courses' }];
  const names = (f: (c: Draft['courses'][number]) => boolean) => d.courses.filter(f).map((c) => c.name);

  const details = names((c) => c.credits == null || c.target_pct == null);
  if (details.length) out.push({ key: 'course_details', courses: details });
  const topics = names((c) => !c.topics_done && c.topics.length === 0);
  if (topics.length) out.push({ key: 'topics', courses: topics });
  const comps = names((c) => !c.components_done && c.components.length === 0);
  if (comps.length) out.push({ key: 'components', courses: comps });
  if (!d.tasks_done && d.tasks.length === 0) out.push({ key: 'tasks' });
  if (d.availability.length === 0) out.push({ key: 'availability' });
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
      return { text: 'Which courses are you taking this semester? Tell me each course name, and add the credits and the percentage you are aiming for if you know them.', quick_replies: [] };
    case 'course_details':
      return { text: one ? `How many credits is ${names[0]}, and what percentage are you aiming for?` : `Now the basics for ${list(names)}. How many credits is each, and what percentage are you aiming for in each?`, quick_replies: ['3 credits each, aiming for 75%'] };
    case 'topics':
      return { text: one ? `What topics does ${names[0]} cover? Paste the syllabus or list the units. You can also skip this for now.` : `What topics does each course cover? Paste the syllabus or list the units for ${list(names)}. You can skip this for now.`, quick_replies: ['Skip topics for now'] };
    case 'components':
      return { text: one ? `How is ${names[0]} graded? For example "CIA 1 is 20%, CIA 2 is 20%, end-semester is 60%". Tell me any marks you already have too, or skip this for now.` : `How is each course graded? For example "CIA 1 is 20%, CIA 2 is 20%, end-semester is 60%". Cover ${list(names)}, add any marks you already have, or skip for now.`, quick_replies: ['CIA 1 20%, CIA 2 20%, End-sem 60%', 'Skip grading for now'] };
    case 'tasks':
      return { text: 'Do you have any upcoming assignments, labs or exams? Give me the title, the course and the date, or say there are none.', quick_replies: ['No upcoming deadlines'] };
    case 'availability':
      return { text: 'When can you study in a typical week? For example "weekdays 6 to 9 pm and Saturday 10 am to 1 pm".', quick_replies: ['Weekdays 6 to 9 pm', 'Weekdays 6 to 9 pm and weekends 10 am to 1 pm'] };
    case 'goal':
      return { text: 'How many minutes a day would you like to study on average?', quick_replies: ['60 minutes', '120 minutes', '180 minutes'] };
  }
}

export function greeting(): { text: string; quick_replies: string[] } {
  const q = nextQuestion([{ key: 'courses' }]);
  return {
    text: `Hi! I will ask a few quick questions and then build your whole planner for you. Answer in your own words, paste a syllabus, or tap a suggestion.\n\n${q.text}`,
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
