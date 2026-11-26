import { Router } from 'express';
import { admin } from '../lib/supabase';
import { requireJwt } from '../middleware/auth';
import { calendarEnabled } from '../config';
import { buildAuthUrl, disconnect, syncUser } from '../lib/calendar';
import { check } from '../lib/errors';
import { doc } from '../openapi';

export const calendar = Router();
calendar.use(requireJwt);

calendar.get('/', async (req, res) => {
  const { data, error } = await admin.from('calendar_connections').select('google_email,calendar_id,last_synced_at,last_error,created_at').eq('user_id', req.auth.userId).maybeSingle();
  check({ error });
  res.json({ data: { enabled: calendarEnabled, connected: Boolean(data), ...(data ?? {}) } });
});
doc({ method: 'get', path: '/calendar', tag: 'Calendar', summary: 'Google Calendar connection status', jwtOnly: true });

calendar.post('/connect', (req, res) => {
  res.json({ data: { url: buildAuthUrl(req.auth.userId) } });
});
doc({ method: 'post', path: '/calendar/connect', tag: 'Calendar', summary: 'Start the Google authorisation flow', jwtOnly: true,
  description: 'Returns a Google consent URL. After approval Google redirects back to the app and the first sync starts automatically.' });

calendar.post('/sync', async (req, res) => {
  res.json({ data: await syncUser(req.auth.userId) });
});
doc({ method: 'post', path: '/calendar/sync', tag: 'Calendar', summary: 'Push deadlines, exams and planned sessions to Google Calendar', jwtOnly: true,
  description: 'One-way sync into a dedicated "Study Planner" calendar. Changes and completions in the app update or remove the matching events.' });

calendar.delete('/', async (req, res) => {
  await disconnect(req.auth.userId, req.query.delete_calendar !== 'false');
  res.status(204).end();
});
doc({ method: 'delete', path: '/calendar', tag: 'Calendar', summary: 'Disconnect Google Calendar', jwtOnly: true, status: 204,
  description: 'Revokes access and, unless `?delete_calendar=false`, deletes the Study Planner calendar.' });
