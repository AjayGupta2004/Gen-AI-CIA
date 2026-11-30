import { describe, expect, it } from 'vitest';
import { applyOps, applySyllabus, computeMissing, draftSchema, emptyDraft, greeting, nextQuestion, resolveDue, stripQuestions } from '../server/lib/ai/setupLogic';
import { sanitizeLinks } from '../server/lib/ai/guide';
import { decodePdf } from '../server/lib/ai/syllabus';

describe('setup interview logic', () => {
  it('starts by asking how many subjects and their names', () => {
    expect(computeMissing(emptyDraft())).toMatchObject([{ key: 'courses', have: 0 }]);
    expect(greeting().text).toContain('How many subjects');
  });

  it('keeps asking for subjects until the stated count is reached', () => {
    let d = applyOps(emptyDraft(), [{ op: 'set_course_count', count: 3 }, { op: 'upsert_course', name: 'DBMS' }, { op: 'upsert_course', name: 'OS' }]).draft;
    expect(computeMissing(d)[0]).toMatchObject({ key: 'courses', have: 2, expected: 3 });
    expect(nextQuestion(computeMissing(d)).text).toContain('other 1');
    d = applyOps(d, [{ op: 'upsert_course', name: 'Networks' }]).draft;
    expect(computeMissing(d).some((m) => m.key === 'courses')).toBe(false);
  });

  it('walks through every phase in order: syllabus, exams, details, grading, tasks, time, sessions, goal', () => {
    let d = applyOps(emptyDraft(), [{ op: 'upsert_course', name: 'DBMS', credits: 4, target_pct: 80 }, { op: 'upsert_course', name: 'Operating Systems' }]).draft;
    expect(computeMissing(d).map((m) => m.key)).toEqual(['topics', 'exams', 'course_details', 'components', 'tasks', 'availability', 'sessions', 'goal']);
    expect(computeMissing(d).find((m) => m.key === 'course_details')!.courses).toEqual(['Operating Systems']);

    d = applyOps(d, [
      { op: 'upsert_course', name: 'operating systems', credits: 3, target_pct: 70 },
      { op: 'add_modules', course: 'DBMS', modules: [{ title: 'Module 1: Basics', hours: 4, topics: ['ER model', 'Keys'] }, { title: 'Module 2: SQL', topics: ['Joins'] }] },
      { op: 'mark_done', what: 'topics', course: '*' },
      { op: 'add_exams', exams: [{ course: 'dbms', exam_type: 'end_sem', date: '2026-12-12' }, { course: 'Operating Systems', exam_type: 'internal', date: '2026-11-25', covers: ['1', '2'] }] },
      { op: 'mark_done', what: 'exams', course: '*' },
      { op: 'add_components', course: 'DBMS', components: [{ name: 'CIA 1', weight_pct: 20, max_score: 50, kind: 'cia', score: 40 }] },
      { op: 'mark_done', what: 'components', course: 'Operating Systems' },
      { op: 'add_tasks', tasks: [{ title: 'DBMS lab record', course: 'dbms', kind: 'lab', due_date: '2026-11-25' }] },
      { op: 'set_availability', slots: [{ weekday: 1, start: '18:00', end: '21:00' }] },
      { op: 'set_session', minutes: 45 },
      { op: 'set_goal', minutes: 120 },
    ]).draft;

    const dbms = d.courses[0]!;
    expect(dbms.topics.map((t) => [t.title, t.module, t.est_minutes])).toEqual([['ER model', 'Module 1: Basics', 120], ['Keys', 'Module 1: Basics', 120], ['Joins', 'Module 2: SQL', null]]);
    expect(d.exams.map((e) => e.title)).toEqual(['End-sem exam', 'Internal exam']);
    expect(d.session_minutes).toBe(45);
    expect(d.break_minutes).toBe(10);
    expect(d.tasks[0]!.course).toBe('DBMS');
    expect(computeMissing(d)).toEqual([]);
    expect(nextQuestion([]).text).toContain('Create my planner');
  });

  it('ignores malformed or unknown ops without throwing', () => {
    const r = applyOps(emptyDraft(), [{ op: 'drop_database' }, { op: 'add_topics', course: 'Nope', topics: ['x'] }, 'junk', { op: 'set_goal', minutes: 5 }]);
    expect(r.applied).toBe(0);
    expect(r.ignored).toBe(4);
  });

  it('ignores exams for unknown subjects and duplicate exams', () => {
    let d = applyOps(emptyDraft(), [{ op: 'upsert_course', name: 'DBMS' }]).draft;
    d = applyOps(d, [{ op: 'add_exams', exams: [{ course: 'Chemistry', exam_type: 'end_sem', date: '2026-12-01' }, { course: 'DBMS', exam_type: 'end_sem', date: '2026-12-01' }, { course: 'DBMS', exam_type: 'end_sem', date: '2026-12-01' }] }]).draft;
    expect(d.exams).toHaveLength(1);
  });

  it('rejects availability slots shorter than 15 minutes and keeps draft limits', () => {
    expect(draftSchema.safeParse({ availability: [{ weekday: 1, start: '10:00', end: '10:05' }] }).success).toBe(false);
    expect(draftSchema.safeParse({ courses: Array.from({ length: 13 }, (_, i) => ({ name: `C${i}` })) }).success).toBe(false);
  });

  it('removes a course together with its exams and unlinks its tasks', () => {
    let d = applyOps(emptyDraft(), [{ op: 'upsert_course', name: 'DBMS' }, { op: 'add_tasks', tasks: [{ title: 'Quiz', course: 'DBMS' }] }, { op: 'add_exams', exams: [{ course: 'DBMS', exam_type: 'end_sem', date: '2026-12-01' }] }]).draft;
    d = applyOps(d, [{ op: 'remove_course', name: 'dbms' }]).draft;
    expect(d.courses).toHaveLength(0);
    expect(d.exams).toHaveLength(0);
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

describe('syllabus from a PDF', () => {
  const subjects = [
    { name: 'Database Management Systems', matched_name: 'DBMS', code: 'CS301', credits: 4, modules: [{ title: 'Module 1', hours: 6, topics: ['ER model', 'Keys', 'Normalisation'] }, { title: 'Module 2', topics: ['SQL'] }] },
    { name: 'Compilers', modules: [{ title: 'Unit 1', topics: ['Lexing'] }] },
  ];

  it('matches subjects by name, adds unknown ones, replaces topics and keeps earlier confidence', () => {
    let d = applyOps(emptyDraft(), [{ op: 'set_course_count', count: 1 }, { op: 'upsert_course', name: 'DBMS' }, { op: 'add_topics', course: 'DBMS', topics: ['Keys'] }]).draft;
    d.courses[0]!.topics[0]!.confidence = 5;
    const r = applySyllabus(d, subjects);
    expect(r.found).toEqual([{ course: 'DBMS', modules: 2, topics: 4, created: false }, { course: 'Compilers', modules: 1, topics: 1, created: true }]);
    const dbms = r.draft.courses[0]!;
    expect(dbms.code).toBe('CS301');
    expect(dbms.credits).toBe(4);
    expect(dbms.topics.map((t) => t.title)).toEqual(['ER model', 'Keys', 'Normalisation', 'SQL']);
    expect(dbms.topics[1]!.confidence).toBe(5);
    expect(dbms.topics[0]!.est_minutes).toBe(120); // 6 hours shared by 3 topics
    expect(r.draft.expected_courses).toBe(2);
    expect(computeMissing(r.draft).some((m) => m.key === 'topics')).toBe(false);
  });

  it('validates uploaded PDFs', () => {
    const ok = Buffer.from('%PDF-1.7\n' + 'x'.repeat(200)).toString('base64');
    expect(decodePdf(`data:application/pdf;base64,${ok}`).bytes).toBeGreaterThan(100);
    expect(() => decodePdf(Buffer.from('not a pdf, just text '.repeat(20)).toString('base64'))).toThrow(/not a PDF/);
    expect(() => decodePdf('@@@@')).toThrow();
    expect(() => decodePdf(Buffer.alloc(3_300_000, 1).toString('base64'))).toThrow(/larger than/);
  });
});

describe('assistant links', () => {
  it('keeps only known in-app paths', () => {
    const out = sanitizeLinks([{ label: 'Planner', path: '/planner' }, { label: 'Evil', path: 'https://evil.example' }, { label: 'Setup', path: '/setup' }, { label: 'Admin', path: '/admin' }]);
    expect(out.map((l) => l.path)).toEqual(['/planner', '/setup']);
  });
});
