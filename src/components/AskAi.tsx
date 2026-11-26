import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowUp, Sparkles, X } from 'lucide-react';
import { api, errorMessage } from '../lib/api';

interface Entry { id: number; q: string; a?: string; links?: Array<{ label: string; path: string }>; error?: string }

const BY_PAGE: Array<[string, string[]]> = [
  ['/planner', ['How does the planner decide what to schedule?', 'Why is my plan empty?', 'How do I use the focus timer?']],
  ['/courses', ['How do I add grade weights?', 'What does confidence mean on a topic?', 'How is my course standing calculated?']],
  ['/tasks', ['How should I prioritise my deadlines?', 'What does the estimate field do?', 'What happens when I complete a task?']],
  ['/grades', ['What do I need in the end-sem to hit my target?', 'How is my GPA projected?', 'How does What if work?']],
  ['/analytics', ['What do these charts tell me?', 'How is my streak counted?', 'Where am I falling behind?']],
  ['/ai', ['How do quizzes get made?', 'What can the coach see?', 'How many AI requests do I get?']],
  ['/settings', ['What is an API key used for?', 'How do webhooks work?', 'How does Google Calendar sync work?']],
];
const DEFAULT_SUGGESTIONS = ['What should I focus on today?', 'How is my semester going?', 'How do I use this app?'];

export default function AskAi() {
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [entries, setEntries] = useState<Entry[]>([]);
  const [busy, setBusy] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const counter = useRef(0);

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setOpen((o) => !o); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => { if (open) setTimeout(() => area.current?.focus(), 60); }, [open]);

  const suggestions = BY_PAGE.find(([p]) => pathname.startsWith(p))?.[1] ?? DEFAULT_SUGGESTIONS;

  async function ask(question: string) {
    const text = question.trim();
    if (!text || busy) return;
    const id = ++counter.current;
    const history = entries.filter((e) => e.a).slice(0, 4).reverse().map((e) => ({ q: e.q, a: e.a! }));
    setEntries((es) => [{ id, q: text }, ...es].slice(0, 12));
    setQ('');
    setBusy(true);
    try {
      const r = (await api.post<{ answer: string; links: Array<{ label: string; path: string }> }>('/ai/ask', { question: text, page: pathname, history })).data;
      setEntries((es) => es.map((e) => (e.id === id ? { ...e, a: r.answer, links: r.links } : e)));
    } catch (err) {
      setEntries((es) => es.map((e) => (e.id === id ? { ...e, error: errorMessage(err) } : e)));
    } finally {
      setBusy(false);
    }
  }

  const onEnter = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void ask(q); }
  };

  return (
    <>
      <button data-tour="ask-ai" aria-label="Ask AI" aria-expanded={open} onClick={() => setOpen((o) => !o)}
        className="fixed bottom-5 right-5 z-50 flex items-center gap-2 rounded-full bg-ink px-4 py-3 text-sm font-semibold text-white shadow-xl transition hover:scale-[1.03] active:scale-95">
        {open ? <X className="size-5" aria-hidden /> : <Sparkles className="size-5 text-lemon" aria-hidden />}
        <span className="hidden sm:inline">{open ? 'Close' : 'Ask AI'}</span>
      </button>

      {open && (
        <div role="dialog" aria-label="Ask AI" onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}
          className="fixed bottom-24 right-5 z-50 flex max-h-[min(680px,calc(100vh-8rem))] w-[440px] max-w-[calc(100vw-2.5rem)] flex-col rounded-2xl border border-line bg-white shadow-2xl max-sm:inset-x-4 max-sm:right-4 max-sm:w-auto max-sm:max-w-none">
          <div className="flex items-center gap-2 border-b border-line px-4 py-3">
            <span className="grid size-7 place-items-center rounded-lg bg-lemon"><Sparkles className="size-4" aria-hidden /></span>
            <h2 className="font-display text-base font-bold">Ask AI</h2>
            <span className="ml-auto hidden text-xs text-muted sm:inline">Ctrl or Cmd + K</span>
          </div>

          <form className="border-b border-line p-3" onSubmit={(e) => { e.preventDefault(); void ask(q); }}>
            <div className="flex items-end gap-2">
              <textarea ref={area} aria-label="Your question" rows={2} maxLength={1000} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onEnter}
                placeholder="Ask anything: how to use the app, your progress, or a study question"
                className="min-h-[3.25rem] flex-1 resize-none rounded-xl border border-line px-3 py-2 text-sm placeholder:text-muted/70 focus:border-peri-deep focus:outline-none focus:ring-2 focus:ring-peri/50" />
              <button type="submit" aria-label="Send question" disabled={!q.trim() || busy}
                className="grid size-10 shrink-0 place-items-center rounded-xl bg-ink text-white transition disabled:opacity-40"><ArrowUp className="size-5" /></button>
            </div>
          </form>

          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4" aria-live="polite">
            {entries.length === 0 && (
              <div>
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Try asking</p>
                <div className="flex flex-wrap gap-2">
                  {suggestions.map((s) => <button key={s} onClick={() => void ask(s)} className="rounded-full border border-line px-3 py-1.5 text-left text-sm hover:bg-peri-soft">{s}</button>)}
                </div>
              </div>
            )}
            {entries.map((e) => (
              <div key={e.id} className="space-y-2">
                <p className="text-sm font-semibold">{e.q}</p>
                {e.error ? (
                  <p role="alert" className="rounded-xl bg-rose-soft px-3 py-2 text-sm text-rose-deep">{e.error}</p>
                ) : e.a ? (
                  <div className="rounded-xl bg-peri-soft px-3.5 py-3">
                    <p className="whitespace-pre-wrap text-sm leading-relaxed">{e.a}</p>
                    {e.links && e.links.length > 0 && (
                      <div className="mt-3 flex flex-wrap gap-2">
                        {e.links.map((l) => <Link key={l.path + l.label} to={l.path} onClick={() => setOpen(false)} className="rounded-full bg-white px-3 py-1 text-xs font-semibold text-peri-deep ring-1 ring-peri hover:bg-lemon-soft">{l.label}</Link>)}
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="text-sm text-muted" role="status">Thinking…</p>
                )}
              </div>
            ))}
            {entries.length > 0 && <p className="text-center text-xs text-muted">AI can make mistakes. Check important details.</p>}
          </div>
        </div>
      )}
    </>
  );
}
