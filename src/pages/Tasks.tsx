import { useMemo, useState, type FormEvent } from 'react';
import { addDays } from 'date-fns';
import { Check, Plus, Trash2 } from 'lucide-react';
import { api } from '../lib/api';
import { useAction, useList } from '../lib/hooks';
import { EXAM_TYPE_LABEL, dueLabel, toLocalInput } from '../lib/format';
import type { Course, Task } from '../lib/types';
import { Badge, Button, Card, Empty, Field, IconButton, Input, Modal, PageHeader, QueryState, Segmented, Select, Textarea } from '../components/ui';

const KINDS = ['assignment', 'exam', 'lab', 'quiz', 'project', 'other'];

function TaskForm({ courses, onDone }: { courses: Course[]; onDone: () => void }) {
  const [f, setF] = useState({ title: '', course_id: '', kind: 'assignment', priority: 'medium', due: toLocalInput(addDays(new Date(), 3)), minutes: '', description: '', exam_type: 'end_sem', covers: '' });
  const create = useAction((body: object) => api.post('/tasks', body), { success: 'Task added', onSuccess: onDone });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate({
      title: f.title.trim(), course_id: f.course_id || null, kind: f.kind, priority: f.priority,
      due_at: f.due ? new Date(f.due).toISOString() : null, estimated_minutes: f.minutes ? Number(f.minutes) : null, description: f.description.trim() || null,
      exam_type: f.kind === 'exam' ? f.exam_type : null,
      covers_modules: f.kind === 'exam' ? f.covers.split(',').map((x) => x.trim()).filter(Boolean) : [],
    });
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label="Title">{(id) => <Input id={id} required maxLength={160} value={f.title} onChange={set('title')} autoFocus placeholder="Assignment 2: graph algorithms" />}</Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Course">{(id) => <Select id={id} value={f.course_id} onChange={set('course_id')}><option value="">No course</option>{courses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>}</Field>
        <Field label="Type">{(id) => <Select id={id} value={f.kind} onChange={set('kind')}>{KINDS.map((k) => <option key={k} value={k}>{k}</option>)}</Select>}</Field>
        <Field label="Due">{(id) => <Input id={id} type="datetime-local" value={f.due} onChange={set('due')} />}</Field>
        <Field label="Priority">{(id) => <Select id={id} value={f.priority} onChange={set('priority')}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></Select>}</Field>
      </div>
      {f.kind === 'exam' && (
        <div className="grid grid-cols-2 gap-3 rounded-xl bg-rose-soft/50 p-3">
          <Field label="Exam type">{(id) => <Select id={id} value={f.exam_type} onChange={set('exam_type')}><option value="internal">Internal / CIA</option><option value="mid_sem">Mid-sem</option><option value="end_sem">End-sem</option><option value="practical">Practical</option><option value="other">Other</option></Select>}</Field>
          <Field label="Modules covered" hint="Numbers or names, separated by commas. Empty means the whole syllabus.">{(id) => <Input id={id} value={f.covers} onChange={set('covers')} placeholder="1, 2" />}</Field>
        </div>
      )}
      <Field label="Estimated minutes" hint="Helps the planner reserve enough time.">{(id) => <Input id={id} type="number" min={5} max={2400} value={f.minutes} onChange={set('minutes')} />}</Field>
      <Field label="Notes">{(id) => <Textarea id={id} maxLength={2000} value={f.description} onChange={set('description')} className="min-h-20" />}</Field>
      <Button type="submit" loading={create.isPending} className="w-full">Add task</Button>
    </form>
  );
}

