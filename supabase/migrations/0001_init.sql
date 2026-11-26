-- Study Planner: schema, ownership constraints, Row Level Security.
-- Run in the Supabase SQL editor (or `supabase db push`). Requires PostgreSQL 15+ (Supabase default).
--
-- Design notes
--  * Every user-owned table has user_id and a UNIQUE (id, user_id) so children can use composite foreign keys.
--    The database itself therefore refuses a row that points at another user's course, task, etc.
--  * Tables that hold secrets or are written only by the server (api_keys, webhook_endpoints, calendar_connections, ...)
--    have RLS enabled and NO policies: only the service role can touch them.

create or replace function public.set_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;

-- ---------- Identity ----------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text,
  timezone text not null default 'Asia/Kolkata',
  daily_goal_minutes integer not null default 120 check (daily_goal_minutes between 15 and 960),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger profiles_updated before update on public.profiles for each row execute function public.set_updated_at();

create or replace function public.handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, full_name)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', split_part(new.email, '@', 1)))
  on conflict (id) do nothing;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

-- ---------- Academics ----------
create table public.terms (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  start_date date, end_date date,
  is_current boolean not null default false,
  created_at timestamptz not null default now(),
  unique (id, user_id)
);

create table public.courses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  term_id uuid,
  code text check (char_length(code) <= 20),
  name text not null check (char_length(name) between 1 and 120),
  credits numeric(4,1) not null default 3 check (credits between 0 and 12),
  color text not null default '#A5AFFF' check (color ~ '^#[0-9a-fA-F]{6}$'),
  target_grade_pct numeric(5,2) not null default 75 check (target_grade_pct between 0 and 100),
  at_risk_notified_at timestamptz,
  created_at timestamptz not null default now(),
  unique (id, user_id),
  foreign key (term_id, user_id) references public.terms (id, user_id) on delete set null (term_id)
);

create table public.course_topics (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  course_id uuid not null,
  title text not null check (char_length(title) between 1 and 160),
  status text not null default 'not_started' check (status in ('not_started','learning','revising','mastered')),
  confidence smallint not null default 3 check (confidence between 1 and 5),
  position integer not null default 0,
  last_studied_at timestamptz,
  created_at timestamptz not null default now(),
  unique (id, user_id),
  foreign key (course_id, user_id) references public.courses (id, user_id) on delete cascade
);

create table public.assessment_components (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  course_id uuid not null,
  name text not null check (char_length(name) between 1 and 80),
  weight_pct numeric(5,2) not null check (weight_pct > 0 and weight_pct <= 100),
  max_score numeric(8,2) not null default 100 check (max_score > 0),
  kind text not null default 'other' check (kind in ('cia','exam','assignment','lab','other')),
  created_at timestamptz not null default now(),
  unique (id, user_id),
  foreign key (course_id, user_id) references public.courses (id, user_id) on delete cascade
);

create table public.grades (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  component_id uuid not null unique,
  score numeric(8,2) not null check (score >= 0),
  notes text check (char_length(notes) <= 500),
  recorded_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  foreign key (component_id, user_id) references public.assessment_components (id, user_id) on delete cascade
);

-- ---------- Planning ----------
create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  course_id uuid,
  title text not null check (char_length(title) between 1 and 160),
  description text check (char_length(description) <= 2000),
  kind text not null default 'assignment' check (kind in ('assignment','exam','lab','quiz','project','other')),
  priority text not null default 'medium' check (priority in ('low','medium','high')),
  status text not null default 'todo' check (status in ('todo','in_progress','done')),
  due_at timestamptz,
  estimated_minutes integer check (estimated_minutes between 5 and 2400),
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (id, user_id),
  foreign key (course_id, user_id) references public.courses (id, user_id) on delete set null (course_id)
);

