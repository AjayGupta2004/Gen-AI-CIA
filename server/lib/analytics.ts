import type { SupabaseClient } from '@supabase/supabase-js';
import { check } from './errors';
import { courseStanding, gradeFor, gradePointAverage, type Component, type Grade, type Standing } from './gpa';
import { isValidTimeZone, isoDate, localDate } from './time';
import { groupBy } from './collections';
import { topK } from './heap';
import type { Row } from '../types';

export interface Overview {
  generated_at: string;
  timezone: string;
  today: { minutes: number; goal_minutes: number; tasks_due: number; overdue: number };
  streak_days: number;
  totals: { minutes_7d: number; minutes_30d: number; sessions_30d: number; tasks_done_7d: number; tasks_open: number };
  hours_by_day: Array<{ date: string; minutes: number }>;
  hours_by_course: Array<{ course_id: string; name: string; color: string; minutes_30d: number; minutes_7d: number }>;
  courses: Array<{
    id: string; code: string | null; name: string; color: string; credits: number; target_pct: number;
    standing: Standing; grade: { points: number; letter: string } | null;
    topics: { total: number; mastered: number; avg_confidence: number | null };
  }>;
  gpa: { projected: number | null; scale: string };
  upcoming: Array<{ id: string; title: string; kind: string; due_at: string; course_id: string | null; priority: string }>;
  risks: Array<{ course_id: string; course: string; reason: string; detail: string }>;
}

const DAY = 86_400_000;

export interface OverviewRows {
  profile: Row; courses: Row[]; topics: Row[]; components: Row[]; grades: Row[]; tasks: Row[]; sessions: Row[];
}

/**
 * Everything is indexed once with hash maps (course -> components, component -> grade, course -> topics, ...),
 * so the whole overview is a handful of linear passes: O(n) instead of O(courses x n) repeated scans.
 */
