import { useEffect, useState, type FormEvent } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { Eye, EyeOff, MailCheck } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { friendlyAuthError, isNotConfirmed } from '../lib/authErrors';
import { Button, Field, Input, Marker, PenCircle, Spinner } from '../components/ui';

type View = 'signin' | 'signup' | 'verify' | 'reset' | 'reset-verify';
const COOLDOWN = 60;

const TITLES: Record<View, [string, string]> = {
  signin: ['Welcome back', 'Sign in to open your planner.'],
  signup: ['Create your account', 'We will email you a code to confirm it.'],
  verify: ['Check your email', 'Enter the code we sent to confirm your account.'],
  reset: ['Reset your password', 'We will email you a code to set a new one.'],
  'reset-verify': ['Choose a new password', 'Enter the code we sent and your new password.'],
};

export default function Login() {
  const { session, loading } = useAuth();
  const location = useLocation();
  const [view, setView] = useState<View>('signin');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  if (loading) return <Spinner />;
  if (session) return <Navigate to={(location.state as { from?: string } | null)?.from ?? '/'} replace />;

  const go = (v: View) => { setView(v); setError(''); setInfo(''); setCode(''); };

  async function sendSignupCode(): Promise<boolean> {
    const { error } = await supabase.auth.resend({ type: 'signup', email: email.trim() });
    if (error) { setError(friendlyAuthError(error)); return false; }
    setCooldown(COOLDOWN);
    return true;
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError(''); setInfo('');
    try {
      const mail = email.trim();
      if (view === 'signin') {
        const { error } = await supabase.auth.signInWithPassword({ email: mail, password });
        if (error) {
          if (isNotConfirmed(error)) {
            // The account exists but was never confirmed: send a fresh code and ask for it.
            if (await sendSignupCode()) { setView('verify'); setInfo('Your email is not confirmed yet. We sent you a new code.'); }
          } else setError(friendlyAuthError(error));
        }
      } else if (view === 'signup') {
        if (name.trim().length < 2) { setError('Please enter your name.'); return; }
        const { data, error } = await supabase.auth.signUp({ email: mail, password, options: { data: { full_name: name.trim() } } });
        if (error) setError(friendlyAuthError(error));
        else if (!data.session) { setView('verify'); setCode(''); setCooldown(COOLDOWN); setInfo(`We sent a confirmation code to ${mail}.`); }
      } else if (view === 'verify') {
        const { error } = await supabase.auth.verifyOtp({ email: mail, token: code.trim(), type: 'signup' });
        if (error) setError(friendlyAuthError(error)); // on success the session is set and the page redirects
      } else if (view === 'reset') {
        const { error } = await supabase.auth.resetPasswordForEmail(mail);
        if (error) setError(friendlyAuthError(error));
        else { setView('reset-verify'); setCode(''); setPassword(''); setCooldown(COOLDOWN); setInfo('If that email has an account, we sent a code.'); }
      } else {
        const verified = await supabase.auth.verifyOtp({ email: mail, token: code.trim(), type: 'recovery' });
        if (verified.error) { setError(friendlyAuthError(verified.error)); return; }
        const { error } = await supabase.auth.updateUser({ password });
        if (error) setError(friendlyAuthError(error));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    setBusy(true); setError(''); setInfo('');
    if (view === 'verify') { if (await sendSignupCode()) setInfo('A new code is on its way.'); }
    else {
      const { error } = await supabase.auth.resetPasswordForEmail(email.trim());
      if (error) setError(friendlyAuthError(error)); else { setCooldown(COOLDOWN); setInfo('A new code is on its way.'); }
    }
    setBusy(false);
  }

  async function google() {
    setError('');
    const { error } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: window.location.origin } });
    if (error) setError(error.message);
  }

  const codeStep = view === 'verify' || view === 'reset-verify';
  const needsPassword = view === 'signin' || view === 'signup' || view === 'reset-verify';
  const [title, subtitle] = TITLES[view];
  const submitLabel = { signin: 'Sign in', signup: 'Create account', verify: 'Confirm account', reset: 'Send code', 'reset-verify': 'Set new password' }[view];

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
          {codeStep && <span className="mb-4 grid size-12 place-items-center rounded-2xl bg-mint-soft"><MailCheck className="size-6 text-mint-deep" aria-hidden /></span>}
          <h1 className="text-3xl font-bold">{title}</h1>
          <p className="mt-1 text-muted">{subtitle}</p>

          {(view === 'signin' || view === 'signup') && (
            <>
              <Button variant="soft" className="mt-6 w-full" onClick={google} type="button">
                <svg viewBox="0 0 24 24" className="size-4" aria-hidden><path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5a5.6 5.6 0 0 1-2.4 3.6v3h3.9c2.3-2.1 3.5-5.2 3.5-8.8Z" /><path fill="#34A853" d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.1 0-5.8-2.1-6.7-5H1.3v3.1A12 12 0 0 0 12 24Z" /><path fill="#FBBC05" d="M5.3 14.3a7.2 7.2 0 0 1 0-4.6V6.6H1.3a12 12 0 0 0 0 10.8l4-3.1Z" /><path fill="#EA4335" d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 0 0 1.3 6.6l4 3.1c.9-2.8 3.6-4.9 6.7-4.9Z" /></svg>
                Continue with Google
              </Button>
              <div className="my-5 flex items-center gap-3 text-xs text-muted"><span className="h-px flex-1 bg-line" />or with email<span className="h-px flex-1 bg-line" /></div>
            </>
          )}

          <form onSubmit={submit} className={`space-y-4 ${view === 'signin' || view === 'signup' ? '' : 'mt-6'}`}>
            {view === 'signup' && <Field label="Name">{(id) => <Input id={id} required minLength={2} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={80} />}</Field>}
            <Field label="Email">{(id) => <Input id={id} type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" readOnly={codeStep} />}</Field>

            {codeStep && (
              <Field label="Confirmation code" hint="Check your spam folder if it does not arrive within a minute.">
                {(id) => <Input id={id} required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6,10}" minLength={6} maxLength={10} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                  className="text-center font-mono text-2xl tracking-[0.35em]" placeholder="••••••" autoFocus />}
              </Field>
            )}

            {needsPassword && (
              <Field label={view === 'reset-verify' ? 'New password' : 'Password'} hint={view === 'signin' ? undefined : 'At least 8 characters.'}>
                {(id) => (
                  <div className="relative">
                    <Input id={id} type={showPw ? 'text' : 'password'} required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} className="pr-11"
                      autoComplete={view === 'signin' ? 'current-password' : 'new-password'} />
                    <button type="button" aria-label={showPw ? 'Hide password' : 'Show password'} onClick={() => setShowPw((s) => !s)}
                      className="absolute right-2 top-1/2 grid size-8 -translate-y-1/2 place-items-center rounded-lg text-muted hover:bg-ink/5 hover:text-ink">
                      {showPw ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                    </button>
                  </div>
                )}
              </Field>
            )}

            {error && <p role="alert" className="rounded-lg bg-rose-soft px-3 py-2 text-sm text-rose-deep">{error}</p>}
            {info && <p role="status" className="rounded-lg bg-mint-soft px-3 py-2 text-sm text-mint-deep">{info}</p>}
            <Button type="submit" loading={busy} className="w-full">{submitLabel}</Button>
          </form>

          {codeStep && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-sm">
              <button className="font-semibold text-peri-deep hover:underline disabled:text-muted disabled:no-underline" disabled={cooldown > 0 || busy} onClick={resend}>
                {cooldown > 0 ? `Resend code in ${cooldown}s` : 'Resend code'}
              </button>
              <button className="text-muted hover:underline" onClick={() => go(view === 'verify' ? 'signup' : 'reset')}>Use a different email</button>
            </div>
          )}
          {view === 'verify' && <p className="mt-3 text-xs text-muted">Already have an account? <button className="font-semibold text-peri-deep hover:underline" onClick={() => go('signin')}>Sign in</button></p>}

          {!codeStep && (
            <div className="mt-5 flex justify-between text-sm">
              {view === 'signin' ? (
                <>
                  <button className="font-semibold text-peri-deep hover:underline" onClick={() => go('signup')}>Create an account</button>
                  <button className="text-muted hover:underline" onClick={() => go('reset')}>Forgot password?</button>
                </>
              ) : (
                <button className="font-semibold text-peri-deep hover:underline" onClick={() => go('signin')}>Back to sign in</button>
              )}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