create table public.availability_slots (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  weekday smallint not null check (weekday between 0 and 6), -- 0 = Sunday
  start_minute smallint not null check (start_minute between 0 and 1439),
  end_minute smallint not null check (end_minute between 1 and 1440),
  created_at timestamptz not null default now(),
  check (end_minute - start_minute >= 15)
);

create table public.study_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  course_id uuid, topic_id uuid, task_id uuid,
  started_at timestamptz not null,
  duration_minutes integer not null check (duration_minutes between 1 and 720),
  focus_rating smallint check (focus_rating between 1 and 5),
  notes text check (char_length(notes) <= 1000),
  source text not null default 'manual' check (source in ('timer','manual','plan')),
  created_at timestamptz not null default now(),
  foreign key (course_id, user_id) references public.courses (id, user_id) on delete set null (course_id),
  foreign key (topic_id, user_id) references public.course_topics (id, user_id) on delete set null (topic_id),
  foreign key (task_id, user_id) references public.tasks (id, user_id) on delete set null (task_id)
);

create table public.study_plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  start_date date not null, end_date date not null,
  status text not null default 'active' check (status in ('active','superseded')),
  source text not null check (source in ('ai','fallback')),
  summary text, model text,
  created_at timestamptz not null default now(),
  unique (id, user_id)
);

create table public.plan_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  plan_id uuid not null,
  course_id uuid, topic_id uuid, task_id uuid,
  title text not null check (char_length(title) between 1 and 160),
  start_at timestamptz not null, end_at timestamptz not null,
  status text not null default 'planned' check (status in ('planned','done','skipped')),
  reason text check (char_length(reason) <= 240),
  created_at timestamptz not null default now(),
  check (end_at > start_at),
  foreign key (plan_id, user_id) references public.study_plans (id, user_id) on delete cascade,
  foreign key (course_id, user_id) references public.courses (id, user_id) on delete set null (course_id),
  foreign key (topic_id, user_id) references public.course_topics (id, user_id) on delete set null (topic_id),
  foreign key (task_id, user_id) references public.tasks (id, user_id) on delete set null (task_id)
);

-- ---------- Notes and AI ----------
create table public.notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  course_id uuid,
  title text not null check (char_length(title) between 1 and 160),
  content text not null default '' check (char_length(content) <= 20000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, user_id),
  foreign key (course_id, user_id) references public.courses (id, user_id) on delete set null (course_id)
);
create trigger notes_updated before update on public.notes for each row execute function public.set_updated_at();

create table public.quizzes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  course_id uuid, note_id uuid,
  title text not null,
  questions jsonb not null,
  created_at timestamptz not null default now(),
  unique (id, user_id),
  foreign key (course_id, user_id) references public.courses (id, user_id) on delete set null (course_id),
  foreign key (note_id, user_id) references public.notes (id, user_id) on delete set null (note_id)
);

create table public.quiz_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  quiz_id uuid not null,
  score integer not null check (score >= 0), total integer not null check (total > 0),
  answers jsonb not null,
  created_at timestamptz not null default now(),
  foreign key (quiz_id, user_id) references public.quizzes (id, user_id) on delete cascade
);

create table public.ai_generations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null, model text not null,
  status text not null check (status in ('ok','error')),
  prompt_tokens integer not null default 0, completion_tokens integer not null default 0, latency_ms integer not null default 0,
  output jsonb,
  created_at timestamptz not null default now()
);

