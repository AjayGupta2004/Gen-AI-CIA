import { Router } from 'express';
import { requireJwt } from '../middleware/auth';
import { loadDashboard } from '../lib/analytics';
import { doc } from '../openapi';

export const dashboard = Router();

dashboard.get('/', requireJwt, async (req, res) => {
  res.json({ data: await loadDashboard(req.db, req.auth.userId, req.auth.email ?? null) });
});
doc({ method: 'get', path: '/dashboard', tag: 'Analytics', jwtOnly: true,
  summary: 'Everything the dashboard needs in one request',
  description: 'Overview numbers, profile, today\'s plan items and setup-checklist flags, fetched in parallel so the app screen loads with a single round trip.' });
