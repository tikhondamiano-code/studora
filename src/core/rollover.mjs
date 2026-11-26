// @ts-check
// Day rollover and recovery classification (spec Section 7: FR-21, FR-24).
// Pure functions: no DOM, no storage, no clock reads; `today` is passed in.
import { diffDays } from './dates.mjs';

/** @typedef {import('../types.mjs').Session} Session */
/** @typedef {{ type: 'session_missed', data: { sessionId: string, reason: 'rollover' } }} MissedEvent */

/** A long absence is more than this many consecutive missed-only days. */
const MAX_SHORT_ABSENCE_DAYS = 3;

/**
 * Marks every session dated before `today` that is still scheduled or in progress as missed.
 * Input sessions are not mutated. A second run on the same day changes nothing.
 *
 * @param {{ sessions: Session[], today: string, lastRolloverDate?: string|null }} input
 * @returns {{ changed: Session[], events: MissedEvent[], lastRolloverDate: string }}
 */
export function checkRollover({ sessions, today, lastRolloverDate }) {
  /** @type {Session[]} */
  const changed = [];
  /** @type {MissedEvent[]} */
  const events = [];
  if (lastRolloverDate !== today) {
    for (const session of sessions) {
      const open = session.status === 'scheduled' || session.status === 'in_progress';
      // ISO dates sort correctly as strings.
      if (!open || session.date >= today) continue;
      changed.push({ ...session, status: 'missed' });
      events.push({ type: 'session_missed', data: { sessionId: session.id, reason: 'rollover' } });
    }
  }
  return { changed, events, lastRolloverDate: today };
}

/**
 * True when, since the last day with a done or skipped session, there are more than
 * three consecutive calendar days that each have a missed session.
 *
 * @param {Session[]} sessions
 * @param {string} today
 */
function isLongAbsence(sessions, today) {
  const missed = new Set();
  const active = new Set();
  for (const { date, status } of sessions) {
    if (date > today) continue;
    if (status === 'missed') missed.add(date);
    else if (status === 'done' || status === 'skipped') active.add(date);
  }
  // An absence that ended with later activity is over, so only later days count.
  const lastActive = [...active].sort().pop() ?? '';
  const days = [...missed].filter((date) => date > lastActive).sort();
  let run = 0;
  let previous = '';
  for (const date of days) {
    run = previous && diffDays(previous, date) === 1 ? run + 1 : 1;
    if (run > MAX_SHORT_ABSENCE_DAYS) return true;
    previous = date;
  }
  return false;
}

/**
 * Chooses the recovery screen state. A long absence takes priority over risk status.
 * Any course at risk after repair gives `moved_at_risk`, even if it was already at risk,
 * so the screen never claims "on track" when a course is not.
 *
 * @param {{
 *   sessions: Session[],
 *   riskBefore?: Object<string, string>,
 *   riskAfter: Object<string, string>,
 *   today: string
 * }} input
 * @returns {'moved_on_track'|'moved_at_risk'|'welcome_back'}
 */
export function classifyRecovery({ sessions, riskAfter, today }) {
  if (isLongAbsence(sessions, today)) return 'welcome_back';
  return Object.values(riskAfter).includes('at_risk') ? 'moved_at_risk' : 'moved_on_track';
}
