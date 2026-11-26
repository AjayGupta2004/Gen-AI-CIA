import { Badge } from './ui';
import type { Standing } from '../lib/types';

const MAP = {
  no_data: { tone: 'gray', label: 'No grades yet' },
  secured: { tone: 'mint', label: 'Target secured' },
  on_track: { tone: 'mint', label: 'On track' },
  at_risk: { tone: 'lemon', label: 'At risk' },
  unreachable: { tone: 'rose', label: 'Target out of reach' },
  final_met: { tone: 'mint', label: 'Target met' },
  final_missed: { tone: 'rose', label: 'Target missed' },
} as const;

export const StandingBadge = ({ status }: { status: Standing['status'] }) => <Badge tone={MAP[status].tone}>{MAP[status].label}</Badge>;

export function standingSentence(s: Standing): string {
  if (s.status === 'no_data') return 'Add assessment components and grades to see where you stand.';
  if (s.remaining_weight <= 0) return `Final result: ${s.floor_pct}% against a ${s.target_pct}% target.`;
  if (s.status === 'secured') return `The ${s.target_pct}% target is already secured, even with zero on what remains.`;
  if (s.status === 'unreachable') return `Even full marks on the remaining ${s.remaining_weight}% only reaches ${s.best_case_pct}%.`;
  return `Needs ${s.required_pct_on_remaining}% on the remaining ${s.remaining_weight}% of marks to reach ${s.target_pct}%.`;
}
