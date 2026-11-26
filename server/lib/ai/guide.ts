import { z } from 'zod';

/** Pages the assistant may link to. Anything else the model returns is dropped. */
export const LINKABLE = ['/', '/setup', '/planner', '/courses', '/tasks', '/grades', '/analytics', '/ai', '/settings'] as const;

export const askOutput = z.object({
  answer: z.string().min(1).max(2500),
  links: z.array(z.object({ label: z.string().min(1).max(40), path: z.string().max(60) })).max(3).default([]),
});

export function sanitizeLinks(links: Array<{ label: string; path: string }>) {
  const ok = new Set<string>(LINKABLE);
  return links.filter((l) => ok.has(l.path)).slice(0, 3);
}

export const APP_GUIDE = `Study Planner is a web app for university students. Pages:
- Dashboard (/): today's plan, focus minutes against the daily goal, streak, upcoming deadlines, course standing, risks, a getting-started checklist, a Gemini weekly report and a "Take the tour" button.
- AI Setup (/setup): the AI asks questions in plain language (courses, credits, targets, syllabus topics, grading weights and marks, deadlines, weekly availability, daily goal) and then creates everything, including a first study plan. Students can also set everything up manually.
- Planner (/planner): set weekly Availability, "Generate a plan" (Gemini or Rule-based), a day-by-day schedule where sessions can be ticked off, a focus timer (25, 50 or 90 minutes, saves sessions) and "Log session" for past study.
- Courses (/courses): add courses (credits, target percentage, colour). Open a course for Topics (status and confidence 1-5, plus "Suggest topics with AI") and Grades (assessment components with weights, marks, and the percentage still needed to hit the target).
- Tasks (/tasks): assignments, labs, quizzes and exams with due dates, priority and time estimates. Completing a task can trigger webhooks.
- Grades (/grades): standing per course, projected GPA on a 10-point scale, and a "What if?" simulator for future scores.
- Analytics (/analytics): study time per day and per course, result against target, syllabus mastery, streak.
- AI Studio (/ai): coach chat, notes with summaries/flashcards/quizzes, and a weekly report.
- Settings (/settings): profile and time zone, Google Calendar one-way sync, API keys, webhooks, delete account. API docs are at /docs.
Ask AI (the sparkle button on every page, or Ctrl/Cmd+K) answers any question and shows the answer under the question.
How plans work: the planner only schedules inside the student's weekly availability, puts urgent deadlines and exams first, gives more time to low-confidence topics, and never schedules work after a due date. If Gemini is unavailable or its schedule does not fit, a rule-based schedule is used.`;
