import { Router } from 'express';
import { z } from 'zod';
import { resourceRouter, type ResourceConfig } from './resource';
import { Errors, must } from '../lib/errors';
import { emitEvent } from '../lib/webhooks';

const uuid = z.string().uuid();
const ts = z.string().datetime({ offset: true });
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a hex colour like #A5AFFF');

const configs: ResourceConfig[] = [
  {
    path: 'terms', table: 'terms', tag: 'Academics', group: 'courses',
    schema: z.object({ name: z.string().min(1).max(80), start_date: date.nullish(), end_date: date.nullish(), is_current: z.boolean().default(false) }),
  },
  {
    path: 'courses', table: 'courses', tag: 'Academics', group: 'courses', filters: ['term_id'], fk: { term_id: 'terms' },
    schema: z.object({
      term_id: uuid.nullish(), code: z.string().max(20).nullish(), name: z.string().min(1).max(120),
      credits: z.number().min(0).max(12).default(3), color: color.default('#A5AFFF'),
      target_grade_pct: z.number().min(0).max(100).default(75),
    }),
  },
  {
    path: 'topics', table: 'course_topics', tag: 'Academics', group: 'courses', filters: ['course_id', 'status'], fk: { course_id: 'courses' },
    schema: z.object({
      course_id: uuid, title: z.string().min(1).max(160), module: z.string().max(160).nullish(),
      status: z.enum(['not_started', 'learning', 'revising', 'mastered']).default('not_started'),
      confidence: z.number().int().min(1).max(5).default(3), position: z.number().int().min(0).max(100000).default(0),
      est_minutes: z.number().int().min(5).max(1200).nullish(), last_studied_at: ts.nullish(),
    }),
  },
  {
    path: 'assessment-components', table: 'assessment_components', tag: 'Grades', group: 'grades', filters: ['course_id'], fk: { course_id: 'courses' },
    schema: z.object({
      course_id: uuid, name: z.string().min(1).max(80), weight_pct: z.number().gt(0).max(100),
      max_score: z.number().gt(0).max(10000).default(100), kind: z.enum(['cia', 'exam', 'assignment', 'lab', 'other']).default('other'),
    }),
  },
  {
    path: 'grades', table: 'grades', tag: 'Grades', group: 'grades', filters: ['component_id'], fk: { component_id: 'assessment_components' },
    schema: z.object({ component_id: uuid, score: z.number().min(0).max(10000), notes: z.string().max(500).nullish(), recorded_at: ts.optional() }),
    async validate(req, body, prev) {
      if (body.score === undefined) return;
      const componentId = (body.component_id ?? prev?.component_id) as string;
      const c = must(await req.db.from('assessment_components').select('max_score').eq('id', componentId).eq('user_id', req.auth.userId).maybeSingle());
      if (body.score > Number(c.max_score)) throw Errors.unprocessable('Score exceeds the maximum for this component', [{ path: 'score', message: `Maximum is ${c.max_score}` }]);
    },
    events: { created: 'grade.added' },
  },
  {
    path: 'tasks', table: 'tasks', tag: 'Planner', group: 'tasks', filters: ['course_id', 'status', 'kind', 'priority'], range: { column: 'due_at' }, fk: { course_id: 'courses' },
    schema: z.object({
      course_id: uuid.nullish(), title: z.string().min(1).max(160), description: z.string().max(2000).nullish(),
      kind: z.enum(['assignment', 'exam', 'lab', 'quiz', 'project', 'other']).default('assignment'),
      priority: z.enum(['low', 'medium', 'high']).default('medium'),
      status: z.enum(['todo', 'in_progress', 'done']).default('todo'),
      due_at: ts.nullish(), estimated_minutes: z.number().int().min(5).max(2400).nullish(),
      exam_type: z.enum(['internal', 'mid_sem', 'end_sem', 'practical', 'other']).nullish(),
      covers_modules: z.array(z.string().min(1).max(160)).max(30).default([]),
    }),
    prepareCreate: (b) => ({ ...b, completed_at: b.status === 'done' ? new Date().toISOString() : null }),
    prepareUpdate: (patch, prev) => {
      if (patch.status === 'done' && prev.status !== 'done') return { ...patch, completed_at: new Date().toISOString() };
      if (patch.status && patch.status !== 'done') return { ...patch, completed_at: null };
      return patch;
    },
    events: { created: 'task.created', updated: (prev, next) => (prev.status !== 'done' && next.status === 'done' ? 'task.completed' : null) },
  },
  {
    path: 'availability', table: 'availability_slots', tag: 'Planner', group: 'planner', filters: ['weekday'],
    schema: z.object({ weekday: z.number().int().min(0).max(6), start_minute: z.number().int().min(0).max(1439), end_minute: z.number().int().min(1).max(1440) }),
    validate(_req, body, prev) {
      const s = body.start_minute ?? prev?.start_minute;
      const e = body.end_minute ?? prev?.end_minute;
      if (s !== undefined && e !== undefined && e - s < 15) throw Errors.unprocessable('A slot must be at least 15 minutes long', [{ path: 'end_minute', message: 'end_minute must be at least 15 minutes after start_minute' }]);
    },
  },
  {
    path: 'sessions', table: 'study_sessions', tag: 'Planner', group: 'sessions', filters: ['course_id', 'topic_id', 'task_id', 'source'], range: { column: 'started_at' },
    fk: { course_id: 'courses', topic_id: 'course_topics', task_id: 'tasks' },
    schema: z.object({
      course_id: uuid.nullish(), topic_id: uuid.nullish(), task_id: uuid.nullish(), started_at: ts,
      duration_minutes: z.number().int().min(1).max(720), focus_rating: z.number().int().min(1).max(5).nullish(),
      notes: z.string().max(1000).nullish(), source: z.enum(['timer', 'manual', 'plan']).default('manual'),
    }),
    events: { created: 'session.logged' },
  },
  {
    path: 'notes', table: 'notes', tag: 'Notes and AI', group: 'notes', filters: ['course_id'], fk: { course_id: 'courses' },
    schema: z.object({ course_id: uuid.nullish(), title: z.string().min(1).max(160), content: z.string().max(20000).default('') }),
  },
  {
    path: 'plan-items', table: 'plan_items', tag: 'Planner', group: 'planner', filters: ['plan_id', 'status', 'course_id', 'topic_id'], range: { column: 'start_at' },
    // Ticking a session off logs the study time (streak, analytics) and moves the topic forward; un-ticking undoes it.
    async afterUpdate(req, prev, next) {
      if (prev.status === next.status) return;
      const uid = req.auth.userId;
      if (next.status === 'done') {
        const minutes = Math.min(720, Math.max(1, Math.round((Date.parse(next.end_at) - Date.parse(next.start_at)) / 60_000)));
        const s = await req.db.from('study_sessions').insert({ user_id: uid, course_id: next.course_id, topic_id: next.topic_id, task_id: next.task_id, started_at: next.start_at, duration_minutes: minutes, source: 'plan' }).select('*').single();
        if (!s.error && s.data) {
          await req.db.from('plan_items').update({ session_id: s.data.id }).eq('id', next.id).eq('user_id', uid);
          await emitEvent(uid, 'session.logged', s.data);
        }
        if (next.topic_id) {
          await req.db.from('course_topics').update({ last_studied_at: new Date().toISOString() }).eq('id', next.topic_id).eq('user_id', uid);
          await req.db.from('course_topics').update({ status: 'learning' }).eq('id', next.topic_id).eq('user_id', uid).eq('status', 'not_started');
        }
      } else if (prev.status === 'done' && prev.session_id) {
        await req.db.from('study_sessions').delete().eq('id', prev.session_id).eq('user_id', uid);
      }
    },
    fk: { plan_id: 'study_plans', course_id: 'courses', topic_id: 'course_topics', task_id: 'tasks' },
    schema: z.object({
      plan_id: uuid, course_id: uuid.nullish(), topic_id: uuid.nullish(), task_id: uuid.nullish(), title: z.string().min(1).max(160),
      start_at: ts, end_at: ts, status: z.enum(['planned', 'done', 'skipped']).default('planned'), reason: z.string().max(240).nullish(),
    }),
    validate(_req, body, prev) {
      const s = Date.parse(body.start_at ?? prev?.start_at);
      const e = Date.parse(body.end_at ?? prev?.end_at);
      if (Number.isFinite(s) && Number.isFinite(e) && e <= s) throw Errors.unprocessable('end_at must be after start_at');
    },
  },
  {
    path: 'plans', table: 'study_plans', tag: 'Planner', group: 'planner', filters: ['status'], methods: ['list', 'delete'], schema: z.object({
      start_date: date, end_date: date, status: z.enum(['active', 'superseded']), source: z.enum(['ai', 'fallback']), summary: z.string().nullish(), model: z.string().nullish(),
    }),
  },
  {
    path: 'quizzes', table: 'quizzes', tag: 'Notes and AI', group: 'notes', filters: ['course_id'], methods: ['list', 'get', 'delete'], schema: z.object({
      course_id: uuid.nullish(), title: z.string(), questions: z.array(z.any()),
    }),
  },
];

export const resourceRouters = new Map(configs.map((c) => [c.path, resourceRouter(c)]));

export function mountResources(router: Router, skip: string[] = []) {
  for (const [path, r] of resourceRouters) if (!skip.includes(path)) router.use(`/${path}`, r);
}
