import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { useAction, useOne, useOverview } from '../lib/hooks';
import type { Component, Course, Standing } from '../lib/types';
import { Badge, Button, Card, Empty, Field, Input, Marker, PageHeader, PenCircle, QueryState, SectionTitle, Select, Stat } from '../components/ui';
import { StandingBadge, standingSentence } from '../components/Standing';

interface Payload { course: Course; standing: Standing; grade: { points: number; letter: string } | null; components: Component[] }

function WhatIf({ courseId }: { courseId: string }) {
  const base = useOne<Payload>(`/courses/${courseId}/standing`, Boolean(courseId));
  const [scores, setScores] = useState<Record<string, string>>({});
  const [result, setResult] = useState<Payload | null>(null);
  useEffect(() => { setScores({}); setResult(null); }, [courseId]);
  const run = useAction(
    () => api.post<Payload>(`/courses/${courseId}/what-if`, { scores: Object.entries(scores).filter(([, v]) => v !== '').map(([component_id, v]) => ({ component_id, score: Number(v) })) }),
    { onSuccess: (r) => setResult(r.data) },
  );
  const open = (base.data?.components ?? []).filter((c) => c.score === null || c.score === undefined);
  const shown = result ?? base.data;

  return (
    <QueryState isLoading={base.isLoading} error={base.error}>
      {open.length === 0 ? <p className="text-sm text-muted">Every component of this course already has a grade. Clear one on the course page to simulate it.</p> : (
        <div className="grid gap-6 md:grid-cols-2">
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); run.mutate(undefined); }}>
            {open.map((c) => (
              <Field key={c.id} label={`${c.name} (${c.weight_pct}% · out of ${c.max_score})`}>
                {(id) => <Input id={id} type="number" min={0} max={c.max_score} step="any" placeholder="Score you might get" value={scores[c.id] ?? ''} onChange={(e) => setScores({ ...scores, [c.id]: e.target.value })} />}
              </Field>
            ))}
            <Button type="submit" loading={run.isPending} disabled={Object.values(scores).every((v) => v === '')}>Simulate</Button>
          </form>
          {shown && (
            <div className="rounded-2xl bg-lemon-soft p-5">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted">{result ? 'If you score that' : 'Right now'}</p>
              <div className="mt-2 flex items-center gap-4">
                <PenCircle className="text-3xl">{shown.standing.remaining_weight <= 0 ? `${Math.round(shown.standing.floor_pct)}%` : shown.standing.current_pct === null ? '—' : `${Math.round(shown.standing.current_pct)}%`}</PenCircle>
                <StandingBadge status={shown.standing.status} />
              </div>
              <p className="mt-3 text-sm">{standingSentence(shown.standing)}</p>
              {shown.standing.remaining_weight <= 0 && result?.grade && <p className="mt-2 text-sm font-semibold">That is grade {result.grade.letter} ({result.grade.points} points).</p>}
              <p className="mt-3 text-xs text-muted">Nothing is saved. This is a simulation.</p>
            </div>
          )}
        </div>
      )}
    </QueryState>
  );
}

export default function Grades() {
  const overview = useOverview();
  const [courseId, setCourseId] = useState('');
  const courses = overview.data?.courses ?? [];
  useEffect(() => { if (!courseId && courses[0]) setCourseId(courses[0].id); }, [courses, courseId]);

  return (
    <>
      <PageHeader title="Grades" subtitle="Where you stand, and what the rest of the semester has to deliver." />
      <QueryState isLoading={overview.isLoading} error={overview.error} onRetry={() => overview.refetch()}>
        {courses.length === 0 ? <Empty title="No courses yet" body="Add a course and its assessment components to track your grades." action={<Link to="/courses"><Button>Add a course</Button></Link>} /> : (
          <div className="space-y-6">
            <div className="grid gap-3 sm:grid-cols-3">
              <Stat label="Projected GPA" value={overview.data!.gpa.projected ?? '—'} hint={`${overview.data!.gpa.scale}, weighted by credits`} tone="peri" />
              <Stat label="Courses on track" value={`${courses.filter((c) => ['on_track', 'secured', 'final_met'].includes(c.standing.status)).length}/${courses.length}`} tone="mint" />
              <Stat label="Need attention" value={courses.filter((c) => ['at_risk', 'unreachable', 'final_missed'].includes(c.standing.status)).length} tone="rose" />
            </div>

            <ul className="grid gap-4 md:grid-cols-2">
              {courses.map((c) => (
                <li key={c.id}>
                  <Link to={`/courses/${c.id}`}>
                    <Card as="div" className="h-full transition hover:border-ink/30">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0"><h2 className="truncate text-lg font-bold">{c.name}</h2><p className="text-sm text-muted">{c.credits} credits · target {c.target_pct}%</p></div>
                        {c.standing.current_pct !== null ? <PenCircle className="text-2xl">{Math.round(c.standing.current_pct)}</PenCircle> : <span className="font-display text-2xl text-muted">—</span>}
                      </div>
                      <div className="mt-4"><Marker value={c.standing.current_pct ?? 0} color={c.color} label={`${c.name} current percentage`} /></div>
                      <div className="mt-3 flex items-center gap-2"><StandingBadge status={c.standing.status} />{c.grade && <Badge tone="peri">{c.grade.letter}</Badge>}</div>
                      <p className="mt-2 text-sm text-muted">{standingSentence(c.standing)}</p>
                    </Card>
                  </Link>
                </li>
              ))}
            </ul>

            <Card tour="grades-whatif">
              <SectionTitle aside={<Select aria-label="Course for simulation" className="w-56" value={courseId} onChange={(e) => setCourseId(e.target.value)}>{courses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>}>What if?</SectionTitle>
              <p className="mb-4 text-sm text-muted">Try scores for the work you have not done yet and see where the course would land.</p>
              {courseId && <WhatIf courseId={courseId} />}
            </Card>
          </div>
        )}
      </QueryState>
    </>
  );
}
