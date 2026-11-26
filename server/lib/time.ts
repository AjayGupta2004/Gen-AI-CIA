/** Time-zone helpers built on Intl only. Intl.DateTimeFormat is expensive to construct, so one instance per zone is memoised. */

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(kind: 'offset' | 'date', tz: string): Intl.DateTimeFormat {
  const key = `${kind}|${tz}`;
  let f = formatters.get(key);
  if (!f) {
    f = kind === 'offset'
      ? new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
      : new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
    formatters.set(key, f);
  }
  return f;
}

const validZones = new Set<string>();
export function isValidTimeZone(tz: string): boolean {
  if (validZones.has(tz)) return true;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    validZones.add(tz);
    return true;
  } catch {
    return false;
  }
}

export function tzOffsetMs(utcMs: number, tz: string): number {
  const p: Record<string, string> = {};
  for (const part of formatter('offset', tz).formatToParts(new Date(utcMs))) p[part.type] = part.value;
  const asUtc = Date.UTC(+p.year!, +p.month! - 1, +p.day!, +p.hour!, +p.minute!, +p.second!);
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}

/** Wall-clock time (y-m-d + minutes after midnight) in `tz` to a UTC timestamp. */
export function zonedToUtcMs(y: number, m: number, d: number, minutes: number, tz: string): number {
  const naive = Date.UTC(y, m - 1, d, 0, minutes);
  const guess = naive - tzOffsetMs(naive, tz);
  return naive - tzOffsetMs(guess, tz);
}

export interface LocalDate { y: number; m: number; d: number; weekday: number } // weekday: 0 = Sunday

export function localDate(utcMs: number, tz: string): LocalDate {
  const [y, m, d] = formatter('date', tz).format(new Date(utcMs)).split('-').map(Number) as [number, number, number];
  return { y, m, d, weekday: new Date(Date.UTC(y, m - 1, d)).getUTCDay() };
}

export function addDays(y: number, m: number, d: number, n: number): LocalDate {
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate(), weekday: dt.getUTCDay() };
}

export const isoDate = (l: { y: number; m: number; d: number }) =>
  `${l.y}-${String(l.m).padStart(2, '0')}-${String(l.d).padStart(2, '0')}`;
