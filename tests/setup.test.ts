import { describe, expect, it } from 'vitest';
import { applyOps, computeMissing, draftSchema, emptyDraft, greeting, nextQuestion, resolveDue, stripQuestions } from '../server/lib/ai/setupLogic';
import { sanitizeLinks } from '../server/lib/ai/guide';

describe('setup interview logic', () => {
  it('starts by asking for courses', () => {
    expect(computeMissing(emptyDraft())).toEqual([{ key: 'courses' }]);
    expect(greeting().text).toContain('Which courses');
  });

  it('applies ops and walks through every phase in order', () => {
    let d = emptyDraft();
    d = applyOps(d, [{ op: 'upsert_course', name: 'DBMS', credits: 4, target_pct: 80 }, { op: 'upsert_course', name: 'Operating Systems' }]).draft;
    expect(computeMissing(d).map((m) => m.key)).toEqual(['course_details', 'topics', 'components', 'tasks', 'availability', 'goal']);
    expect(computeMissing(d)[0]!.courses).toEqual(['Operating Systems']);

    d = applyOps(d, [
      { op: 'upsert_course', name: 'operating systems', credits: 3, target_pct: 70 },
      { op: 'add_topics', course: 'DBMS', topics: ['Normalisation', 'Transactions', 'normalisation'] },
      { op: 'mark_done', what: 'topics', course: '*' },
      { op: 'add_components', course: 'DBMS', components: [{ name: 'CIA 1', weight_pct: 20, max_score: 50, kind: 'cia', score: 40 }] },
      { op: 'mark_done', what: 'components', course: 'Operating Systems' },
      { op: 'add_tasks', tasks: [{ title: 'DBMS lab record', course: 'dbms', kind: 'lab', due_date: '2026-11-25' }] },
      { op: 'set_availability', slots: [{ weekday: 1, start: '18:00', end: '21:00' }] },
      { op: 'set_goal', minutes: 120 },
    ]).draft;

    expect(d.courses[0]!.topics.map((t) => t.title)).toEqual(['Normalisation', 'Transactions']);
    expect(d.courses[1]!.credits).toBe(3);
    expect(d.tasks[0]!.course).toBe('DBMS');
    expect(computeMissing(d)).toEqual([]);
    expect(nextQuestion([]).text).toContain('Create my planner');
  });

  it('ignores malformed or unknown ops without throwing', () => {
    const r = applyOps(emptyDraft(), [{ op: 'drop_database' }, { op: 'add_topics', course: 'Nope', topics: ['x'] }, 'junk', { op: 'set_goal', minutes: 5 }]);
    expect(r.applied).toBe(0);
    expect(r.ignored).toBe(4);
  });

  it('rejects availability slots shorter than 15 minutes and keeps draft limits', () => {
    expect(draftSchema.safeParse({ availability: [{ weekday: 1, start: '10:00', end: '10:05' }] }).success).toBe(false);
    expect(draftSchema.safeParse({ courses: Array.from({ length: 13 }, (_, i) => ({ name: `C${i}` })) }).success).toBe(false);
  });

  it('removes a course and unlinks its tasks', () => {
    let d = applyOps(emptyDraft(), [{ op: 'upsert_course', name: 'DBMS' }, { op: 'add_tasks', tasks: [{ title: 'Quiz', course: 'DBMS' }] }]).draft;
    d = applyOps(d, [{ op: 'remove_course', name: 'dbms' }]).draft;
    expect(d.courses).toHaveLength(0);
    expect(d.tasks[0]!.course).toBeNull();
  });

  it('strips questions from the model acknowledgement', () => {
    expect(stripQuestions('Got it, added DBMS. What about credits? Also noted.')).toBe('Got it, added DBMS. Also noted.');
    expect(stripQuestions('Anything else?')).toBe('');
  });

  it('converts local due dates to UTC, defaulting to end of day', () => {
    expect(resolveDue('2026-11-25', '09:30', 'Asia/Kolkata')).toBe('2026-11-25T04:00:00.000Z');
    expect(resolveDue('2026-11-25', null, 'Asia/Kolkata')).toBe('2026-11-25T18:29:00.000Z');
    expect(resolveDue(null, null, 'UTC')).toBeNull();
  });
});

describe('assistant links', () => {
  it('keeps only known in-app paths', () => {
    const out = sanitizeLinks([{ label: 'Planner', path: '/planner' }, { label: 'Evil', path: 'https://evil.example' }, { label: 'Setup', path: '/setup' }, { label: 'Admin', path: '/admin' }]);
    expect(out.map((l) => l.path)).toEqual(['/planner', '/setup']);
  });
});
