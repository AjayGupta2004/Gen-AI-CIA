# Study Planner

Personal Study Planner and Academic Progress Tracker. Plan study time around your real availability, track weighted grades, see exactly what the next exam needs, and let Gemini coach you. Everything is also available through a documented REST API with scoped API keys and signed webhooks.

Built for *Gen AI Applications (BTIN337), CIA-P*.

## How it meets the brief

| Requirement | Where |
|---|---|
| Functional application | React app (dashboard, planner, courses, tasks, grades, analytics, AI studio, settings) |
| Deploy on Vercel | `vercel.json`: static React build + one Express serverless function |
| Direct Gemini integration | `server/lib/ai/gemini.ts` calls the Gemini REST API directly; key stays server-side |
| API export methods | `/api/v1/*`, every resource in the app, cursor pagination, idempotency keys |
| Webhooks | `server/lib/webhooks.ts`: outbox, HMAC-signed JSON, retries with backoff, delivery log |
| API key authentication | `server/middleware/auth.ts`: peppered-hash storage, scopes, expiry, revocation, rate limits |
| Documentation | Interactive Swagger UI at `/docs`, generated from the same Zod schemas the API validates with |
| Secrets in `.env` | Nothing hardcoded; see `.env.example` |

## Features

- **Courses and topics** with a confidence rating per topic.
- **Weighted grades**: CIA/exam components, current standing, best and worst final result, and the average needed on the remaining work to hit your target. "What if?" simulator and a 10-point GPA projection (edit `DEFAULT_SCALE` in `server/lib/gpa.ts` to match your university).
- **Syllabus-aware planner**: upload a syllabus PDF and Gemini reads each subject's modules and topics in order. Add exam dates, exam types (internal/CIA, mid-sem, end-sem, practical) and the modules each exam covers. The planner then schedules every subject topic by topic, in syllabus order, only inside your weekly availability, so each exam's syllabus is finished before its date, with revision sessions right before each exam. Short topics share a study session; sessions are as long as you choose (30, 45, 60, 90 minutes or any value from 15 to 180) with your own break length. Gemini sets the emphasis between subjects and explains the strategy; the schedule itself comes from a deterministic engine, so coverage never depends on the AI. A coverage panel shows how many topics are scheduled before each exam, and the plan is browsable week by week.
- **Everything stays connected**: ticking a planned session logs the study time (streak, analytics, calendar) and moves the topic to "learning"; un-ticking undoes it. Exams are tasks with a type and covered modules, so they also appear on the dashboard, in Google Calendar and in webhooks.
- **AI Setup interview**: asks how many subjects and their names, takes the syllabus PDF, then asks exam dates and types, credits and targets, grading weights and marks, assignments, free time, session length and daily goal, and builds everything (including the full plan). Manual setup stays available.
- **AI Studio**: coach chat that sees your data, note summaries with flashcards, quizzes with scoring, weekly progress report (cached 6 hours), per-user daily AI quota.
- **Analytics**: study time per day and course, streak, topic mastery, result vs target, risk detection.
- **Google Calendar**: one-way push of deadlines, exams and planned sessions into a dedicated calendar (least-privilege scope; tokens encrypted at rest).
- **Public API, API keys, webhooks** managed from Settings.
- **Guided tour and setup checklist**: a first-run spotlight tour over the real screens (replay from the sidebar) and a self-ticking "Getting started" checklist on the dashboard.
- Installable PWA, keyboard and screen-reader friendly, light theme.

## Architecture

```
Browser (React SPA) ──▶ /api/v1 (Express on Vercel) ──▶ Supabase (Postgres, Auth, RLS)
External apps ─ API key ─▶ /api/v1                 ──▶ Gemini API
Webhook receivers ◀─ signed POST ─ webhook worker  ──▶ Google Calendar API
Supabase pg_cron ─▶ /api/internal/cron/* (webhook retries, calendar sync, risk alerts, cleanup)
```

```
api/index.ts            Vercel entry, exports the Express app
server/                 Express app: routes, middleware, libs (pure logic is unit tested)
src/                    React app (Vite, Tailwind v4, TanStack Query, Recharts)
supabase/migrations     Schema, composite ownership foreign keys, RLS, indexes, syllabus support
supabase/cron.sql       Scheduled jobs (run once after deploy)
tests/                  Vitest: grade maths, scheduler, crypto, SSRF guard, API smoke tests
```

## Local setup

Requires Node 20+.

```bash
npm install
cp .env.example .env.local
npm run gen:secrets        # paste API_KEY_PEPPER, TOKEN_ENCRYPTION_KEY, CRON_SECRET into .env.local
```

1. **Supabase**: create a project. In *Project Settings > API* copy the URL, anon key and service-role key into `.env.local` (`SUPABASE_*` and the two `VITE_SUPABASE_*` values). Run the files in `supabase/migrations/` in the SQL editor, in order: `0001_init.sql`, `0002_perf.sql`, then `0003_syllabus.sql` (modules, exam types, session length). On an existing database, run only the ones you have not run yet.
2. **Auth**: *Authentication > Providers*: email is on by default. For Google sign-in enable the Google provider and paste a Google OAuth client ID and secret. Under *URL Configuration* add `http://localhost:5173` and your Vercel URL to the redirect list.
3. **Gemini**: create a key in Google AI Studio and set `GEMINI_API_KEY`. `GEMINI_MODEL` defaults to `gemini-3.5-flash-lite` (Gemini 2.5 models are being shut down). Check AI Studio for the models your key can use, and raise `GEMINI_TIMEOUT_MS` if a model is slow.
4. `npm run dev` then open http://localhost:5173 (API docs at http://localhost:3001/docs).

