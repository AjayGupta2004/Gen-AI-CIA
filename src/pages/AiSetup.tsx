import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Check, FileUp, RotateCcw, Send, Sparkles, X } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { EXAM_TYPE_LABEL, WEEKDAYS, pdfToBase64 } from '../lib/format';
import { Badge, Button, Card, Marker, Modal, PageHeader, useToast } from '../components/ui';

interface DraftTopic { title: string; module?: string | null; est_minutes?: number | null; confidence: number }
interface DraftCourse {
  name: string; code?: string | null; credits?: number | null; target_pct?: number | null;
  topics: DraftTopic[];
  components: Array<{ name: string; weight_pct: number; max_score: number; kind: string; score?: number | null }>;
  topics_done: boolean; components_done: boolean; exams_done: boolean;
}
interface DraftExam { title: string; course: string; exam_type: string; date: string; time?: string | null; covers: string[] }
interface DraftTask { title: string; course?: string | null; kind: string; priority: string; due_date?: string | null; due_time?: string | null; estimated_minutes?: number | null }
interface Draft {
  expected_courses?: number | null; courses: DraftCourse[]; exams: DraftExam[]; tasks: DraftTask[]; tasks_done: boolean;
  availability: Array<{ weekday: number; start: string; end: string }>;
  session_minutes?: number | null; break_minutes?: number | null; daily_goal_minutes?: number | null;
}
interface Msg { role: 'assistant' | 'user'; content: string }
interface Turn { draft: Draft; missing: Array<{ key: string }>; ready: boolean; reply: string | null; quick_replies: string[] }
interface Applied {
  created: { courses_created: number; courses_reused: number; topics: number; modules: number; components: number; grades: number; exams: number; tasks: number; availability_slots: number; daily_goal_set: boolean; session_set: boolean };
  plan: { id: string; source: string; items: number } | null;
}

const EMPTY: Draft = { courses: [], exams: [], tasks: [], tasks_done: false, availability: [], session_minutes: null, break_minutes: null, daily_goal_minutes: null };
const PHASES: Array<[string, string]> = [
  ['courses', 'Subjects'], ['topics', 'Syllabus (modules and topics)'], ['exams', 'Exam dates and types'], ['course_details', 'Credits and targets'],
  ['components', 'Grading and marks'], ['tasks', 'Assignments'], ['availability', 'Weekly availability'], ['sessions', 'Session length'], ['goal', 'Daily goal'],
];
const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function Chip({ children, onRemove, label }: { children: React.ReactNode; onRemove?: () => void; label: string }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-paper px-2.5 py-1 text-xs font-medium ring-1 ring-line">
      {children}
      {onRemove && <button aria-label={`Remove ${label}`} onClick={onRemove} className="grid size-4 place-items-center rounded-full text-muted hover:bg-rose-soft hover:text-rose-deep"><X className="size-3" /></button>}
    </span>
  );
}

const history = (msgs: Msg[]) => msgs.slice(-10).map((m) => ({ ...m, content: m.content.slice(0, 4000) }));

