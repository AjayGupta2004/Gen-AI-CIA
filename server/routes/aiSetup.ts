import { Router } from 'express';
import { z } from 'zod';
import { requireJwt } from '../middleware/auth';
import { AppError, Errors, check } from '../lib/errors';
import { byPrincipal, rateLimit } from '../lib/ratelimit';
import { isValidTimeZone } from '../lib/time';
import { applySyllabus, draftSchema, computeMissing, greeting, nextQuestion, type ExtractedSubject } from '../lib/ai/setupLogic';
import { decodePdf, extractSyllabus } from '../lib/ai/syllabus';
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

const syllabusBody = z.object({
  draft: draftSchema.default({}),
  file_base64: z.string().min(100).max(4_500_000),
  file_name: z.string().max(200).optional(),
}).strict();

aiSetup.post('/ai/setup/syllabus', rateLimit('ai-pdf', 6, 60, byPrincipal), async (req, res) => {
  const { draft, file_base64, file_name } = syllabusBody.parse(req.body);
  const pdf = decodePdf(file_base64);
  const out = await extractSyllabus(req.auth.userId, { pdfBase64: pdf.base64, names: draft.courses.map((c) => c.name) });
  if (out.subjects.length === 0) {
    throw Errors.unprocessable('I could not find any subjects or modules in that PDF. Try another file, or paste the topics instead.', undefined, 'syllabus_empty');
  }
  const { draft: next, found } = applySyllabus(draft, out.subjects as ExtractedSubject[]);
  if (found.length === 0) {
    throw Errors.unprocessable('None of the subjects in that PDF matched your subjects. Check the names, or paste the topics instead.', undefined, 'syllabus_no_match');
  }
  const missing = computeMissing(next);
  const q = nextQuestion(missing);
  const lines = found.map((f) => `${f.course}: ${f.modules} module${f.modules === 1 ? '' : 's'}, ${f.topics} topics${f.created ? ' (new subject)' : ''}`).join('\n');
  res.json({ data: {
    draft: next, missing, ready: missing.length === 0, found,
    reply: `I read ${file_name ?? 'your PDF'} and found:\n${lines}\n\nCheck them in the summary and remove anything that is wrong.\n\n${q.text}`,
    quick_replies: q.quick_replies,
  } });
});
doc({ method: 'post', path: '/ai/setup/syllabus', tag: 'AI setup', jwtOnly: true, body: syllabusBody,
  summary: 'Read a syllabus PDF into the setup draft',
  description: 'Send the PDF as base64 (maximum about 3 MB). Gemini extracts each subject, its modules and topics in syllabus order, and the topics replace those of the matching subject in the draft.' });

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
      plan = { id: r.plan.id, source: r.meta.source, items: r.items_count };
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