Optional: `UPSTASH_REDIS_REST_URL/TOKEN` (shared rate limiting; falls back to in-memory) and `GOOGLE_CLIENT_ID/SECRET` (calendar sync).

### Google Calendar setup

In Google Cloud Console: enable the *Google Calendar API*, configure the OAuth consent screen (Testing mode is fine; add yourself and your reviewers as test users), create an OAuth client of type *Web application* and add this authorised redirect URI for each environment:

`https://<your-domain>/api/v1/calendar/callback` (and `http://localhost:5173/api/v1/calendar/callback` locally).

The app requests only `calendar.app.created`, which lets it create and manage its own "Study Planner" calendar and nothing else.

## Deploy to Vercel

1. Push this repo to GitHub and import it in Vercel (framework preset: Vite; `vercel.json` handles the rest).
2. Add every variable from `.env.example` in *Project Settings > Environment Variables*. Set `APP_URL` to the production URL.
3. Deploy. Check `https://<your-app>/api/health?deep=1` and `https://<your-app>/docs`.
4. Open `supabase/cron.sql`, replace `APP_URL` and `CRON_SECRET`, and run it in the Supabase SQL editor. This schedules webhook retries (every minute), calendar sync, risk alerts and cleanup.

## Using the API

Create a key in *Settings > API keys*, then:

```bash
curl https://<your-app>/api/v1/tasks?status=todo \
  -H "Authorization: Bearer sp_live_xxxxxxxx_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"

curl -X POST https://<your-app>/api/v1/tasks \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" -H "Idempotency-Key: $(uuidgen)" \
  -d '{"title":"Lab record","kind":"lab","due_at":"2026-12-02T09:00:00Z"}'
```

Responses use `{ "data": ..., "meta": ... }`; errors use `{ "error": { "code", "message", "details?", "request_id" } }` with proper status codes (400, 401, 403, 404, 409, 422, 429, 502). Full reference: `/docs` or `/api/openapi.json`.

### Verifying webhooks

Each delivery has `X-Webhook-Timestamp` and `X-Webhook-Signature: sha256=<hex>` where the signature is `HMAC_SHA256(secret, timestamp + "." + rawBody)`.

```js
const crypto = require('crypto');
function verify(secret, headers, rawBody) {
  const ts = Number(headers['x-webhook-timestamp']);
  if (Math.abs(Date.now() / 1000 - ts) > 300) return false;
  const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(ts + '.' + rawBody).digest('hex');
  const got = headers['x-webhook-signature'] || '';
  return expected.length === got.length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(got));
}
```

```python
import hmac, hashlib, time
def verify(secret: str, headers: dict, raw_body: bytes) -> bool:
    ts = int(headers["x-webhook-timestamp"])
    if abs(time.time() - ts) > 300: return False
    expected = "sha256=" + hmac.new(secret.encode(), f"{ts}.".encode() + raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, headers.get("x-webhook-signature", ""))
```

Events: `task.created`, `task.completed`, `session.logged`, `grade.added`, `plan.generated`, `subject.at_risk`. Retries after 1 min, 5 min, 30 min, 2 h, 12 h; an endpoint that keeps failing is disabled automatically. Use the event `id` to deduplicate.

## Security notes

- Secrets only in environment variables; the browser only ever sees the Supabase anon key.
- API keys: 32 random characters, stored as an HMAC-SHA256 hash with a server-side pepper, shown once, scoped, expiring, revocable. Key management is not available to API keys.
- Postgres: RLS on every table, plus composite foreign keys so a row can never reference another user's course or task. Tables holding secrets have no policies (service role only).
- Webhook targets must be public https URLs (private, loopback and link-local ranges are blocked at registration and again at delivery; redirects are not followed). Signing secrets and OAuth refresh tokens are AES-256-GCM encrypted at rest.
- Zod validation on every input, strict schemas (unknown fields rejected), request size limit, `helmet`, per-IP and per-key rate limits, idempotency keys, cron endpoints guarded by a constant-time secret check.
- AI: notes and chat text are passed as quoted data, never as instructions; model output is schema-validated and plan items are re-validated server-side.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Vite on :5173 and the API on :3001 |
| `npm run check` | Type-check server and web, then run all tests |
| `npm run build` | Production build of the React app |

## Known limitations

- Syllabus PDFs are limited to about 3 MB (Vercel's request limit). Reading a large PDF with Gemini can take up to a minute, so `vercel.json` allows 60 seconds per function and `GEMINI_TIMEOUT_MS` should be 60000. Check your Vercel plan's current limit.
- The planner places sessions only inside your weekly availability. If a subject's topics do not fit before its exam, it says so (and shows it in the coverage panel) instead of hiding it.

- Calendar sync is one-way (app to Google). Edits made in Google Calendar are overwritten on the next sync.
- DNS rebinding between webhook validation and delivery is mitigated by validating at both points, not by pinning the resolved IP.
- The grade scale is a constant; make it a per-user setting if your university differs.
