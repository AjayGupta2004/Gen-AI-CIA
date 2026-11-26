import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import Tour from '../components/Tour';
import { TOUR_STEPS } from './tourSteps';
import { useAuth } from './auth';

interface TourState { start: () => void; running: boolean }
const Ctx = createContext<TourState | null>(null);

/** Runs the guided tour: auto-starts once per user on the dashboard, and can be replayed any time. */
export function TourProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [index, setIndex] = useState<number | null>(null);
  const offered = useRef(false);
  const key = user ? `sp-tour-v1:${user.id}` : null;

  const finish = useCallback(() => {
    if (key) localStorage.setItem(key, 'done');
    setIndex(null);
    navigate('/');
  }, [key, navigate]);

  const start = useCallback(() => {
    setIndex(0);
    if (location.pathname !== '/') navigate('/');
  }, [location.pathname, navigate]);

  // First visit to the dashboard: offer the tour once.
  useEffect(() => {
    if (!key || offered.current || index !== null) return;
    if (localStorage.getItem(key)) { offered.current = true; return; }
    if (location.pathname !== '/') return;
    const t = setTimeout(() => { offered.current = true; setIndex(0); }, 900);
    return () => clearTimeout(t);
  }, [key, location.pathname, index]);

  // Move to the page a step belongs to.
  useEffect(() => {
    if (index === null) return;
    const path = TOUR_STEPS[index]?.path;
    if (path && path !== location.pathname) navigate(path);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index]);

  // Stop if the user signs out mid-tour.
  useEffect(() => { if (!user) setIndex(null); }, [user]);

  const value = useMemo<TourState>(() => ({ start, running: index !== null }), [start, index]);
  const step = index !== null ? TOUR_STEPS[index] : undefined;

  return (
    <Ctx.Provider value={value}>
      {children}
      {user && step && index !== null && (
        <Tour step={step} index={index} total={TOUR_STEPS.length}
          onNext={() => (index >= TOUR_STEPS.length - 1 ? finish() : setIndex(index + 1))}
          onBack={() => setIndex(Math.max(0, index - 1))}
          onSkip={finish} />
      )}
    </Ctx.Provider>
  );
}

export function useTour() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useTour must be used inside TourProvider');
  return v;
}
