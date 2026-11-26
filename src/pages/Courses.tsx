import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { api } from '../lib/api';
import { useAction, useList, useOverview } from '../lib/hooks';
import { COURSE_COLORS } from '../lib/format';
import type { Course } from '../lib/types';
import { Button, Card, Empty, Field, Input, Marker, Modal, PageHeader, QueryState } from '../components/ui';
import { StandingBadge } from '../components/Standing';

export function CourseForm({ initial, onDone }: { initial?: Course; onDone: () => void }) {
  const [name, setName] = useState(initial?.name ?? '');
  const [code, setCode] = useState(initial?.code ?? '');
  const [credits, setCredits] = useState(String(initial?.credits ?? 3));
  const [target, setTarget] = useState(String(initial?.target_grade_pct ?? 75));
  const [color, setColor] = useState(initial?.color ?? COURSE_COLORS[0]!);
  const save = useAction(
    (body: object) => (initial ? api.patch(`/courses/${initial.id}`, body) : api.post('/courses', body)),
    { success: initial ? 'Course updated' : 'Course added', onSuccess: onDone },
  );
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate({ name: name.trim(), code: code.trim() || null, credits: Number(credits), target_grade_pct: Number(target), color });
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label="Course name">{(id) => <Input id={id} required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} placeholder="Data Structures and Algorithms" autoFocus />}</Field>
      <div className="grid grid-cols-3 gap-3">
        <Field label="Code">{(id) => <Input id={id} maxLength={20} value={code} onChange={(e) => setCode(e.target.value)} placeholder="BTIN337" />}</Field>
        <Field label="Credits">{(id) => <Input id={id} type="number" min={0} max={12} step={0.5} required value={credits} onChange={(e) => setCredits(e.target.value)} />}</Field>
        <Field label="Target %">{(id) => <Input id={id} type="number" min={0} max={100} required value={target} onChange={(e) => setTarget(e.target.value)} />}</Field>
      </div>
      <fieldset>
        <legend className="mb-1.5 text-sm font-medium">Colour</legend>
        <div className="flex gap-2">
          {COURSE_COLORS.map((c) => (
            <button key={c} type="button" aria-label={`Colour ${c}`} aria-pressed={color === c} onClick={() => setColor(c)}
              className={`size-8 rounded-full border-2 ${color === c ? 'border-ink' : 'border-transparent'}`} style={{ background: c }} />
          ))}
        </div>
      </fieldset>
      <Button type="submit" loading={save.isPending} className="w-full">{initial ? 'Save changes' : 'Add course'}</Button>
    </form>
  );
}

export default function Courses() {
  const courses = useList<Course>('courses');
  const overview = useOverview();
  const [open, setOpen] = useState(false);
  const byId = new Map((overview.data?.courses ?? []).map((c) => [c.id, c]));

  return (
    <>
      <PageHeader title="Courses" subtitle="Topics, assessments and grades for every subject." actions={<Button data-tour="courses-add" onClick={() => setOpen(true)}><Plus className="size-4" />Add course</Button>} />
      <QueryState isLoading={courses.isLoading} error={courses.error} onRetry={() => courses.refetch()}>
        {(courses.data ?? []).length === 0 ? (
          <Empty title="Add your first course" body="Courses hold your syllabus topics, assessment weights and grades." action={<Button onClick={() => setOpen(true)}>Add course</Button>} />
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {courses.data!.map((c) => {
              const o = byId.get(c.id);
              const mastered = o && o.topics.total ? (o.topics.mastered / o.topics.total) * 100 : 0;
              return (
                <li key={c.id}>
                  <Link to={`/courses/${c.id}`} className="block h-full">
                    <Card as="div" className="h-full transition hover:-translate-y-0.5 hover:border-ink/30">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0"><h2 className="truncate text-lg font-bold">{c.name}</h2><p className="text-sm text-muted">{[c.code, `${c.credits} credits`].filter(Boolean).join(' · ')}</p></div>
                        <span className="mt-1 size-4 shrink-0 rounded-full" style={{ background: c.color }} aria-hidden />
                      </div>
                      <div className="mt-5 space-y-3">
                        <div><div className="mb-1 flex justify-between text-xs text-muted"><span>Topics mastered</span><span className="tnum">{o?.topics.mastered ?? 0}/{o?.topics.total ?? 0}</span></div><Marker value={mastered} color={c.color} label={`${c.name} topics mastered`} /></div>
                        <div className="flex items-center justify-between"><StandingBadge status={o?.standing.status ?? 'no_data'} /><span className="text-xs text-muted">Target {c.target_grade_pct}%</span></div>
                      </div>
                    </Card>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </QueryState>
      <Modal open={open} onClose={() => setOpen(false)} title="Add course"><CourseForm onDone={() => setOpen(false)} /></Modal>
    </>
  );
}
