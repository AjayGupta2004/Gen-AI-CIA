import type { ZodType, ZodTypeDef } from 'zod';
import { env } from '../../config';
import { admin } from '../supabase';
import { AppError, Errors } from '../errors';
import { logger } from '../logger';

export interface Turn { role: 'user' | 'model'; text: string }
interface RawResult { text: string; promptTokens: number; completionTokens: number; latencyMs: number }

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';

export async function aiUsage(userId: string) {
  const since = new Date(Date.now() - 24 * 3600_000).toISOString();
  const { count } = await admin
    .from('ai_generations').select('id', { count: 'exact', head: true })
    .eq('user_id', userId).eq('status', 'ok').gte('created_at', since);
  return { used: count ?? 0, limit: env.AI_DAILY_LIMIT, window_hours: 24 };
}

async function assertQuota(userId: string) {
  const u = await aiUsage(userId);
  if (u.used >= u.limit) {
    throw Errors.tooMany(3600, `Daily AI limit reached (${u.limit} requests per 24 hours). It resets on a rolling basis.`, 'ai_quota_exceeded');
  }
}

/** Direct call to the Gemini REST API (generateContent). The API key never leaves the server. */
export interface InlineFile { mime: string; data: string } // data is base64

async function callGemini(o: { system: string; turns: Turn[]; json: boolean; temperature: number; maxTokens: number; files?: InlineFile[]; timeoutMs?: number }): Promise<RawResult> {
  const started = Date.now();
  let res: Response;
  try {
    res = await fetch(`${ENDPOINT}/${encodeURIComponent(env.GEMINI_MODEL)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
      signal: AbortSignal.timeout(o.timeoutMs ?? env.GEMINI_TIMEOUT_MS),
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: o.system }] },
        contents: o.turns.map((t, i) => ({
          role: t.role,
          // Files (a syllabus PDF) travel with the first message.
          parts: [...(i === 0 ? (o.files ?? []).map((f) => ({ inline_data: { mime_type: f.mime, data: f.data } })) : []), { text: t.text }],
        })),
        generationConfig: {
          temperature: o.temperature,
          maxOutputTokens: o.maxTokens,
          ...(o.json ? { responseMimeType: 'application/json' } : {}),
        },
      }),
    });
  } catch (err) {
    const timeout = (err as Error).name === 'TimeoutError' || (err as Error).name === 'AbortError';
    throw Errors.upstream(timeout ? 'The AI took too long to respond. Please try again.' : 'Could not reach the AI service.', timeout ? 'ai_timeout' : 'ai_unreachable');
  }

  if (res.status === 429) throw Errors.tooMany(30, 'The AI service is busy (free-tier limit). Try again in a minute.', 'ai_rate_limited');
  if (res.status === 400 || res.status === 403) {
    const body = await res.text();
    logger.error({ status: res.status, body: body.slice(0, 300) }, 'gemini rejected request');
    throw new AppError(502, 'ai_misconfigured', 'The AI service rejected the request. Check GEMINI_API_KEY and GEMINI_MODEL.');
  }
  if (!res.ok) throw Errors.upstream(`The AI service returned HTTP ${res.status}.`, 'ai_unavailable');

  const json: any = await res.json();
  const text = (json.candidates?.[0]?.content?.parts ?? []).map((p: any) => p.text ?? '').join('');
  if (!text.trim()) throw Errors.upstream('The AI returned an empty response (it may have been blocked by safety filters).', 'ai_empty_response');
  return {
    text,
    promptTokens: json.usageMetadata?.promptTokenCount ?? 0,
    completionTokens: json.usageMetadata?.candidatesTokenCount ?? 0,
    latencyMs: Date.now() - started,
  };
}

async function record(userId: string, kind: string, status: 'ok' | 'error', r?: Partial<RawResult>, output?: unknown) {
  await admin.from('ai_generations').insert({
    user_id: userId, kind, model: env.GEMINI_MODEL, status,
    prompt_tokens: r?.promptTokens ?? 0, completion_tokens: r?.completionTokens ?? 0, latency_ms: r?.latencyMs ?? 0,
    output: output ?? null,
  });
}

const stripFences = (t: string) => t.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');

export async function generateJson<T>(
  userId: string, kind: string,
  args: { system: string; prompt: string; temperature?: number; maxTokens?: number; keepOutput?: boolean; files?: InlineFile[]; timeoutMs?: number },
  schema: ZodType<T, ZodTypeDef, any>,
): Promise<T> {
  await assertQuota(userId);
  for (let attempt = 0; attempt < 2; attempt++) {
    let raw: RawResult | undefined;
    try {
      raw = await callGemini({
        system: args.system, json: true, temperature: args.temperature ?? 0.4, maxTokens: args.maxTokens ?? 4096, files: args.files, timeoutMs: args.timeoutMs,
        turns: [{ role: 'user', text: attempt === 0 ? args.prompt : `${args.prompt}\n\nYour previous reply was not valid for the required JSON shape. Reply with ONLY the JSON object.` }],
      });
      const data = schema.parse(JSON.parse(stripFences(raw.text)));
      await record(userId, kind, 'ok', raw, args.keepOutput ? data : undefined);
      return data;
    } catch (err) {
      if (err instanceof AppError) { await record(userId, kind, 'error'); throw err; }
      logger.warn({ kind, attempt }, 'gemini output failed validation');
    }
  }
  await record(userId, kind, 'error');
  throw Errors.upstream('The AI returned an unusable response. Please try again.', 'ai_invalid_output');
}

export async function generateText(userId: string, kind: string, args: { system: string; turns: Turn[]; temperature?: number; maxTokens?: number }): Promise<string> {
  await assertQuota(userId);
  try {
    const r = await callGemini({ system: args.system, turns: args.turns, json: false, temperature: args.temperature ?? 0.6, maxTokens: args.maxTokens ?? 1024 });
    await record(userId, kind, 'ok', r);
    return r.text.trim();
  } catch (err) {
    await record(userId, kind, 'error');
    throw err;
  }
}
