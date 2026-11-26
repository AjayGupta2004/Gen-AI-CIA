import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { format } from 'date-fns';
import { RotateCcw, Send, Trash2, Webhook } from 'lucide-react';
import { api } from '../../lib/api';
import { useAction, useList } from '../../lib/hooks';
import type { Delivery, WebhookEndpoint } from '../../lib/types';
import { Badge, Button, Card, CopyButton, Empty, Field, Input, Modal, QueryState, SectionTitle, Spinner, useToast } from '../../components/ui';

function SecretDialog({ secret, onClose }: { secret: string | null; onClose: () => void }) {
  return (
    <Modal open={Boolean(secret)} onClose={onClose} title="Signing secret">
      <div className="space-y-4">
        <p className="rounded-lg bg-lemon-soft px-3 py-2 text-sm">Store this secret now. It cannot be shown again; rotate it if you lose it.</p>
        <code className="block break-all rounded-xl bg-ink p-4 font-mono text-sm text-lemon">{secret}</code>
        <p className="text-sm text-muted">Verify each delivery with <code className="font-mono text-xs">HMAC-SHA256(secret, timestamp + "." + rawBody)</code>. See the <a href="/docs" target="_blank" rel="noreferrer" className="font-semibold text-peri-deep underline">API docs</a> for a code sample.</p>
        {secret && <CopyButton value={secret} label="Copy secret" />}
      </div>
    </Modal>
  );
}

