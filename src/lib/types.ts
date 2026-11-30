export interface Course { id: string; term_id: string | null; code: string | null; name: string; credits: number; color: string; target_grade_pct: number; created_at: string }
export interface Topic { id: string; course_id: string; title: string; module?: string | null; est_minutes?: number | null; status: 'not_started' | 'learning' | 'revising' | 'mastered'; confidence: number; position: number }
export interface Task {
  id: string; course_id: string | null; title: string; description: string | null; kind: string; priority: 'low' | 'medium' | 'high';
  status: 'todo' | 'in_progress' | 'done'; due_at: string | null; estimated_minutes: number | null; completed_at: string | null;
  exam_type?: 'internal' | 'mid_sem' | 'end_sem' | 'practical' | 'other' | null; covers_modules?: string[];
}
export interface Component { id: string; course_id?: string; name: string; weight_pct: number; max_score: number; kind: string; score?: number | null; pct?: number | null }
export interface Grade { id: string; component_id: string; score: number }
export interface Session { id: string; course_id: string | null; topic_id: string | null; started_at: string; duration_minutes: number; source: string }
export interface Slot { id: string; weekday: number; start_minute: number; end_minute: number }
export interface PlanItem { id: string; plan_id: string; course_id: string | null; topic_id: string | null; task_id: string | null; title: string; start_at: string; end_at: string; status: 'planned' | 'done' | 'skipped'; reason: string | null }
export interface Plan { id: string; start_date: string; end_date: string; status: string; source: 'ai' | 'fallback'; summary: string | null; items_count?: number }
export interface Coverage {
  course_id: string; name: string; color: string; topics_total: number; topics_mastered: number; topics_planned: number; topics_done: number;
  planned_minutes: number; next_exam: { id: string; title: string; due_at: string; exam_type: string | null } | null; fits: boolean;
}
export interface Note { id: string; course_id: string | null; title: string; content: string; created_at: string }
export interface QuizQuestion { question: string; options: string[]; answer_index: number; explanation: string }
export interface Quiz { id: string; course_id: string | null; title: string; questions: QuizQuestion[]; created_at: string }
export interface Profile { id: string; full_name: string | null; timezone: string; daily_goal_minutes: number; session_minutes: number; break_minutes: number; email: string | null }

export type StandingStatus = 'no_data' | 'secured' | 'on_track' | 'at_risk' | 'unreachable' | 'final_met' | 'final_missed';
export interface Standing {
  status: StandingStatus; total_weight: number; graded_weight: number; remaining_weight: number; earned_points: number;
  current_pct: number | null; floor_pct: number; best_case_pct: number; target_pct: number; required_pct_on_remaining: number | null;
}
export interface OverviewCourse {
  id: string; code: string | null; name: string; color: string; credits: number; target_pct: number; standing: Standing;
  grade: { points: number; letter: string } | null; topics: { total: number; mastered: number; avg_confidence: number | null };
}
export interface Overview {
  generated_at: string; timezone: string;
  today: { minutes: number; goal_minutes: number; tasks_due: number; overdue: number };
  streak_days: number;
  totals: { minutes_7d: number; minutes_30d: number; sessions_30d: number; tasks_done_7d: number; tasks_open: number };
  hours_by_day: Array<{ date: string; minutes: number }>;
  hours_by_course: Array<{ course_id: string; name: string; color: string; minutes_30d: number; minutes_7d: number }>;
  courses: OverviewCourse[];
  gpa: { projected: number | null; scale: string };
  upcoming: Array<{ id: string; title: string; kind: string; due_at: string; course_id: string | null; priority: string }>;
  risks: Array<{ course_id: string; course: string; reason: string; detail: string }>;
}
export interface ApiKey { id: string; name: string; prefix: string; scopes: string[]; expires_at: string | null; revoked_at: string | null; last_used_at: string | null; created_at: string }
export interface WebhookEndpoint { id: string; url: string; description: string | null; events: string[]; active: boolean; failure_count: number; created_at: string }
export interface Delivery {
  id: string; status: 'pending' | 'success' | 'failed'; attempts: number; last_status_code: number | null; last_error: string | null;
  last_response_ms: number | null; next_attempt_at: string; delivered_at: string | null; created_at: string; webhook_events: { id: string; type: string } | null;
}
