import { format, formatDistanceToNowStrict, isToday, isTomorrow, isPast } from 'date-fns';

export const fmtMinutes = (m: number) => {
  if (m < 60) return `${Math.round(m)}m`;
  const h = Math.floor(m / 60);
  const r = Math.round(m % 60);
  return r ? `${h}h ${r}m` : `${h}h`;
};

export const fmtTime = (iso: string) => format(new Date(iso), 'h:mm a');
export const fmtDay = (iso: string) => format(new Date(iso), 'EEE d MMM');

export function dueLabel(iso: string | null): { text: string; overdue: boolean } {
  if (!iso) return { text: 'No deadline', overdue: false };
  const d = new Date(iso);
  if (isPast(d)) return { text: `${formatDistanceToNowStrict(d)} overdue`, overdue: true };
  if (isToday(d)) return { text: `Today, ${format(d, 'h:mm a')}`, overdue: false };
  if (isTomorrow(d)) return { text: `Tomorrow, ${format(d, 'h:mm a')}`, overdue: false };
  return { text: format(d, 'EEE d MMM, h:mm a'), overdue: false };
}

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0]; // Monday first

export const minuteToTime = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
export const timeToMinute = (t: string) => {
  const [h, m] = t.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

/** Value for <input type="datetime-local"> in the browser's local time. */
export const toLocalInput = (d: Date) => format(d, "yyyy-MM-dd'T'HH:mm");

export const SESSION_PRESETS = [30, 45, 60, 90];
export const EXAM_TYPE_LABEL: Record<string, string> = { internal: 'Internal exam', mid_sem: 'Mid-sem exam', end_sem: 'End-sem exam', practical: 'Practical exam', other: 'Exam' };

export const MAX_PDF_BYTES = 3_200_000;
/** Reads a PDF as base64 (no data-URL prefix). Rejects anything that is not a PDF or is too large for the server. */
export function pdfToBase64(file: File): Promise<string> {
  if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) return Promise.reject(new Error('Please choose a PDF file.'));
  if (file.size > MAX_PDF_BYTES) return Promise.reject(new Error('That PDF is larger than 3 MB. Upload one subject at a time or compress the file.'));
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(new Error('The file could not be read.'));
    r.readAsDataURL(file);
  });
}

export const COURSE_COLORS = ['#A5AFFF', '#7FD8B5', '#FF9CB4', '#FFE066', '#FFB86B', '#8ED1FC'];
export const clamp = (n: number, lo = 0, hi = 100) => Math.min(hi, Math.max(lo, n));
