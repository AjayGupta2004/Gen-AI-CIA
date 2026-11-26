import { Router, type RequestHandler } from 'express';
import { env } from '../config';
import { admin } from '../lib/supabase';
import { Errors } from '../lib/errors';
import { safeEqual } from '../lib/crypto';
import { processDue, emitEvent } from '../lib/webhooks';
import { syncStale } from '../lib/calendar';
import { loadOverview } from '../lib/analytics';
import { logger } from '../lib/logger';

/** Endpoints called by Supabase pg_cron (see supabase/cron.sql). Protected by CRON_SECRET, never by user auth. */
export const internal = Router();

const cronAuth: RequestHandler = (req, _res, next) => {
  const header = req.headers.authorization ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token || !safeEqual(token, env.CRON_SECRET)) return next(Errors.unauthorized('Invalid cron credentials', 'invalid_cron_secret'));
  next();
};
internal.use(cronAuth);

internal.post('/webhooks', async (_req, res) => {
  res.json({ data: await processDue(50) });
});

internal.post('/calendar', async (_req, res) => {
  res.json({ data: await syncStale(10) });
});

/** Emits `subject.at_risk` for users who subscribed, at most once per course per 7 days. */
internal.post('/risk', async (_req, res) => {
  const { data: endpoints } = await admin.from('webhook_endpoints').select('user_id,events').eq('active', true);
  const users = [...new Set((endpoints ?? []).filter((e) => e.events.includes('subject.at_risk') || e.events.includes('*')).map((e) => e.user_id as string))].slice(0, 50);
  let emitted = 0;
  for (const userId of users) {
    try {
      const overview = await loadOverview(admin, userId);
      if (overview.risks.length === 0) continue;
      const { data: courses } = await admin.from('courses').select('id,at_risk_notified_at').eq('user_id', userId);
      const notified = new Map((courses ?? []).map((c) => [c.id as string, c.at_risk_notified_at as string | null]));
      const grouped = new Map<string, typeof overview.risks>();
      for (const r of overview.risks) grouped.set(r.course_id, [...(grouped.get(r.course_id) ?? []), r]);
      for (const [courseId, risks] of grouped) {
        const last = notified.get(courseId);
        if (last && Date.now() - Date.parse(last) < 7 * 86_400_000) continue;
        await emitEvent(userId, 'subject.at_risk', { course_id: courseId, course: risks[0]!.course, reasons: risks.map((r) => ({ reason: r.reason, detail: r.detail })) });
        await admin.from('courses').update({ at_risk_notified_at: new Date().toISOString() }).eq('id', courseId).eq('user_id', userId);
        emitted++;
      }
    } catch (err) {
      logger.error({ err, userId }, 'risk check failed');
    }
  }
  res.json({ data: { users: users.length, emitted } });
});

internal.post('/maintenance', async (_req, res) => {
  const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
  const results = await Promise.all([
    admin.from('idempotency_keys').delete().lt('created_at', ago(1)),
    admin.from('api_request_log').delete().lt('created_at', ago(30)),
    admin.from('webhook_events').delete().lt('created_at', ago(30)),
    admin.from('ai_generations').delete().lt('created_at', ago(90)),
  ]);
  res.json({ data: { ok: results.every((r) => !r.error) } });
});
