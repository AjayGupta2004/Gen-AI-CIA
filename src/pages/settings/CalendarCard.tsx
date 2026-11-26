import { format } from 'date-fns';
import { CalendarCheck } from 'lucide-react';
import { api } from '../../lib/api';
import { useAction, useOne } from '../../lib/hooks';
import { Badge, Button, Card, QueryState, SectionTitle } from '../../components/ui';

interface Status { enabled: boolean; connected: boolean; google_email?: string; last_synced_at?: string | null; last_error?: string | null }
interface SyncResult { created: number; updated: number; deleted: number; unchanged: number; failed: number; remaining: number }

export default function CalendarCard() {
  const status = useOne<Status>('/calendar');
  const connect = useAction(() => api.post<{ url: string }>('/calendar/connect'), { onSuccess: (r) => { window.location.href = r.data.url; } });
  const sync = useAction(() => api.post<SyncResult>('/calendar/sync'), { success: 'Calendar synced' });
  const disconnect = useAction(() => api.del('/calendar'), { success: 'Calendar disconnected' });
  const s = status.data;

  return (
    <Card>
      <SectionTitle aside={s?.connected ? <Badge tone="mint">Connected</Badge> : undefined}>Google Calendar</SectionTitle>
      <QueryState isLoading={status.isLoading} error={status.error}>
        {!s?.enabled ? (
          <p className="text-sm text-muted">Calendar sync is not configured on this server yet (it needs Google OAuth credentials).</p>
        ) : s.connected ? (
          <div className="space-y-3 text-sm">
            <p>Deadlines, exams and planned sessions are pushed to a <strong>Study Planner</strong> calendar in {s.google_email ?? 'your Google account'}. Completed items are removed automatically.</p>
            <p className="text-muted">{s.last_synced_at ? `Last synced ${format(new Date(s.last_synced_at), 'd MMM, h:mm a')}.` : 'Not synced yet.'}</p>
            {s.last_error && <p role="alert" className="rounded-lg bg-rose-soft px-3 py-2 text-rose-deep">{s.last_error}</p>}
            {sync.data && <p className="text-muted">Last run: {sync.data.data.created} added, {sync.data.data.updated} updated, {sync.data.data.deleted} removed{sync.data.data.remaining ? `, ${sync.data.data.remaining} left for the next run` : ''}.</p>}
            <div className="flex flex-wrap gap-2">
              <Button variant="soft" size="sm" loading={sync.isPending} onClick={() => sync.mutate(undefined)}>Sync now</Button>
              <Button variant="ghost" size="sm" onClick={() => confirm('Disconnect and delete the Study Planner calendar from Google?') && disconnect.mutate(undefined)}>Disconnect</Button>
            </div>
          </div>
        ) : (
          <div className="space-y-3 text-sm">
            <p className="text-muted">One-way sync into a calendar this app creates. It never reads or edits your other calendars.</p>
            <Button loading={connect.isPending} onClick={() => connect.mutate(undefined)}><CalendarCheck className="size-4" />Connect Google Calendar</Button>
          </div>
        )}
      </QueryState>
    </Card>
  );
}
