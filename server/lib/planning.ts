import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { admin } from './supabase';
import { AppError, Errors, check, fromPg } from './errors';
import { buildWindows } from './scheduler';
import { planSyllabus, type ExamInput, type TaskInput, type TopicInput } from './syllabusPlanner';
import { isValidTimeZone, isoDate, localDate, zonedToUtcMs } from './time';
import { aiPlanGuidance } from './ai/features';
import { emitEvent } from './webhooks';
import { env } from '../config';

const DAY = 86_400_000;

export const generateBody = z.object({
  start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  /** Omit to plan automatically until the last exam (at least a week, at most 90 days). */
  days: z.number().int().min(1).max(90).optional(),
  mode: z.enum(['ai', 'fallback']).default('ai'),
  focus_notes: z.string().max(500).optional(),
  session_minutes: z.number().int().min(15).max(180).optional(),
  break_minutes: z.number().int().min(0).max(60).optional(),
}).strict();
export type GenerateBody = z.infer<typeof generateBody>;

/** Builds and stores a study plan. Shared by POST /plans/generate and the AI setup flow. */
export async function generatePlan(db: SupabaseClient, uid: string, body: GenerateBody) {
  const now = Date.now();
  const [profile, slots, courses, topics, tasks, sessions] = await Promise.all([
    db.from('profiles').select('timezone,session_minutes,break_minutes').eq('id', uid).maybeSingle(),
    db.from('availability_slots').select('weekday,start_minute,end_minute').eq('user_id', uid),
    db.from('courses').select('id,name,credits').eq('user_id', uid),
    db.from('course_topics').select('id,course_id,title,module,position,status,confidence,est_minutes').eq('user_id', uid).neq('status', 'mastered').limit(800),
    db.from('tasks').select('id,course_id,title,kind,priority,due_at,estimated_minutes,exam_type,covers_modules').eq('user_id', uid).neq('status', 'done').limit(300),
    db.from('study_sessions').select('course_id,duration_minutes').eq('user_id', uid).gte('started_at', new Date(now - 14 * DAY).toISOString()),
  ]);
  for (const r of [profile, slots, courses, topics, tasks, sessions]) check(r);

  const tz = profile.data?.timezone && isValidTimeZone(profile.data.timezone) ? profile.data.timezone : 'UTC';
  const sessionMin = body.session_minutes ?? profile.data?.session_minutes ?? 50;
  const breakMin = body.break_minutes ?? profile.data?.break_minutes ?? 10;

  const exams: ExamInput[] = [];
  const otherTasks: TaskInput[] = [];
  for (const t of tasks.data ?? []) {
    const due = t.due_at ? Date.parse(t.due_at) : null;
    if (t.kind === 'exam') {
      if (due !== null && due > now) exams.push({ id: t.id, course_id: t.course_id, title: t.title, due_ms: due, exam_type: t.exam_type, covers_modules: t.covers_modules ?? [], est_minutes: t.estimated_minutes });
    } else {
      otherTasks.push({ id: t.id, course_id: t.course_id, title: t.title, priority: t.priority, due_ms: due, est_minutes: t.estimated_minutes });
    }
  }
  const topicRows: TopicInput[] = (topics.data ?? []).map((t) => ({ ...t, module: t.module ?? null, position: t.position ?? 0, est_minutes: t.est_minutes ?? null }));
  if (topicRows.length === 0 && exams.length === 0 && otherTasks.length === 0) {
    throw Errors.unprocessable('There is nothing to plan yet. Add your syllabus topics, exams or tasks first.', undefined, 'nothing_to_plan');
  }

  let fromMs = now;
  if (body.start_date) {
    const [y, m, d] = body.start_date.split('-').map(Number) as [number, number, number];
    fromMs = Math.max(now, zonedToUtcMs(y, m, d, 0, tz));
  }
  let days = body.days;
  if (!days) {
    const last = Math.max(0, ...exams.map((e) => e.due_ms), ...otherTasks.map((t) => t.due_ms ?? 0));
    days = last > fromMs ? Math.min(90, Math.max(7, Math.ceil((last - fromMs) / DAY) + 1)) : 14;
  }
  const windows = buildWindows(slots.data ?? [], tz, fromMs, days);
  if (windows.length === 0) throw Errors.unprocessable('Add weekly availability first so the planner knows when you can study.', undefined, 'no_availability');

  const warnings: string[] = [];
  let source: 'ai' | 'fallback' = 'fallback';
  let summary = '';
  let tips: string[] = [];
  const weights = new Map<string, number>();

  if (body.mode === 'ai') {
    try {
      const minutesByCourse = new Map<string, number>();
      for (const s of sessions.data ?? []) if (s.course_id) minutesByCourse.set(s.course_id, (minutesByCourse.get(s.course_id) ?? 0) + s.duration_minutes);
      const g = await aiPlanGuidance(uid, {
        today: isoDate(localDate(now, tz)), timezone: tz, session_minutes: sessionMin, days_planned: days,
        free_minutes_in_period: Math.round(windows.reduce((s, w) => s + (w.end - w.start), 0) / 60_000),
        courses: (courses.data ?? []).map((c) => {
          const mine = topicRows.filter((t) => t.course_id === c.id);
          const next = exams.filter((e) => e.course_id === c.id).sort((a, b) => a.due_ms - b.due_ms)[0];
          return {
            id: c.id, name: c.name, credits: c.credits, topics_left: mine.length,
            minutes_needed: mine.reduce((s, t) => s + (t.est_minutes ?? 45), 0),
            average_confidence: mine.length ? Math.round((mine.reduce((s, t) => s + t.confidence, 0) / mine.length) * 10) / 10 : null,
            minutes_studied_last_14_days: minutesByCourse.get(c.id) ?? 0,
            next_exam: next ? { title: next.title, type: next.exam_type, date: new Date(next.due_ms).toISOString().slice(0, 10), days_left: Math.ceil((next.due_ms - now) / DAY) } : null,
          };
        }),
        open_tasks: otherTasks.length, student_notes: body.focus_notes ?? null,
      });
      source = 'ai'; summary = g.summary; tips = g.tips;
      for (const w of g.course_weights) weights.set(w.course_id, w.weight);
    } catch (err) {
      if (!(err instanceof AppError) || !err.code.startsWith('ai_')) throw err;
      warnings.push(`${err.message} The plan was built without AI guidance.`);
    }
  }

  const result = planSyllabus({
    windows, courses: courses.data ?? [], topics: topicRows, exams, tasks: otherTasks, nowMs: now, sessionMin, breakMin,
    courseWeights: weights, dayKey: (ms) => isoDate(localDate(ms, tz)),
  });
  if (result.items.length === 0) throw Errors.unprocessable('Your availability is too short or too late for the current deadlines.', undefined, 'nothing_to_plan');

  for (const u of result.unscheduled) {
    const when = u.deadline_ms ? ` before ${u.deadline_title ?? 'the deadline'} on ${new Date(u.deadline_ms).toISOString().slice(0, 10)}` : '';
    warnings.push(`${u.course}: ${u.topics.length} topic${u.topics.length === 1 ? '' : 's'} do not fit${when}. Add more availability or shorten the sessions.`);
  }
  if (!summary) summary = `Each subject is covered topic by topic in syllabus order, so every exam's syllabus is finished before its date where your free time allows. Sessions are ${sessionMin} minutes with ${breakMin}-minute breaks.`;

  await admin.from('study_plans').update({ status: 'superseded' }).eq('user_id', uid).eq('status', 'active');
  const first = localDate(result.items[0]!.start_ms, tz);
  const last = localDate(result.items[result.items.length - 1]!.end_ms, tz);
  const planRes = await admin.from('study_plans').insert({
    user_id: uid, start_date: isoDate(first), end_date: isoDate(last), status: 'active', source,
    summary: [summary, ...tips.map((t) => `• ${t}`)].join('\n'), model: source === 'ai' ? env.GEMINI_MODEL : null,
  }).select('*').single();
  if (planRes.error) throw fromPg(planRes.error);

  const rows = result.items.map((i) => ({
    user_id: uid, plan_id: planRes.data.id, course_id: i.course_id, topic_id: i.topic_id, task_id: i.task_id, title: i.title,
    start_at: new Date(i.start_ms).toISOString(), end_at: new Date(i.end_ms).toISOString(), status: 'planned', reason: i.reason,
  }));
  for (let i = 0; i < rows.length; i += 200) {
    const ins = await admin.from('plan_items').insert(rows.slice(i, i + 200));
    if (ins.error) throw fromPg(ins.error);
  }

  await emitEvent(uid, 'plan.generated', { plan_id: planRes.data.id, source, items: rows.length, start_date: planRes.data.start_date, end_date: planRes.data.end_date });
  return {
    plan: planRes.data, items_count: rows.length,
    meta: { source, sessions: result.sessions, days, unscheduled: result.unscheduled.map((u) => ({ course: u.course, topics: u.topics.length })), ...(warnings.length ? { warning: warnings.join(' ') } : {}) },
  };
}
