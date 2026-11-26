import { useState, type FormEvent } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { Button, Field, Input, Marker, PenCircle, Spinner } from '../components/ui';

type Mode = 'signin' | 'signup' | 'reset';

export default function Login() {
  const { session, loading } = useAuth();
  const location = useLocation();
  const [mode, setMode] = useState<Mode>('signin');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  if (loading) return <Spinner />;
  if (session) return <Navigate to={(location.state as { from?: string } | null)?.from ?? '/'} replace />;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError(''); setInfo('');
    try {
      if (mode === 'signin') {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
      } else if (mode === 'signup') {
        const { data, error } = await supabase.auth.signUp({ email, password, options: { data: { full_name: name.trim() || undefined }, emailRedirectTo: window.location.origin } });
        if (error) throw error;
        if (!data.session) setInfo('Check your inbox and confirm your email, then sign in.');
      } else {
        const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: window.location.origin });
        if (error) throw error;
        setInfo('If that email has an account, a reset link is on its way.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  }

  async function google() {
    setError('');
    const { error } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: window.location.origin } });
    if (error) setError(error.message);
  }

  return (
    <div className="grid min-h-screen lg:grid-cols-[1.1fr_1fr]">
      <section aria-hidden className="hidden flex-col justify-between border-r border-line bg-white/70 p-12 lg:flex">
        <div className="flex items-center gap-2">
          <span className="grid size-9 place-items-center rounded-xl bg-ink"><span className="block h-1.5 w-5 -rotate-6 rounded-full bg-lemon" /></span>
          <span className="font-display text-xl font-bold">Study Planner</span>
        </div>
        <div className="max-w-md">
          <h2 className="font-display text-5xl font-bold leading-[1.05]">Know exactly what the next exam needs from you.</h2>
          <div className="mt-10 space-y-5 rounded-2xl border border-line bg-white p-6">
            <div className="flex items-center justify-between">
              <div><p className="font-display text-lg font-bold">Algorithms</p><p className="text-sm text-muted">Needs 71% on the remaining 60%</p></div>
              <PenCircle className="text-2xl">78</PenCircle>
            </div>
            <Marker value={78} color="var(--color-mint)" label="Example grade" />
            <Marker value={45} color="var(--color-lemon)" label="Example topics mastered" />
            <Marker value={62} color="var(--color-rose)" label="Example weekly goal" />
          </div>
        </div>
        <p className="text-sm text-muted">Plans, grades and deadlines in one place, with Gemini helping you decide what to do next.</p>
      </section>

      <section className="grid place-items-center p-6">
        <div className="w-full max-w-sm">
          <h1 className="text-3xl font-bold">{mode === 'signin' ? 'Welcome back' : mode === 'signup' ? 'Create your account' : 'Reset your password'}</h1>
          <p className="mt-1 text-muted">{mode === 'signin' ? 'Sign in to open your planner.' : mode === 'signup' ? 'Takes less than a minute.' : 'We will email you a reset link.'}</p>

          {mode !== 'reset' && (
            <>
              <Button variant="soft" className="mt-6 w-full" onClick={google} type="button">
                <svg viewBox="0 0 24 24" className="size-4" aria-hidden><path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5a5.6 5.6 0 0 1-2.4 3.6v3h3.9c2.3-2.1 3.5-5.2 3.5-8.8Z" /><path fill="#34A853" d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.1 0-5.8-2.1-6.7-5H1.3v3.1A12 12 0 0 0 12 24Z" /><path fill="#FBBC05" d="M5.3 14.3a7.2 7.2 0 0 1 0-4.6V6.6H1.3a12 12 0 0 0 0 10.8l4-3.1Z" /><path fill="#EA4335" d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 0 0 1.3 6.6l4 3.1c.9-2.8 3.6-4.9 6.7-4.9Z" /></svg>
                Continue with Google
              </Button>
              <div className="my-5 flex items-center gap-3 text-xs text-muted"><span className="h-px flex-1 bg-line" />or with email<span className="h-px flex-1 bg-line" /></div>
            </>
          )}

          <form onSubmit={submit} className="space-y-4" noValidate={false}>
            {mode === 'signup' && <Field label="Name">{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={80} />}</Field>}
            <Field label="Email">{(id) => <Input id={id} type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />}</Field>
            {mode !== 'reset' && (
              <Field label="Password" hint={mode === 'signup' ? 'At least 8 characters.' : undefined}>
                {(id) => <Input id={id} type="password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === 'signin' ? 'current-password' : 'new-password'} />}
              </Field>
            )}
            {error && <p role="alert" className="rounded-lg bg-rose-soft px-3 py-2 text-sm text-rose-deep">{error}</p>}
            {info && <p role="status" className="rounded-lg bg-mint-soft px-3 py-2 text-sm text-mint-deep">{info}</p>}
            <Button type="submit" loading={busy} className="w-full">{mode === 'signin' ? 'Sign in' : mode === 'signup' ? 'Create account' : 'Send reset link'}</Button>
          </form>

          <div className="mt-5 flex justify-between text-sm">
            {mode === 'signin' ? (
              <>
                <button className="font-semibold text-peri-deep hover:underline" onClick={() => setMode('signup')}>Create an account</button>
                <button className="text-muted hover:underline" onClick={() => setMode('reset')}>Forgot password?</button>
              </>
            ) : (
              <button className="font-semibold text-peri-deep hover:underline" onClick={() => { setMode('signin'); setError(''); setInfo(''); }}>Back to sign in</button>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
