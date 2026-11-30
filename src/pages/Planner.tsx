import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { addDays, endOfDay, format, formatDistanceToNowStrict, isSameDay, startOfDay } from 'date-fns';
import { Check, ChevronLeft, ChevronRight, Clock, Pause, Play, Plus, RotateCcw, Save, Sparkles, Trash2 } from 'lucide-react';
import { api } from '../lib/api';
import { useAction, useList, useOne } from '../lib/hooks';
import { SESSION_PRESETS, WEEKDAYS, WEEK_ORDER, clamp, dueLabel, fmtMinutes, fmtTime, minuteToTime, timeToMinute, toLocalInput } from '../lib/format';
import type { Coverage, Course, Plan, PlanItem, Profile, Slot, Task, Topic } from '../lib/types';
import { Badge, Button, Card, Empty, Field, IconButton, Input, Marker, Modal, PageHeader, QueryState, SectionTitle, Segmented, Select, Textarea, useToast } from '../components/ui';

// ---------- Focus timer ----------
function FocusTimer({ courses, defaultMinutes }: { courses: Course[]; defaultMinutes: number }) {
  const [minutes, setMinutes] = useState(defaultMinutes);
  const [courseId, setCourseId] = useState('');
  const [endAt, setEndAt] = useState<number | null>(null);
  const [left, setLeft] = useState(defaultMinutes * 60_000);
  const startedAt = useRef<number | null>(null);
  const { toast } = useToast();
  const log = useAction((body: object) => api.post('/sessions', body), { success: 'Session logged' });
  const running = endAt !== null;

  useEffect(() => { if (!running && !startedAt.current) { setMinutes(defaultMinutes); setLeft(defaultMinutes * 60_000); } }, [defaultMinutes]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!endAt) return;
    const t = setInterval(() => {
      const remaining = endAt - Date.now();
      if (remaining <= 0) { clearInterval(t); finish(minutes); toast('Focus block complete. Nice work.', 'success'); }
      else setLeft(remaining);
    }, 250);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [endAt]);

  function finish(mins: number) {
    if (startedAt.current && mins >= 1) {
      log.mutate({ started_at: new Date(startedAt.current).toISOString(), duration_minutes: Math.round(mins), course_id: courseId || null, source: 'timer' });
    }
    setEndAt(null); startedAt.current = null; setLeft(minutes * 60_000);
  }
  const choose = (m: number) => { setMinutes(m); setLeft(m * 60_000); };
  const start = () => { startedAt.current = Date.now(); setEndAt(Date.now() + left); };
  const pause = () => { setLeft(Math.max(0, (endAt ?? 0) - Date.now())); setEndAt(null); };
  const elapsedMinutes = startedAt.current ? (Date.now() - startedAt.current) / 60_000 : 0;
  const mm = String(Math.floor(left / 60_000)).padStart(2, '0');
  const ss = String(Math.floor((left % 60_000) / 1000)).padStart(2, '0');

  return (
    <Card tour="planner-timer" className="bg-lemon-soft border-lemon">
      <SectionTitle>Focus timer</SectionTitle>
      <p className="tnum font-display text-6xl font-bold" aria-live="off">{mm}:{ss}</p>
      <div className="mt-4 grid gap-3">
        <Select aria-label="Course" value={courseId} onChange={(e) => setCourseId(e.target.value)}><option value="">No course</option>{courses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Block length">
          {[25, ...SESSION_PRESETS].map((m) => (
            <button key={m} disabled={running} onClick={() => choose(m)} aria-pressed={minutes === m}
              className={`rounded-lg border px-2.5 py-1.5 text-sm font-semibold disabled:opacity-50 ${minutes === m ? 'border-ink bg-ink text-white' : 'border-ink/20 bg-white'}`}>{m}m</button>
          ))}
          <Input type="number" min={5} max={240} aria-label="Custom minutes" disabled={running} className="w-20 !py-1.5" value={minutes}
            onChange={(e) => choose(clamp(parseInt(e.target.value, 10) || 1, 1, 240))} />
        </div>
        <div className="flex gap-2">
          {running ? <Button onClick={pause} className="flex-1"><Pause className="size-4" />Pause</Button> : <Button onClick={start} className="flex-1"><Play className="size-4" />{left < minutes * 60_000 ? 'Resume' : 'Start'}</Button>}
          <Button variant="soft" aria-label="Reset" onClick={() => { setEndAt(null); startedAt.current = null; setLeft(minutes * 60_000); }}><RotateCcw className="size-4" /></Button>
          <Button variant="soft" aria-label="Stop and save" disabled={!startedAt.current} onClick={() => finish(Math.max(1, Math.min(minutes, elapsedMinutes)))}><Save className="size-4" />Save</Button>
        </div>
      </div>
    </Card>
  );
}

