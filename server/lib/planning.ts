import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { admin } from './supabase';
import { AppError, Errors, check, fromPg } from './errors';
import { buildWindows, buildWorkItems, fallbackSchedule, validateAiItems, type PlannedItem } from './scheduler';
import { isValidTimeZone, isoDate, localDate, zonedToUtcMs } from './time';
import { aiStudyPlan } from './ai/features';
import { emitEvent } from './webhooks';
import { env } from '../config';

export const generateBody = z.object({
  start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  days: z.number().int().min(1).max(14).default(7),
  mode: z.enum(['ai', 'fallback']).default('ai'),
  focus_notes: z.string().max(500).optional(),
}).strict();
export type GenerateBody = z.infer<typeof generateBody>;

/** Builds and stores a study plan. Shared by POST /plans/generate and the AI setup flow. */
export async function generatePlan(db: SupabaseClient, uid: string, body: GenerateBody) {
  const now = Date.now();

  const [profile, slots, courses, topics, tasks, sessions] = await Promise.all([
    db.from('profiles').select('timezone').eq('id', uid).maybeSingle(),
    db.from('availability_slots').select('weekday,start_minute,end_minute').eq('user_id', uid),
    db.from('courses').select('id,name,credits').eq('user_id', uid),
    db.from('course_topics').select('id,course_id,title,status,confidence').eq('user_id', uid).neq('status', 'mastered').limit(60),
    db.from('tasks').select('id,course_id,title,kind,priority,due_at,estimated_minutes,status').eq('user_id', uid).neq('status', 'done').limit(80),
    db.from('study_sessions').select('course_id,duration_minutes').eq('user_id', uid).gte('started_at', new Date(now - 14 * 86_400_000).toISOString()),
  ]);
  for (const r of [profile, slots, courses, topics, tasks, sessions]) check(r);

  const tz = profile.data?.timezone && isValidTimeZone(profile.data.timezone) ? profile.data.timezone : 'UTC';
  let fromMs = now;
  if (body.start_date) {
    const [y, m, d] = body.start_date.split('-').map(Number) as [number, number, number];
    fromMs = Math.max(now, zonedToUtcMs(y, m, d, 0, tz));
  }
  const windows = buildWindows(slots.data ?? [], tz, fromMs, body.days);
  if (windows.length === 0) throw Errors.unprocessable('Add weekly availability first so the planner knows when you can study.', undefined, 'no_availability');

  const work = buildWorkItems({ courses: courses.data ?? [], topics: topics.data ?? [], tasks: tasks.data ?? [], nowMs: now });
  if (work.length === 0) throw Errors.unprocessable('There is nothing to plan yet. Add topics or tasks first.', undefined, 'nothing_to_plan');

  const known = {
    courses: new Set((courses.data ?? []).map((c) => c.id as string)),
    topics: new Set((topics.data ?? []).map((t) => t.id as string)),
    tasks: new Set((tasks.data ?? []).map((t) => t.id as string)),
    dueByTask: new Map((tasks.data ?? []).filter((t) => t.due_at).map((t) => [t.id as string, Date.parse(t.due_at)])),
  };

  let items: PlannedItem[] = [];
  let source: 'ai' | 'fallback' = 'fallback';
  let summary = '';
  let warning: string | undefined;
  let dropped = 0;

  if (body.mode === 'ai') {
    try {
      const minutesByCourse = new Map<string, number>();
      for (const s of sessions.data ?? []) if (s.course_id) minutesByCourse.set(s.course_id, (minutesByCourse.get(s.course_id) ?? 0) + s.duration_minutes);
      const ai = await aiStudyPlan(uid, {
        today: isoDate(localDate(now, tz)), timezone: tz,
        availability_windows: windows.map((w) => ({ start: new Date(w.start).toISOString(), end: new Date(w.end).toISOString() })),
        courses: (courses.data ?? []).map((c) => ({ id: c.id, name: c.name, credits: c.credits, minutes_studied_last_14_days: minutesByCourse.get(c.id) ?? 0 })),
        topics: (topics.data ?? []).map((t) => ({ id: t.id, course_id: t.course_id, title: t.title, status: t.status, confidence_1_to_5: t.confidence })),
        tasks: (tasks.data ?? []).map((t) => ({ id: t.id, course_id: t.course_id, title: t.title, kind: t.kind, priority: t.priority, due_at: t.due_at, estimated_minutes: t.estimated_minutes })),
        student_notes: body.focus_notes ?? null,
      });
      const checked = validateAiItems(ai.items as any, windows, known);
      dropped = checked.dropped;
      if (checked.valid.length > 0 && checked.valid.length >= Math.ceil(ai.items.length / 2)) {
        items = checked.valid; source = 'ai'; summary = ai.summary;
      } else {
        warning = 'The AI schedule did not fit your availability, so a rule-based schedule was used instead.';
      }
    } catch (err) {
      if (!(err instanceof AppError) || !err.code.startsWith('ai_')) throw err;
      warning = `${err.message} A rule-based schedule was used instead.`;
    }
  }
  if (source === 'fallback') {
    items = fallbackSchedule(windows, work);
    summary = 'Sessions are placed in your free time, prioritising near deadlines, exams and topics where your confidence is lowest.';
    if (items.length === 0) throw Errors.unprocessable('Your availability is too short or too late for the current deadlines.', undefined, 'nothing_to_plan');
  }

  await admin.from('study_plans').update({ status: 'superseded' }).eq('user_id', uid).eq('status', 'active');
  const start = localDate(items[0]!.start_ms, tz);
  const end = localDate(items[items.length - 1]!.end_ms, tz);
  const planRes = await admin.from('study_plans').insert({
    user_id: uid, start_date: isoDate(start), end_date: isoDate(end), status: 'active', source, summary,
    model: source === 'ai' ? env.GEMINI_MODEL : null,
  }).select('*').single();
  if (planRes.error) throw fromPg(planRes.error);

  const rows = items.map((i) => ({
    user_id: uid, plan_id: planRes.data.id, course_id: i.course_id, topic_id: i.topic_id, task_id: i.task_id, title: i.title,
    start_at: new Date(i.start_ms).toISOString(), end_at: new Date(i.end_ms).toISOString(), status: 'planned', reason: i.reason,
  }));
  const inserted = await admin.from('plan_items').insert(rows).select('*').order('start_at');
  if (inserted.error) throw fromPg(inserted.error);

  await emitEvent(uid, 'plan.generated', { plan_id: planRes.data.id, source, items: rows.length, start_date: planRes.data.start_date, end_date: planRes.data.end_date });
  return { plan: planRes.data, items: inserted.data as any[], meta: { source, dropped_ai_items: dropped, ...(warning ? { warning } : {}) } };
}
