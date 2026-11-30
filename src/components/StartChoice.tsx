import { useState } from 'react';
import { Link } from 'react-router-dom';
import { PencilLine, Sparkles, X } from 'lucide-react';
import { useDashboard } from '../lib/dashboard';
import { useAuth } from '../lib/auth';
import { Badge, Button, Card } from './ui';

/** Shown until the first course exists: lets a new student pick AI-guided or manual setup. */
export default function StartChoice() {
  const { user } = useAuth();
  const key = `sp-start-choice-hidden:${user?.id}`;
  const [hidden, setHidden] = useState(() => localStorage.getItem(key) === '1');
  const dash = useDashboard();
  if (hidden || !dash.data || dash.data.setup.courses) return null;

  return (
    <section aria-labelledby="start-choice" className="mb-6">
      <div className="mb-3 flex items-center justify-between">
        <h2 id="start-choice" className="text-xl font-bold">How would you like to start?</h2>
        <button aria-label="Hide" onClick={() => { localStorage.setItem(key, '1'); setHidden(true); }} className="grid size-8 place-items-center rounded-lg text-muted hover:bg-ink/5 hover:text-ink"><X className="size-4" /></button>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <Card className="border-lemon bg-lemon-soft">
          <div className="mb-3 flex items-center gap-2"><span className="grid size-9 place-items-center rounded-xl bg-ink"><Sparkles className="size-5 text-lemon" aria-hidden /></span><Badge tone="ink">Recommended · about 3 minutes</Badge></div>
          <h3 className="text-lg font-bold">Let the AI set it up</h3>
          <p className="mt-1 text-sm text-muted">Tell it your subjects and upload your syllabus PDF. The AI reads the modules and topics, asks your exam dates and free time, and builds a plan that covers every subject before its exams.</p>
          <Link to="/setup"><Button className="mt-4">Start with AI</Button></Link>
        </Card>
        <Card>
          <div className="mb-3 grid size-9 place-items-center rounded-xl bg-peri-soft"><PencilLine className="size-5 text-peri-deep" aria-hidden /></div>
          <h3 className="text-lg font-bold">I will set it up myself</h3>
          <p className="mt-1 text-sm text-muted">Add courses, tasks and availability yourself, step by step. You can still use the AI later for plans, topics and questions.</p>
          <Link to="/courses"><Button variant="soft" className="mt-4">Add a course</Button></Link>
        </Card>
      </div>
    </section>
  );
}
