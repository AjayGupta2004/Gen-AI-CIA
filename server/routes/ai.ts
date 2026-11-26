import { Router, type Request } from 'express';
import { z } from 'zod';
import { assertScopes, requireScope } from '../middleware/auth';
import { Errors, check, fromPg, must } from '../lib/errors';
import { aiCoach, aiInsights, aiQuiz, aiSummarize, coachMessage } from '../lib/ai/features';
import { aiUsage } from '../lib/ai/gemini';
import { loadOverview } from '../lib/analytics';
import { byPrincipal, rateLimit } from '../lib/ratelimit';
import { admin } from '../lib/supabase';
import { doc } from '../openapi';

export const ai = Router();
const uuid = z.string().uuid();
const limiter = rateLimit('ai', 10, 60, byPrincipal);

ai.get('/ai/usage', requireScope('ai:generate'), async (req, res) => {
  res.json({ data: await aiUsage(req.auth.userId) });
});
doc({ method: 'get', path: '/ai/usage', tag: 'Notes and AI', scope: 'ai:generate', summary: 'AI requests used in the last 24 hours' });

const source = z.object({
  note_id: uuid.optional(),
  text: z.string().min(50, 'Provide at least 50 characters of notes').max(20000).optional(),
  course_id: uuid.optional(),
}).refine((v) => Boolean(v.note_id) !== Boolean(v.text), { message: 'Provide exactly one of note_id or text' });

async function resolveSource(req: Request, input: z.infer<typeof source>) {
  const uid = req.auth.userId;
  let text = input.text ?? '';
  let courseId = input.course_id ?? null;
  if (input.note_id) {
    assertScopes(req, 'notes:read');
    const note = must(await req.db.from('notes').select('title,content,course_id').eq('id', input.note_id).eq('user_id', uid).maybeSingle());
    text = `${note.title}\n\n${note.content}`;
    courseId ??= note.course_id;
    if (text.trim().length < 50) throw Errors.unprocessable('This note is too short to summarise', undefined, 'note_too_short');
  }
  let courseName: string | undefined;
  if (courseId) {
    const c = await req.db.from('courses').select('name').eq('id', courseId).eq('user_id', uid).maybeSingle();
    if (!c.data) throw Errors.unprocessable('Unknown course_id', [{ path: 'course_id', message: 'Not one of your courses' }], 'invalid_reference');
    courseName = c.data.name;
  }
  return { text, courseId, courseName };
}

ai.post('/ai/summarize', requireScope('ai:generate'), limiter, async (req, res) => {
  const input = source.parse(req.body);
  const { text, courseName } = await resolveSource(req, input);
  res.json({ data: await aiSummarize(req.auth.userId, text, courseName) });
});
doc({ method: 'post', path: '/ai/summarize', tag: 'Notes and AI', scope: 'ai:generate', body: source,
  summary: 'Summarise notes with Gemini', description: 'Returns a summary, key points and flashcards. Pass a saved `note_id` (also needs `notes:read`) or raw `text`.' });

const quizBody = z.object({
  note_id: uuid.optional(),
  text: z.string().min(50).max(20000).optional(),
  course_id: uuid.optional(),
  num_questions: z.number().int().min(3).max(15).default(5),
  difficulty: z.enum(['easy', 'medium', 'hard']).default('medium'),
}).refine((v) => Boolean(v.note_id) !== Boolean(v.text), { message: 'Provide exactly one of note_id or text' });

ai.post('/ai/quiz', requireScope('ai:generate'), requireScope('notes:write'), limiter, async (req, res) => {
  const input = quizBody.parse(req.body);
  const { text, courseId, courseName } = await resolveSource(req, input);
  const quiz = await aiQuiz(req.auth.userId, text, input.num_questions, input.difficulty, courseName);
  const { data, error } = await admin.from('quizzes')
    .insert({ user_id: req.auth.userId, course_id: courseId, note_id: input.note_id ?? null, title: quiz.title, questions: quiz.questions })
    .select('*').single();
  if (error) throw fromPg(error);
  res.status(201).json({ data });
});
doc({ method: 'post', path: '/ai/quiz', tag: 'Notes and AI', scope: 'ai:generate', body: quizBody, status: 201,
  summary: 'Generate a multiple-choice quiz from notes', description: 'The quiz is saved. Needs `ai:generate` and `notes:write`.' });

