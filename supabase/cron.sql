-- Scheduled jobs. Run ONCE in the Supabase SQL editor after the app is deployed.
-- 1. Replace APP_URL with your deployed URL, e.g. https://your-app.vercel.app (no trailing slash).
-- 2. Replace CRON_SECRET with the same value as the CRON_SECRET environment variable on Vercel.
-- To change a schedule later: select cron.unschedule('sp-webhooks'); then schedule again.

create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.schedule('sp-webhooks', '* * * * *', $$
  select net.http_post(url := 'APP_URL/api/internal/cron/webhooks',
    headers := jsonb_build_object('Authorization', 'Bearer CRON_SECRET', 'Content-Type', 'application/json'),
    body := '{}'::jsonb, timeout_milliseconds := 25000) $$);

select cron.schedule('sp-calendar', '*/15 * * * *', $$
  select net.http_post(url := 'APP_URL/api/internal/cron/calendar',
    headers := jsonb_build_object('Authorization', 'Bearer CRON_SECRET', 'Content-Type', 'application/json'),
    body := '{}'::jsonb, timeout_milliseconds := 25000) $$);

select cron.schedule('sp-risk', '30 3 * * *', $$
  select net.http_post(url := 'APP_URL/api/internal/cron/risk',
    headers := jsonb_build_object('Authorization', 'Bearer CRON_SECRET', 'Content-Type', 'application/json'),
    body := '{}'::jsonb, timeout_milliseconds := 25000) $$);

select cron.schedule('sp-maintenance', '15 4 * * *', $$
  select net.http_post(url := 'APP_URL/api/internal/cron/maintenance',
    headers := jsonb_build_object('Authorization', 'Bearer CRON_SECRET', 'Content-Type', 'application/json'),
    body := '{}'::jsonb, timeout_milliseconds := 25000) $$);