function Deliveries({ endpoint, onClose }: { endpoint: WebhookEndpoint | null; onClose: () => void }) {
  const q = useQuery({ queryKey: ['deliveries', endpoint?.id], enabled: Boolean(endpoint), queryFn: async () => (await api.get<Delivery[]>(`/webhooks/${endpoint!.id}/deliveries?limit=40`)).data });
  const again = useAction((id: string) => api.post(`/webhooks/deliveries/${id}/redeliver`), { success: 'Redelivered', onSuccess: () => q.refetch() });
  return (
    <Modal open={Boolean(endpoint)} onClose={onClose} title="Delivery log" wide>
      {q.isLoading ? <Spinner /> : (q.data ?? []).length === 0 ? <p className="text-sm text-muted">No deliveries yet. Send a test event to see one here.</p> : (
        <ul className="divide-y divide-line">
          {q.data!.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
              <Badge tone={d.status === 'success' ? 'mint' : d.status === 'failed' ? 'rose' : 'lemon'}>{d.status}</Badge>
              <span className="font-mono text-xs">{d.webhook_events?.type ?? 'event'}</span>
              <span className="text-muted">{d.last_status_code ? `HTTP ${d.last_status_code}` : '—'}{d.last_response_ms !== null ? ` · ${d.last_response_ms}ms` : ''} · attempt {d.attempts}</span>
              <span className="ml-auto text-xs text-muted">{format(new Date(d.created_at), 'd MMM, h:mm a')}</span>
              {d.last_error && d.status !== 'success' && <p className="w-full text-xs text-rose-deep">{d.last_error}{d.status === 'pending' ? ` Next retry ${format(new Date(d.next_attempt_at), 'h:mm a')}.` : ''}</p>}
              {d.status !== 'pending' && <Button size="sm" variant="soft" loading={again.isPending && again.variables === d.id} onClick={() => again.mutate(d.id)}><RotateCcw className="size-3.5" />Resend</Button>}
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

export default function Webhooks() {
  const endpoints = useList<WebhookEndpoint>('webhooks');
  const catalog = useQuery({ queryKey: ['webhook-events'], queryFn: async () => (await api.get<Array<{ type: string }>>('/webhooks/events')).data });
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const [log, setLog] = useState<WebhookEndpoint | null>(null);
  const [f, setF] = useState({ url: '', description: '', events: ['*'] as string[] });

  const create = useAction((b: object) => api.post<WebhookEndpoint & { secret: string }>('/webhooks', b), { onSuccess: (r) => { setOpen(false); setSecret(r.data.secret); setF({ url: '', description: '', events: ['*'] }); } });
  const test = useAction((id: string) => api.post<Delivery>(`/webhooks/${id}/test`), { onSuccess: (r) => toast(r.data.status === 'success' ? `Test delivered (HTTP ${r.data.last_status_code})` : `Test failed: ${r.data.last_error ?? 'no response'}`, r.data.status === 'success' ? 'success' : 'error') });
  const rotate = useAction((id: string) => api.post<{ secret: string }>(`/webhooks/${id}/rotate-secret`), { onSuccess: (r) => setSecret(r.data.secret) });
  const toggle = useAction((e: WebhookEndpoint) => api.patch(`/webhooks/${e.id}`, { active: !e.active }));
  const remove = useAction((id: string) => api.del(`/webhooks/${id}`), { success: 'Webhook deleted' });
  const toggleEvent = (t: string) => setF((s) => ({ ...s, events: t === '*' ? ['*'] : s.events.includes(t) ? s.events.filter((x) => x !== t) : [...s.events.filter((x) => x !== '*'), t] }));

  return (
    <Card>
      <SectionTitle aside={<Button size="sm" onClick={() => setOpen(true)}><Webhook className="size-4" />Add endpoint</Button>}>Webhooks</SectionTitle>
      <p className="mb-4 text-sm text-muted">Get a signed JSON <code className="font-mono text-xs">POST</code> when something happens, such as a task completed or a grade added. Failed deliveries retry automatically.</p>
      <QueryState isLoading={endpoints.isLoading} error={endpoints.error}>
        {(endpoints.data ?? []).length === 0 ? <Empty title="No webhook endpoints" /> : (
          <ul className="divide-y divide-line">
            {endpoints.data!.map((e) => (
              <li key={e.id} className="space-y-2 py-3">
                <div className="flex flex-wrap items-center gap-2"><p className="min-w-0 flex-1 break-all font-mono text-sm">{e.url}</p>{e.active ? <Badge tone="mint">Active</Badge> : <Badge tone="rose">Disabled{e.failure_count >= 10 ? ' after failures' : ''}</Badge>}</div>
                {e.description && <p className="text-sm text-muted">{e.description}</p>}
                <div className="flex flex-wrap gap-1">{e.events.map((ev) => <Badge key={ev} tone="peri">{ev === '*' ? 'all events' : ev}</Badge>)}</div>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="soft" loading={test.isPending && test.variables === e.id} onClick={() => test.mutate(e.id)}><Send className="size-3.5" />Send test</Button>
                  <Button size="sm" variant="soft" onClick={() => setLog(e)}>Deliveries</Button>
                  <Button size="sm" variant="ghost" onClick={() => toggle.mutate(e)}>{e.active ? 'Disable' : 'Enable'}</Button>
                  <Button size="sm" variant="ghost" onClick={() => confirm('Rotate the secret? The old one stops working immediately.') && rotate.mutate(e.id)}>Rotate secret</Button>
                  <Button size="sm" variant="danger" onClick={() => confirm('Delete this endpoint and its delivery history?') && remove.mutate(e.id)}><Trash2 className="size-3.5" /></Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </QueryState>

      <Modal open={open} onClose={() => setOpen(false)} title="Add webhook endpoint" wide>
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); create.mutate({ url: f.url.trim(), description: f.description.trim() || null, events: f.events }); }}>
          <Field label="Endpoint URL" hint="Must be https and publicly reachable.">{(id) => <Input id={id} type="url" required value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} placeholder="https://example.com/hooks/study-planner" autoFocus />}</Field>
          <Field label="Description">{(id) => <Input id={id} maxLength={120} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />}</Field>
          <fieldset><legend className="mb-2 text-sm font-medium">Events</legend>
            <div className="grid gap-1.5 sm:grid-cols-2">{[{ type: '*' }, ...(catalog.data ?? [])].map(({ type }) => (
              <label key={type} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-paper"><input type="checkbox" checked={f.events.includes(type)} onChange={() => toggleEvent(type)} /><code className="font-mono text-xs">{type === '*' ? 'All events' : type}</code></label>
            ))}</div></fieldset>
          <Button type="submit" className="w-full" loading={create.isPending} disabled={f.events.length === 0}>Add endpoint</Button>
        </form>
      </Modal>
      <SecretDialog secret={secret} onClose={() => setSecret(null)} />
      <Deliveries endpoint={log} onClose={() => setLog(null)} />
    </Card>
  );
}
