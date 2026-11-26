import { Router } from 'express';
import { z } from 'zod';
import { assertScopes, requireScope } from '../middleware/auth';
import { check, must } from '../lib/errors';
import { generateBody, generatePlan } from '../lib/planning';
import { byPrincipal, rateLimit } from '../lib/ratelimit';
import { doc } from '../openapi';

export const plans = Router();
const uuid = z.string().uuid();

plans.get('/:id', requireScope('planner:read'), async (req, res) => {
  const id = uuid.parse(req.params.id);
  const plan = must(await req.db.from('study_plans').select('*').eq('id', id).eq('user_id', req.auth.userId).maybeSingle());
  const items = await req.db.from('plan_items').select('*').eq('plan_id', id).eq('user_id', req.auth.userId).order('start_at');
  check(items);
  res.json({ data: { ...plan, items: items.data ?? [] } });
});
doc({ method: 'get', path: '/plans/:id', tag: 'Planner', summary: 'Get a study plan with its items', scope: 'planner:read' });

plans.post('/generate', requireScope('planner:write'), rateLimit('plan-generate', 6, 60, byPrincipal), async (req, res) => {
  const body = generateBody.parse(req.body ?? {});
  if (body.mode === 'ai') assertScopes(req, 'ai:generate');
  const { plan, items, meta } = await generatePlan(req.db, req.auth.userId, body);
  res.status(201).json({ data: { ...plan, items }, meta });
});
doc({ method: 'post', path: '/plans/generate', tag: 'Planner', scope: 'planner:write', body: generateBody, status: 201,
  summary: 'Generate a study plan',
  description: 'Builds a schedule inside your weekly availability. With `mode: "ai"` (also needs `ai:generate`) Gemini proposes the schedule and the server validates every item; if the AI is unavailable or its output does not fit, a deterministic planner is used and `meta.warning` explains why.' });
