export interface TourStep {
  id: string;
  title: string;
  body: string;
  /** Route to show this step on. */
  path?: string;
  /** data-tour names to highlight; the first one that is visible wins (lets mobile fall back to the menu button). */
  target?: string[];
  prefer?: 'right' | 'below';
  next?: string;
}

export const TOUR_STEPS: TourStep[] = [
  {
    id: 'welcome', path: '/', title: 'Welcome to Study Planner',
    body: 'A one-minute tour of the screens you will use every day. New here? The AI can ask how many subjects you have, read your syllabus PDF, ask your exam dates, and build your whole study plan. You can skip at any time and replay this later from the sidebar.',
    next: 'Start the tour',
  },
  {
    id: 'nav', path: '/', target: ['nav', 'menu-button'], prefer: 'right', title: 'Everything lives here',
    body: 'Planner, courses, tasks, grades, analytics and the AI studio are one click away. Use AI Setup to let the AI ask the questions and build your planner, or add things yourself.',
  },
  {
    id: 'ask-ai', path: '/', target: ['ask-ai'], title: 'Ask AI from anywhere',
    body: 'This button is on every page (or press Ctrl or Cmd + K). Ask how something works, how you are doing, or any study question. The answer appears right under your question.',
  },
  {
    id: 'courses', path: '/courses', target: ['courses-add'], title: '1. Add your courses',
    body: 'Start here. Give each course its credits and a target percentage. Open a course later to add syllabus topics and grade weights, for example CIA 1 = 20%.',
  },
  {
    id: 'tasks', path: '/tasks', target: ['tasks-add'], title: '2. Add deadlines',
    body: 'Assignments, labs and exams with due dates. The planner schedules study time around them, and exams get extra preparation time.',
  },
  {
    id: 'availability', path: '/planner', target: ['planner-availability'], title: '3. Say when you can study',
    body: 'Add the weekly hours you are free. The planner only schedules inside these windows, every week until your exams, so every plan stays realistic.',
  },
  {
    id: 'generate', path: '/planner', target: ['planner-generate'], title: '4. Generate your plan',
    body: 'Choose your session length (30, 45, 60, 90 minutes or your own), then generate. Every subject is covered topic by topic, in syllabus order, before its exam. Tick sessions off as you finish them: your study time and topic progress update by themselves.',
  },
  {
    id: 'timer', path: '/planner', target: ['planner-timer'], prefer: 'right', title: '5. Focus and log your time',
    body: 'Run a 25, 50 or 90 minute block. Saved sessions feed your streak, your analytics and the AI coach.',
  },
  {
    id: 'grades', path: '/grades', target: ['grades-whatif'], title: '6. Know what each exam needs',
    body: 'Enter your marks per assessment to see the score you still need for your target. Use What if? to try future scores without saving anything.',
  },
  {
    id: 'ai', path: '/ai', target: ['ai-tabs'], title: '7. Ask the AI coach',
    body: 'The coach can see your courses, grades and deadlines. Save notes to get summaries and quizzes, and generate a weekly progress report.',
  },
  {
    id: 'api', path: '/settings', target: ['settings-api'], title: 'For developers',
    body: 'Create API keys and webhooks here so other apps can use your data. Interactive API documentation is linked in the sidebar.',
  },
  {
    id: 'done', path: '/', target: ['checklist'], title: 'You are all set',
    body: 'The setup checklist tracks your first steps and ticks itself off as you go. Replay this tour any time with "Take the tour" in the sidebar.',
    next: 'Finish',
  },
];
