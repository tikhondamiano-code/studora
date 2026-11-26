// @ts-check
// Pilot stats and CSV export (spec Section 11: FR-48, FR-49). Pure: no DOM, storage or clock reads.
import { addDays, diffDays, todayLocal } from './dates.mjs';

/** @typedef {import('../types.mjs').Course} Course */
/** @typedef {import('../types.mjs').Session} Session */
/** @typedef {import('../types.mjs').StudoraEvent} StudoraEvent */
/**
 * @typedef {Object} Stats
 * @property {number|null} setupSeconds                 null until onboarding is completed
 * @property {{completed: number, missed: number, ratio: number|null}} sessionsDone
 * @property {{misses: number, back: number, ratio: number|null}} backWithin48h
 * @property {number|null} startedDaysBeforeFirstFinal  null without a commit or an exam
 * @property {number} activeDays
 * @property {{total: number, byReason: Object<string, number>}} skips
 */

const BACK_WINDOW_MS = 48 * 60 * 60 * 1000;
const CSV_HEADER = ['participant', 'seq', 'at', 'type', 'data'];

/** @param {number} part @param {number} whole */
const ratio = (part, whole) => (whole === 0 ? null : part / whole);

/** @param {number} at */
const localDate = (at) => todayLocal(new Date(at));

/**
 * The earliest event of one type, or undefined.
 * @param {StudoraEvent[]} events
 * @param {string} type
 */
function firstOfType(events, type) {
  return events.filter((e) => e.type === type).sort((a, b) => a.at - b.at)[0];
}

/**
 * Every stat in the Section 11 table. Ratios are fractions from 0 to 1, or null when nothing counts.
 * The setup duration is read from `data.durationSeconds` of `onboarding_completed`.
 * @param {{events: StudoraEvent[], sessions: Session[], courses: Course[], today: string}} input
 * @returns {Stats}
 */
export function computeStats({ events, sessions, courses, today }) {
  const setup = firstOfType(events, 'onboarding_completed')?.data?.durationSeconds;

  // Only 'done' and 'missed' count, so skipped sessions are on neither side.
  const yesterday = addDays(today, -1);
  const past = sessions.filter((s) => s.date <= yesterday);
  const completed = past.filter((s) => s.status === 'done').length;
  const missed = past.filter((s) => s.status === 'missed').length;

  const completions = events.filter((e) => e.type === 'session_completed');
  const misses = events.filter((e) => e.type === 'session_missed');
  const back = misses.filter((miss) =>
    completions.some((done) => done.at >= miss.at && done.at - miss.at <= BACK_WINDOW_MS)
  ).length;

  const commit = firstOfType(events, 'plan_committed');
  const firstExam = courses.map((c) => c.examDate).sort()[0];

  const activeDates = new Set(
    sessions
      .filter((s) => s.status === 'done')
      .map((s) => (s.completedAt === undefined ? s.date : localDate(s.completedAt)))
  );

  /** @type {Object<string, number>} */
  const byReason = { already_know: 0, other_way: 0 };
  const skipped = events.filter((e) => e.type === 'session_skipped');
  for (const event of skipped) {
    const reason = String(event.data?.reason ?? 'unknown');
    byReason[reason] = (byReason[reason] ?? 0) + 1;
  }

  return {
    setupSeconds: typeof setup === 'number' ? setup : null,
    sessionsDone: { completed, missed, ratio: ratio(completed, completed + missed) },
    backWithin48h: { misses: misses.length, back, ratio: ratio(back, misses.length) },
    startedDaysBeforeFirstFinal: commit && firstExam ? diffDays(localDate(commit.at), firstExam) : null,
    activeDays: activeDates.size,
    skips: { total: skipped.length, byReason },
  };
}

/**
 * One RFC 4180 field: quoted when it holds a comma, quote, CR or LF; quotes are doubled.
 * @param {string|number} value
 */
function csvField(value) {
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * The stats export: header, one row per event in the given order, then the `summary` row
 * (empty seq and at). Lines end in CRLF.
 * @param {{participant: string, events: StudoraEvent[], stats: Stats}} input
 * @returns {string}
 */
export function statsCsv({ participant, events, stats }) {
  const rows = [
    CSV_HEADER,
    ...events.map((e) => [
      participant,
      e.seq ?? '',
      new Date(e.at).toISOString(),
      e.type,
      JSON.stringify(e.data ?? {}),
    ]),
    [participant, '', '', 'summary', JSON.stringify(stats)],
  ];
  return rows.map((row) => row.map(csvField).join(',') + '\r\n').join('');
}