// ---------- Availability editor ----------
function Availability({ open, onClose }: { open: boolean; onClose: () => void }) {
  const slots = useList<Slot>('availability');
  const [day, setDay] = useState(1);
  const [from, setFrom] = useState('18:00');
  const [to, setTo] = useState('20:00');
  const add = useAction((b: object) => api.post('/availability', b));
  const remove = useAction((id: string) => api.del(`/availability/${id}`));
  const preset = useAction(async () => { for (const d of [1, 2, 3, 4, 5]) await api.post('/availability', { weekday: d, start_minute: 18 * 60, end_minute: 21 * 60 }); }, { success: 'Weekday evenings added' });

  return (
    <Modal open={open} onClose={onClose} title="Weekly availability" wide>
      <p className="mb-4 text-sm text-muted">Tell the planner when you can study. It only schedules inside these windows, every week until your exams.</p>
      <form className="mb-5 flex flex-wrap items-end gap-3" onSubmit={(e: FormEvent) => { e.preventDefault(); add.mutate({ weekday: day, start_minute: timeToMinute(from), end_minute: timeToMinute(to) }); }}>
        <Field label="Day">{(id) => <Select id={id} value={day} onChange={(e) => setDay(Number(e.target.value))}>{WEEK_ORDER.map((d) => <option key={d} value={d}>{WEEKDAYS[d]}</option>)}</Select>}</Field>
        <Field label="From">{(id) => <Input id={id} type="time" value={from} onChange={(e) => setFrom(e.target.value)} />}</Field>
        <Field label="To">{(id) => <Input id={id} type="time" value={to} onChange={(e) => setTo(e.target.value)} />}</Field>
        <Button type="submit" loading={add.isPending}><Plus className="size-4" />Add</Button>
      </form>
      <QueryState isLoading={slots.isLoading} error={slots.error}>
        {(slots.data ?? []).length === 0 ? (
          <Empty title="No availability yet" action={<Button variant="soft" size="sm" loading={preset.isPending} onClick={() => preset.mutate(undefined)}>Add weekday evenings (6 to 9 pm)</Button>} />
        ) : (
          <ul className="divide-y divide-line">
            {WEEK_ORDER.flatMap((d) => (slots.data ?? []).filter((s) => s.weekday === d).sort((a, b) => a.start_minute - b.start_minute)).map((s) => (
              <li key={s.id} className="flex items-center justify-between py-2.5">
                <span className="font-medium">{WEEKDAYS[s.weekday]}</span>
                <span className="tnum text-sm text-muted">{minuteToTime(s.start_minute)} to {minuteToTime(s.end_minute)}</span>
                <IconButton label="Remove slot" onClick={() => remove.mutate(s.id)}><Trash2 className="size-4" /></IconButton>
              </li>
            ))}
          </ul>
        )}
      </QueryState>
    </Modal>
  );
}

// ---------- Manual session ----------
function LogSession({ open, onClose, courses }: { open: boolean; onClose: () => void; courses: Course[] }) {
  const [f, setF] = useState({ start: toLocalInput(new Date()), minutes: '45', course_id: '', topic_id: '' });
  const topics = useList<Topic>('topics', { course_id: f.course_id || undefined }, Boolean(f.course_id));
  const save = useAction((b: object) => api.post('/sessions', b), { success: 'Session logged', onSuccess: onClose });
  return (
    <Modal open={open} onClose={onClose} title="Log a study session">
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate({ started_at: new Date(f.start).toISOString(), duration_minutes: Number(f.minutes), course_id: f.course_id || null, topic_id: f.topic_id || null, source: 'manual' }); }}>
        <Field label="Started">{(id) => <Input id={id} type="datetime-local" required value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} />}</Field>
        <Field label="Minutes">{(id) => <Input id={id} type="number" min={1} max={720} required value={f.minutes} onChange={(e) => setF({ ...f, minutes: e.target.value })} />}</Field>
        <Field label="Course">{(id) => <Select id={id} value={f.course_id} onChange={(e) => setF({ ...f, course_id: e.target.value, topic_id: '' })}><option value="">No course</option>{courses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>}</Field>
        {f.course_id && <Field label="Topic">{(id) => <Select id={id} value={f.topic_id} onChange={(e) => setF({ ...f, topic_id: e.target.value })}><option value="">Any topic</option>{(topics.data ?? []).map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}</Select>}</Field>}
        <Button type="submit" loading={save.isPending} className="w-full">Save session</Button>
      </form>
    </Modal>
  );
}

