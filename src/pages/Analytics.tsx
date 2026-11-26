import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { format, parseISO } from 'date-fns';
import { useOverview } from '../lib/hooks';
import { fmtMinutes } from '../lib/format';
import { Card, Empty, Marker, PageHeader, QueryState, SectionTitle, Stat } from '../components/ui';

const axis = { fontSize: 12, fill: '#666a89' };
const tip = { contentStyle: { borderRadius: 12, border: '1px solid #dcdfec', fontSize: 13 } };

export default function Analytics() {
  const { data, isLoading, error, refetch } = useOverview();
  return (
    <>
      <PageHeader title="Analytics" subtitle="How your study time and results are trending." />
      <QueryState isLoading={isLoading} error={error} onRetry={() => refetch()}>
        {data && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Stat label="Last 7 days" value={fmtMinutes(data.totals.minutes_7d)} tone="lemon" />
              <Stat label="Last 30 days" value={fmtMinutes(data.totals.minutes_30d)} hint={`${data.totals.sessions_30d} sessions`} />
              <Stat label="Tasks done (7d)" value={data.totals.tasks_done_7d} hint={`${data.totals.tasks_open} still open`} tone="mint" />
              <Stat label="Streak" value={data.streak_days} hint="days with 10+ minutes" tone="peri" />
            </div>

            <Card>
              <SectionTitle>Study time, last 14 days</SectionTitle>
              <div className="h-64" role="img" aria-label="Bar chart of minutes studied per day over the last 14 days">
                <ResponsiveContainer>
                  <BarChart data={data.hours_by_day.map((d) => ({ ...d, label: format(parseISO(d.date), 'd MMM') }))} margin={{ left: -16, right: 8 }}>
                    <CartesianGrid vertical={false} stroke="#e6e9f2" />
                    <XAxis dataKey="label" tick={axis} tickLine={false} axisLine={false} interval="preserveStartEnd" />
                    <YAxis tick={axis} tickLine={false} axisLine={false} />
                    <Tooltip {...tip} formatter={(v) => [fmtMinutes(Number(v)), 'Studied']} cursor={{ fill: '#e4e7ff66' }} />
                    <Bar dataKey="minutes" radius={[6, 6, 2, 2]} fill="#a5afff" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>

            <div className="grid gap-6 lg:grid-cols-2">
              <Card>
                <SectionTitle>Time per course, 30 days</SectionTitle>
                {data.hours_by_course.length === 0 ? <Empty title="No sessions yet" body="Log a focus session in the planner to see the split." /> : (
                  <div className="h-64" role="img" aria-label="Bar chart of minutes studied per course over 30 days">
                    <ResponsiveContainer>
                      <BarChart data={data.hours_by_course} layout="vertical" margin={{ left: 8, right: 16 }}>
                        <XAxis type="number" tick={axis} tickLine={false} axisLine={false} />
                        <YAxis type="category" dataKey="name" width={110} tick={axis} tickLine={false} axisLine={false} />
                        <Tooltip {...tip} formatter={(v) => [fmtMinutes(Number(v)), 'Studied']} cursor={{ fill: '#e4e7ff66' }} />
                        <Bar dataKey="minutes_30d" radius={[2, 6, 6, 2]}>{data.hours_by_course.map((c) => <Cell key={c.course_id} fill={c.color} />)}</Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </Card>

              <Card>
                <SectionTitle>Current result vs target</SectionTitle>
                {data.courses.length === 0 ? <Empty title="No courses yet" /> : (
                  <ul className="space-y-4">
                    {data.courses.map((c) => (
                      <li key={c.id}>
                        <div className="mb-1 flex justify-between text-sm"><span className="font-medium">{c.name}</span><span className="tnum text-muted">{c.standing.current_pct === null ? 'no grades' : `${Math.round(c.standing.current_pct)}%`} / {c.target_pct}%</span></div>
                        <Marker value={c.standing.current_pct ?? 0} color={c.color} label={`${c.name} result`} />
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </div>

            <Card>
              <SectionTitle>Syllabus confidence</SectionTitle>
              {data.courses.every((c) => c.topics.total === 0) ? <Empty title="No topics yet" body="Add syllabus topics to a course to track mastery." /> : (
                <ul className="grid gap-4 sm:grid-cols-2">
                  {data.courses.filter((c) => c.topics.total > 0).map((c) => (
                    <li key={c.id}>
                      <div className="mb-1 flex justify-between text-sm"><span className="font-medium">{c.name}</span><span className="tnum text-muted">{c.topics.mastered}/{c.topics.total} mastered · {c.topics.avg_confidence}/5</span></div>
                      <Marker value={(c.topics.mastered / c.topics.total) * 100} color={c.color} label={`${c.name} mastery`} />
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        )}
      </QueryState>
    </>
  );
}