export function buildOverview(d: OverviewRows & { nowMs: number }): Overview {
  const tz = isValidTimeZone(d.profile.timezone) ? d.profile.timezone : 'UTC';
  const now = d.nowMs;
  const dayKey = (ms: number) => isoDate(localDate(ms, tz));
  const todayKey = dayKey(now);

  // ---- study sessions: one pass ----
  const minutesByDay = new Map<string, number>();
  const byCourse = new Map<string, { m30: number; m7: number }>();
  let m7 = 0, m30 = 0;
  for (const s of d.sessions) {
    const t = Date.parse(s.started_at);
    const k = dayKey(t);
    minutesByDay.set(k, (minutesByDay.get(k) ?? 0) + s.duration_minutes);
    const in30 = now - t <= 30 * DAY;
    const in7 = now - t <= 7 * DAY;
    if (in30) m30 += s.duration_minutes;
    if (in7) m7 += s.duration_minutes;
    if (s.course_id && (in30 || in7)) {
      const c = byCourse.get(s.course_id) ?? { m30: 0, m7: 0 };
      if (in30) c.m30 += s.duration_minutes;
      if (in7) c.m7 += s.duration_minutes;
      byCourse.set(s.course_id, c);
    }
  }
  const hoursByDay = Array.from({ length: 14 }, (_, i) => {
    const date = dayKey(now - (13 - i) * DAY);
    return { date, minutes: minutesByDay.get(date) ?? 0 };
  });
  let streak = 0;
  for (let i = minutesByDay.get(todayKey) ? 0 : 1; i < 400; i++) {
    if ((minutesByDay.get(dayKey(now - i * DAY)) ?? 0) >= 10) streak++;
    else break;
  }

  // ---- tasks: one pass builds every view we need ----
  const open: Row[] = [];
  const upcomingTasks: Row[] = [];
  const overdueByCourse = new Map<string, number>();
  const nextExamByCourse = new Map<string, Row>();
  let overdue = 0, tasksDueToday = 0, doneWeek = 0;
  for (const t of d.tasks) {
    if (t.status === 'done') {
      if (t.completed_at && now - Date.parse(t.completed_at) <= 7 * DAY) doneWeek++;
      continue;
    }
    open.push(t);
    const due = t.due_at ? Date.parse(t.due_at) : NaN;
    if (!Number.isFinite(due)) continue;
    if (dayKey(due) === todayKey) tasksDueToday++;
    if (due < now) {
      overdue++;
      if (t.course_id) overdueByCourse.set(t.course_id, (overdueByCourse.get(t.course_id) ?? 0) + 1);
    } else {
      upcomingTasks.push(t);
      if (t.kind === 'exam' && t.course_id && due - now < 14 * DAY) {
        const cur = nextExamByCourse.get(t.course_id);
        if (!cur || due < Date.parse(cur.due_at)) nextExamByCourse.set(t.course_id, t);
      }
    }
  }
  const upcoming = topK(upcomingTasks, 6, (a, b) => Date.parse(a.due_at) < Date.parse(b.due_at));

  // ---- courses: hash-map joins ----
  const compsByCourse = groupBy(d.components, (c) => c.course_id as string);
  const topicsByCourse = groupBy(d.topics, (t) => t.course_id as string);
  const gradeByComponent = new Map<string, Row>(d.grades.map((g) => [g.component_id as string, g]));

  const courses = d.courses.map((c) => {
    const comps = (compsByCourse.get(c.id) ?? []) as Component[];
    const grades: Grade[] = [];
    for (const comp of comps) { const g = gradeByComponent.get(comp.id); if (g) grades.push(g as Grade); }
    const standing = courseStanding(comps, grades, Number(c.target_grade_pct));
    const topics = topicsByCourse.get(c.id) ?? [];
    let mastered = 0, confidence = 0;
    for (const t of topics) { if (t.status === 'mastered') mastered++; confidence += t.confidence; }
    const ref = standing.current_pct;
    return {
      id: c.id, code: c.code, name: c.name, color: c.color, credits: Number(c.credits), target_pct: Number(c.target_grade_pct),
      standing,
      grade: ref === null ? null : { points: gradeFor(ref).points, letter: gradeFor(ref).letter },
      topics: { total: topics.length, mastered, avg_confidence: topics.length ? Math.round((confidence / topics.length) * 10) / 10 : null },
    };
  });

  const risks: Overview['risks'] = [];
  for (const c of courses) {
    if (c.standing.status === 'at_risk' || c.standing.status === 'unreachable') {
      risks.push({ course_id: c.id, course: c.name, reason: 'grade_target',
        detail: `Needs ${c.standing.required_pct_on_remaining}% on the remaining assessments to reach the ${c.target_pct}% target.` });
    }
    const exam = nextExamByCourse.get(c.id);
    if (exam && c.topics.avg_confidence !== null && c.topics.avg_confidence < 2.5) {
      risks.push({ course_id: c.id, course: c.name, reason: 'exam_preparation',
        detail: `"${exam.title}" is within 14 days and average topic confidence is ${c.topics.avg_confidence}/5.` });
    }
    const late = overdueByCourse.get(c.id) ?? 0;
    if (late >= 3) risks.push({ course_id: c.id, course: c.name, reason: 'overdue_tasks', detail: `${late} tasks are overdue.` });
  }

  return {
    generated_at: new Date(now).toISOString(),
    timezone: tz,
    today: { minutes: minutesByDay.get(todayKey) ?? 0, goal_minutes: d.profile.daily_goal_minutes, tasks_due: tasksDueToday, overdue },
    streak_days: streak,
    totals: { minutes_7d: m7, minutes_30d: m30, sessions_30d: d.sessions.length, tasks_done_7d: doneWeek, tasks_open: open.length },
    hours_by_day: hoursByDay,
    hours_by_course: d.courses
      .map((c) => ({ course_id: c.id as string, name: c.name as string, color: c.color as string, minutes_30d: byCourse.get(c.id)?.m30 ?? 0, minutes_7d: byCourse.get(c.id)?.m7 ?? 0 }))
      .filter((c) => c.minutes_30d > 0).sort((a, b) => b.minutes_30d - a.minutes_30d),
    courses,
    gpa: { projected: gradePointAverage(courses.map((c) => ({ credits: c.credits, pct: c.standing.current_pct }))), scale: '10-point' },
    upcoming: upcoming.map((t) => ({ id: t.id, title: t.title, kind: t.kind, due_at: t.due_at, course_id: t.course_id, priority: t.priority })),
    risks,
  };
}

