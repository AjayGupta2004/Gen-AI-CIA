import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Plus, Send, Sparkles, Trash2 } from 'lucide-react';
import { api } from '../lib/api';
import { useAction, useList, useOne } from '../lib/hooks';
import type { Course, Note, Quiz } from '../lib/types';
import { Badge, Button, Card, Empty, Field, IconButton, Input, Modal, PageHeader, QueryState, SectionTitle, Segmented, Select, Textarea } from '../components/ui';

interface Msg { role: 'user' | 'assistant'; content: string }
interface Usage { used: number; limit: number }
interface Summary { summary: string; key_points: string[]; flashcards: Array<{ front: string; back: string }> }
interface AttemptResult { score: number; total: number; results: Array<{ correct: boolean; answer_index: number; explanation: string }> }

const SUGGESTIONS = ['What should I focus on this week?', 'Which course is most at risk and why?', 'How do I use my free evenings better?'];

function Coach() {
  const [messages, setMessages] = useState<Msg[]>([]);
  const [text, setText] = useState('');
  const end = useRef<HTMLDivElement>(null);
  const send = useAction((history: Msg[]) => api.post<{ reply: string }>('/ai/coach', { messages: history.slice(-12) }), {
    onSuccess: (r) => setMessages((m) => [...m, { role: 'assistant', content: r.data.reply }]),
  });
  useEffect(() => { end.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, [messages, send.isPending]);

  const ask = (q: string) => {
    if (!q.trim() || send.isPending) return;
    const next = [...messages, { role: 'user' as const, content: q.trim() }];
    setMessages(next); setText(''); send.mutate(next);
  };

  return (
    <Card className="flex h-[32rem] flex-col p-0">
      <div className="flex-1 space-y-4 overflow-y-auto p-5" aria-live="polite">
        {messages.length === 0 ? (
          <div className="grid h-full place-items-center text-center">
            <div><p className="font-display text-xl font-semibold">Ask your study coach</p><p className="mx-auto mt-1 max-w-sm text-sm text-muted">It can see your courses, grades, deadlines and study time.</p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">{SUGGESTIONS.map((s) => <button key={s} onClick={() => ask(s)} className="rounded-full border border-line px-3 py-1.5 text-sm hover:bg-peri-soft">{s}</button>)}</div></div>
          </div>
        ) : messages.map((m, i) => (
          <div key={i} className={m.role === 'user' ? 'flex justify-end' : 'flex'}>
            <p className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${m.role === 'user' ? 'bg-ink text-white' : 'bg-peri-soft'}`}>{m.content}</p>
          </div>
        ))}
        {send.isPending && <p className="text-sm text-muted">Thinking…</p>}
        <div ref={end} />
      </div>
      <form onSubmit={(e: FormEvent) => { e.preventDefault(); ask(text); }} className="flex gap-2 border-t border-line p-3">
        <Input aria-label="Message" value={text} maxLength={2000} onChange={(e) => setText(e.target.value)} placeholder="Ask anything about your semester" />
        <Button type="submit" disabled={!text.trim()} loading={send.isPending} aria-label="Send"><Send className="size-4" /></Button>
      </form>
    </Card>
  );
}

function QuizPlayer({ quiz }: { quiz: Quiz }) {
  const [answers, setAnswers] = useState<number[]>(Array(quiz.questions.length).fill(-1));
  const [result, setResult] = useState<AttemptResult | null>(null);
  const submit = useAction(() => api.post<AttemptResult>(`/quizzes/${quiz.id}/attempts`, { answers }), { onSuccess: (r) => setResult(r.data) });
  return (
    <div className="space-y-5">
      {quiz.questions.map((q, qi) => (
        <fieldset key={qi} className="space-y-2">
          <legend className="font-medium">{qi + 1}. {q.question}</legend>
          {q.options.map((o, oi) => {
            const r = result?.results[qi];
            const state = !r ? '' : oi === r.answer_index ? 'border-mint-deep bg-mint-soft' : answers[qi] === oi ? 'border-rose bg-rose-soft' : '';
            return (
              <label key={oi} className={`flex cursor-pointer items-start gap-3 rounded-xl border px-3 py-2.5 text-sm ${state || (answers[qi] === oi ? 'border-peri-deep bg-peri-soft' : 'border-line hover:bg-paper')}`}>
                <input type="radio" name={`q${qi}`} className="mt-0.5" disabled={Boolean(result)} checked={answers[qi] === oi} onChange={() => setAnswers(answers.map((a, i) => (i === qi ? oi : a)))} />{o}
              </label>
            );
          })}
          {result && <p className="text-sm text-muted">{result.results[qi]?.explanation}</p>}
        </fieldset>
      ))}
      {result ? <p className="font-display text-xl font-bold">Score: {result.score} / {result.total}</p> : <Button loading={submit.isPending} disabled={answers.includes(-1)} onClick={() => submit.mutate(undefined)}>Submit answers</Button>}
    </div>
  );
}

function NotesTab({ courses }: { courses: Course[] }) {
  const notes = useList<Note>('notes');
  const quizzes = useList<Quiz>('quizzes');
  const [editing, setEditing] = useState(false);
  const [f, setF] = useState({ title: '', content: '', course_id: '' });
  const [summary, setSummary] = useState<{ id: string; data: Summary } | null>(null);
  const [quiz, setQuiz] = useState<Quiz | null>(null);
  const create = useAction((b: object) => api.post('/notes', b), { success: 'Note saved', onSuccess: () => { setEditing(false); setF({ title: '', content: '', course_id: '' }); } });
  const remove = useAction((id: string) => api.del(`/notes/${id}`));
  const summarize = useAction((id: string) => api.post<Summary>('/ai/summarize', { note_id: id }).then((r) => ({ id, data: r.data })), { onSuccess: setSummary });
  const makeQuiz = useAction((id: string) => api.post<Quiz>('/ai/quiz', { note_id: id, num_questions: 5 }), { onSuccess: (r) => setQuiz(r.data), success: 'Quiz ready' });

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_1fr]">
      <div className="space-y-4">
        <div className="flex items-center justify-between"><h2 className="text-lg font-semibold">Your notes</h2><Button size="sm" variant="soft" onClick={() => setEditing(true)}><Plus className="size-4" />New note</Button></div>
        <QueryState isLoading={notes.isLoading} error={notes.error}>
          {(notes.data ?? []).length === 0 ? <Empty title="No notes yet" body="Paste lecture notes, then summarise them or turn them into a quiz." action={<Button size="sm" onClick={() => setEditing(true)}>Write a note</Button>} /> : (
            <ul className="space-y-3">
              {notes.data!.map((n) => (
                <Card as="li" key={n.id} className="p-4">
                  <div className="flex items-start justify-between gap-2"><div className="min-w-0"><p className="truncate font-semibold">{n.title}</p><p className="line-clamp-2 text-sm text-muted">{n.content}</p></div><IconButton label={`Delete ${n.title}`} onClick={() => remove.mutate(n.id)}><Trash2 className="size-4" /></IconButton></div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button size="sm" variant="soft" loading={summarize.isPending && summarize.variables === n.id} onClick={() => summarize.mutate(n.id)}><Sparkles className="size-4" />Summarise</Button>
                    <Button size="sm" variant="soft" loading={makeQuiz.isPending && makeQuiz.variables === n.id} onClick={() => makeQuiz.mutate(n.id)}>Quiz me</Button>
                  </div>
                </Card>
              ))}
            </ul>
          )}
        </QueryState>
        {(quizzes.data ?? []).length > 0 && (
          <div><h3 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">Saved quizzes</h3>
            <ul className="space-y-2">{quizzes.data!.map((q) => <li key={q.id}><button onClick={() => setQuiz(q)} className="w-full rounded-xl border border-line bg-white px-4 py-2.5 text-left text-sm font-medium hover:bg-peri-soft">{q.title} <span className="text-muted">· {q.questions.length} questions</span></button></li>)}</ul></div>
        )}
      </div>

      <div className="space-y-4">
        {summary && (
          <Card>
            <SectionTitle>Summary</SectionTitle>
            <p className="text-sm leading-relaxed">{summary.data.summary}</p>
            {summary.data.key_points.length > 0 && <ul className="mt-3 list-disc space-y-1 pl-5 text-sm">{summary.data.key_points.map((k, i) => <li key={i}>{k}</li>)}</ul>}
            {summary.data.flashcards.length > 0 && (
              <div className="mt-4 grid gap-2 sm:grid-cols-2">{summary.data.flashcards.map((c, i) => (
                <details key={i} className="rounded-xl border border-line bg-lemon-soft p-3 text-sm"><summary className="cursor-pointer font-semibold">{c.front}</summary><p className="mt-2">{c.back}</p></details>
              ))}</div>
            )}
          </Card>
        )}
        {quiz && <Card key={quiz.id}><SectionTitle aside={<Badge tone="peri">{quiz.questions.length} questions</Badge>}>{quiz.title}</SectionTitle><QuizPlayer quiz={quiz} /></Card>}
        {!summary && !quiz && <Empty title="Results appear here" body="Pick a note and choose Summarise or Quiz me." />}
      </div>

      <Modal open={editing} onClose={() => setEditing(false)} title="New note" wide>
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); create.mutate({ title: f.title.trim(), content: f.content, course_id: f.course_id || null }); }}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Title">{(id) => <Input id={id} required maxLength={160} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} autoFocus />}</Field>
            <Field label="Course">{(id) => <Select id={id} value={f.course_id} onChange={(e) => setF({ ...f, course_id: e.target.value })}><option value="">No course</option>{courses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>}</Field>
          </div>
          <Field label="Notes" hint="At least 50 characters are needed for summaries and quizzes.">{(id) => <Textarea id={id} required rows={10} maxLength={20000} value={f.content} onChange={(e) => setF({ ...f, content: e.target.value })} />}</Field>
          <Button type="submit" className="w-full" loading={create.isPending}>Save note</Button>
        </form>
      </Modal>
    </div>
  );
}

function Report() {
  const [data, setData] = useState<{ headline: string; wins: string[]; risks: string[]; recommendations: string[] } | null>(null);
  const [cached, setCached] = useState<boolean | null>(null);
  const run = useAction((refresh: boolean) => api.get<NonNullable<typeof data>>(`/ai/insights${refresh ? '?refresh=true' : ''}`), { onSuccess: (r) => { setData(r.data); setCached(Boolean(r.meta?.cached)); } });
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-semibold">Weekly progress report</h2>
        <div className="flex gap-2"><Button variant="soft" size="sm" loading={run.isPending} onClick={() => run.mutate(false)}>Load latest</Button><Button size="sm" loading={run.isPending} onClick={() => run.mutate(true)}><Sparkles className="size-4" />Regenerate</Button></div></div>
      {!data ? <p className="mt-4 text-sm text-muted">Gemini reads your study time, grades and deadlines and writes a plain-language report. Reports are cached for 6 hours.</p> : (
        <div className="mt-4 space-y-4 text-sm">
          <p className="font-display text-2xl font-bold leading-snug">{data.headline}</p>
          {cached && <Badge tone="gray">Cached report</Badge>}
          {([['Wins', data.wins, 'mint'], ['Risks', data.risks, 'rose'], ['Recommendations', data.recommendations, 'peri']] as const).filter(([, l]) => l.length).map(([label, list, tone]) => (
            <div key={label}><Badge tone={tone}>{label}</Badge><ul className="mt-2 list-disc space-y-1.5 pl-5">{list.map((x, i) => <li key={i}>{x}</li>)}</ul></div>
          ))}
        </div>
      )}
    </Card>
  );
}

export default function AiStudio() {
  const [tab, setTab] = useState<'coach' | 'notes' | 'report'>('coach');
  const courses = useList<Course>('courses');
  const usage = useOne<Usage>('/ai/usage');
  return (
    <>
      <PageHeader title="AI Studio" subtitle="Gemini-powered coaching, summaries and quizzes."
        actions={usage.data && <Badge tone={usage.data.used >= usage.data.limit ? 'rose' : 'peri'}>{usage.data.used}/{usage.data.limit} AI requests today</Badge>} />
      <div className="mb-5" data-tour="ai-tabs"><Segmented label="AI tools" value={tab} onChange={setTab} options={[{ value: 'coach', label: 'Coach' }, { value: 'notes', label: 'Notes and quizzes' }, { value: 'report', label: 'Weekly report' }]} /></div>
      {tab === 'coach' && <Coach />}
      {tab === 'notes' && <NotesTab courses={courses.data ?? []} />}
      {tab === 'report' && <Report />}
    </>
  );
}
