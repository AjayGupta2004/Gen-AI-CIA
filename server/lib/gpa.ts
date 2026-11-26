/** Pure grade maths. Default scale is a common Indian 10-point scale; adjust DEFAULT_SCALE to match your university. */

export interface GradeScaleEntry { min: number; points: number; letter: string }

export const DEFAULT_SCALE: GradeScaleEntry[] = [
  { min: 90, points: 10, letter: 'O' },
  { min: 80, points: 9, letter: 'A+' },
  { min: 70, points: 8, letter: 'A' },
  { min: 60, points: 7, letter: 'B+' },
  { min: 50, points: 6, letter: 'B' },
  { min: 40, points: 5, letter: 'C' },
  { min: 0, points: 0, letter: 'F' },
];

export interface Component { id: string; name: string; weight_pct: number; max_score: number }
export interface Grade { component_id: string; score: number }

export type StandingStatus = 'no_data' | 'secured' | 'on_track' | 'at_risk' | 'unreachable' | 'final_met' | 'final_missed';

export interface Standing {
  status: StandingStatus;
  total_weight: number;
  graded_weight: number;
  remaining_weight: number;
  earned_points: number;
  current_pct: number | null; // average over graded work only
  floor_pct: number; // final % if every remaining component scored zero
  best_case_pct: number; // final % if every remaining component is full marks
  target_pct: number;
  required_pct_on_remaining: number | null;
}

const round = (n: number, dp = 2) => Math.round(n * 10 ** dp) / 10 ** dp;

export function courseStanding(components: Component[], grades: Grade[], targetPct: number): Standing {
  const total = components.reduce((s, c) => s + c.weight_pct, 0);
  const empty: Standing = {
    status: 'no_data', total_weight: total, graded_weight: 0, remaining_weight: total, earned_points: 0,
    current_pct: null, floor_pct: 0, best_case_pct: 0, target_pct: targetPct, required_pct_on_remaining: null,
  };
  if (components.length === 0 || total <= 0) return empty;

  const scores = new Map(grades.map((g) => [g.component_id, g.score]));
  let earned = 0;
  let graded = 0;
  for (const c of components) {
    const s = scores.get(c.id);
    if (s === undefined) continue;
    earned += (Math.min(Math.max(s, 0), c.max_score) / c.max_score) * c.weight_pct;
    graded += c.weight_pct;
  }
  const remaining = total - graded;
  const required = remaining > 0 ? (((targetPct / 100) * total - earned) / remaining) * 100 : null;

  let status: StandingStatus;
  if (remaining <= 0) status = (earned / total) * 100 >= targetPct ? 'final_met' : 'final_missed';
  else if (required! <= 0) status = 'secured';
  else if (required! <= targetPct + 8) status = 'on_track';
  else if (required! <= 100) status = 'at_risk';
  else status = 'unreachable';

  return {
    status,
    total_weight: round(total),
    graded_weight: round(graded),
    remaining_weight: round(remaining),
    earned_points: round(earned),
    current_pct: graded > 0 ? round((earned / graded) * 100) : null,
    floor_pct: round((earned / total) * 100),
    best_case_pct: round(((earned + remaining) / total) * 100),
    target_pct: targetPct,
    required_pct_on_remaining: required === null ? null : round(required),
  };
}

export function gradeFor(pct: number, scale: GradeScaleEntry[] = DEFAULT_SCALE) {
  const sorted = [...scale].sort((a, b) => b.min - a.min);
  return sorted.find((e) => pct >= e.min) ?? sorted[sorted.length - 1]!;
}

/** Credit-weighted grade point average over courses that have a percentage. */
export function gradePointAverage(items: Array<{ credits: number; pct: number | null }>, scale = DEFAULT_SCALE): number | null {
  const rated = items.filter((i) => i.pct !== null && i.credits > 0);
  const credits = rated.reduce((s, i) => s + i.credits, 0);
  if (credits === 0) return null;
  return round(rated.reduce((s, i) => s + gradeFor(i.pct!, scale).points * i.credits, 0) / credits);
}

/** Standing if the given hypothetical scores were entered (they override real grades). */
export function whatIf(components: Component[], grades: Grade[], hypothetical: Grade[], targetPct: number): Standing {
  const merged = new Map(grades.map((g) => [g.component_id, g]));
  for (const h of hypothetical) merged.set(h.component_id, h);
  return courseStanding(components, [...merged.values()], targetPct);
}
