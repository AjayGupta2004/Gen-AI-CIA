import { admin } from './supabase';
import { decrypt, signWebhook } from './crypto';
import { assertSafeWebhookUrl } from './ssrf';
import { background } from './background';
import { check, must } from './errors';
import { logger } from './logger';

export const WEBHOOK_EVENTS = [
  'task.created', 'task.completed', 'session.logged', 'grade.added', 'plan.generated', 'subject.at_risk', 'webhook.test',
] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

const RETRY_DELAYS_S = [60, 300, 1800, 7200, 43200];
export const MAX_ATTEMPTS = RETRY_DELAYS_S.length;
const AUTO_DISABLE_AFTER = 10;

/** Records an event in the outbox for every subscribed endpoint and kicks off delivery. Never throws. */
export async function emitEvent(userId: string, type: WebhookEvent, data: unknown): Promise<void> {
  try {
    const { data: endpoints } = await admin.from('webhook_endpoints').select('id,events').eq('user_id', userId).eq('active', true);
    const targets = (endpoints ?? []).filter((e) => e.events.includes(type) || e.events.includes('*'));
    if (targets.length === 0) return;
    const { data: event, error } = await admin.from('webhook_events').insert({ user_id: userId, type, payload: data }).select('id').single();
    if (error || !event) throw error;
    const now = new Date().toISOString();
    const rows = targets.map((t) => ({ event_id: event.id, endpoint_id: t.id, user_id: userId, status: 'pending', next_attempt_at: now }));
    check(await admin.from('webhook_deliveries').insert(rows));
    background(processDue(10));
  } catch (err) {
    logger.error({ err, type }, 'failed to emit webhook event');
  }
}

export async function processDue(limit = 25): Promise<{ processed: number }> {
  const { data } = await admin
    .from('webhook_deliveries').select('id,next_attempt_at')
    .eq('status', 'pending').lte('next_attempt_at', new Date().toISOString())
    .order('next_attempt_at').limit(limit);
  let processed = 0;
  await Promise.all(
    (data ?? []).map(async (d) => {
      // Lease the row so concurrent workers never deliver the same attempt twice.
      const lease = new Date(Date.now() + 120_000).toISOString();
      const { data: claimed } = await admin
        .from('webhook_deliveries').update({ next_attempt_at: lease })
        .eq('id', d.id).eq('status', 'pending').eq('next_attempt_at', d.next_attempt_at).select('id').maybeSingle();
      if (!claimed) return;
      processed++;
      await attemptDelivery(d.id);
    }),
  );
  return { processed };
}

export async function attemptDelivery(deliveryId: string) {
  const delivery = must(
    await admin.from('webhook_deliveries').select('*, webhook_endpoints(*), webhook_events(*)').eq('id', deliveryId).maybeSingle(),
  );
  const endpoint = delivery.webhook_endpoints;
  const event = delivery.webhook_events;
  const attempts = delivery.attempts + 1;

  let ok = false;
  let statusCode: number | null = null;
  let error: string | null = null;
  const started = Date.now();

  if (!endpoint?.active) {
    error = 'Endpoint is disabled';
  } else {
    const body = JSON.stringify({ id: event.id, type: event.type, created_at: event.created_at, data: event.payload });
    const ts = Math.floor(Date.now() / 1000);
    try {
      const url = await assertSafeWebhookUrl(endpoint.url);
      const res = await fetch(url, {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(8000),
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'StudyPlanner-Webhooks/1.0',
          'X-Webhook-Event': event.type,
          'X-Webhook-Event-Id': event.id,
          'X-Webhook-Delivery-Id': delivery.id,
          'X-Webhook-Timestamp': String(ts),
          'X-Webhook-Signature': signWebhook(decrypt(endpoint.secret_enc), ts, body),
        },
        body,
      });
      statusCode = res.status;
      ok = res.status >= 200 && res.status < 300;
      if (!ok) error = `Receiver responded with HTTP ${res.status}`;
    } catch (err) {
      error = (err as Error).message?.slice(0, 300) ?? 'Delivery failed';
    }
  }

  const final = !ok && (attempts >= MAX_ATTEMPTS || !endpoint?.active);
  const patch = {
    attempts,
    status: ok ? 'success' : final ? 'failed' : 'pending',
    last_status_code: statusCode,
    last_error: error,
    last_response_ms: Date.now() - started,
    delivered_at: ok ? new Date().toISOString() : null,
    next_attempt_at: ok || final ? delivery.next_attempt_at : new Date(Date.now() + RETRY_DELAYS_S[attempts - 1]! * 1000).toISOString(),
  };
  const updated = must(await admin.from('webhook_deliveries').update(patch).eq('id', deliveryId).select('*').maybeSingle());

  if (endpoint) {
    const failures = ok ? 0 : final ? endpoint.failure_count + 1 : endpoint.failure_count;
    if (failures !== endpoint.failure_count || (!ok && failures >= AUTO_DISABLE_AFTER)) {
      await admin.from('webhook_endpoints').update({ failure_count: failures, active: endpoint.active && failures < AUTO_DISABLE_AFTER }).eq('id', endpoint.id);
    }
  }
  return updated;
}

/** Sends a `webhook.test` event to one endpoint immediately and returns the delivery result. */
export async function sendTestEvent(userId: string, endpointId: string) {
  const event = must(
    await admin.from('webhook_events').insert({ user_id: userId, type: 'webhook.test', payload: { message: 'Test event from Study Planner' } }).select('id').single(),
  );
  const delivery = must(
    await admin.from('webhook_deliveries')
      .insert({ event_id: event.id, endpoint_id: endpointId, user_id: userId, status: 'pending', next_attempt_at: new Date(Date.now() + 120_000).toISOString() })
      .select('id').single(),
  );
  return attemptDelivery(delivery.id);
}

export async function redeliver(userId: string, deliveryId: string) {
  const old = must(await admin.from('webhook_deliveries').select('event_id,endpoint_id').eq('id', deliveryId).eq('user_id', userId).maybeSingle());
  const delivery = must(
    await admin.from('webhook_deliveries')
      .insert({ event_id: old.event_id, endpoint_id: old.endpoint_id, user_id: userId, status: 'pending', next_attempt_at: new Date(Date.now() + 120_000).toISOString() })
      .select('id').single(),
  );
  return attemptDelivery(delivery.id);
}
