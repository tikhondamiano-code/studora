// @ts-check
// Session use cases. Each runs in one storage transaction and logs its pilot event.
// Skipping never runs repair: skipped sessions do not count as missed.
import { timeLeftMs, pause, resume } from '../core/timer.mjs';
import { logEvent } from './eventLog.mjs';

/** @typedef {import('../types.mjs').Session} Session */

const MINUTE_MS = 60000;
const SKIP_REASONS = ['already_know', 'other_way'];
const TIMER_STORES = ['sessions', 'events'];
const CLOSE_STORES = ['sessions', 'workItems', 'topics', 'events'];

/** @param {string} code */
function failure(code) {
  return Object.assign(new Error(code), { code });
}

/**
 * @param {any} tx
 * @param {string} sessionId
 * @param {string[]} statuses  statuses the use case accepts
 * @returns {Promise<any>}
 */
async function loadSession(tx, sessionId, statuses) {
  const session = await tx.get('sessions', sessionId);
  if (!session) throw failure('session_not_found');
  if (!statuses.includes(session.status)) throw failure('session_not_open');
  return session;
}

/**
 * Marks the session's items done and, when a confidence is given, saves it on their topics.
 * @param {any} tx
 * @param {string} sessionId
 * @param {number} [confidence]
 */
async function completeItems(tx, sessionId, confidence) {
  const found = await tx.getAll('workItems', 'sessionId', sessionId);
  const items = found.filter((/** @type {any} */ item) => item.status !== 'dropped');
  for (const item of items) await tx.put('workItems', { ...item, status: 'done' });
  if (confidence === undefined) return;
  const topicIds = new Set(items.map((/** @type {any} */ item) => item.topicId).filter(Boolean));
  for (const topicId of topicIds) {
    const topic = await tx.get('topics', topicId);
    if (topic) await tx.put('topics', { ...topic, confidence });
  }
}

/**
 * Starts a scheduled session. Starting a session that is already running changes nothing.
 * @param {any} adapter
 * @param {string} sessionId
 * @param {number} now
 * @returns {Promise<Session>}
 */
export function startSession(adapter, sessionId, now) {
  return adapter.transaction(TIMER_STORES, 'readwrite', async (/** @type {any} */ tx) => {
    const session = await loadSession(tx, sessionId, ['scheduled', 'in_progress']);
    if (session.status === 'in_progress') return session;
    const next = { ...session, status: 'in_progress', startedAt: now, pausedMs: 0 };
    delete next.pausedAt;
    await tx.put('sessions', next);
    await logEvent(tx, 'session_started', { sessionId }, now);
    return next;
  });
}

/**
 * @param {any} adapter
 * @param {string} sessionId
 * @param {number} now
 * @returns {Promise<Session>}
 */
export function pauseSession(adapter, sessionId, now) {
  return adapter.transaction(TIMER_STORES, 'readwrite', async (/** @type {any} */ tx) => {
    const session = await loadSession(tx, sessionId, ['in_progress']);
    if (session.pausedAt != null) return session;
    const next = pause(session, now);
    await tx.put('sessions', next);
    await logEvent(tx, 'session_paused', { sessionId }, now);
    return next;
  });
}

/**
 * @param {any} adapter
 * @param {string} sessionId
 * @param {number} now
 * @returns {Promise<Session>}
 */
export function resumeSession(adapter, sessionId, now) {
  return adapter.transaction(TIMER_STORES, 'readwrite', async (/** @type {any} */ tx) => {
    const session = await loadSession(tx, sessionId, ['in_progress']);
    if (session.pausedAt == null) return session;
    const next = resume(session, now);
    await tx.put('sessions', next);
    await logEvent(tx, 'session_resumed', { sessionId }, now);
    return next;
  });
}

/**
 * Finishes a running session. actualMinutes is the timed study time (pauses excluded,
 * never more than the session length).
 * @param {any} adapter
 * @param {string} sessionId
 * @param {{ selfScore: number, confidenceAfter: number }} result
 * @param {number} now
 * @returns {Promise<Session>}
 */
export async function finishSession(adapter, sessionId, { selfScore, confidenceAfter }, now) {
  if (!Number.isInteger(selfScore) || selfScore < 0 || selfScore > 100) throw failure('invalid_self_score');
  if (!Number.isInteger(confidenceAfter) || confidenceAfter < 1 || confidenceAfter > 5) {
    throw failure('invalid_confidence');
  }
  return adapter.transaction(CLOSE_STORES, 'readwrite', async (/** @type {any} */ tx) => {
    const session = await loadSession(tx, sessionId, ['in_progress']);
    const studiedMs = session.minutes * MINUTE_MS - timeLeftMs(session, now);
    const actualMinutes = Math.max(0, Math.round(studiedMs / MINUTE_MS));
    const closed = session.pausedAt == null ? session : resume(session, now);
    const next = { ...closed, status: 'done', completedAt: now, actualMinutes, selfScore, confidenceAfter };
    await tx.put('sessions', next);
    await completeItems(tx, sessionId, confidenceAfter);
    await logEvent(tx, 'session_completed', {
      sessionId, actualMinutes, selfScore, confidence: confidenceAfter,
    }, now);
    return next;
  });
}

/**
 * Skips a scheduled or running session. Repair is not run.
 * @param {any} adapter
 * @param {string} sessionId
 * @param {'already_know'|'other_way'} reason
 * @param {number} now
 * @returns {Promise<Session>}
 */
export async function skipSession(adapter, sessionId, reason, now) {
  if (!SKIP_REASONS.includes(reason)) throw failure('invalid_skip_reason');
  return adapter.transaction(CLOSE_STORES, 'readwrite', async (/** @type {any} */ tx) => {
    const session = await loadSession(tx, sessionId, ['scheduled', 'in_progress']);
    const closed = session.pausedAt == null ? session : resume(session, now);
    const next = { ...closed, status: 'skipped', skipReason: reason };
    await tx.put('sessions', next);
    await completeItems(tx, sessionId, reason === 'already_know' ? 5 : undefined);
    await logEvent(tx, 'session_skipped', { sessionId, reason }, now);
    return next;
  });
}
