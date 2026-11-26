import { useEffect, useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import clsx from 'clsx';
import { BarChart3, BookOpen, CalendarDays, Compass, FileText, GraduationCap, LayoutDashboard, ListChecks, LogOut, Menu, Settings, Sparkles, Wand2, X } from 'lucide-react';
import AskAi from './AskAi';
import { useAuth } from '../lib/auth';
import { useTour } from '../lib/tour';

const NAV = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/setup', label: 'AI Setup', icon: Wand2 },
  { to: '/planner', label: 'Planner', icon: CalendarDays },
  { to: '/courses', label: 'Courses', icon: BookOpen },
  { to: '/tasks', label: 'Tasks', icon: ListChecks },
  { to: '/grades', label: 'Grades', icon: GraduationCap },
  { to: '/analytics', label: 'Analytics', icon: BarChart3 },
  { to: '/ai', label: 'AI Studio', icon: Sparkles },
  { to: '/settings', label: 'Settings', icon: Settings },
];

function Nav({ onNavigate }: { onNavigate?: () => void }) {
  const { user, signOut } = useAuth();
  const tour = useTour();
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 px-2 pb-6">
        <span className="grid size-9 place-items-center rounded-xl bg-ink"><span className="block h-1.5 w-5 -rotate-6 rounded-full bg-lemon" /></span>
        <span className="font-display text-xl font-bold">Study Planner</span>
      </div>
      <nav aria-label="Main" data-tour="nav" className="flex-1 space-y-1">
        {NAV.map(({ to, label, icon: Icon, end }) => (
          <NavLink key={to} to={to} end={end} onClick={onNavigate}
            className={({ isActive }) => clsx('flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition', isActive ? 'bg-lemon text-ink' : 'text-muted hover:bg-ink/5 hover:text-ink')}>
            <Icon className="size-[18px]" aria-hidden />{label}
          </NavLink>
        ))}
        <a href="/docs" target="_blank" rel="noreferrer" className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-muted transition hover:bg-ink/5 hover:text-ink">
          <FileText className="size-[18px]" aria-hidden />API docs
        </a>
        <button onClick={() => { onNavigate?.(); tour.start(); }} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-muted transition hover:bg-ink/5 hover:text-ink">
          <Compass className="size-[18px]" aria-hidden />Take the tour
        </button>
      </nav>
      <div className="mt-4 border-t border-line pt-4">
        <p className="truncate px-2 text-xs text-muted" title={user?.email ?? ''}>{user?.email}</p>
        <button onClick={() => signOut()} className="mt-1 flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-muted transition hover:bg-ink/5 hover:text-ink">
          <LogOut className="size-[18px]" aria-hidden />Sign out
        </button>
      </div>
    </div>
  );
}

export default function Layout() {
  const [open, setOpen] = useState(false);

  // Warm up the other pages while the student reads the dashboard, so navigating feels instant.
  useEffect(() => {
    const soon = setTimeout(() => {
      for (const load of [() => import('../pages/Planner'), () => import('../pages/Courses'), () => import('../pages/CourseDetail'), () => import('../pages/Tasks'),
        () => import('../pages/Grades'), () => import('../pages/AiStudio'), () => import('../pages/AiSetup')]) void load();
    }, 1200);
    const later = setTimeout(() => { void import('../pages/Analytics'); void import('../pages/Settings'); }, 4000);
    return () => { clearTimeout(soon); clearTimeout(later); };
  }, []);

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[260px_1fr]">
      <aside className="sticky top-0 hidden h-screen border-r border-line bg-white/80 p-5 backdrop-blur lg:block"><Nav /></aside>

      <div className="sticky top-0 z-30 flex items-center justify-between border-b border-line bg-white/90 px-4 py-3 backdrop-blur lg:hidden">
        <span className="font-display text-lg font-bold">Study Planner</span>
        <button data-tour="menu-button" aria-label="Open menu" aria-expanded={open} onClick={() => setOpen(true)} className="grid size-10 place-items-center rounded-xl hover:bg-ink/5"><Menu className="size-5" /></button>
      </div>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <button aria-label="Close menu" className="absolute inset-0 bg-ink/40" onClick={() => setOpen(false)} />
          <div className="absolute inset-y-0 left-0 w-72 max-w-[85%] bg-white p-5 shadow-2xl">
            <button aria-label="Close menu" onClick={() => setOpen(false)} className="absolute right-3 top-3 grid size-9 place-items-center rounded-xl hover:bg-ink/5"><X className="size-5" /></button>
            <Nav onNavigate={() => setOpen(false)} />
          </div>
        </div>
      )}

      <main id="main" className="mx-auto w-full max-w-6xl px-4 py-6 pb-28 sm:px-6 lg:px-10 lg:py-10 lg:pb-28"><Outlet /></main>
      <AskAi />
    </div>
  );
}
