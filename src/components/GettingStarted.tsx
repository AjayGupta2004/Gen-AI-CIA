import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Sparkles, X } from 'lucide-react';
import { useDashboard } from '../lib/dashboard';
import { useAuth } from '../lib/auth';
import { Badge, Button, Card, Marker } from './ui';

const ITEMS = [
  { key: 'courses', resource: 'courses', to: '/courses', label: 'Add your first course', hint: 'Name, credits and the percentage you are aiming for.' },
  { key: 'topics', resource: 'topics', to: '/courses', label: 'List its syllabus topics', hint: 'Open the course, then add topics and rate your confidence.' },
  { key: 'components', resource: 'assessment-components', to: '/courses', label: 'Add grade weights', hint: 'For example CIA 1 = 20% and End-semester = 60%.' },
  { key: 'tasks', resource: 'tasks', to: '/tasks', label: 'Add an assignment or exam', hint: 'With a due date, so the planner can work backwards.' },
  { key: 'availability', resource: 'availability', to: '/planner', label: 'Set your weekly availability', hint: 'When you are free to study. The preset adds weekday evenings.' },
  { key: 'plans', resource: 'plans', to: '/planner', label: 'Generate a study plan', hint: 'Gemini or rule-based, inside your free time.' },
  { key: 'sessions', resource: 'sessions', to: '/planner', label: 'Log your first focus session', hint: 'Use the focus timer, or log a past session.' },
] as const;

export default function GettingStarted() {
  const { user } = useAuth();
  const storeKey = `sp-checklist-hidden:${user?.id}`;
  const [hidden, setHidden] = useState(() => localStorage.getItem(storeKey) === '1');
  const dash = useDashboard(); // shares the dashboard's single request, so the checklist adds no extra calls
  if (hidden || !dash.data) return null;

  const done = ITEMS.map((item) => dash.data.setup[item.key]);
  const count = done.filter(Boolean).length;
  const next = done.indexOf(false);
  const dismiss = () => { localStorage.setItem(storeKey, '1'); setHidden(true); };

  if (count === ITEMS.length) {
    return (
      <Card tour="checklist" className="mb-6 flex items-center justify-between gap-4 border-mint bg-mint-soft">
        <p className="font-medium">Setup complete. Your planner now has everything it needs.</p>
        <Button size="sm" variant="soft" onClick={dismiss}>Hide</Button>
      </Card>
    );
  }

  return (
    <Card tour="checklist" className="mb-6 border-lemon bg-lemon-soft/60">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold">Getting started</h2>
          <p className="text-sm text-muted">{count} of {ITEMS.length} done. Each step ticks itself off.</p>
        </div>
        <Link to="/setup" className="ml-auto"><Button size="sm" variant="marker"><Sparkles className="size-4" />Set up with AI</Button></Link>
        <button aria-label="Hide getting started" onClick={dismiss} className="grid size-8 place-items-center rounded-lg text-muted hover:bg-ink/5 hover:text-ink"><X className="size-4" /></button>
      </div>
      <Marker value={(count / ITEMS.length) * 100} color="var(--color-lemon)" label="Setup progress" />
      <ul className="mt-4 divide-y divide-ink/10">
        {ITEMS.map((item, i) => (
          <li key={item.key} className="flex items-center gap-3 py-2.5">
            <span aria-hidden className={`grid size-6 shrink-0 place-items-center rounded-full border-2 ${done[i] ? 'border-mint-deep bg-mint' : 'border-ink/25 bg-white'}`}>{done[i] && <Check className="size-3.5" />}</span>
            <div className="min-w-0 flex-1">
              <p className={`text-sm font-semibold ${done[i] ? 'text-muted line-through' : ''}`}>{item.label}{i === next && <Badge tone="ink" className="ml-2 align-middle">Next</Badge>}</p>
              {!done[i] && <p className="text-xs text-muted">{item.hint}</p>}
            </div>
            {!done[i] && <Link to={item.to}><Button size="sm" variant={i === next ? 'primary' : 'soft'}>Open</Button></Link>}
            <span className="sr-only">{done[i] ? 'Completed' : 'Not done yet'}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}
