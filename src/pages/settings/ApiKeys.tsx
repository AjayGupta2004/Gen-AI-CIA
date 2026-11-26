import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { format } from 'date-fns';
import { KeyRound, Trash2 } from 'lucide-react';
import { api } from '../../lib/api';
import { useAction } from '../../lib/hooks';
import type { ApiKey } from '../../lib/types';
import { Badge, Button, Card, CopyButton, Empty, Field, Input, Modal, QueryState, SectionTitle, Select } from '../../components/ui';

const PRESETS: Record<string, (all: string[]) => string[]> = {
  'Read only': (all) => all.filter((s) => s.endsWith(':read')),
  'Read and write': (all) => all.filter((s) => s.endsWith(':read') || s.endsWith(':write')),
  'Everything': (all) => all,
};

function CreateKey({ open, onClose, scopes }: { open: boolean; onClose: () => void; scopes: string[] }) {
  const [name, setName] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [days, setDays] = useState('90');
  const [created, setCreated] = useState<{ key: string } | null>(null);
  const create = useAction((b: object) => api.post<ApiKey & { key: string }>('/api-keys', b), { onSuccess: (r) => setCreated(r.data) });
  const close = () => { setCreated(null); setName(''); setPicked([]); onClose(); };
  const toggle = (s: string) => setPicked((p) => (p.includes(s) ? p.filter((x) => x !== s) : [...p, s]));

  return (
    <Modal open={open} onClose={close} title={created ? 'Your new API key' : 'Create API key'} wide>
      {created ? (
        <div className="space-y-4">
          <p className="rounded-lg bg-lemon-soft px-3 py-2 text-sm">Copy this key now. For your security it cannot be shown again.</p>
          <code className="block break-all rounded-xl bg-ink p-4 font-mono text-sm text-lemon">{created.key}</code>
          <div className="flex gap-2"><CopyButton value={created.key} label="Copy key" /><Button variant="ghost" size="sm" onClick={close}>Done</Button></div>
          <pre className="overflow-x-auto rounded-xl bg-paper p-4 font-mono text-xs">{`curl ${window.location.origin}/api/v1/tasks \\\n  -H "Authorization: Bearer ${created.key.slice(0, 16)}..."`}</pre>
        </div>
      ) : (
        <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); create.mutate({ name: name.trim(), scopes: picked, expires_in_days: days === 'never' ? null : Number(days) }); }}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Name" hint="What will use this key?">{(id) => <Input id={id} required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder="Notion sync" autoFocus />}</Field>
            <Field label="Expires">{(id) => <Select id={id} value={days} onChange={(e) => setDays(e.target.value)}><option value="30">In 30 days</option><option value="90">In 90 days</option><option value="365">In 1 year</option><option value="never">Never</option></Select>}</Field>
          </div>
          <fieldset>
            <legend className="mb-2 flex flex-wrap items-center gap-2 text-sm font-medium">Permissions {Object.entries(PRESETS).map(([label, fn]) => <button key={label} type="button" onClick={() => setPicked(fn(scopes))} className="rounded-full border border-line px-2.5 py-0.5 text-xs font-semibold hover:bg-peri-soft">{label}</button>)}</legend>
            <div className="grid gap-1.5 sm:grid-cols-2">
              {scopes.map((s) => (
                <label key={s} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-paper"><input type="checkbox" checked={picked.includes(s)} onChange={() => toggle(s)} /><code className="font-mono text-xs">{s}</code></label>
              ))}
            </div>
          </fieldset>
          <Button type="submit" className="w-full" loading={create.isPending} disabled={picked.length === 0}>Create key</Button>
        </form>
      )}
    </Modal>
  );
}