const attemptBody = z.object({ answers: z.array(z.number().int().min(0).max(3)).min(1).max(15) }).strict();

ai.post('/quizzes/:id/attempts', requireScope('notes:write'), async (req, res) => {
  const { answers } = attemptBody.parse(req.body);
  const quiz = must(await req.db.from('quizzes').select('id,questions').eq('id', uuid.parse(req.params.id)).eq('user_id', req.auth.userId).maybeSingle());
  const questions = quiz.questions as Array<{ answer_index: number; explanation: string }>;
  if (answers.length !== questions.length) throw Errors.unprocessable(`Expected ${questions.length} answers`, [{ path: 'answers', message: `Send exactly ${questions.length} answers` }]);
  const results = questions.map((q, i) => ({ correct: answers[i] === q.answer_index, answer_index: q.answer_index, explanation: q.explanation }));
  const score = results.filter((r) => r.correct).length;
  const { data, error } = await admin.from('quiz_attempts')
    .insert({ user_id: req.auth.userId, quiz_id: quiz.id, score, total: questions.length, answers }).select('id,score,total,created_at').single();
  if (error) throw fromPg(error);
  res.status(201).json({ data: { ...data, results } });
});
doc({ method: 'post', path: '/quizzes/:id/attempts', tag: 'Notes and AI', scope: 'notes:write', body: attemptBody, status: 201, summary: 'Submit answers for a quiz and get the score' });

ai.get('/quizzes/:id/attempts', requireScope('notes:read'), async (req, res) => {
  const id = uuid.parse(req.params.id);
  const { data, error } = await req.db.from('quiz_attempts').select('id,score,total,created_at').eq('quiz_id', id).eq('user_id', req.auth.userId).order('created_at', { ascending: false }).limit(50);
  if (error) throw fromPg(error);
  res.json({ data });
});
doc({ method: 'get', path: '/quizzes/:id/attempts', tag: 'Notes and AI', scope: 'notes:read', summary: 'Past attempts for a quiz' });

const coachBody = z.object({ messages: z.array(coachMessage).min(1).max(12) }).strict()
  .refine((v) => v.messages[v.messages.length - 1]!.role === 'user', { message: 'The last message must come from the user' });

ai.post('/ai/coach', requireScope('ai:generate'), requireScope('analytics:read'), limiter, async (req, res) => {
  const { messages } = coachBody.parse(req.body);
  const overview = await loadOverview(req.db, req.auth.userId);
  res.json({ data: { reply: await aiCoach(req.auth.userId, messages, overview) } });
});
doc({ method: 'post', path: '/ai/coach', tag: 'Notes and AI', scope: 'ai:generate', body: coachBody,
  summary: 'Chat with the study coach', description: 'The coach sees your courses, grades, tasks and study time. Also needs `analytics:read`. Send up to 12 messages; the last must be from the user.' });

ai.get('/ai/insights', requireScope('ai:generate'), requireScope('analytics:read'), limiter, async (req, res) => {
  const uid = req.auth.userId;
  const refresh = req.query.refresh === 'true';
  if (!refresh) {
    const cached = await admin.from('ai_generations').select('output,created_at').eq('user_id', uid).eq('kind', 'insights').eq('status', 'ok')
      .not('output', 'is', null).gte('created_at', new Date(Date.now() - 6 * 3600_000).toISOString()).order('created_at', { ascending: false }).limit(1).maybeSingle();
    check(cached);
    if (cached.data) return void res.json({ data: cached.data.output, meta: { cached: true, generated_at: cached.data.created_at } });
  }
  const data = await aiInsights(uid, await loadOverview(req.db, uid));
  res.json({ data, meta: { cached: false, generated_at: new Date().toISOString() } });
});
doc({ method: 'get', path: '/ai/insights', tag: 'Notes and AI', scope: 'ai:generate',
  summary: 'Weekly AI progress report', description: 'Cached for 6 hours. Add `?refresh=true` to regenerate (uses one AI request). Also needs `analytics:read`.' });
