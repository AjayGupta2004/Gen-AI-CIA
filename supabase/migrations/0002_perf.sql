-- Optional performance migration. Safe to run once; every statement is idempotent.
-- The grades table is always filtered by user_id on the dashboard but only had an index on component_id.
create index if not exists grades_user_idx on public.grades (user_id);
-- Open-task lookups (status <> 'done') and recently completed tasks.
create index if not exists tasks_user_completed_idx on public.tasks (user_id, completed_at desc) where completed_at is not null;
analyze;