function Usage({ id, onClose }: { id: string | null; onClose: () => void }) {
  const q = useQuery({ queryKey: ['key-usage', id], enabled: Boolean(id), queryFn: async () => (await api.get<{ requests_24h: number; requests_7d: number; errors_7d: number; recent: Array<{ method: string; path: string; status: number; created_at: string }> }>(`/api-keys/${id}/usage`)).data });
  return (
    <Modal open={Boolean(id)} onClose={onClose} title="Key usage" wide>
      <QueryState isLoading={q.isLoading} error={q.error}>
        {q.data && (
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-3 text-center">{[['24 hours', q.data.requests_24h], ['7 days', q.data.requests_7d], ['Errors (7d)', q.data.errors_7d]].map(([l, v]) => <div key={l} className="rounded-xl border border-line p-3"><p className="tnum font-display text-2xl font-bold">{v}</p><p className="text-xs text-muted">{l}</p></div>)}</div>
            {q.data.recent.length === 0 ? <p className="text-sm text-muted">No requests yet.</p> : (
              <ul className="divide-y divide-line font-mono text-xs">{q.data.recent.map((r, i) => <li key={i} className="flex justify-between gap-3 py-2"><span>{r.method} {r.path}</span><span className={r.status >= 400 ? 'text-rose-deep' : 'text-mint-deep'}>{r.status}</span></li>)}</ul>
            )}
          </div>
        )}
      </QueryState>
    </Modal>
  );
}

export default function ApiKeys() {
  const keys = useQuery({ queryKey: ['api-keys'], queryFn: () => api.get<ApiKey[]>('/api-keys') });
  const [open, setOpen] = useState(false);
  const [usage, setUsage] = useState<string | null>(null);
  const revoke = useAction((id: string) => api.del(`/api-keys/${id}`), { success: 'Key revoked' });
  const list = keys.data?.data ?? [];
  const scopes: string[] = keys.data?.meta?.available_scopes ?? [];

  return (
    <Card tour="settings-api">
      <SectionTitle aside={<Button size="sm" onClick={() => setOpen(true)}><KeyRound className="size-4" />New key</Button>}>API keys</SectionTitle>
      <p className="mb-4 text-sm text-muted">Let other apps read and write your data through the <a href="/docs" target="_blank" rel="noreferrer" className="font-semibold text-peri-deep underline">REST API</a>. Keys are hashed, scoped and revocable.</p>
      <QueryState isLoading={keys.isLoading} error={keys.error}>
        {list.length === 0 ? <Empty title="No API keys" /> : (
          <ul className="divide-y divide-line">
            {list.map((k) => {
              const expired = k.expires_at && Date.parse(k.expires_at) < Date.now();
              return (
                <li key={k.id} className="flex flex-wrap items-center gap-3 py-3">
                  <div className="min-w-48 flex-1">
                    <p className="font-semibold">{k.name} {k.revoked_at ? <Badge tone="rose">Revoked</Badge> : expired ? <Badge tone="lemon">Expired</Badge> : null}</p>
                    <p className="font-mono text-xs text-muted">sp_live_{k.prefix}_••••••••</p>
                    <p className="mt-1 text-xs text-muted">{k.scopes.length} scopes · {k.last_used_at ? `used ${format(new Date(k.last_used_at), 'd MMM, h:mm a')}` : 'never used'}{k.expires_at ? ` · expires ${format(new Date(k.expires_at), 'd MMM yyyy')}` : ''}</p>
                  </div>
                  {!k.revoked_at && <><Button size="sm" variant="soft" onClick={() => setUsage(k.id)}>Usage</Button>
                    <Button size="sm" variant="danger" onClick={() => confirm(`Revoke "${k.name}"? Apps using it will stop working immediately.`) && revoke.mutate(k.id)}><Trash2 className="size-4" />Revoke</Button></>}
                </li>
              );
            })}
          </ul>
        )}
      </QueryState>
      <CreateKey open={open} onClose={() => setOpen(false)} scopes={scopes} />
      <Usage id={usage} onClose={() => setUsage(null)} />
    </Card>
  );
}
