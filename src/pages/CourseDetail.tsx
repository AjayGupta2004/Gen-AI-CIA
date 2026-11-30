import { useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, FileUp, Pencil, Plus, Sparkles, Trash2 } from 'lucide-react';
import { api } from '../lib/api';
import { useAction, useList, useOne } from '../lib/hooks';
import type { Component, Course, Grade, Standing, Topic } from '../lib/types';
import { Badge, Button, Card, Empty, Field, IconButton, Input, Marker, Modal, PageHeader, PenCircle, QueryState, Segmented, Select, Textarea, useToast } from '../components/ui';
import { pdfToBase64 } from '../lib/format';
import { StandingBadge, standingSentence } from '../components/Standing';
import { CourseForm } from './Courses';

interface StandingPayload { course: Course; standing: Standing; grade: { points: number; letter: string } | null; components: Component[] }

interface ImportModule { title: string; topics: Array<{ title: string; minutes: number | null }> }

/** Reads a syllabus (PDF or pasted text) into modules and topics, lets the student untick anything, then adds them in one request. */
function ImportSyllabus({ courseId, open, onClose }: { courseId: string; open: boolean; onClose: () => void }) {
  const [text, setText] = useState('');
  const [fileName, setFileName] = useState('');
  const [pdf, setPdf] = useState('');
  const [modules, setModules] = useState<ImportModule[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const { toast } = useToast();
  const close = () => { setText(''); setFileName(''); setPdf(''); setModules(null); setPicked(new Set()); onClose(); };

  const extract = useAction(
    () => api.post<{ modules: ImportModule[] }>('/ai/topics', { course_id: courseId, ...(pdf ? { file_base64: pdf } : text.trim() ? { text } : {}) }),
    { onSuccess: (r) => { setModules(r.data.modules); setPicked(new Set(r.data.modules.flatMap((m, mi) => m.topics.map((_, ti) => `${mi}|${ti}`)))); } },
  );
  const chosen = (modules ?? []).flatMap((m, mi) => m.topics.filter((_, ti) => picked.has(`${mi}|${ti}`)).map((t) => ({ title: t.title, module: m.title, est_minutes: t.minutes })));
  const add = useAction(() => api.post(`/courses/${courseId}/topics/bulk`, { topics: chosen }), { success: 'Syllabus added', onSuccess: close });
  const toggle = (k: string) => setPicked((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const toggleModule = (mi: number, on: boolean) => setPicked((s) => { const n = new Set(s); modules![mi]!.topics.forEach((_, ti) => (on ? n.add(`${mi}|${ti}`) : n.delete(`${mi}|${ti}`))); return n; });

  async function onFile(file?: File) {
    if (!file) return;
    try { setPdf(await pdfToBase64(file)); setFileName(file.name); setText(''); } catch (e) { toast(e instanceof Error ? e.message : 'Could not read the file', 'error'); }
  }

  return (
    <Modal open={open} onClose={close} title="Import syllabus" wide>
      {modules === null ? (
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); extract.mutate(undefined); }}>
          <div>
            <p className="mb-1.5 text-sm font-medium">Syllabus PDF</p>
            <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-dashed border-ink/30 bg-paper px-4 py-4 text-sm hover:bg-peri-soft">
              <FileUp className="size-5 text-peri-deep" aria-hidden />
              <span className="flex-1">{fileName || 'Choose a PDF (up to 3 MB). The AI reads the modules and topics in order.'}</span>
              <input type="file" accept="application/pdf,.pdf" className="sr-only" onChange={(e) => void onFile(e.target.files?.[0])} />
            </label>
          </div>
          <Field label="Or paste the syllabus text" hint="Leave both empty to get the standard topics for this course.">
            {(id) => <Textarea id={id} rows={6} maxLength={20000} value={text} disabled={Boolean(pdf)} onChange={(e) => setText(e.target.value)} placeholder="Module 1: ...  Module 2: ..." />}
          </Field>
          <div className="flex items-center gap-3">
            <Button type="submit" loading={extract.isPending}><Sparkles className="size-4" />Read syllabus</Button>
            {extract.isPending && <span className="text-sm text-muted">Reading your syllabus. This can take up to a minute.</span>}
          </div>
        </form>
      ) : modules.length === 0 ? (
        <div className="space-y-3"><p className="text-sm text-muted">Nothing new found. Everything in that syllabus is already in your topic list.</p><Button variant="soft" onClick={() => setModules(null)}>Try another</Button></div>
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-muted">Untick anything that is not right. Modules keep their syllabus order, and the planner follows it.</p>
          <ul className="space-y-4">
            {modules.map((m, mi) => {
              const all = m.topics.every((_, ti) => picked.has(`${mi}|${ti}`));
              return (
                <li key={mi} className="rounded-xl border border-line p-3">
                  <label className="flex cursor-pointer items-center gap-2 font-semibold"><input type="checkbox" checked={all} onChange={(e) => toggleModule(mi, e.target.checked)} />{m.title}<span className="text-xs font-normal text-muted">{m.topics.length} topics</span></label>
                  <ul className="mt-2 grid gap-1 pl-6 sm:grid-cols-2">
                    {m.topics.map((t, ti) => <li key={ti}><label className="flex cursor-pointer items-start gap-2 rounded px-1 py-0.5 text-sm hover:bg-paper"><input type="checkbox" className="mt-0.5" checked={picked.has(`${mi}|${ti}`)} onChange={() => toggle(`${mi}|${ti}`)} />{t.title}{t.minutes ? <span className="text-xs text-muted"> · {t.minutes} min</span> : null}</label></li>)}
                  </ul>
                </li>
              );
            })}
          </ul>
          <div className="flex gap-2"><Button loading={add.isPending} disabled={chosen.length === 0} onClick={() => add.mutate(undefined)}>Add {chosen.length} topics</Button><Button variant="ghost" onClick={() => setModules(null)}>Back</Button></div>
        </div>
      )}
    </Modal>
  );
}

