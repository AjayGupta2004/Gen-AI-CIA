import {
  createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState,
  type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes,
} from 'react';
import clsx from 'clsx';
import { AlertTriangle, Check, Copy, Loader2, X } from 'lucide-react';
import { clamp } from '../lib/format';

// ---------- Toasts ----------
type Tone = 'success' | 'error' | 'info';
interface ToastItem { id: number; text: string; tone: Tone }
const ToastCtx = createContext<{ toast: (text: string, tone?: Tone) => void } | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const toast = useCallback((text: string, tone: Tone = 'info') => {
    const id = Date.now() + Math.random();
    setItems((s) => [...s.slice(-3), { id, text, tone }]);
    setTimeout(() => setItems((s) => s.filter((t) => t.id !== id)), tone === 'error' ? 6000 : 3500);
  }, []);
  const value = useMemo(() => ({ toast }), [toast]);
  return (
    <ToastCtx.Provider value={value}>
      {children}
      <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 top-4 z-[60] flex flex-col items-center gap-2 px-4 sm:items-end sm:pr-6">
        {items.map((t) => (
          <div key={t.id} className={clsx('pointer-events-auto max-w-md rounded-xl border px-4 py-3 text-sm shadow-lg',
            t.tone === 'error' ? 'border-rose bg-rose-soft text-rose-deep' : t.tone === 'success' ? 'border-mint bg-mint-soft text-mint-deep' : 'border-line bg-white text-ink')}>
            {t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

export function useToast() {
  const v = useContext(ToastCtx);
  if (!v) throw new Error('useToast must be used inside ToastProvider');
  return v;
}

// ---------- Buttons ----------
interface BtnProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'soft' | 'ghost' | 'danger' | 'marker';
  size?: 'sm' | 'md';
  loading?: boolean;
}
export function Button({ variant = 'primary', size = 'md', loading, className, children, disabled, ...rest }: BtnProps) {
  return (
    <button
      {...rest}
      disabled={disabled || loading}
      className={clsx(
        'inline-flex items-center justify-center gap-2 rounded-xl font-semibold transition active:translate-y-px disabled:cursor-not-allowed disabled:opacity-50',
        size === 'sm' ? 'px-3 py-1.5 text-sm' : 'px-4 py-2.5 text-sm',
        variant === 'primary' && 'bg-ink text-white hover:bg-ink/90',
        variant === 'marker' && 'bg-lemon text-ink hover:bg-lemon/80',
        variant === 'soft' && 'border border-line bg-white text-ink hover:bg-peri-soft',
        variant === 'ghost' && 'text-muted hover:bg-ink/5 hover:text-ink',
        variant === 'danger' && 'border border-rose bg-rose-soft text-rose-deep hover:bg-rose/40',
        className,
      )}
    >
      {loading && <Loader2 className="size-4 animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

export function IconButton({ label, className, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button {...rest} aria-label={label} title={label} className={clsx('grid size-8 place-items-center rounded-lg text-muted transition hover:bg-ink/5 hover:text-ink', className)}>
      {children}
    </button>
  );
}

// ---------- Surfaces ----------
export function Card({ className, children, as: Tag = 'section', tour }: { className?: string; children: ReactNode; as?: 'section' | 'div' | 'li'; tour?: string }) {
  return <Tag data-tour={tour} className={clsx('rounded-2xl border border-line bg-white p-5 shadow-[0_1px_0_rgba(31,29,69,.04)]', className)}>{children}</Tag>;
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-3xl font-bold sm:text-4xl">{title}</h1>
        {subtitle && <p className="mt-1 text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

export function SectionTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mb-3 flex items-center justify-between gap-2">
      <h2 className="text-lg font-semibold">{children}</h2>
      {aside}
    </div>
  );
}

// ---------- Form controls ----------
const control = 'w-full rounded-xl border border-line bg-white px-3 py-2.5 text-sm text-ink placeholder:text-muted/70 focus:border-peri-deep focus:outline-none focus:ring-2 focus:ring-peri/50 disabled:bg-paper';

export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="text-sm font-medium">{label}</label>
      {children(id)}
      {hint && !error && <p className="text-xs text-muted">{hint}</p>}
      {error && <p className="text-xs text-rose-deep">{error}</p>}
    </div>
  );
}

export const Input = ({ className, ...p }: InputHTMLAttributes<HTMLInputElement>) => <input {...p} className={clsx(control, className)} />;
export const Textarea = ({ className, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea {...p} className={clsx(control, 'min-h-24 resize-y', className)} />;
export const Select = ({ className, ...p }: SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={clsx(control, 'pr-8', className)} />;

// ---------- Feedback ----------
const tones = {
  ink: 'bg-ink text-white', gray: 'bg-ink/6 text-muted', lemon: 'bg-lemon-soft text-ink ring-1 ring-lemon', mint: 'bg-mint-soft text-mint-deep',
  rose: 'bg-rose-soft text-rose-deep', peri: 'bg-peri-soft text-peri-deep',
} as const;
export const Badge = ({ tone = 'gray', children, className }: { tone?: keyof typeof tones; children: ReactNode; className?: string }) => (
  <span className={clsx('inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold', tones[tone], className)}>{children}</span>
);

export const Spinner = ({ label = 'Loading' }: { label?: string }) => (
  <div role="status" className="flex items-center justify-center gap-2 py-10 text-muted"><Loader2 className="size-5 animate-spin" aria-hidden /><span className="text-sm">{label}…</span></div>
);

export function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex items-start gap-3 rounded-xl border border-rose bg-rose-soft p-4 text-sm text-rose-deep">
      <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="flex-1">{message}</div>
      {onRetry && <button onClick={onRetry} className="font-semibold underline">Retry</button>}
    </div>
  );
}

export function Empty({ title, body, action }: { title: string; body?: string; action?: ReactNode }) {
  return (
    <div className="rounded-2xl border border-dashed border-line bg-white/60 px-6 py-10 text-center">
      <p className="font-display text-lg font-semibold">{title}</p>
      {body && <p className="mx-auto mt-1 max-w-sm text-sm text-muted">{body}</p>}
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
}

// ---------- Highlighter progress and red-pen marks ----------
export function Marker({ value, color = 'var(--color-peri)', label }: { value: number; color?: string; label: string }) {
  const v = clamp(value);
  return (
    <div role="progressbar" aria-label={label} aria-valuenow={Math.round(v)} aria-valuemin={0} aria-valuemax={100} className="h-3 w-full rounded-full bg-ink/6">
      <div className="marker-fill h-full" style={{ width: `${v}%`, background: color, minWidth: v > 0 ? 10 : 0 }} />
    </div>
  );
}

export function PenCircle({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span className={clsx('relative inline-flex items-center justify-center px-4 py-2 font-display font-bold', className)}>
      {children}
      <svg aria-hidden viewBox="0 0 100 50" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full overflow-visible">
        <path d="M9 28 C 5 11, 40 3, 63 5 C 91 8, 99 23, 90 37 C 80 51, 40 50, 18 43 C 6 39, 3 27, 14 17" fill="none" stroke="var(--color-pen)" strokeWidth="2.2" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      </svg>
    </span>
  );
}

export function Segmented<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: Array<{ value: T; label: string }>; label: string }) {
  return (
    <div role="tablist" aria-label={label} className="inline-flex rounded-xl border border-line bg-white p-1">
      {options.map((o) => (
        <button key={o.value} role="tab" aria-selected={value === o.value} onClick={() => onChange(o.value)}
          className={clsx('rounded-lg px-3 py-1.5 text-sm font-semibold transition', value === o.value ? 'bg-ink text-white' : 'text-muted hover:text-ink')}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Stat({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: string; tone?: 'lemon' | 'mint' | 'rose' | 'peri' }) {
  return (
    <div className={clsx('rounded-2xl border p-4', tone === 'lemon' ? 'border-lemon bg-lemon-soft' : tone === 'mint' ? 'border-mint bg-mint-soft' : tone === 'rose' ? 'border-rose bg-rose-soft' : tone === 'peri' ? 'border-peri bg-peri-soft' : 'border-line bg-white')}>
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</p>
      <p className="tnum mt-1 font-display text-3xl font-bold">{value}</p>
      {hint && <p className="mt-0.5 text-xs text-muted">{hint}</p>}
    </div>
  );
}

// ---------- Overlays ----------
export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} onClose={onClose} onClick={(e) => e.target === ref.current && onClose()}
      className={clsx('m-auto w-[calc(100%-2rem)] rounded-2xl border border-line bg-white p-0 text-ink shadow-2xl backdrop:bg-ink/40 backdrop:backdrop-blur-[2px]', wide ? 'max-w-2xl' : 'max-w-md')}>
      {open && (
        <div className="max-h-[85vh] overflow-y-auto p-6">
          <div className="mb-4 flex items-start justify-between gap-4">
            <h2 className="text-xl font-bold">{title}</h2>
            <IconButton label="Close" onClick={onClose}><X className="size-4" /></IconButton>
          </div>
          {children}
        </div>
      )}
    </dialog>
  );
}

export function CopyButton({ value, label = 'Copy' }: { value: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button variant="soft" size="sm" onClick={async () => { await navigator.clipboard.writeText(value); setDone(true); setTimeout(() => setDone(false), 1800); }}>
      {done ? <Check className="size-4" /> : <Copy className="size-4" />}{done ? 'Copied' : label}
    </Button>
  );
}

export function QueryState({ isLoading, error, onRetry, children }: { isLoading: boolean; error: unknown; onRetry?: () => void; children: ReactNode }) {
  if (isLoading) return <Spinner />;
  if (error) return <ErrorBox message={error instanceof Error ? error.message : 'Something went wrong'} onRetry={onRetry} />;
  return <>{children}</>;
}