export default function Tasks() {
  const [view, setView] = useState<'open' | 'done'>('open');
  const [course, setCourse] = useState('');
  const [open, setOpen] = useState(false);
  const tasks = useList<Task>('tasks', { course_id: course || undefined });
  const courses = useList<Course>('courses');
  const toggle = useAction((t: Task) => api.patch(`/tasks/${t.id}`, { status: t.status === 'done' ? 'todo' : 'done' }));
  const remove = useAction((id: string) => api.del(`/tasks/${id}`));
  const courseName = new Map((courses.data ?? []).map((c) => [c.id, c]));

  const groups = useMemo(() => {
    const all = tasks.data ?? [];
    if (view === 'done') return [{ label: 'Completed', items: all.filter((t) => t.status === 'done').sort((a, b) => (b.completed_at ?? '').localeCompare(a.completed_at ?? '')) }];
    const openTasks = all.filter((t) => t.status !== 'done');
    const now = Date.now();
    const byDue = (a: Task, b: Task) => (a.due_at ?? '9').localeCompare(b.due_at ?? '9');
    return [
      { label: 'Overdue', items: openTasks.filter((t) => t.due_at && Date.parse(t.due_at) < now).sort(byDue) },
      { label: 'Upcoming', items: openTasks.filter((t) => t.due_at && Date.parse(t.due_at) >= now).sort(byDue) },
      { label: 'No deadline', items: openTasks.filter((t) => !t.due_at) },
    ].filter((g) => g.items.length);
  }, [tasks.data, view]);

  return (
    <>
      <PageHeader title="Tasks" subtitle="Assignments, labs and exams with deadlines." actions={<Button data-tour="tasks-add" onClick={() => setOpen(true)}><Plus className="size-4" />Add task</Button>} />
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <Segmented label="Task filter" value={view} onChange={setView} options={[{ value: 'open', label: 'Open' }, { value: 'done', label: 'Done' }]} />
        <Select aria-label="Filter by course" className="w-52" value={course} onChange={(e) => setCourse(e.target.value)}><option value="">All courses</option>{(courses.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
      </div>
      <QueryState isLoading={tasks.isLoading} error={tasks.error} onRetry={() => tasks.refetch()}>
        {groups.length === 0 ? <Empty title={view === 'open' ? 'Nothing left to do' : 'No completed tasks yet'} body={view === 'open' ? 'Add assignments and exams so the planner can schedule around them.' : undefined} /> : (
          <div className="space-y-6">
            {groups.map((g) => (
              <section key={g.label} aria-label={g.label}>
                <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">{g.label} · {g.items.length}</h2>
                <Card as="div" className="p-0">
                  <ul className="divide-y divide-line">
                    {g.items.map((t) => {
                      const due = dueLabel(t.due_at);
                      const c = t.course_id ? courseName.get(t.course_id) : undefined;
                      return (
                        <li key={t.id} className="flex items-center gap-3 px-4 py-3">
                          <button aria-label={t.status === 'done' ? `Reopen ${t.title}` : `Complete ${t.title}`} onClick={() => toggle.mutate(t)}
                            className={`grid size-6 shrink-0 place-items-center rounded-md border-2 ${t.status === 'done' ? 'border-mint-deep bg-mint' : 'border-ink/30 hover:border-ink'}`}>
                            {t.status === 'done' && <Check className="size-4" />}
                          </button>
                          <div className="min-w-0 flex-1">
                            <p className={`truncate font-medium ${t.status === 'done' ? 'text-muted line-through' : ''}`}>{t.title}</p>
                            <p className={`text-xs ${due.overdue && t.status !== 'done' ? 'font-semibold text-rose-deep' : 'text-muted'}`}>{due.text}{c ? ` · ${c.name}` : ''}</p>
                          </div>
                          <Badge tone={t.kind === 'exam' ? 'rose' : 'gray'}>{t.kind === 'exam' && t.exam_type ? EXAM_TYPE_LABEL[t.exam_type] : t.kind}</Badge>
                          {t.priority === 'high' && t.status !== 'done' && <Badge tone="lemon">High</Badge>}
                          <IconButton label={`Delete ${t.title}`} onClick={() => remove.mutate(t.id)}><Trash2 className="size-4" /></IconButton>
                        </li>
                      );
                    })}
                  </ul>
                </Card>
              </section>
            ))}
          </div>
        )}
      </QueryState>
      <Modal open={open} onClose={() => setOpen(false)} title="Add task"><TaskForm courses={courses.data ?? []} onDone={() => setOpen(false)} /></Modal>
    </>
  );
}