/** Consecutive items of the same subject with no gap form one study session. */
function groupSessions(items: PlanItem[]): PlanItem[][] {
  const out: PlanItem[][] = [];
  for (const it of items) {
    const last = out[out.length - 1];
    const prev = last?.[last.length - 1];
    if (last && prev && prev.course_id === it.course_id && Date.parse(prev.end_at) === Date.parse(it.start_at)) last.push(it);
    else out.push([it]);
  }
  return out;
}

// ---------- Page ----------
export default function Planner() {
  const courses = useList<Course>('courses');
  const profile = useOne<Profile>('/me');
  const coverage = useOne<Coverage[]>('/plans/coverage');
  const slots = useList<Slot>('availability');
  const activePlan = useList<Plan>('plans', { status: 'active' });
  const now = new Date();
  const [weekOffset, setWeekOffset] = useState(0);
  const weekStart = startOfDay(addDays(now, weekOffset * 7));
  const weekEnd = endOfDay(addDays(weekStart, 6));
  const items = useList<PlanItem>('plan-items', { from: weekStart.toISOString(), to: weekEnd.toISOString() });
  const tasks = useList<Task>('tasks', { from: weekStart.toISOString(), to: weekEnd.toISOString() });
  const recentSessions = useList<{ id: string; started_at: string; duration_minutes: number }>('sessions', { from: startOfDay(now).toISOString() });

  const [mode, setMode] = useState<'ai' | 'fallback'>('ai');
  const [until, setUntil] = useState('auto');
  const [sessText, setSessText] = useState('50');
  const [brk, setBrk] = useState('10');
  const [notes, setNotes] = useState('');
  const [availOpen, setAvailOpen] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const [warning, setWarning] = useState('');
  useEffect(() => { if (profile.data) { setSessText(String(profile.data.session_minutes ?? 50)); setBrk(String(profile.data.break_minutes ?? 10)); } }, [profile.data]);
  const sess = clamp(parseInt(sessText, 10) || 50, 15, 180);

  const generate = useAction(async () => {
    const body: Record<string, unknown> = { mode, session_minutes: sess, break_minutes: Number(brk) };
    if (until !== 'auto') body.days = Number(until);
    if (notes.trim()) body.focus_notes = notes.trim();
    if (profile.data && (profile.data.session_minutes !== sess || profile.data.break_minutes !== Number(brk))) {
      await api.patch('/me', { session_minutes: sess, break_minutes: Number(brk) }); // remembered as the student's default
    }
    return api.post<Plan>('/plans/generate', body);
  }, { onSuccess: (r) => { setWarning(r.meta?.warning ?? ''); setWeekOffset(0); }, success: 'Plan ready' });
  const toggle = useAction(({ id, status }: { id: string; status: string }) => api.patch(`/plan-items/${id}`, { status }));
  const courseById = new Map((courses.data ?? []).map((c) => [c.id, c]));

  const week = useMemo(() => Array.from({ length: 7 }, (_, i) => {
    const day = addDays(weekStart, i);
    const dayItems = (items.data ?? []).filter((x) => isSameDay(new Date(x.start_at), day)).sort((a, b) => a.start_at.localeCompare(b.start_at));
    return { day, sessions: groupSessions(dayItems), due: (tasks.data ?? []).filter((t) => t.due_at && t.status !== 'done' && isSameDay(new Date(t.due_at), day)) };
  }), [items.data, tasks.data, weekOffset]); // eslint-disable-line react-hooks/exhaustive-deps

  const studiedToday = (recentSessions.data ?? []).reduce((s, x) => s + x.duration_minutes, 0);
  const plan = activePlan.data?.[0];

  return (
    <>
      <PageHeader title="Planner" subtitle="Every subject, topic by topic, in the time you are free, finished before your exams."
        actions={<><Button variant="soft" data-tour="planner-availability" onClick={() => setAvailOpen(true)}><Clock className="size-4" />Availability</Button><Button variant="soft" onClick={() => setLogOpen(true)}><Plus className="size-4" />Log session</Button></>} />

      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <div className="space-y-6">
          <Card tour="planner-generate">
            <SectionTitle>Generate a plan</SectionTitle>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <p className="mb-1.5 text-sm font-medium">Study session length</p>
                <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Session length in minutes">
                  {SESSION_PRESETS.map((m) => <button key={m} aria-pressed={sess === m} onClick={() => setSessText(String(m))}
                    className={`rounded-lg border px-2.5 py-1.5 text-sm font-semibold ${sess === m ? 'border-ink bg-ink text-white' : 'border-line bg-white hover:bg-peri-soft'}`}>{m} min</button>)}
                  <Input type="number" min={15} max={180} aria-label="Custom session length in minutes" className="w-24 !py-1.5" value={sessText} onChange={(e) => setSessText(e.target.value)} onBlur={() => setSessText(String(sess))} />
                </div>
                <p className="mt-1 text-xs text-muted">Pick one or type your own (15 to 180). Short topics share a session.</p>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Break between sessions">{(id) => <Select id={id} value={brk} onChange={(e) => setBrk(e.target.value)}>{[0, 5, 10, 15, 20, 30].map((m) => <option key={m} value={m}>{m} min</option>)}</Select>}</Field>
                <Field label="Plan until">{(id) => <Select id={id} value={until} onChange={(e) => setUntil(e.target.value)}><option value="auto">Last exam (auto)</option><option value="7">Next 7 days</option><option value="14">Next 14 days</option><option value="30">Next 30 days</option></Select>}</Field>
              </div>
              <div><p className="mb-1.5 text-sm font-medium">Planner</p><Segmented label="Planner mode" value={mode} onChange={setMode} options={[{ value: 'ai', label: 'Gemini guided' }, { value: 'fallback', label: 'Rule-based' }]} /></div>
              <Field label="Anything to focus on?">{(id) => <Textarea id={id} rows={1} className="min-h-0" maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Weak at DBMS joins, more time for OS" />}</Field>
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <Button variant="marker" loading={generate.isPending} onClick={() => generate.mutate(undefined)}><Sparkles className="size-4" />{plan ? 'Regenerate plan' : 'Generate plan'}</Button>
              {(slots.data ?? []).length === 0 && !slots.isLoading && <span className="text-sm text-rose-deep">Add your availability first.</span>}
              {plan && <span className="text-sm text-muted">Active plan: {format(new Date(plan.start_date + 'T00:00'), 'd MMM')} to {format(new Date(plan.end_date + 'T00:00'), 'd MMM')} · {plan.source === 'ai' ? 'Gemini guided' : 'rule-based'}</span>}
            </div>
            {warning && <p role="status" className="mt-3 rounded-lg bg-lemon-soft px-3 py-2 text-sm">{warning}</p>}
            {plan?.summary && <p className="mt-3 whitespace-pre-line text-sm text-muted">{plan.summary}</p>}
          </Card>

          {(coverage.data ?? []).some((c) => c.topics_total > 0) && (
            <Card>
              <SectionTitle>Syllabus coverage</SectionTitle>
              <ul className="space-y-4">
                {coverage.data!.filter((c) => c.topics_total > 0).map((c) => {
                  const open = c.topics_total - c.topics_mastered;
                  return (
                    <li key={c.course_id}>
                      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium"><span className="mr-2 inline-block size-2.5 rounded-full" style={{ background: c.color }} aria-hidden />{c.name}</span>
                        <span className="tnum text-xs text-muted">{c.topics_planned} of {open} topics scheduled · {c.topics_done} done · {fmtMinutes(c.planned_minutes)}</span>
                      </div>
                      <Marker value={open ? (c.topics_planned / open) * 100 : 100} color={c.color} label={`${c.name} topics scheduled`} />
                      <p className="mt-1 text-xs text-muted">
                        {c.next_exam ? `${c.next_exam.title}, ${format(new Date(c.next_exam.due_at), 'd MMM')} (in ${formatDistanceToNowStrict(new Date(c.next_exam.due_at))}). ` : 'No exam date yet. '}
                        {c.topics_planned === 0 ? 'Generate a plan to schedule these topics.' : c.fits ? 'Everything is scheduled before the exam.' : 'Some topics do not fit before the exam: add availability or shorten sessions.'}
                      </p>
                    </li>
                  );
                })}
              </ul>
            </Card>
          )}

          <div className="flex items-center justify-between gap-2">
            <h2 className="text-lg font-semibold">{weekOffset === 0 ? 'This week' : `Week of ${format(weekStart, 'd MMM')}`}<span className="ml-2 text-sm font-normal text-muted">{format(weekStart, 'd MMM')} to {format(addDays(weekStart, 6), 'd MMM')}</span></h2>
            <div className="flex items-center gap-1">
              <IconButton label="Previous week" onClick={() => setWeekOffset((w) => w - 1)}><ChevronLeft className="size-5" /></IconButton>
              <Button size="sm" variant="ghost" disabled={weekOffset === 0} onClick={() => setWeekOffset(0)}>Today</Button>
              <IconButton label="Next week" onClick={() => setWeekOffset((w) => w + 1)}><ChevronRight className="size-5" /></IconButton>
            </div>
          </div>
          <QueryState isLoading={items.isLoading || tasks.isLoading} error={items.error ?? tasks.error}>
            <div className="space-y-3">
              {week.map(({ day, sessions, due }) => (
                <Card key={day.toISOString()} className="p-4">
                  <div className="mb-2 flex items-center justify-between">
                    <h3 className="text-base font-bold">{isSameDay(day, now) ? 'Today' : format(day, 'EEEE')}<span className="ml-2 text-sm font-normal text-muted">{format(day, 'd MMM')}</span></h3>
                    {sessions.length > 0 && <span className="tnum text-xs text-muted">{fmtMinutes(sessions.flat().reduce((s, i) => s + (Date.parse(i.end_at) - Date.parse(i.start_at)) / 60000, 0))} planned</span>}
                  </div>
                  {sessions.length === 0 && due.length === 0 ? <p className="text-sm text-muted">Free day.</p> : (
                    <ul className="space-y-2">
                      {due.map((t) => <li key={t.id} className="flex items-center gap-2 rounded-lg bg-rose-soft px-3 py-2 text-sm"><Badge tone="rose">{t.kind}</Badge><span className="font-medium">{t.title}</span><span className="ml-auto text-xs text-rose-deep">{dueLabel(t.due_at).text.split(', ')[1] ?? ''}</span></li>)}
                      {sessions.map((group) => {
                        const c = group[0]!.course_id ? courseById.get(group[0]!.course_id) : undefined;
                        const minutes = group.reduce((s, i) => s + (Date.parse(i.end_at) - Date.parse(i.start_at)) / 60000, 0);
                        return (
                          <li key={group[0]!.id} className="rounded-xl border border-line" style={{ borderLeft: `5px solid ${c?.color ?? '#dcdfec'}` }}>
                            <div className="flex flex-wrap items-center justify-between gap-2 px-3 pt-2.5 text-sm">
                              <span className="font-semibold">{c?.name ?? 'Study'}</span>
                              <span className="tnum text-xs text-muted">{fmtTime(group[0]!.start_at)} to {fmtTime(group[group.length - 1]!.end_at)} · {fmtMinutes(minutes)}</span>
                            </div>
                            <ul className="divide-y divide-line px-3 pb-1.5">
                              {group.map((i) => (
                                <li key={i.id} className="flex items-center gap-3 py-2">
                                  <button aria-label={i.status === 'done' ? 'Mark as planned' : 'Mark as done'} onClick={() => toggle.mutate({ id: i.id, status: i.status === 'done' ? 'planned' : 'done' })}
                                    className={`grid size-5 shrink-0 place-items-center rounded border-2 ${i.status === 'done' ? 'border-mint-deep bg-mint' : 'border-ink/30'}`}>{i.status === 'done' && <Check className="size-3.5" />}</button>
                                  <div className="min-w-0 flex-1">
                                    <p className={`truncate text-sm font-medium ${i.status === 'done' ? 'text-muted line-through' : ''}`}>{c && i.title.startsWith(`${c.name}: `) ? i.title.slice(c.name.length + 2) : i.title}</p>
                                    {i.reason && <p className="truncate text-xs text-muted">{i.reason}</p>}
                                  </div>
                                  <span className="tnum shrink-0 text-xs text-muted">{fmtTime(i.start_at)}</span>
                                </li>
                              ))}
                            </ul>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </Card>
              ))}
            </div>
          </QueryState>
        </div>

        <aside className="space-y-6">
          <FocusTimer courses={courses.data ?? []} defaultMinutes={profile.data?.session_minutes ?? 50} />
          <Card><p className="text-xs font-semibold uppercase tracking-wide text-muted">Studied today</p><p className="tnum mt-1 font-display text-3xl font-bold">{fmtMinutes(studiedToday)}</p></Card>
        </aside>
      </div>

      <Availability open={availOpen} onClose={() => setAvailOpen(false)} />
      <LogSession open={logOpen} onClose={() => setLogOpen(false)} courses={courses.data ?? []} />
    </>
  );
}
