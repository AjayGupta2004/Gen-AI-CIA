import { calendarEnabled, env } from '../config';
import { admin } from './supabase';
import { AppError, Errors, check, must } from './errors';
import { decrypt, encrypt, sha256, signState, verifyState } from './crypto';
import { logger } from './logger';

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo';
const API = 'https://www.googleapis.com/calendar/v3';
// Least privilege: only calendars this app creates, never the user's primary calendar.
const SCOPES = ['openid', 'email', 'https://www.googleapis.com/auth/calendar.app.created'];

export const redirectUri = () => `${env.APP_URL}/api/v1/calendar/callback`;

export function assertCalendarEnabled(): void {
  if (!calendarEnabled) throw new AppError(501, 'calendar_not_configured', 'Google Calendar sync is not configured on this server');
}

export function buildAuthUrl(userId: string): string {
  assertCalendarEnabled();
  const p = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID!, redirect_uri: redirectUri(), response_type: 'code', scope: SCOPES.join(' '),
    access_type: 'offline', prompt: 'consent', include_granted_scopes: 'false', state: signState(userId),
  });
  return `${AUTH_URL}?${p}`;
}

class GoogleError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

async function tokenRequest(params: Record<string, string>) {
  const res = await fetch(TOKEN_URL, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(10_000),
    body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID!, client_secret: env.GOOGLE_CLIENT_SECRET!, ...params }),
  });
  const json: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new GoogleError(res.status, json.error_description ?? json.error ?? 'Token request failed');
  return json as { access_token: string; refresh_token?: string; scope?: string };
}

/** Completes the OAuth redirect. Returns the user id that started the flow. */
export async function completeConnection(code: string, state: string): Promise<string> {
  assertCalendarEnabled();
  const userId = verifyState(state);
  if (!userId) throw Errors.badRequest('Invalid or expired OAuth state. Start the connection again.');
  let tokens;
  try {
    tokens = await tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: redirectUri() });
  } catch (err) {
    logger.warn({ err }, 'google code exchange failed');
    throw Errors.badRequest('Google rejected the authorisation code. Start the connection again.');
  }
  if (!tokens.refresh_token) throw Errors.badRequest('Google did not return offline access. Remove the app from your Google account permissions and retry.');
  const info: any = await fetch(USERINFO_URL, { headers: { Authorization: `Bearer ${tokens.access_token}` } }).then((r) => r.json()).catch(() => ({}));
  check(await admin.from('calendar_connections').upsert({
    user_id: userId, google_email: info.email ?? null, refresh_token_enc: encrypt(tokens.refresh_token),
    scopes: (tokens.scope ?? SCOPES.join(' ')).split(' '), calendar_id: null, last_error: null,
  }, { onConflict: 'user_id' }));
  return userId;
}

async function accessToken(conn: { refresh_token_enc: string }): Promise<string> {
  const t = await tokenRequest({ grant_type: 'refresh_token', refresh_token: decrypt(conn.refresh_token_enc) });
  return t.access_token;
}

