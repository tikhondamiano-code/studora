// @ts-check
// All user-facing recovery wording (spec Section 7: FR-26, FR-27).
// Pure data: no DOM, storage or clock. Keep the tone supportive and guilt-free.
// Text in {braces} is a placeholder that the screen fills in.

/** @typedef {'tired'|'practice_late'|'phone'|'forgot'|'no_start'} ObstacleKey */

/** The five answers to "What got in the way?", in display order. */
export const OBSTACLE_KEYS = Object.freeze(/** @type {ObstacleKey[]} */ ([
  'tired',
  'practice_late',
  'phone',
  'forgot',
  'no_start',
]));

/**
 * Suggested if-then plan for each obstacle. The student can accept or edit it.
 * @type {Readonly<Record<ObstacleKey, Readonly<{ ifText: string, thenText: string }>>>}
 */
export const OBSTACLES = Object.freeze({
  tired: Object.freeze({
    ifText: 'If I feel too tired to study',
    thenText: 'then I will do just 10 minutes and decide after that whether to keep going',
  }),
  practice_late: Object.freeze({
    ifText: 'If practice or another activity runs late',
    thenText: 'then I will do one short session after I eat, or move it to my next free time',
  }),
  phone: Object.freeze({
    ifText: 'If I pick up my phone when it is time to study',
    thenText: 'then I will put it in another room and start the timer',
  }),
  forgot: Object.freeze({
    ifText: 'If it is nearly time for a study session',
    thenText: 'then I will check my calendar reminder and set out my materials',
  }),
  no_start: Object.freeze({
    ifText: 'If I am not sure how to start',
    thenText: 'then I will open my notes and write down one question to answer first',
  }),
});

/** Every string shown on the recovery screen. */
export const RECOVERY_COPY = Object.freeze({
  // All sessions moved and every course is still on track.
  movedOnTrack: Object.freeze({
    title: "Yesterday didn't happen. That's normal.",
    status: 'Still on track',
  }),
  // Sessions moved, and at least one course is now at risk.
  movedAtRisk: Object.freeze({
    title: 'Your plan has been updated',
    headsUp: 'Heads-up: {course} is now at risk. A small change can give it more room.',
    optionsHeading: 'Choose what works for you',
    addSlotOption: 'Add a study slot',
    raiseCapOption: 'Raise your daily cap',
  }),
  // Long absence.
  welcomeBack: Object.freeze({
    title: 'Welcome back. It is good to see you.',
    body: 'Here is a fresh plan that starts today. One session is a great place to begin.',
  }),
  // The list of moved items.
  movesHeading: 'What moved',
  moveLine: '{item}: {oldDate} to {newDate}',
  // Optional obstacle question and the suggested if-then plan.
  obstacleQuestion: 'What got in the way?',
  obstacleOptional: 'Optional. Pick one to get a plan idea.',
  obstacleLabels: Object.freeze({
    tired: 'I was tired',
    practice_late: 'Practice ran late',
    phone: 'My phone pulled me away',
    forgot: 'It slipped my mind',
    no_start: 'I was not sure how to start',
  }),
  suggestionHeading: 'An if-then plan to try',
  ifLabel: 'If',
  thenLabel: 'Then',
  acceptPlan: 'Use this plan',
  editPlan: 'Edit',
  savePlan: 'Save plan',
  planSaved: 'Your if-then plan is saved.',
  continueButton: 'Go to Today',
});