export default function AiSetup() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [quick, setQuick] = useState<string[]>([]);
  const [missing, setMissing] = useState<string[]>(['courses']);
  const [ready, setReady] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const [review, setReview] = useState(false);
  const [plan, setPlan] = useState(true);
  const [creating, setCreating] = useState(false);
  const [done, setDone] = useState<{ result: Applied; warning?: string } | null>(null);
  const started = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const end = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const absorb = useCallback((t: Turn) => {
    setDraft(t.draft); setMissing(t.missing.map((m) => m.key)); setReady(t.ready); setQuick(t.quick_replies);
    if (t.reply) setMsgs((m) => [...m, { role: 'assistant', content: t.reply! }]);
  }, []);

  const start = useCallback(async () => {
    setBusy(true);
    try { absorb((await api.post<Turn>('/ai/setup/turn', { draft: EMPTY, messages: [] })).data); }
    catch (e) { toast(errorMessage(e), 'error'); }
    finally { setBusy(false); }
  }, [absorb, toast]);

  useEffect(() => { if (!started.current) { started.current = true; void start(); } }, [start]);
  useEffect(() => { end.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, [msgs, busy]);

  async function send(raw: string) {
    const answer = raw.trim();
    if (!answer || busy) return;
    const past = history(msgs);
    setMsgs((m) => [...m, { role: 'user', content: answer }]);
    setText(''); setQuick([]); setBusy(true);
    try { absorb((await api.post<Turn>('/ai/setup/turn', { draft, messages: past, answer })).data); }
    catch (e) { toast(errorMessage(e), 'error'); setMsgs((m) => m.slice(0, -1)); setText(answer); }
    finally { setBusy(false); }
  }

  async function upload(file?: File) {
    if (!file || busy) return;
    let b64: string;
    try { b64 = await pdfToBase64(file); } catch (e) { toast(e instanceof Error ? e.message : 'Could not read the file', 'error'); return; }
    setMsgs((m) => [...m, { role: 'user', content: `Uploaded syllabus: ${file.name}` }]);
    setQuick([]); setBusy(true); setReading(true);
    try { absorb((await api.post<Turn>('/ai/setup/syllabus', { draft, file_base64: b64, file_name: file.name })).data); }
    catch (e) { toast(errorMessage(e), 'error'); setMsgs((m) => m.slice(0, -1)); }
    finally { setBusy(false); setReading(false); if (fileInput.current) fileInput.current.value = ''; }
  }

  /** Edits made directly in the summary: apply locally, then ask the server what is missing now (no AI call). */
  function edit(change: (d: Draft) => void) {
    const next = structuredClone(draft);
    change(next);
    setDraft(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      try {
        const t = (await api.post<Turn>('/ai/setup/turn', { draft: next, messages: history(msgs) })).data;
        setMissing(t.missing.map((m) => m.key)); setReady(t.ready); setQuick(t.quick_replies);
      } catch { /* the next answer will resync */ }
    }, 400);
  }

  async function create() {
    setCreating(true);
    try {
      const r = await api.post<Applied>('/ai/setup/apply', { draft, generate_plan: plan && draft.availability.length > 0 }, { 'Idempotency-Key': crypto.randomUUID() });
      await qc.invalidateQueries();
      setReview(false);
      setDone({ result: r.data, warning: r.meta?.warning });
    } catch (e) { toast(errorMessage(e), 'error'); }
    finally { setCreating(false); }
  }

  const onEnter = (e: KeyboardEvent<HTMLTextAreaElement>) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(text); } };
  const doneCount = PHASES.filter(([k]) => !missing.includes(k)).length;
  const hasSomething = draft.courses.length > 0 || draft.tasks.length > 0 || draft.availability.length > 0;
  const topicCount = draft.courses.reduce((s, c) => s + c.topics.length, 0);

  if (done) {
    const c = done.result.created;
    const lines = [
      `${c.courses_created} new ${c.courses_created === 1 ? 'subject' : 'subjects'}${c.courses_reused ? ` (${c.courses_reused} already existed)` : ''}`,
      c.topics ? `${c.topics} syllabus topics in ${c.modules} modules` : null,
      c.exams ? `${c.exams} exams with dates and types` : null,
      c.components ? `${c.components} grading components${c.grades ? `, ${c.grades} marks entered` : ''}` : null,
      c.tasks ? `${c.tasks} assignments` : null,
      c.availability_slots ? `${c.availability_slots} availability windows` : null,
      c.session_set ? 'Your session length and break' : null,
      c.daily_goal_set ? 'Daily goal set' : null,
      done.result.plan ? `Full study plan with ${done.result.plan.items} sessions (${done.result.plan.source === 'ai' ? 'Gemini guided' : 'rule-based'})` : null,
    ].filter(Boolean) as string[];
    return (
      <>
        <PageHeader title="Your planner is ready" subtitle="Everything below was created for you. You can edit any of it." />
        <Card className="border-mint bg-mint-soft">
          <ul className="grid gap-2 text-sm sm:grid-cols-2">{lines.map((l) => <li key={l} className="flex gap-2"><Check className="mt-0.5 size-4 shrink-0 text-mint-deep" aria-hidden />{l}</li>)}</ul>
          {done.warning && <p role="status" className="mt-4 rounded-lg bg-lemon-soft px-3 py-2 text-sm">{done.warning}</p>}
          <div className="mt-5 flex flex-wrap gap-2"><Link to="/planner"><Button>Open my plan</Button></Link><Link to="/"><Button variant="soft">Go to dashboard</Button></Link></div>
        </Card>
      </>
    );
  }

  return (
    <>
      <PageHeader title="AI Setup" subtitle="Tell the AI your subjects and upload your syllabus. It asks the rest and builds your whole study plan."
        actions={<><Button variant="ghost" size="sm" disabled={busy} onClick={() => { setDraft(EMPTY); setMsgs([]); setMissing(['courses']); setReady(false); started.current = true; void start(); }}><RotateCcw className="size-4" />Start over</Button>
          <Link to="/courses"><Button variant="soft" size="sm">I will do it manually</Button></Link></>} />

      <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
        <Card className="flex h-[38rem] flex-col p-0">
          <div className="flex-1 space-y-3 overflow-y-auto p-5" aria-live="polite">
            {msgs.map((m, i) => (
              <div key={i} className={m.role === 'user' ? 'flex justify-end' : 'flex gap-2'}>
                {m.role === 'assistant' && <span className="mt-1 grid size-7 shrink-0 place-items-center rounded-lg bg-lemon"><Sparkles className="size-4" aria-hidden /></span>}
                <p className={`max-w-[88%] whitespace-pre-wrap rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${m.role === 'user' ? 'bg-ink text-white' : 'bg-peri-soft'}`}>{m.content}</p>
              </div>
            ))}
            {busy && <p role="status" className="pl-9 text-sm text-muted">{reading ? 'Reading your syllabus. This can take up to a minute…' : 'Thinking…'}</p>}
            <div ref={end} />
          </div>
          <div className="border-t border-line p-3">
            {quick.length > 0 && !busy && <div className="mb-2 flex flex-wrap gap-2">{quick.map((q) => <button key={q} onClick={() => void send(q)} className="rounded-full border border-line bg-white px-3 py-1.5 text-sm hover:bg-lemon-soft">{q}</button>)}</div>}
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <input ref={fileInput} type="file" accept="application/pdf,.pdf" className="sr-only" id="syllabus-pdf" onChange={(e) => void upload(e.target.files?.[0])} />
              <Button variant={missing.includes('topics') ? 'marker' : 'soft'} size="sm" disabled={busy || draft.courses.length === 0} onClick={() => fileInput.current?.click()}><FileUp className="size-4" />Upload syllabus PDF</Button>
              <span className="text-xs text-muted">{draft.courses.length === 0 ? 'Tell me your subjects first.' : 'One PDF with every subject works, or one per subject. Up to 3 MB.'}</span>
            </div>
            <div className="flex items-end gap-2">
              <textarea aria-label="Your answer" rows={2} maxLength={8000} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onEnter} disabled={busy && msgs.length === 0}
                placeholder="Type your answer, or paste the syllabus text. Enter to send, Shift+Enter for a new line."
                className="min-h-[3.25rem] flex-1 resize-none rounded-xl border border-line px-3 py-2 text-sm placeholder:text-muted/70 focus:border-peri-deep focus:outline-none focus:ring-2 focus:ring-peri/50" />
              <Button aria-label="Send answer" onClick={() => void send(text)} disabled={!text.trim() || busy}><Send className="size-4" /></Button>
            </div>
          </div>
        </Card>

        <aside className="space-y-4">
          <Card>
            <div className="mb-2 flex items-center justify-between"><h2 className="text-base font-bold">What I have so far</h2><Badge tone={ready ? 'mint' : 'gray'}>{doneCount}/{PHASES.length}</Badge></div>
            <Marker value={(doneCount / PHASES.length) * 100} color="var(--color-lemon)" label="Setup interview progress" />
            <ul className="mt-3 space-y-1.5">
              {PHASES.map(([k, label]) => {
                const ok = !missing.includes(k);
                return <li key={k} className={`flex items-center gap-2 text-sm ${ok ? '' : 'text-muted'}`}><span aria-hidden className={`grid size-4 place-items-center rounded-full border ${ok ? 'border-mint-deep bg-mint' : 'border-ink/25'}`}>{ok && <Check className="size-3" />}</span>{label}<span className="sr-only">{ok ? 'done' : 'still needed'}</span></li>;
              })}
            </ul>
          </Card>

          {hasSomething && (
            <Card className="space-y-4">
              {draft.courses.length > 0 && (
                <section aria-label="Subjects">
                  <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Subjects{draft.expected_courses ? ` (${draft.courses.length} of ${draft.expected_courses})` : ''}</h3>
                  <ul className="space-y-3">
                    {draft.courses.map((c, ci) => {
                      const modules = new Map<string, number[]>();
                      c.topics.forEach((t, ti) => { const k = t.module ?? 'Topics'; (modules.get(k) ?? modules.set(k, []).get(k)!).push(ti); });
                      return (
                        <li key={c.name} className="rounded-xl border border-line p-3">
                          <div className="flex items-start justify-between gap-2">
                            <div><p className="font-semibold">{c.name}</p><p className="text-xs text-muted">{c.credits ?? '?'} credits · aiming for {c.target_pct ?? '?'}%{c.topics.length ? ` · ${modules.size} modules, ${c.topics.length} topics` : ''}</p></div>
                            <button aria-label={`Remove ${c.name}`} onClick={() => edit((d) => { d.tasks.forEach((t) => { if (t.course === c.name) t.course = null; }); d.exams = d.exams.filter((e) => e.course !== c.name); d.courses.splice(ci, 1); })} className="grid size-6 place-items-center rounded-md text-muted hover:bg-rose-soft hover:text-rose-deep"><X className="size-3.5" /></button>
                          </div>
                          {[...modules].map(([mod, idxs]) => (
                            <details key={mod} className="mt-2"><summary className="cursor-pointer text-xs font-semibold text-peri-deep">{mod} · {idxs.length}</summary>
                              <div className="mt-2 flex flex-wrap gap-1.5">{idxs.map((ti) => <Chip key={ti} label={c.topics[ti]!.title} onRemove={() => edit((d) => { d.courses[ci]!.topics.splice(ti, 1); })}>{c.topics[ti]!.title}</Chip>)}</div></details>
                          ))}
                          {c.components.length > 0 && <div className="mt-2 flex flex-wrap gap-1.5">{c.components.map((k, ki) => <Chip key={k.name} label={k.name} onRemove={() => edit((d) => { d.courses[ci]!.components.splice(ki, 1); })}>{k.name} · {k.weight_pct}%{k.score != null ? ` · ${k.score}/${k.max_score}` : ''}</Chip>)}</div>}
                          {c.topics.length === 0 && c.topics_done && <p className="mt-1 text-xs text-muted">Syllabus skipped for now</p>}
                        </li>
                      );
                    })}
                  </ul>
                </section>
              )}
              {draft.exams.length > 0 && (
                <section aria-label="Exams"><h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Exams</h3>
                  <div className="flex flex-wrap gap-1.5">{draft.exams.map((e, i) => <Chip key={`${e.course}${e.date}${i}`} label={e.title} onRemove={() => edit((d) => { d.exams.splice(i, 1); })}>{e.course} · {EXAM_TYPE_LABEL[e.exam_type] ?? e.title} · {e.date}{e.covers.length ? ` · modules ${e.covers.join(', ')}` : ''}</Chip>)}</div></section>
              )}
              {draft.tasks.length > 0 && (
                <section aria-label="Assignments"><h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Assignments</h3>
                  <div className="flex flex-wrap gap-1.5">{draft.tasks.map((t, i) => <Chip key={t.title + i} label={t.title} onRemove={() => edit((d) => { d.tasks.splice(i, 1); })}>{t.title}{t.due_date ? ` · ${t.due_date}` : ''}</Chip>)}</div></section>
              )}
              {draft.availability.length > 0 && (
                <section aria-label="Availability"><h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Availability</h3>
                  <div className="flex flex-wrap gap-1.5">{draft.availability.map((s, i) => <Chip key={i} label={`${WEEKDAYS[s.weekday]} ${s.start}`} onRemove={() => edit((d) => { d.availability.splice(i, 1); })}>{DAY_SHORT[s.weekday]} {s.start} to {s.end}</Chip>)}</div></section>
              )}
              {(draft.session_minutes != null || draft.daily_goal_minutes != null) && (
                <section aria-label="Study habits"><h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Study habits</h3>
                  <div className="flex flex-wrap gap-1.5">
                    {draft.session_minutes != null && <Chip label="session length" onRemove={() => edit((d) => { d.session_minutes = null; d.break_minutes = null; })}>{draft.session_minutes} min sessions · {draft.break_minutes ?? 10} min breaks</Chip>}
                    {draft.daily_goal_minutes != null && <Chip label="daily goal" onRemove={() => edit((d) => { d.daily_goal_minutes = null; })}>{draft.daily_goal_minutes} minutes a day</Chip>}
                  </div></section>
              )}
            </Card>
          )}

          <Button className="w-full" variant={ready ? 'marker' : 'soft'} disabled={!hasSomething || busy} onClick={() => setReview(true)}><Sparkles className="size-4" />Create my planner</Button>
          {!ready && hasSomething && <p className="text-center text-xs text-muted">You can create it now, or keep answering to fill in what is missing.</p>}
        </aside>
      </div>

      <Modal open={review} onClose={() => !creating && setReview(false)} title="Create your planner">
        <div className="space-y-4 text-sm">
          <p>I will create {draft.courses.length} subjects, {topicCount} syllabus topics, {draft.exams.length} exams, {draft.courses.reduce((s, c) => s + c.components.length, 0)} grading components, {draft.tasks.length} assignments and {draft.availability.length} availability windows. Anything that already exists is kept and not duplicated.</p>
          {missing.length > 0 && <p className="rounded-lg bg-lemon-soft px-3 py-2">Still missing: {PHASES.filter(([k]) => missing.includes(k)).map(([, l]) => l.toLowerCase()).join(', ')}. You can add these later.</p>}
          <label className={`flex items-start gap-2 ${draft.availability.length === 0 ? 'opacity-50' : ''}`}>
            <input type="checkbox" className="mt-1" checked={plan && draft.availability.length > 0} disabled={draft.availability.length === 0} onChange={(e) => setPlan(e.target.checked)} />
            <span>Also build my full study plan, subject by subject and topic by topic, until the last exam{draft.availability.length === 0 ? ' (needs your weekly availability)' : ''}</span>
          </label>
          <div className="flex gap-2"><Button loading={creating} onClick={() => void create()}>Create now</Button><Button variant="ghost" disabled={creating} onClick={() => setReview(false)}>Keep editing</Button></div>
        </div>
      </Modal>
    </>
  );
}
