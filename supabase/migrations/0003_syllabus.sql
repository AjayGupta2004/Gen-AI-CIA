-- Syllabus-aware planning: modules, exam details, study-session preferences.
-- Run once on an existing database. Fresh installs run 0001, 0002 and 0003 in order. Every statement is idempotent.

alter table public.course_topics
  add column if not exists module text check (char_length(module) <= 160),
  add column if not exists est_minutes integer check (est_minutes between 5 and 1200);

alter table public.tasks
  add column if not exists exam_type text check (exam_type in ('internal','mid_sem','end_sem','practical','other')),
  add column if not exists covers_modules text[] not null default '{}';

alter table public.profiles
  add column if not exists session_minutes integer not null default 50 check (session_minutes between 15 and 180),
  add column if not exists break_minutes integer not null default 10 check (break_minutes between 0 and 60);

-- A plan item that is ticked off logs a study session; remember which one so un-ticking can remove it.
alter table public.plan_items
  add column if not exists session_id uuid references public.study_sessions (id) on delete set null;

create index if not exists course_topics_order_idx on public.course_topics (course_id, position);
create index if not exists tasks_exam_idx on public.tasks (user_id, due_at) where kind = 'exam';
