import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../lib/api';
import { useAction, useOne } from '../lib/hooks';
import { useAuth } from '../lib/auth';
import type { Profile } from '../lib/types';
import { Button, Card, Field, Input, PageHeader, QueryState, SectionTitle, Select, useToast } from '../components/ui';
import ApiKeys from './settings/ApiKeys';
import Webhooks from './settings/Webhooks';
import CalendarCard from './settings/CalendarCard';

function ProfileCard() {
  const profile = useOne<Profile>('/me');
  const [f, setF] = useState({ name: '', tz: 'Asia/Kolkata', goal: '120', sess: '50', brk: '10' });
  useEffect(() => { if (profile.data) setF({ name: profile.data.full_name ?? '', tz: profile.data.timezone, goal: String(profile.data.daily_goal_minutes), sess: String(profile.data.session_minutes ?? 50), brk: String(profile.data.break_minutes ?? 10) }); }, [profile.data]);
  const save = useAction((b: object) => api.patch('/me', b), { success: 'Profile saved' });
  const zones = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [f.tz];
  const zoneList = zones.includes(f.tz) ? zones : [f.tz, ...zones];

  return (
    <Card>
      <SectionTitle>Profile</SectionTitle>
      <QueryState isLoading={profile.isLoading} error={profile.error}>
        <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate({ full_name: f.name.trim() || null, timezone: f.tz, daily_goal_minutes: Number(f.goal), session_minutes: Number(f.sess), break_minutes: Number(f.brk) }); }}>
          <Field label="Name">{(id) => <Input id={id} maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
          <Field label="Daily focus goal (minutes)">{(id) => <Input id={id} type="number" min={15} max={960} required value={f.goal} onChange={(e) => setF({ ...f, goal: e.target.value })} />}</Field>
          <Field label="Study session length (minutes)" hint="Used by the planner and the focus timer. Any value from 15 to 180.">{(id) => <Input id={id} type="number" min={15} max={180} required value={f.sess} onChange={(e) => setF({ ...f, sess: e.target.value })} />}</Field>
          <Field label="Break between sessions (minutes)">{(id) => <Input id={id} type="number" min={0} max={60} required value={f.brk} onChange={(e) => setF({ ...f, brk: e.target.value })} />}</Field>
          <div className="sm:col-span-2"><Field label="Time zone" hint="Availability and plans use this zone.">{(id) => <Select id={id} value={f.tz} onChange={(e) => setF({ ...f, tz: e.target.value })}>{zoneList.map((z) => <option key={z} value={z}>{z}</option>)}</Select>}</Field></div>
          <div><Button type="submit" loading={save.isPending}>Save profile</Button></div>
        </form>
      </QueryState>
    </Card>
  );
}

function Danger() {
  const { signOut } = useAuth();
  const [text, setText] = useState('');
  const del = useAction(() => api.del('/me', { confirm: 'DELETE' }), { onSuccess: () => { void signOut(); } });
  return (
    <Card className="border-rose">
      <SectionTitle>Delete account</SectionTitle>
      <p className="mb-4 text-sm text-muted">Permanently removes your account, courses, grades, plans, notes, API keys and webhooks. This cannot be undone.</p>
      <div className="flex flex-wrap items-end gap-3">
        <Field label='Type "DELETE" to confirm'>{(id) => <Input id={id} value={text} onChange={(e) => setText(e.target.value)} className="w-48" />}</Field>
        <Button variant="danger" disabled={text !== 'DELETE'} loading={del.isPending} onClick={() => del.mutate(undefined)}>Delete my account</Button>
      </div>
    </Card>
  );
}

export default function Settings() {
  const [params, setParams] = useSearchParams();
  const { toast } = useToast();
  useEffect(() => {
    const c = params.get('calendar');
    if (!c) return;
    toast(c === 'connected' ? 'Google Calendar connected. The first sync is running.' : c === 'denied' ? 'Calendar access was not granted.' : 'Could not connect Google Calendar. Try again.', c === 'connected' ? 'success' : 'error');
    params.delete('calendar'); setParams(params, { replace: true });
  }, [params, setParams, toast]);

  return (
    <>
      <PageHeader title="Settings" subtitle="Profile, calendar, and the API other apps can use." />
      <div className="space-y-6">
        <ProfileCard />
        <CalendarCard />
        <ApiKeys />
        <Webhooks />
        <Danger />
      </div>
    </>
  );
}
