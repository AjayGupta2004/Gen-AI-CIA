import { Router } from 'express';
import { requireScope } from '../middleware/auth';
import { loadOverview } from '../lib/analytics';
import { doc } from '../openapi';

export const analytics = Router();

analytics.get('/overview', requireScope('analytics:read'), async (req, res) => {
  res.json({ data: await loadOverview(req.db, req.auth.userId) });
});
doc({ method: 'get', path: '/analytics/overview', tag: 'Analytics', scope: 'analytics:read',
  summary: 'Dashboard numbers in one call',
  description: 'Study time per day and course, streak, per-course standing with the average still needed to hit the target, projected GPA, upcoming deadlines and detected risks.' });