async function gcal<T = any>(token: string, method: string, path: string, body?: unknown): Promise<T | null> {
  const res = await fetch(`${API}${path}`, {
    method, signal: AbortSignal.timeout(10_000),
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return null;
  const json: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new GoogleError(res.status, json.error?.message ?? `Google Calendar error ${res.status}`);
  return json as T;
}

interface Desired { summary: string; description: string; start: string; end: string; hash: string }

export interface SyncResult { created: number; updated: number; deleted: number; unchanged: number; failed: number; remaining: number }

export async function syncUser(userId: string, maxOps = 120): Promise<SyncResult> {
  assertCalendarEnabled();
  const conn = must(await admin.from('calendar_connections').select('*').eq('user_id', userId).maybeSingle());
  const result: SyncResult = { created: 0, updated: 0, deleted: 0, unchanged: 0, failed: 0, remaining: 0 };
  try {
    const token = await accessToken(conn);
    const { data: profile } = await admin.from('profiles').select('timezone').eq('id', userId).maybeSingle();

    let calendarId: string | null = conn.calendar_id;
    if (!calendarId) {
      const cal = await gcal<{ id: string }>(token, 'POST', '/calendars', { summary: 'Study Planner', description: 'Created by Study Planner', timeZone: profile?.timezone ?? 'UTC' });
      calendarId = cal!.id;
      await admin.from('calendar_connections').update({ calendar_id: calendarId }).eq('user_id', userId);
    }

    const now = Date.now();
    const [tasks, items, links] = await Promise.all([
      admin.from('tasks').select('id,title,kind,due_at,estimated_minutes,description').eq('user_id', userId).neq('status', 'done')
        .gte('due_at', new Date(now - 86_400_000).toISOString()).lte('due_at', new Date(now + 120 * 86_400_000).toISOString()),
      admin.from('plan_items').select('id,title,start_at,end_at,reason').eq('user_id', userId).eq('status', 'planned').gte('end_at', new Date(now).toISOString()).lte('end_at', new Date(now + 14 * 86_400_000).toISOString()),
      admin.from('calendar_event_links').select('*').eq('user_id', userId),
    ]);
    check(tasks); check(items); check(links);

    const desired = new Map<string, Desired>();
    const add = (key: string, d: Omit<Desired, 'hash'>) => desired.set(key, { ...d, hash: sha256(JSON.stringify(d)) });
    for (const t of tasks.data ?? []) {
      const exam = t.kind === 'exam';
      const start = Date.parse(t.due_at);
      add(`task:${t.id}`, {
        summary: `${exam ? 'Exam' : 'Due'}: ${t.title}`, description: t.description ?? '',
        start: new Date(start).toISOString(), end: new Date(start + (exam ? (t.estimated_minutes ?? 120) : 30) * 60_000).toISOString(),
      });
    }
    for (const p of items.data ?? []) {
      add(`plan_item:${p.id}`, { summary: `Study: ${p.title}`, description: p.reason ?? '', start: new Date(p.start_at).toISOString(), end: new Date(p.end_at).toISOString() });
    }

    const existing = new Map((links.data ?? []).map((l) => [`${l.source_type}:${l.source_id}`, l]));
    const body = (d: Desired, key: string) => ({
      summary: d.summary, description: d.description, start: { dateTime: d.start }, end: { dateTime: d.end },
      reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 30 }] },
      extendedProperties: { private: { studyPlannerId: key } },
    });
    let ops = 0;

    for (const [key, d] of desired) {
      const link = existing.get(key);
      if (link && link.content_hash === d.hash) { result.unchanged++; continue; }
      if (ops >= maxOps) { result.remaining++; continue; }
      ops++;
      const [type, id] = key.split(':') as [string, string];
      const sourceType = type === 'plan_item' ? 'plan_item' : 'task';
      try {
        let eventId = link?.google_event_id as string | undefined;
        if (eventId) {
          try {
            await gcal(token, 'PATCH', `/calendars/${encodeURIComponent(calendarId)}/events/${eventId}`, body(d, key));
            result.updated++;
          } catch (err) {
            if (!(err instanceof GoogleError) || ![404, 410].includes(err.status)) throw err;
            eventId = undefined;
          }
        }
        if (!eventId) {
          const ev = await gcal<{ id: string }>(token, 'POST', `/calendars/${encodeURIComponent(calendarId)}/events`, body(d, key));
          eventId = ev!.id;
          result.created++;
        }
        check(await admin.from('calendar_event_links').upsert(
          { user_id: userId, source_type: sourceType, source_id: id, google_event_id: eventId, content_hash: d.hash, updated_at: new Date().toISOString() },
          { onConflict: 'user_id,source_type,source_id' },
        ));
      } catch (err) {
        if (err instanceof GoogleError && [401, 403].includes(err.status)) throw err;
        result.failed++;
        logger.warn({ err, key }, 'calendar event sync failed');
      }
    }

    for (const [key, link] of existing) {
      if (desired.has(key)) continue;
      if (ops >= maxOps) { result.remaining++; continue; }
      ops++;
      try {
        await gcal(token, 'DELETE', `/calendars/${encodeURIComponent(calendarId)}/events/${link.google_event_id}`);
      } catch (err) {
        if (!(err instanceof GoogleError) || ![404, 410].includes(err.status)) { result.failed++; continue; }
      }
      await admin.from('calendar_event_links').delete().eq('id', link.id);
      result.deleted++;
    }

    await admin.from('calendar_connections').update({ last_synced_at: new Date().toISOString(), last_error: null }).eq('user_id', userId);
    return result;
  } catch (err) {
    const message = err instanceof GoogleError && err.message.includes('invalid_grant')
      ? 'Google access was revoked. Reconnect your calendar.' : (err as Error).message.slice(0, 300);
    await admin.from('calendar_connections').update({ last_error: message }).eq('user_id', userId);
    throw err instanceof AppError ? err : Errors.upstream(message, 'calendar_sync_failed');
  }
}

export async function disconnect(userId: string, deleteCalendar: boolean): Promise<void> {
  const { data: conn } = await admin.from('calendar_connections').select('*').eq('user_id', userId).maybeSingle();
  if (!conn) return;
  try {
    if (deleteCalendar && conn.calendar_id) {
      await gcal(await accessToken(conn), 'DELETE', `/calendars/${encodeURIComponent(conn.calendar_id)}`);
    }
  } catch (err) {
    logger.warn({ err }, 'could not delete Google calendar');
  }
  await fetch(REVOKE_URL, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token: decrypt(conn.refresh_token_enc) }),
  }).catch(() => undefined);
  await admin.from('calendar_event_links').delete().eq('user_id', userId);
  await admin.from('calendar_connections').delete().eq('user_id', userId);
}

/** Called by cron: re-sync connections that have not synced in the last 15 minutes. */
export async function syncStale(limit = 10): Promise<{ synced: number; failed: number }> {
  if (!calendarEnabled) return { synced: 0, failed: 0 };
  const cutoff = new Date(Date.now() - 15 * 60_000).toISOString();
  const { data } = await admin.from('calendar_connections').select('user_id').or(`last_synced_at.is.null,last_synced_at.lt.${cutoff}`).limit(limit);
  let synced = 0, failed = 0;
  for (const c of data ?? []) {
    try { await syncUser(c.user_id, 60); synced++; } catch { failed++; }
  }
  return { synced, failed };
}
