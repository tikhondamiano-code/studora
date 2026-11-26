// @ts-check
// Session timer maths (FR-31, T-48, Section 8 "Session timer with Pause").
// Pure functions: no DOM, no storage, no clock reads. `now` is always passed in, in milliseconds.

/** @typedef {import('../types.mjs').Session} Session */

const MS_PER_MINUTE = 60000;

/**
 * Time left in a session, computed only from its stored fields and `now`,
 * so it gives the same value after backgrounding or a reload.
 * A session that has not started has its full length left.
 * @param {Session} session
 * @param {number} now
 * @returns {number} milliseconds, never below 0
 */
export function timeLeftMs(session, now) {
  const lengthMs = session.minutes * MS_PER_MINUTE;
  const { startedAt, pausedAt, pausedMs = 0 } = session;
  if (startedAt == null) return lengthMs;
  const currentPauseMs = pausedAt == null ? 0 : now - pausedAt;
  const elapsedMs = now - startedAt - pausedMs - currentPauseMs;
  return Math.max(0, lengthMs - elapsedMs);
}

/**
 * Pause a running session. Returns a copy; the input is not changed.
 * A session that has not started, or is already paused, is copied as it is.
 * @param {Session} session
 * @param {number} now
 * @returns {Session}
 */
export function pause(session, now) {
  if (session.startedAt == null || session.pausedAt != null) return { ...session };
  return { ...session, pausedAt: now };
}

/**
 * Resume a paused session, adding the finished pause to `pausedMs`.
 * Returns a copy without `pausedAt`; the input is not changed.
 * A session that is not paused is copied as it is.
 * @param {Session} session
 * @param {number} now
 * @returns {Session}
 */
export function resume(session, now) {
  const { pausedAt, ...rest } = session;
  if (pausedAt == null) return { ...session };
  return { ...rest, pausedMs: (session.pausedMs ?? 0) + (now - pausedAt) };
}
