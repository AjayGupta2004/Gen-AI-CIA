import { useState } from 'react';
import { Link } from 'react-router-dom';
import { format } from 'date-fns';
import { AlertTriangle, Check, Compass, Flame, Sparkles } from 'lucide-react';
import { api } from '../lib/api';
import { useAction } from '../lib/hooks';
import { useDashboard, useToggleItem } from '../lib/dashboard';
import { dueLabel, fmtMinutes, fmtTime } from '../lib/format';
import { Badge, Button, Card, Empty, Marker, PageHeader, PenCircle, QueryState, SectionTitle, Stat } from '../components/ui';
import { StandingBadge } from '../components/Standing';
import GettingStarted from '../components/GettingStarted';
import StartChoice from '../components/StartChoice';
import { useTour } from '../lib/tour';

interface Insights { headline: string; wins: string[]; risks: string[]; recommendations: string[] }

export default function Dashboard() {
  const dash = useDashboard(); // one request for everything on this page
  const overview = { data: dash.data?.overview, isLoading: dash.isLoading, error: dash.error, refetch: dash.refetch };
  const tour = useTour();
  const profile = { data: dash.data?.profile };
  const now = new Date();
  const today = { data: dash.data?.today_items, isLoading: dash.isLoading };
  const toggle = useToggleItem();
  const [insights, setInsights] = useState<Insights | null>(null);
  const generate = useAction(() => api.get<Insights>('/ai/insights?refresh=true'), { onSuccess: (r) => setInsights(r.data) });

  const hour = now.getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const first = profile.data?.full_name?.split(' ')[0];

  return (
    <>
      <PageHeader title={`${greeting}${first ? `, ${first}` : ''}`} subtitle={format(now, 'EEEE, d MMMM')}
        actions={<><Button variant="ghost" onClick={tour.start}><Compass className="size-4" />Take the tour</Button><Link to="/planner"><Button variant="marker">Plan my week</Button></Link></>} />
      <StartChoice />
      <GettingStarted />
      <QueryState isLoading={overview.isLoading} error={overview.error} onRetry={() => overview.refetch()}>
        {overview.data && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <div className="col-span-2 rounded-2xl border border-lemon bg-lemon-soft p-4 lg:col-span-1">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted">Focus today</p>
                <p className="tnum mt-1 font-display text-3xl font-bold">{fmtMinutes(overview.data.today.minutes)}<span className="text-base font-medium text-muted"> / {fmtMinutes(overview.data.today.goal_minutes)}</span></p>
                <div className="mt-3"><Marker value={(overview.data.today.minutes / overview.data.today.goal_minutes) * 100} color="var(--color-lemon)" label="Daily goal progress" /></div>
              </div>
              <Stat label="Streak" value={<span className="inline-flex items-center gap-1.5"><Flame className="size-6 text-rose-deep" aria-hidden />{overview.data.streak_days}</span>} hint={overview.data.streak_days === 1 ? 'day' : 'days in a row'} />
              <Stat label="Tasks" value={overview.data.today.tasks_due} hint={overview.data.today.overdue ? `${overview.data.today.overdue} overdue` : 'due today'} tone={overview.data.today.overdue ? 'rose' : undefined} />
              <Stat label="Projected GPA" value={overview.data.gpa.projected ?? '—'} hint={overview.data.gpa.scale} tone="peri" />
            </div>

            <div className="grid gap-6 lg:grid-cols-[1.2fr_1fr]">
              <div className="space-y-6">
                <Card>
                  <SectionTitle aside={<Link to="/planner" className="text-sm font-semibold text-peri-deep hover:underline">Open planner</Link>}>Today's plan</SectionTitle>
                  {today.isLoading ? null : (today.data ?? []).length === 0 ? (
                    <Empty title="Nothing planned for today" body="Generate a plan from your availability, deadlines and topics." action={<Link to="/planner"><Button size="sm">Generate plan</Button></Link>} />
                  ) : (
                    <ul className="divide-y divide-line">
                      {(today.data ?? []).sort((a, b) => a.start_at.localeCompare(b.start_at)).map((i) => (
                        <li key={i.id} className="flex items-center gap-3 py-3">
                          <button aria-label={i.status === 'done' ? 'Mark as planned' : 'Mark as done'} onClick={() => toggle.mutate({ id: i.id, status: i.status === 'done' ? 'planned' : 'done' })}
                            className={`grid size-6 shrink-0 place-items-center rounded-md border-2 ${i.status === 'done' ? 'border-mint-deep bg-mint' : 'border-ink/30 hover:border-ink'}`}>
                            {i.status === 'done' && <Check className="size-4 text-ink" />}
                          </button>
                          <div className="min-w-0 flex-1">
                            <p className={`truncate font-medium ${i.status === 'done' ? 'text-muted line-through' : ''}`}>{i.title}</p>
                            {i.reason && <p className="truncate text-xs text-muted">{i.reason}</p>}
                          </div>
                          <span className="tnum shrink-0 text-sm text-muted">{fmtTime(i.start_at)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>

                <Card>
                  <SectionTitle aside={<Link to="/tasks" className="text-sm font-semibold text-peri-deep hover:underline">All tasks</Link>}>Coming up</SectionTitle>
                  {overview.data.upcoming.length === 0 ? <p className="text-sm text-muted">No upcoming deadlines. Add tasks and exams to see them here.</p> : (
                    <ul className="divide-y divide-line">
                      {overview.data.upcoming.map((t) => (
                        <li key={t.id} className="flex items-center justify-between gap-3 py-3">
                          <div className="min-w-0"><p className="truncate font-medium">{t.title}</p><p className="text-xs text-muted">{dueLabel(t.due_at).text}</p></div>
                          <Badge tone={t.kind === 'exam' ? 'rose' : t.priority === 'high' ? 'lemon' : 'gray'}>{t.kind}</Badge>
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
              </div>

              <div className="space-y-6">
                {overview.data.risks.length > 0 && (
                  <Card className="border-rose bg-rose-soft/50">
                    <SectionTitle>Needs attention</SectionTitle>
                    <ul className="space-y-3">
                      {overview.data.risks.map((r, i) => (
                        <li key={i} className="flex gap-3 text-sm"><AlertTriangle className="mt-0.5 size-4 shrink-0 text-rose-deep" aria-hidden /><span><strong>{r.course}.</strong> {r.detail}</span></li>
                      ))}
                    </ul>
                  </Card>
                )}

                <Card>
                  <SectionTitle aside={<Link to="/grades" className="text-sm font-semibold text-peri-deep hover:underline">Grades</Link>}>Courses</SectionTitle>
                  {overview.data.courses.length === 0 ? <Empty title="No courses yet" action={<Link to="/courses"><Button size="sm">Add a course</Button></Link>} /> : (
                    <ul className="space-y-4">
                      {overview.data.courses.map((c) => (
                        <li key={c.id}>
                          <Link to={`/courses/${c.id}`} className="flex items-center gap-3">
                            <span className="size-3 shrink-0 rounded-full" style={{ background: c.color }} aria-hidden />
                            <span className="min-w-0 flex-1 truncate font-medium">{c.name}</span>
                            <span className="tnum font-display font-bold">{c.standing.current_pct === null ? '—' : <PenCircle className="px-2 py-0.5 text-sm">{Math.round(c.standing.current_pct)}</PenCircle>}</span>
                          </Link>
                          <div className="mt-2 flex items-center justify-between gap-2"><StandingBadge status={c.standing.status} /><span className="text-xs text-muted">Target {c.target_pct}%</span></div>
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>

                <Card>
                  <SectionTitle>Weekly report</SectionTitle>
                  {insights ? (
                    <div className="space-y-3 text-sm">
                      <p className="font-display text-lg font-semibold leading-snug">{insights.headline}</p>
                      {[['Wins', insights.wins], ['Risks', insights.risks], ['Next steps', insights.recommendations]].map(([label, items]) => (items as string[]).length > 0 && (
                        <div key={label as string}><p className="text-xs font-semibold uppercase tracking-wide text-muted">{label as string}</p><ul className="mt-1 list-disc space-y-1 pl-5">{(items as string[]).map((x, i) => <li key={i}>{x}</li>)}</ul></div>
                      ))}
                    </div>
                  ) : <p className="text-sm text-muted">A short Gemini-written summary of your week: what went well, what is slipping and what to do next.</p>}
                  <Button variant="soft" size="sm" className="mt-4" loading={generate.isPending} onClick={() => generate.mutate(undefined)}><Sparkles className="size-4" />{insights ? 'Refresh' : 'Generate report'}</Button>
                </Card>
              </div>
            </div>
          </div>
        )}
      </QueryState>
    </>
  );
}
