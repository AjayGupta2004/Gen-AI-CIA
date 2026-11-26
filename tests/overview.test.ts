import { describe, expect, it } from 'vitest';
import { buildOverview } from '../server/lib/analytics';

const NOW = Date.UTC(2026, 10, 18, 10, 0); // 18 Nov 2026, 15:30 in India
const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();

const data = {
  nowMs: NOW,
  profile: { timezone: 'Asia/Kolkata', daily_goal_minutes: 120 },
  courses: [
    { id: 'c1', code: 'DB', name: 'DBMS', color: '#A5AFFF', credits: 4, target_grade_pct: 80 },
    { id: 'c2', code: 'OS', name: 'Operating Systems', color: '#7FD8B5', credits: 3, target_grade_pct: 70 },
  ],
  topics: [
    { course_id: 'c1', status: 'mastered', confidence: 5 }, { course_id: 'c1', status: 'learning', confidence: 1 },
    { course_id: 'c1', status: 'not_started', confidence: 1 }, { course_id: 'c2', status: 'learning', confidence: 4 },
  ],
  components: [
    { id: 'k1', course_id: 'c1', name: 'CIA 1', weight_pct: 20, max_score: 50 }, { id: 'k2', course_id: 'c1', name: 'End sem', weight_pct: 80, max_score: 100 },
    { id: 'k3', course_id: 'c2', name: 'Test', weight_pct: 100, max_score: 100 },
  ],
  grades: [{ component_id: 'k1', score: 40 }, { component_id: 'k3', score: 90 }],
  tasks: [
    { id: 't1', course_id: 'c1', title: 'DBMS exam', kind: 'exam', priority: 'high', status: 'todo', due_at: iso(NOW + 5 * DAY), completed_at: null },
    { id: 't2', course_id: 'c2', title: 'Lab', kind: 'lab', priority: 'low', status: 'todo', due_at: iso(NOW + 1 * DAY), completed_at: null },
    { id: 't3', course_id: 'c2', title: 'Late A', kind: 'assignment', priority: 'low', status: 'todo', due_at: iso(NOW - 1 * DAY), completed_at: null },
    { id: 't4', course_id: 'c2', title: 'Late B', kind: 'assignment', priority: 'low', status: 'in_progress', due_at: iso(NOW - 2 * DAY), completed_at: null },
    { id: 't5', course_id: 'c2', title: 'Late C', kind: 'assignment', priority: 'low', status: 'todo', due_at: iso(NOW - 3 * DAY), completed_at: null },
    { id: 't6', course_id: 'c1', title: 'Done', kind: 'quiz', priority: 'low', status: 'done', due_at: null, completed_at: iso(NOW - 2 * DAY) },
  ],
  sessions: [
    { course_id: 'c1', started_at: iso(NOW - 2 * 3600_000), duration_minutes: 50 },
    { course_id: 'c1', started_at: iso(NOW - 1 * DAY), duration_minutes: 30 },
    { course_id: 'c2', started_at: iso(NOW - 2 * DAY), duration_minutes: 45 },
    { course_id: 'c2', started_at: iso(NOW - 3 * DAY - 3600_000), duration_minutes: 5 },
  ],
};

describe('buildOverview', () => {
  const o = buildOverview(data);

  it('joins components, grades and topics per course', () => {
    const [db, os] = o.courses;
    expect(db!.standing.current_pct).toBe(80);
    expect(db!.topics).toEqual({ total: 3, mastered: 1, avg_confidence: 2.3 });
    expect(os!.standing.status).toBe('final_met');
    expect(o.gpa.projected).toBe(9.43);
  });

  it('counts study time and the streak', () => {
    expect(o.today.minutes).toBe(50);
    expect(o.totals.minutes_7d).toBe(130);
    expect(o.streak_days).toBe(3); // the 5-minute day does not count
    expect(o.hours_by_day).toHaveLength(14);
    expect(o.hours_by_course.map((c) => c.course_id)).toEqual(['c1', 'c2']);
  });

  it('summarises tasks', () => {
    expect(o.totals.tasks_open).toBe(5);
    expect(o.totals.tasks_done_7d).toBe(1);
    expect(o.today.overdue).toBe(3);
    expect(o.upcoming.map((t) => t.id)).toEqual(['t2', 't1']);
  });

  it('detects risks', () => {
    expect(o.risks.map((r) => `${r.course}:${r.reason}`).sort()).toEqual(['DBMS:exam_preparation', 'Operating Systems:overdue_tasks']);
  });
});