-- ---------- Public API ----------
create table public.api_keys (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  prefix text not null unique check (char_length(prefix) = 8),
  key_hash text not null,
  scopes text[] not null check (cardinality(scopes) > 0),
  expires_at timestamptz, revoked_at timestamptz, last_used_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.api_request_log (
  id bigint generated always as identity primary key,
  key_id uuid not null references public.api_keys (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  method text not null, path text not null, status integer not null, duration_ms integer not null,
  created_at timestamptz not null default now()
);

create table public.idempotency_keys (
  user_id uuid not null references auth.users (id) on delete cascade,
  key text not null,
  request_hash text not null,
  response_status integer, response_body jsonb,
  created_at timestamptz not null default now(),
  primary key (user_id, key)
);

-- ---------- Webhooks ----------
create table public.webhook_endpoints (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  url text not null check (char_length(url) <= 500),
  description text check (char_length(description) <= 120),
  events text[] not null check (cardinality(events) > 0),
  secret_enc text not null,
  active boolean not null default true,
  failure_count integer not null default 0,
  created_at timestamptz not null default now(),
  unique (id, user_id)
);

create table public.webhook_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  type text not null, payload jsonb not null,
  created_at timestamptz not null default now(),
  unique (id, user_id)
);

create table public.webhook_deliveries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  event_id uuid not null, endpoint_id uuid not null,
  status text not null default 'pending' check (status in ('pending','success','failed')),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  last_status_code integer, last_error text, last_response_ms integer, delivered_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (event_id, user_id) references public.webhook_events (id, user_id) on delete cascade,
  foreign key (endpoint_id, user_id) references public.webhook_endpoints (id, user_id) on delete cascade
);

-- ---------- Google Calendar ----------
create table public.calendar_connections (
  user_id uuid primary key references auth.users (id) on delete cascade,
  google_email text,
  refresh_token_enc text not null,
  scopes text[] not null default '{}',
  calendar_id text,
  last_synced_at timestamptz, last_error text,
  created_at timestamptz not null default now()
);

create table public.calendar_event_links (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  source_type text not null check (source_type in ('task','plan_item')),
  source_id uuid not null,
  google_event_id text not null,
  content_hash text not null,
  updated_at timestamptz not null default now(),
  unique (user_id, source_type, source_id)
);

-- ---------- Indexes ----------
create index on public.terms (user_id, created_at desc, id desc);
create index on public.courses (user_id, created_at desc, id desc);
create index on public.course_topics (user_id, course_id);
create index on public.assessment_components (user_id, course_id);
create index on public.tasks (user_id, status, due_at);
create index on public.tasks (user_id, created_at desc, id desc);
create index on public.availability_slots (user_id, weekday);
create index on public.study_sessions (user_id, started_at desc);
create index on public.study_plans (user_id, status, created_at desc);
create index on public.plan_items (user_id, start_at);
create index on public.plan_items (plan_id);
create index on public.notes (user_id, created_at desc, id desc);
create index on public.quizzes (user_id, created_at desc, id desc);
create index on public.quiz_attempts (quiz_id, created_at desc);
create index on public.ai_generations (user_id, kind, created_at desc);
create index on public.api_request_log (key_id, created_at desc);
create index on public.webhook_endpoints (user_id) where active;
create index on public.webhook_deliveries (next_attempt_at) where status = 'pending';
create index on public.webhook_deliveries (endpoint_id, created_at desc);
create index on public.webhook_events (created_at);
create index on public.calendar_connections (last_synced_at);

-- ---------- Row Level Security ----------
alter table public.profiles enable row level security;
create policy "own profile" on public.profiles for select using (id = auth.uid());
create policy "update own profile" on public.profiles for update using (id = auth.uid()) with check (id = auth.uid());

do $$
declare t text;
begin
  -- Full CRUD for the owner.
  foreach t in array array['terms','courses','course_topics','assessment_components','grades','tasks',
                           'availability_slots','study_sessions','study_plans','plan_items','notes','quizzes']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy "owner full access" on public.%I for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid())', t);
  end loop;
  -- Read-only for the owner; writes happen server-side.
  foreach t in array array['quiz_attempts']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy "owner read" on public.%I for select to authenticated using (user_id = auth.uid())', t);
  end loop;
  -- Server-only: RLS on, no policies.
  foreach t in array array['ai_generations','api_keys','api_request_log','idempotency_keys','webhook_endpoints',
                           'webhook_events','webhook_deliveries','calendar_connections','calendar_event_links']
  loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

revoke all on all tables in schema public from anon;