/** The seven queries behind the overview, all fired at once, selecting only the columns that are used. */
export async function fetchOverviewRows(db: SupabaseClient, userId: string, nowMs: number): Promise<OverviewRows> {
  const since = new Date(nowMs - 30 * DAY).toISOString();
  const [profile, courses, topics, components, grades, tasks, sessions] = await Promise.all([
    db.from('profiles').select('id,full_name,timezone,daily_goal_minutes,session_minutes,break_minutes').eq('id', userId).maybeSingle(),
    db.from('courses').select('id,code,name,color,credits,target_grade_pct').eq('user_id', userId),
    db.from('course_topics').select('course_id,status,confidence').eq('user_id', userId),
    db.from('assessment_components').select('id,course_id,name,weight_pct,max_score').eq('user_id', userId),
    db.from('grades').select('component_id,score').eq('user_id', userId),
    // Open tasks plus tasks finished recently; old completed tasks are never needed here.
    db.from('tasks').select('id,course_id,title,kind,priority,status,due_at,completed_at').eq('user_id', userId).or(`status.neq.done,completed_at.gte.${since}`),
    db.from('study_sessions').select('course_id,started_at,duration_minutes').eq('user_id', userId).gte('started_at', since),
  ]);
  for (const r of [profile, courses, topics, components, grades, tasks, sessions]) check(r);
  return {
    profile: profile.data ?? { timezone: 'UTC', daily_goal_minutes: 120 },
    courses: courses.data ?? [], topics: topics.data ?? [], components: components.data ?? [],
    grades: grades.data ?? [], tasks: tasks.data ?? [], sessions: sessions.data ?? [],
  };
}

export async function loadOverview(db: SupabaseClient, userId: string, nowMs = Date.now()): Promise<Overview> {
  return buildOverview({ ...(await fetchOverviewRows(db, userId, nowMs)), nowMs });
}

export interface DashboardData {
  overview: Overview;
  profile: Row;
  today_items: Row[];
  setup: Record<'courses' | 'topics' | 'components' | 'tasks' | 'availability' | 'plans' | 'sessions', boolean>;
}

const exists = (db: SupabaseClient, table: string, userId: string) => db.from(table).select('id').eq('user_id', userId).limit(1);

/** Everything the dashboard shows in ONE request: all queries run in parallel, so the page costs a single round trip. */
export async function loadDashboard(db: SupabaseClient, userId: string, email: string | null, nowMs = Date.now()): Promise<DashboardData> {
  const [rows, items, anyTask, anySlot, anyPlan, anySession] = await Promise.all([
    fetchOverviewRows(db, userId, nowMs),
    // A 72-hour window avoids needing the time zone before querying; the exact local day is cut out below.
    db.from('plan_items').select('id,plan_id,course_id,topic_id,task_id,title,start_at,end_at,status,reason').eq('user_id', userId)
      .gte('start_at', new Date(nowMs - 36 * 3600_000).toISOString()).lte('start_at', new Date(nowMs + 36 * 3600_000).toISOString()).order('start_at'),
    exists(db, 'tasks', userId), exists(db, 'availability_slots', userId), exists(db, 'study_plans', userId), exists(db, 'study_sessions', userId),
  ]);
  for (const r of [items, anyTask, anySlot, anyPlan, anySession]) check(r);

  const overview = buildOverview({ ...rows, nowMs });
  const todayKey = isoDate(localDate(nowMs, overview.timezone));
  return {
    overview,
    profile: { ...rows.profile, email },
    today_items: (items.data ?? []).filter((i) => isoDate(localDate(Date.parse(i.start_at), overview.timezone)) === todayKey),
    setup: {
      courses: rows.courses.length > 0, topics: rows.topics.length > 0, components: rows.components.length > 0,
      tasks: (anyTask.data ?? []).length > 0, availability: (anySlot.data ?? []).length > 0,
      plans: (anyPlan.data ?? []).length > 0, sessions: (anySession.data ?? []).length > 0,
    },
  };
}
