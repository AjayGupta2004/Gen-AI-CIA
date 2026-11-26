import { describe, expect, it } from 'vitest';
import { courseStanding, gradeFor, gradePointAverage, whatIf } from '../server/lib/gpa';

const comps = [
  { id: 'c1', name: 'CIA 1', weight_pct: 20, max_score: 50 },
  { id: 'c2', name: 'CIA 2', weight_pct: 20, max_score: 50 },
  { id: 'end', name: 'End sem', weight_pct: 60, max_score: 100 },
];
const grades = [{ component_id: 'c1', score: 40 }, { component_id: 'c2', score: 35 }];

describe('courseStanding', () => {
  it('computes the weighted result so far and the bounds', () => {
    const s = courseStanding(comps, grades, 80);
    expect(s.earned_points).toBe(30);
    expect(s.current_pct).toBe(75);
    expect(s.floor_pct).toBe(30);
    expect(s.best_case_pct).toBe(90);
    expect(s.remaining_weight).toBe(60);
  });

  it('computes the score needed on the remaining work', () => {
    const s = courseStanding(comps, grades, 80);
    expect(s.required_pct_on_remaining).toBeCloseTo(83.33, 1);
    expect(s.status).toBe('on_track');
  });

  it('flags unreachable and secured targets', () => {
    expect(courseStanding(comps, grades, 95).status).toBe('unreachable');
    expect(courseStanding(comps, grades, 25).status).toBe('secured');
    expect(courseStanding(comps, grades, 90).status).toBe('at_risk');
  });

  it('reports the final outcome when everything is graded', () => {
    const all = [...grades, { component_id: 'end', score: 80 }];
    expect(courseStanding(comps, all, 75).status).toBe('final_met');
    expect(courseStanding(comps, all, 90).status).toBe('final_missed');
  });

  it('handles courses without components and clamps scores above max', () => {
    expect(courseStanding([], [], 75).status).toBe('no_data');
    expect(courseStanding(comps, [{ component_id: 'c1', score: 999 }], 75).earned_points).toBe(20);
  });
});

describe('whatIf', () => {
  it('overrides real grades with hypothetical ones without mutating', () => {
    const s = whatIf(comps, grades, [{ component_id: 'end', score: 90 }], 80);
    expect(s.remaining_weight).toBe(0);
    expect(s.floor_pct).toBe(84);
    expect(s.status).toBe('final_met');
    expect(grades).toHaveLength(2);
  });
});

describe('grade points', () => {
  it('maps percentages to the 10-point scale', () => {
    expect(gradeFor(95)).toMatchObject({ points: 10, letter: 'O' });
    expect(gradeFor(80)).toMatchObject({ points: 9, letter: 'A+' });
    expect(gradeFor(39.9)).toMatchObject({ points: 0, letter: 'F' });
  });

  it('averages by credits and ignores courses without a result', () => {
    expect(gradePointAverage([{ credits: 4, pct: 85 }, { credits: 2, pct: 65 }, { credits: 3, pct: null }])).toBeCloseTo(8.33, 2);
    expect(gradePointAverage([{ credits: 3, pct: null }])).toBeNull();
  });
});
