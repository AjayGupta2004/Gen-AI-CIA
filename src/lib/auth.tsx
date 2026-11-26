import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Session, User } from '@supabase/supabase-js';
import { supabase } from './supabase';
import { api } from './api';

/** Saved dashboard snapshots are removed on sign-out so nothing stays behind on a shared computer. */
const clearSnapshots = () => Object.keys(localStorage).filter((k) => k.startsWith('sp-dash-cache:')).forEach((k) => localStorage.removeItem(k));

interface AuthState { session: Session | null; user: User | null; loading: boolean; signOut: () => Promise<void> }
const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const qc = useQueryClient();

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => { setSession(data.session); setLoading(false); });
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  // First sign-in on this browser: adopt the browser's time zone so plans land at the right local hours.
  useEffect(() => {
    if (!session || localStorage.getItem('tz-synced') === session.user.id) return;
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    api.patch('/me', { timezone: tz }).then(() => localStorage.setItem('tz-synced', session.user.id)).catch(() => undefined);
  }, [session]);

  const value = useMemo<AuthState>(() => ({
    session, user: session?.user ?? null, loading,
    signOut: async () => { clearSnapshots(); qc.clear(); await supabase.auth.signOut(); },
  }), [session, loading, qc]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth must be used inside AuthProvider');
  return v;
}
