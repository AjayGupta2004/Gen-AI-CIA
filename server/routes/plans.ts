import { Router } from 'express';
import { z } from 'zod';
import { assertScopes, requireScope } from '../middleware/auth';
import { check, must } from '../lib/errors';
import { groupBy } from '../lib/collections';
import { generateBody, generatePlan } from '../lib/planning';
import { byPrincipal, rateLimit } from '../lib/ratelimit';
import { doc } from '../openapi';

export const plans = Router();
const uuid = z.string().uuid();

plans.get('/coverage', requireScope('planner:read'), async (req, res) => {
  const uid = req.auth.userId;
  const now = new Date().toISOString();
  const [courses, topics, plan, exams] = await Promise.all([
    req.db.from('courses').select('id,name,color').eq('user_id', uid),
    req.db.from('course_topics').select('id,course_id,status').eq('user_id', uid),
    req.db.from('study_plans').select('id').eq('user_id', uid).eq('status', 'active').order('created_at', { ascending: false }).limit(1).maybeSingle(),
    req.db.from('tasks').select('id,course_id,title,due_at,exam_type').eq('user_id', uid).eq('kind', 'exam').neq('status', 'done').gt('due_at', now).order('due_at'),
  ]);
  for (const r of [courses, topics, plan, exams]) check(r);
  const items = plan.data
    ? await req.db.from('plan_items').select('topic_id,status,start_at,end_at').eq('plan_id', plan.data.id).eq('user_id', uid).not('topic_id', 'is', null)
    : { data: [] as Array<Record<string, any>>, error: null };
  check(items);

  const topicsByCourse = groupBy(topics.data ?? [], (t) => t.course_id as string);
  const nextExam = new Map<string, Record<string, any>>();
  for (const e of exams.data ?? []) if (e.course_id && !nextExam.has(e.course_id)) nextExam.set(e.course_id, e);
  const planned = new Map<string, { slots: Set<string>; done: Set<string>; minutes: number; last: number }>();
  const courseOfTopic = new Map((topics.data ?? []).map((t) => [t.id as string, t.course_id as string]));
  for (const i of items.data ?? []) {
    const cid = courseOfTopic.get(i.topic_id as string);
    if (!cid || i.status === 'skipped') continue;
    const c = planned.get(cid) ?? { slots: new Set<string>(), done: new Set<string>(), minutes: 0, last: 0 };
    c.slots.add(i.topic_id as string);
    if (i.status === 'done') c.done.add(i.topic_id as string);
    c.minutes += (Date.parse(i.end_at as string) - Date.parse(i.start_at as string)) / 60_000;
    c.last = Math.max(c.last, Date.parse(i.end_at as string));
    planned.set(cid, c);
  }
  const data = (courses.data ?? []).map((c) => {
    const list = topicsByCourse.get(c.id) ?? [];
    const open = list.filter((t) => t.status !== 'mastered');
    const p = planned.get(c.id);
    const exam = nextExam.get(c.id);
    const planned_topics = open.filter((t) => p?.slots.has(t.id)).length;
    return {
      course_id: c.id, name: c.name, color: c.color,
      topics_total: list.length, topics_mastered: list.length - open.length, topics_planned: planned_topics, topics_done: p?.done.size ?? 0,
      planned_minutes: Math.round(p?.minutes ?? 0),
      next_exam: exam ? { id: exam.id, title: exam.title, due_at: exam.due_at, exam_type: exam.exam_type } : null,
      fits: planned_topics >= open.length && (!exam || !p || p.last <= Date.parse(exam.due_at)),
    };
  });
  res.json({ data });
});
doc({ method: 'get', path: '/plans/coverage', tag: 'Planner', summary: 'Syllabus coverage per subject', scope: 'planner:read',
  description: 'For each course: topics in the syllabus, how many are scheduled or done in the active plan, the next exam, and whether everything is scheduled before it.' });

plans.get('/:id', requireScope('planner:read'), async (req, res) => {
  const id = uuid.parse(req.params.id);
  const plan = must(await req.db.from('study_plans').select('*').eq('id', id).eq('user_id', req.auth.userId).maybeSingle());
  const items = await req.db.from('plan_items').select('*').eq('plan_id', id).eq('user_id', req.auth.userId).order('start_at');
  check(items);
  res.json({ data: { ...plan, items: items.data ?? [] } });
});
doc({ method: 'get', path: '/plans/:id', tag: 'Planner', summary: 'Get a study plan with its items', scope: 'planner:read' });

plans.post('/generate', requireScope('planner:write'), rateLimit('plan-generate', 6, 60, byPrincipal), async (req, res) => {
  const body = generateBody.parse(req.body ?? {});
  if (body.mode === 'ai') assertScopes(req, 'ai:generate');
  const { plan, items_count, meta } = await generatePlan(req.db, req.auth.userId, body);
  res.status(201).json({ data: { ...plan, items_count }, meta });
});
doc({ method: 'post', path: '/plans/generate', tag: 'Planner', scope: 'planner:write', body: generateBody, status: 201,
  summary: 'Generate a study plan',
  description: 'Builds a syllabus-aware schedule inside your weekly availability: every subject is covered topic by topic, in syllabus order, before its exam dates. Without `days` it plans until the last exam. With `mode: "ai"` (also needs `ai:generate`) Gemini sets the emphasis between subjects and explains the strategy; if it is unavailable the plan is still built and `meta.warning` says so. `meta.unscheduled` lists topics that do not fit before their exam.' });