const STATUSES: Array<{ value: Topic['status']; label: string }> = [
  { value: 'not_started', label: 'Not started' }, { value: 'learning', label: 'Learning' }, { value: 'revising', label: 'Revising' }, { value: 'mastered', label: 'Mastered' },
];

function Topics({ courseId, color }: { courseId: string; color: string }) {
  const topics = useList<Topic>('topics', { course_id: courseId });
  const [title, setTitle] = useState('');
  const [module, setModule] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const list = useMemo(() => (topics.data ?? []).slice().sort((a, b) => a.position - b.position || a.title.localeCompare(b.title)), [topics.data]);
  const nextPosition = list.reduce((m, t) => Math.max(m, t.position), -1) + 1;
  const add = useAction((t: string) => api.post('/topics', { course_id: courseId, title: t, module: module.trim() || null, position: nextPosition }), { onSuccess: () => setTitle('') });
  const update = useAction(({ id, ...patch }: { id: string } & Partial<Topic>) => api.patch(`/topics/${id}`, patch));
  const remove = useAction((id: string) => api.del(`/topics/${id}`));
  const groups = useMemo(() => {
    const m = new Map<string, Topic[]>();
    for (const t of list) { const k = t.module ?? ''; (m.get(k) ?? m.set(k, []).get(k)!).push(t); }
    return [...m];
  }, [list]);
  const mastered = list.length ? (list.filter((t) => t.status === 'mastered').length / list.length) * 100 : 0;

  return (
    <Card>
      <form onSubmit={(e: FormEvent) => { e.preventDefault(); if (title.trim()) add.mutate(title.trim()); }} className="mb-4 flex flex-wrap gap-2">
        <Input aria-label="New topic" className="min-w-52 flex-1" placeholder="Add a topic, e.g. Dynamic programming" value={title} maxLength={160} onChange={(e) => setTitle(e.target.value)} />
        <Input aria-label="Module" className="w-44" placeholder="Module (optional)" value={module} maxLength={160} onChange={(e) => setModule(e.target.value)} />
        <Button type="submit" loading={add.isPending}><Plus className="size-4" />Add</Button>
        <Button type="button" variant="marker" onClick={() => setImportOpen(true)}><FileUp className="size-4" />Import syllabus</Button>
      </form>
      <ImportSyllabus courseId={courseId} open={importOpen} onClose={() => setImportOpen(false)} />
      {list.length > 0 && <div className="mb-4"><div className="mb-1 flex justify-between text-xs text-muted"><span>Mastered</span><span className="tnum">{Math.round(mastered)}%</span></div><Marker value={mastered} color={color} label="Topics mastered" /></div>}
      <QueryState isLoading={topics.isLoading} error={topics.error}>
        {list.length === 0 ? <Empty title="No topics yet" body="Import the syllabus PDF, or add topics by hand. The planner schedules them in order, before your exams." /> : (
          <div className="space-y-5">
            {groups.map(([mod, items]) => {
              const done = items.filter((t) => t.status === 'mastered').length;
              return (
                <section key={mod || 'none'} aria-label={mod || 'Topics'}>
                  {(groups.length > 1 || mod) && (
                    <div className="mb-1 flex items-center justify-between gap-3">
                      <h3 className="font-display text-base font-bold">{mod || 'Other topics'}</h3>
                      <span className="tnum text-xs text-muted">{done}/{items.length} mastered</span>
                    </div>
                  )}
                  <ul className="divide-y divide-line">
                    {items.map((t) => (
                      <li key={t.id} className="flex flex-wrap items-center gap-3 py-3">
                        <div className="min-w-40 flex-1"><p className="font-medium">{t.title}</p>{t.est_minutes ? <p className="text-xs text-muted">about {t.est_minutes} min</p> : null}</div>
                        <Select aria-label={`Status of ${t.title}`} className="w-36" value={t.status} onChange={(e) => update.mutate({ id: t.id, status: e.target.value as Topic['status'] })}>
                          {STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
                        </Select>
                        <Select aria-label={`Confidence in ${t.title}`} className="w-32" value={t.confidence} onChange={(e) => update.mutate({ id: t.id, confidence: Number(e.target.value) })}>
                          {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>Confidence {n}/5</option>)}
                        </Select>
                        <IconButton label={`Delete ${t.title}`} onClick={() => remove.mutate(t.id)}><Trash2 className="size-4" /></IconButton>
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
        )}
      </QueryState>
    </Card>
  );
}

function Grades({ course }: { course: Course }) {
  const standing = useOne<StandingPayload>(`/courses/${course.id}/standing`);
  const grades = useList<Grade>('grades');
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const gradeByComponent = new Map((grades.data ?? []).map((g) => [g.component_id, g]));

  const saveGrade = useAction(({ componentId, score }: { componentId: string; score: number }) => {
    const existing = gradeByComponent.get(componentId);
    return existing ? api.patch(`/grades/${existing.id}`, { score }) : api.post('/grades', { component_id: componentId, score });
  }, { success: 'Grade saved' });
  const clearGrade = useAction((id: string) => api.del(`/grades/${id}`));
  const removeComponent = useAction((id: string) => api.del(`/assessment-components/${id}`));
  const addComponent = useAction((body: object) => api.post('/assessment-components', body), { onSuccess: () => setOpen(false), success: 'Component added' });
  const [form, setForm] = useState({ name: '', weight: '20', max: '100', kind: 'cia' });

  const s = standing.data?.standing;
  const comps = standing.data?.components ?? [];
  const totalWeight = comps.reduce((a, c) => a + Number(c.weight_pct), 0);

  return (
    <div className="space-y-5">
      {s && (
        <Card className="flex flex-wrap items-center gap-5">
          <PenCircle className="text-3xl">{s.current_pct === null ? '—' : `${Math.round(s.current_pct)}%`}</PenCircle>
          <div className="min-w-48 flex-1">
            <div className="flex flex-wrap items-center gap-2"><StandingBadge status={s.status} />{standing.data?.grade && <Badge tone="peri">Grade {standing.data.grade.letter} · {standing.data.grade.points} pts</Badge>}</div>
            <p className="mt-2 text-sm">{standingSentence(s)}</p>
            {s.graded_weight > 0 && s.remaining_weight > 0 && <p className="mt-1 text-xs text-muted">Final range: {s.floor_pct}% to {s.best_case_pct}%</p>}
          </div>
        </Card>
      )}
      <Card>
        <div className="mb-3 flex items-center justify-between"><h2 className="text-lg font-semibold">Assessments</h2><Button size="sm" variant="soft" onClick={() => setOpen(true)}><Plus className="size-4" />Add component</Button></div>
        {comps.length > 0 && totalWeight !== 100 && <p className="mb-3 rounded-lg bg-lemon-soft px-3 py-2 text-sm">Weights add up to {totalWeight}%. Results are scaled to that total, but a full course normally sums to 100%.</p>}
        <QueryState isLoading={standing.isLoading} error={standing.error}>
          {comps.length === 0 ? <Empty title="No assessment components" body="Add the parts of your grade, for example CIA 1 (20%), CIA 2 (20%) and End-semester (60%)." /> : (
            <ul className="divide-y divide-line">
              {comps.map((c) => {
                const g = gradeByComponent.get(c.id);
                return (
                  <li key={c.id} className="flex flex-wrap items-center gap-3 py-3">
                    <div className="min-w-40 flex-1"><p className="font-medium">{c.name}</p><p className="text-xs text-muted">{c.weight_pct}% of the course · out of {c.max_score}</p></div>
                    <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); const v = draft[c.id]; if (v !== undefined && v !== '') saveGrade.mutate({ componentId: c.id, score: Number(v) }); }}>
                      <Input aria-label={`Score for ${c.name}`} type="number" min={0} max={c.max_score} step="any" className="w-24" placeholder={g ? String(g.score) : 'Score'}
                        value={draft[c.id] ?? (g ? String(g.score) : '')} onChange={(e) => setDraft({ ...draft, [c.id]: e.target.value })} />
                      <Button type="submit" size="sm" variant="soft">Save</Button>
                    </form>
                    {g && <Button size="sm" variant="ghost" onClick={() => { clearGrade.mutate(g.id); setDraft({ ...draft, [c.id]: '' }); }}>Clear</Button>}
                    <IconButton label={`Delete ${c.name}`} onClick={() => confirm(`Delete "${c.name}" and its grade?`) && removeComponent.mutate(c.id)}><Trash2 className="size-4" /></IconButton>
                  </li>
                );
              })}
            </ul>
          )}
        </QueryState>
      </Card>
      <Modal open={open} onClose={() => setOpen(false)} title="Add assessment component">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); addComponent.mutate({ course_id: course.id, name: form.name.trim(), weight_pct: Number(form.weight), max_score: Number(form.max), kind: form.kind }); }}>
          <Field label="Name">{(id) => <Input id={id} required maxLength={80} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="CIA 1" autoFocus />}</Field>
          <div className="grid grid-cols-3 gap-3">
            <Field label="Weight %">{(id) => <Input id={id} type="number" required min={1} max={100} step="any" value={form.weight} onChange={(e) => setForm({ ...form, weight: e.target.value })} />}</Field>
            <Field label="Out of">{(id) => <Input id={id} type="number" required min={1} step="any" value={form.max} onChange={(e) => setForm({ ...form, max: e.target.value })} />}</Field>
            <Field label="Type">{(id) => <Select id={id} value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>{['cia', 'exam', 'assignment', 'lab', 'other'].map((k) => <option key={k} value={k}>{k}</option>)}</Select>}</Field>
          </div>
          <Button type="submit" className="w-full" loading={addComponent.isPending}>Add component</Button>
        </form>
      </Modal>
    </div>
  );
}

export default function CourseDetail() {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const course = useOne<Course>(`/courses/${id}`);
  const [tab, setTab] = useState<'topics' | 'grades'>('topics');
  const [edit, setEdit] = useState(false);
  const remove = useAction(() => api.del(`/courses/${id}`), { success: 'Course deleted', onSuccess: () => nav('/courses') });
  const c = course.data;

  return (
    <>
      <Link to="/courses" className="mb-4 inline-flex items-center gap-1 text-sm font-semibold text-muted hover:text-ink"><ArrowLeft className="size-4" />All courses</Link>
      <QueryState isLoading={course.isLoading} error={course.error}>
        {c && (
          <>
            <PageHeader title={c.name} subtitle={[c.code, `${c.credits} credits`, `target ${c.target_grade_pct}%`].filter(Boolean).join(' · ')}
              actions={<><Button variant="soft" size="sm" onClick={() => setEdit(true)}><Pencil className="size-4" />Edit</Button>
                <Button variant="danger" size="sm" onClick={() => confirm('Delete this course with its topics, components and grades? Tasks and sessions are kept.') && remove.mutate(undefined)}><Trash2 className="size-4" />Delete</Button></>} />
            <div className="mb-5"><Segmented label="Course sections" value={tab} onChange={setTab} options={[{ value: 'topics', label: 'Topics' }, { value: 'grades', label: 'Grades' }]} /></div>
            {tab === 'topics' ? <Topics courseId={c.id} color={c.color} /> : <Grades course={c} />}
            <Modal open={edit} onClose={() => setEdit(false)} title="Edit course"><CourseForm initial={c} onDone={() => setEdit(false)} /></Modal>
          </>
        )}
      </QueryState>
    </>
  );
}
