import type { SupabaseClient } from '@supabase/supabase-js';
import { check, fromPg } from '../errors';
import { emitEvent } from '../webhooks';
import { isValidTimeZone } from '../time';
import { resolveDue, toMin, type Draft } from './setupLogic';

const COLORS = ['#A5AFFF', '#7FD8B5', '#FF9CB4', '#FFE066', '#FFB86B', '#8ED1FC'];

export interface SetupSummary {
  courses_created: number; courses_reused: number; topics: number; modules: number; components: number; grades: number;
  exams: number; tasks: number; availability_slots: number; daily_goal_set: boolean; session_set: boolean;
}

/**
 * Turns the approved draft into real rows. Existing courses (same name) are reused and duplicates are skipped,
 * so running it twice never doubles your data. If anything fails midway, everything created by this run is removed.
 */
export async function applySetup(db: SupabaseClient, uid: string, draft: Draft): Promise<SetupSummary> {
  const made = { courses: [] as string[], topics: [] as string[], components: [] as string[], grades: [] as string[], tasks: [] as string[], slots: [] as string[] };
  const taskEvents: unknown[] = [];
  const gradeEvents: unknown[] = [];
  const summary: SetupSummary = { courses_created: 0, courses_reused: 0, topics: 0, modules: 0, components: 0, grades: 0, exams: 0, tasks: 0, availability_slots: 0, daily_goal_set: false, session_set: false };

  try {
    const profile = await db.from('profiles').select('timezone').eq('id', uid).maybeSingle();
    check(profile);
    const tz = profile.data?.timezone && isValidTimeZone(profile.data.timezone) ? profile.data.timezone : 'UTC';

    const existing = await db.from('courses').select('id,name').eq('user_id', uid);
    check(existing);
    const byName = new Map<string, string>((existing.data ?? []).map((c) => [String(c.name).trim().toLowerCase(), c.id as string]));
    const courseId = new Map<string, string>();

    for (const [i, c] of draft.courses.entries()) {
      const key = c.name.trim().toLowerCase();
      let id = byName.get(key);
      const isNew = !id;
      if (!id) {
        const ins = await db.from('courses').insert({
          user_id: uid, name: c.name.trim(), code: c.code ?? null, credits: c.credits ?? 3, target_grade_pct: c.target_pct ?? 75, color: COLORS[(existing.data?.length ?? 0 + i) % COLORS.length],
        }).select('id').single();
        if (ins.error) throw fromPg(ins.error);
        id = ins.data.id as string;
        made.courses.push(id);
        byName.set(key, id);
        summary.courses_created++;
      } else summary.courses_reused++;
      courseId.set(key, id);

      const haveTopics = new Set<string>();
      let topicCount = 0;
      const haveComps = new Set<string>();
      if (!isNew) {
        const [t, k] = await Promise.all([
          db.from('course_topics').select('title').eq('user_id', uid).eq('course_id', id),
          db.from('assessment_components').select('name').eq('user_id', uid).eq('course_id', id),
        ]);
        check(t); check(k);
        (t.data ?? []).forEach((x) => haveTopics.add(String(x.title).toLowerCase()));
        topicCount = (t.data ?? []).length;
        (k.data ?? []).forEach((x) => haveComps.add(String(x.name).toLowerCase()));
      }

      const topicRows = c.topics.filter((t) => !haveTopics.has(t.title.toLowerCase()))
        .map((t, pos) => ({ user_id: uid, course_id: id!, title: t.title, module: t.module ?? null, est_minutes: t.est_minutes ?? null, status: 'not_started', confidence: t.confidence, position: topicCount + pos }));
      if (topicRows.length) {
        const r = await db.from('course_topics').insert(topicRows).select('id');
        if (r.error) throw fromPg(r.error);
        made.topics.push(...(r.data ?? []).map((x) => x.id as string));
        summary.topics += topicRows.length;
        summary.modules += new Set(topicRows.map((t) => t.module ?? '')).size;
      }

      const compRows = c.components.filter((k) => !haveComps.has(k.name.toLowerCase()))
        .map((k) => ({ user_id: uid, course_id: id!, name: k.name, weight_pct: k.weight_pct, max_score: k.max_score, kind: k.kind }));
      if (compRows.length) {
        const r = await db.from('assessment_components').insert(compRows).select('id,name,max_score');
        if (r.error) throw fromPg(r.error);
        made.components.push(...(r.data ?? []).map((x) => x.id as string));
        summary.components += compRows.length;

        const gradeRows = (r.data ?? []).flatMap((row) => {
          const src = c.components.find((k) => k.name === row.name);
          return src?.score != null ? [{ user_id: uid, component_id: row.id as string, score: Math.min(src.score, Number(row.max_score)) }] : [];
        });
        if (gradeRows.length) {
          const g = await db.from('grades').insert(gradeRows).select('id,component_id,score');
          if (g.error) throw fromPg(g.error);
          made.grades.push(...(g.data ?? []).map((x) => x.id as string));
          gradeEvents.push(...(g.data ?? []));
          summary.grades += gradeRows.length;
        }
      }
    }

    if (draft.tasks.length) {
      const have = await db.from('tasks').select('title').eq('user_id', uid).limit(1000);
      check(have);
      const titles = new Set((have.data ?? []).map((t) => String(t.title).toLowerCase()));
      const rows = draft.tasks.filter((t) => !titles.has(t.title.toLowerCase())).map((t) => ({
        user_id: uid, title: t.title, kind: t.kind, priority: t.priority, status: 'todo',
        course_id: t.course ? courseId.get(t.course.trim().toLowerCase()) ?? null : null,
        due_at: resolveDue(t.due_date, t.due_time, tz), estimated_minutes: t.estimated_minutes ?? null,
      }));
      if (rows.length) {
        const r = await db.from('tasks').insert(rows).select('*');
        if (r.error) throw fromPg(r.error);
        made.tasks.push(...(r.data ?? []).map((x) => x.id as string));
        taskEvents.push(...(r.data ?? []));
        summary.tasks = rows.length;
      }
    }

    if (draft.exams.length) {
      const have = await db.from('tasks').select('title').eq('user_id', uid).eq('kind', 'exam').limit(500);
      check(have);
      const titles = new Set((have.data ?? []).map((t) => String(t.title).toLowerCase()));
      const rows = draft.exams.flatMap((e) => {
        const title = e.title.toLowerCase().includes(e.course.toLowerCase()) ? e.title : `${e.course} ${e.title}`;
        if (titles.has(title.toLowerCase())) return [];
        return [{
          user_id: uid, title, kind: 'exam', exam_type: e.exam_type, covers_modules: e.covers, priority: 'high', status: 'todo',
          course_id: courseId.get(e.course.trim().toLowerCase()) ?? null, due_at: resolveDue(e.date, e.time ?? '09:00', tz),
        }];
      });
      if (rows.length) {
        const r = await db.from('tasks').insert(rows).select('*');
        if (r.error) throw fromPg(r.error);
        made.tasks.push(...(r.data ?? []).map((x) => x.id as string));
        taskEvents.push(...(r.data ?? []));
        summary.exams = rows.length;
      }
    }

    if (draft.availability.length) {
      const have = await db.from('availability_slots').select('weekday,start_minute,end_minute').eq('user_id', uid);
      check(have);
      const keys = new Set((have.data ?? []).map((s) => `${s.weekday}-${s.start_minute}-${s.end_minute}`));
      const rows = draft.availability
        .map((s) => ({ user_id: uid, weekday: s.weekday, start_minute: toMin(s.start), end_minute: toMin(s.end) }))
        .filter((s) => !keys.has(`${s.weekday}-${s.start_minute}-${s.end_minute}`));
      if (rows.length) {
        const r = await db.from('availability_slots').insert(rows).select('id');
        if (r.error) throw fromPg(r.error);
        made.slots.push(...(r.data ?? []).map((x) => x.id as string));
        summary.availability_slots = rows.length;
      }
    }

    const prefs: Record<string, number> = {};
    if (draft.daily_goal_minutes != null) prefs.daily_goal_minutes = draft.daily_goal_minutes;
    if (draft.session_minutes != null) { prefs.session_minutes = draft.session_minutes; prefs.break_minutes = draft.break_minutes ?? 10; }
    if (Object.keys(prefs).length) {
      check(await db.from('profiles').update(prefs).eq('id', uid));
      summary.daily_goal_set = draft.daily_goal_minutes != null;
      summary.session_set = draft.session_minutes != null;
    }
  } catch (err) {
    // Undo everything this run created, children first.
    for (const [table, ids] of [['grades', made.grades], ['assessment_components', made.components], ['course_topics', made.topics], ['tasks', made.tasks], ['availability_slots', made.slots], ['courses', made.courses]] as const) {
      if (ids.length) await db.from(table).delete().in('id', ids).eq('user_id', uid);
    }
    throw err;
  }

  for (const t of taskEvents) await emitEvent(uid, 'task.created', t);
  for (const g of gradeEvents) await emitEvent(uid, 'grade.added', g);
  return summary;
}
