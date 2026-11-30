import { Router, type Request } from 'express';
import { z } from 'zod';
import { requireScope } from '../middleware/auth';
import { check, must } from '../lib/errors';
import { courseStanding, gradeFor, whatIf, type Component, type Grade } from '../lib/gpa';
import { doc } from '../openapi';

export const academics = Router();
const uuid = z.string().uuid();

async function load(req: Request) {
  const id = uuid.parse(req.params.id);
  const uid = req.auth.userId;
  const course = must(await req.db.from('courses').select('id,name,code,credits,target_grade_pct').eq('id', id).eq('user_id', uid).maybeSingle());
  const comps = await req.db.from('assessment_components').select('id,name,weight_pct,max_score,kind').eq('course_id', id).eq('user_id', uid).order('created_at');
  check(comps);
  const ids = (comps.data ?? []).map((c) => c.id);
  const grades = ids.length ? await req.db.from('grades').select('component_id,score').eq('user_id', uid).in('component_id', ids) : { data: [], error: null };
  check(grades);
  return { course, components: (comps.data ?? []) as Array<Component & { kind: string }>, grades: (grades.data ?? []) as Grade[] };
}

function present(course: any, components: Array<Component & { kind: string }>, grades: Grade[], standing = courseStanding(components, grades, Number(course.target_grade_pct))) {
  const scores = new Map(grades.map((g) => [g.component_id, g.score]));
  return {
    course, standing,
    grade: standing.current_pct === null ? null : { points: gradeFor(standing.current_pct).points, letter: gradeFor(standing.current_pct).letter },
    components: components.map((c) => ({ ...c, score: scores.get(c.id) ?? null, pct: scores.has(c.id) ? Math.round((scores.get(c.id)! / c.max_score) * 1000) / 10 : null })),
  };
}

academics.get('/courses/:id/standing', requireScope('grades:read'), async (req, res) => {
  const { course, components, grades } = await load(req);
  res.json({ data: present(course, components, grades) });
});
doc({ method: 'get', path: '/courses/:id/standing', tag: 'Grades', scope: 'grades:read',
  summary: 'Current standing for a course',
  description: 'Weighted result so far, the best and worst possible final percentage, and the average needed on the remaining assessments to reach the course target.' });

const bulkBody = z.object({
  topics: z.array(z.object({ title: z.string().min(1).max(160), module: z.string().max(160).nullish(), est_minutes: z.number().int().min(5).max(1200).nullish() })).min(1).max(400),
}).strict();

academics.post('/courses/:id/topics/bulk', requireScope('courses:write'), async (req, res) => {
  const { topics } = bulkBody.parse(req.body);
  const id = uuid.parse(req.params.id);
  const uid = req.auth.userId;
  must(await req.db.from('courses').select('id').eq('id', id).eq('user_id', uid).maybeSingle());
  const existing = await req.db.from('course_topics').select('title,position').eq('course_id', id).eq('user_id', uid);
  check(existing);
  const have = new Set((existing.data ?? []).map((t) => String(t.title).toLowerCase()));
  let position = Math.max(-1, ...(existing.data ?? []).map((t) => Number(t.position))) + 1;
  const rows = topics.filter((t) => { const k = t.title.toLowerCase(); if (have.has(k)) return false; have.add(k); return true; })
    .map((t) => ({ user_id: uid, course_id: id, title: t.title, module: t.module ?? null, est_minutes: t.est_minutes ?? null, status: 'not_started', confidence: 3, position: position++ }));
  for (let i = 0; i < rows.length; i += 200) check(await req.db.from('course_topics').insert(rows.slice(i, i + 200)));
  res.status(201).json({ data: { created: rows.length, skipped_duplicates: topics.length - rows.length } });
});
doc({ method: 'post', path: '/courses/:id/topics/bulk', tag: 'Academics', scope: 'courses:write', body: bulkBody, status: 201,
  summary: 'Add many syllabus topics at once', description: 'Appends topics (with optional module and time estimate) after the existing ones. Topics whose title already exists in the course are skipped.' });

const whatIfBody = z.object({
  scores: z.array(z.object({ component_id: uuid, score: z.number().min(0).max(10000) })).min(1).max(50),
}).strict();

academics.post('/courses/:id/what-if', requireScope('grades:read'), async (req, res) => {
  const { scores } = whatIfBody.parse(req.body);
  const { course, components, grades } = await load(req);
  const known = new Set(components.map((c) => c.id));
  const hypothetical = scores.filter((s) => known.has(s.component_id)).map((s) => ({ component_id: s.component_id, score: s.score }));
  const standing = whatIf(components, grades, hypothetical, Number(course.target_grade_pct));
  const merged = [...new Map([...grades, ...hypothetical].map((g) => [g.component_id, g])).values()];
  res.json({ data: present(course, components, merged, standing) });
});
doc({ method: 'post', path: '/courses/:id/what-if', tag: 'Grades', scope: 'grades:read', body: whatIfBody,
  summary: 'Simulate scores without saving them', description: 'Nothing is stored. Use it to see what an upcoming result would do to the final percentage.' });
