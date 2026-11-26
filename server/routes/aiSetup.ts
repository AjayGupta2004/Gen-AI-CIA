import { Router } from 'express';
import { z } from 'zod';
import { requireJwt } from '../middleware/auth';
import { AppError, Errors, check } from '../lib/errors';
import { byPrincipal, rateLimit } from '../lib/ratelimit';
import { isValidTimeZone } from '../lib/time';
import { draftSchema, computeMissing, greeting, nextQuestion } from '../lib/ai/setupLogic';
import { setupTurn } from '../lib/ai/setup';
import { applySetup } from '../lib/ai/setupApply';
import { generateBody, generatePlan } from '../lib/planning';
import { doc } from '../openapi';

export const aiSetup = Router();
aiSetup.use('/ai/setup', requireJwt);

const turnBody = z.object({
  draft: draftSchema.default({}),
  messages: z.array(z.object({ role: z.enum(['assistant', 'user']), content: z.string().max(4000) })).max(12).default([]),
  answer: z.string().trim().min(1).max(8000).optional(),
}).strict();

aiSetup.post('/ai/setup/turn', rateLimit('ai-setup', 20, 60, byPrincipal), async (req, res) => {
  const { draft, messages, answer } = turnBody.parse(req.body);

  // No answer: refresh what is missing (used at the start and after the student edits the summary). No AI call.
  if (!answer) {
    const missing = computeMissing(draft);
    const q = messages.length === 0 ? greeting() : nextQuestion(missing);
    res.json({ data: { draft, missing, ready: missing.length === 0, reply: messages.length === 0 ? q.text : null, quick_replies: q.quick_replies } });
    return;
  }

  const profile = await req.db.from('profiles').select('timezone').eq('id', req.auth.userId).maybeSingle();
  check(profile);
  const tz = profile.data?.timezone && isValidTimeZone(profile.data.timezone) ? profile.data.timezone : 'UTC';
  const out = await setupTurn(req.auth.userId, { draft, transcript: messages, answer, tz, nowMs: Date.now() });
  res.json({ data: { draft: out.draft, missing: out.missing, ready: out.ready, reply: out.reply, quick_replies: out.quick_replies } });
});
doc({ method: 'post', path: '/ai/setup/turn', tag: 'AI setup', jwtOnly: true, body: turnBody,
  summary: 'One step of the AI setup interview',
  description: 'Send the current draft and the student\'s answer. Gemini turns the answer into structured changes; the server decides what is still missing and which question comes next. With no `answer` it only refreshes what is missing.' });

const applyBody = z.object({ draft: draftSchema, generate_plan: z.boolean().default(true) }).strict();

aiSetup.post('/ai/setup/apply', rateLimit('setup-apply', 5, 60, byPrincipal), async (req, res) => {
  const { draft, generate_plan } = applyBody.parse(req.body);
  if (!draft.courses.length && !draft.tasks.length && !draft.availability.length) {
    throw Errors.unprocessable('Nothing to create yet. Answer a few questions first.', undefined, 'empty_setup');
  }
  const created = await applySetup(req.db, req.auth.userId, draft);

  let plan: { id: string; source: string; items: number } | null = null;
  let warning: string | undefined;
  if (generate_plan) {
    try {
      const r = await generatePlan(req.db, req.auth.userId, generateBody.parse({ mode: 'ai' }));
      plan = { id: r.plan.id, source: r.meta.source, items: r.items.length };
      warning = (r.meta as { warning?: string }).warning;
    } catch (err) {
      warning = err instanceof AppError ? err.message : 'Your planner was created, but the first plan could not be generated.';
    }
  }
  res.status(201).json({ data: { created, plan }, meta: warning ? { warning } : {} });
});
doc({ method: 'post', path: '/ai/setup/apply', tag: 'AI setup', jwtOnly: true, body: applyBody, status: 201,
  summary: 'Create everything from an approved setup draft',
  description: 'Creates courses, topics, grading components, grades, tasks, availability and the daily goal, then optionally generates the first study plan. Existing courses with the same name are reused and duplicates are skipped. If anything fails, everything created by the call is removed.' });
