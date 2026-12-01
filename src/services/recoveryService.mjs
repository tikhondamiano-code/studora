// @ts-check
import { repairPlan } from '../core/repair.mjs';
import { checkRollover } from '../core/rollover.mjs';
import { OBSTACLE_KEYS } from '../core/copy.mjs';
import { buildPlan } from '../core/plan.mjs';
import { computeRisk } from '../core/risk.mjs';
import { addDays, todayLocal, minutesOfDay } from '../core/dates.mjs';
import { getMeta, setMeta } from '../data/repos.mjs';
import { logEvent } from './eventLog.mjs';
import { validateIfThen } from './setupService.mjs';

/** @typedef {import('../data/adapter.mjs').StorageAdapter} StorageAdapter */

/** @type {import('../data/adapter.mjs').StoreName[]} */
const STORES = ['meta', 'courses', 'topics', 'slots', 'workItems', 'sessions', 'events'];
const END_OF_DAY = 24 * 60;

/**
 * The catch-up days of the committed plan. They are not stored, so they are derived
 * by running the plan engine from the day the plan was committed.
 */
function catchUpDays({ committedAt, now, courses, topics, slots, settings }) {
  if (!courses.length) return [];
  const anchor = new Date(typeof committedAt === 'number' ? committedAt : now);
  return buildPlan({
    today: todayLocal(anchor),
    nowMinutes: minutesOfDay(anchor),
    courses,
    topics,
    slots,
    settings,
    locked: { sessions: [], items: [] },
  }).bufferDates;
}

/**
 * Repairs the plan around the missed sessions and writes the result. Runs inside the caller's
 * transaction, so it awaits only adapter calls.
 */
async function repairAndSave(tx, { sessions, missed, today, nowMinutes, now }) {
  const courses = await tx.getAll('courses');
  const topics = await tx.getAll('topics');
  const slots = await tx.getAll('slots');
  const items = await tx.getAll('workItems');
  const settings = {
    sessionMinutes: (await getMeta(tx, 'sessionMinutes')) ?? 25,
    maxSessionsPerDay: (await getMeta(tx, 'maxSessionsPerDay')) ?? 2,
  };
  const committedAt = await getMeta(tx, 'planCommittedAt');
  const bufferDates = catchUpDays({ committedAt, now, courses, topics, slots, settings });
  const missedSessionIds = missed.map((s) => s.id);
  const result = repairPlan({
    plan: { sessions, items, bufferDates, risk: computeRisk(items, courses) },
    missedSessionIds,
    today,
    nowMinutes,
    courses,
    topics,
    slots,
    settings,
  });

  const keptSessions = new Set(result.sessions.map((s) => s.id));
  for (const old of sessions) {
    // History (done, skipped, missed) is never deleted.
    if (old.status === 'scheduled' && !keptSessions.has(old.id)) await tx.delete('sessions', old.id);
  }
  await tx.bulkPut('sessions', result.sessions);

  const next = new Map(result.items.map((i) => [i.id, i]));
  for (const item of result.dropped ?? []) {
    if (!next.has(item.id)) next.set(item.id, { ...item, sessionId: null, status: 'dropped' });
  }
  for (const item of items) {
    if (!next.has(item.id) && item.status === 'planned') next.set(item.id, { ...item, sessionId: null, status: 'dropped' });
  }
  await tx.bulkPut('workItems', [...next.values()]);

  const { moves, riskChanges } = result.diff;
  if (moves.length) await setMeta(tx, 'planChangedSinceExport', true);
  // Kept so the Recovery screen can show the moves, also after a reload.
  await setMeta(tx, 'lastRecovery', { date: todayLocal(new Date(now)), missedSessionIds, moves, riskChanges, rebuilt: result.rebuilt });
  await logEvent(tx, 'plan_recovered', { moves: moves.length, rebuild: result.rebuilt, riskChanges: riskChanges.length }, now);
  return { missedSessionIds, moved: moves.length > 0, diff: result.diff, rebuilt: result.rebuilt };
}

const unchanged = () => ({ missedSessionIds: [], moved: false, diff: { moves: [], riskChanges: [] }, rebuilt: false });

/**
 * Day-rollover check followed by repair when anything was missed.
 * @param {StorageAdapter} adapter
 * @param {number} now
 */
export function runRollover(adapter, now) {
  return adapter.transaction(STORES, 'readwrite', async (tx) => {
    const at = new Date(now);
    const today = todayLocal(at);
    const sessions = await tx.getAll('sessions');
    const rolled = checkRollover({ sessions, today, lastRolloverDate: await getMeta(tx, 'lastRolloverDate') });
    await setMeta(tx, 'lastRolloverDate', rolled.lastRolloverDate);
    if (!rolled.changed.length) return unchanged();
    await tx.bulkPut('sessions', rolled.changed);
    for (const event of rolled.events) await logEvent(tx, event.type, event.data, now);
    const changed = new Map(rolled.changed.map((s) => [s.id, s]));
    return repairAndSave(tx, {
      sessions: sessions.map((s) => changed.get(s.id) ?? s),
      missed: rolled.changed,
      today,
      nowMinutes: minutesOfDay(at),
      now,
    });
  });
}

/**
 * "Can't today": marks the session missed at once and runs repair.
 * @param {StorageAdapter} adapter
 * @param {string} sessionId
 * @param {number} now
 */
export function cantToday(adapter, sessionId, now) {
  return adapter.transaction(STORES, 'readwrite', async (tx) => {
    const session = await tx.get('sessions', sessionId);
    if (!session) throw new Error('session_not_found');
    if (session.status !== 'scheduled' && session.status !== 'in_progress') throw new Error('session_not_open');
    const missed = { ...session, status: 'missed' };
    delete missed.pausedAt;
    await tx.put('sessions', missed);
    await logEvent(tx, 'session_missed', { sessionId, reason: 'manual' }, now);
    const today = todayLocal(new Date(now));
    // A session later than today keeps today open; otherwise nothing new is placed today.
    const sessions = (await tx.getAll('sessions'));
    return repairAndSave(tx, {
      sessions,
      missed: [missed],
      today: today < addDays(session.date, 1) ? today : addDays(session.date, 1),
      nowMinutes: END_OF_DAY,
      now,
    });
  });
}

function requireObstacle(key) {
  if (!OBSTACLE_KEYS.includes(key)) throw new Error('unknown_obstacle');
}

/**
 * @param {StorageAdapter} adapter
 * @param {string} obstacleKey
 * @param {number} now
 */
export function reportObstacle(adapter, obstacleKey, now) {
  return adapter.transaction(['events'], 'readwrite', async (tx) => {
    requireObstacle(obstacleKey);
    await logEvent(tx, 'obstacle_reported', { obstacle: obstacleKey }, now);
  });
}

/**
 * Saves the suggested (or edited) if-then plan as the active one.
 * @param {StorageAdapter} adapter
 * @param {{ obstacle: string, ifText: string, thenText: string }} suggestion
 * @param {number} now
 */
export function acceptSuggestedPlan(adapter, { obstacle, ifText, thenText }, now) {
  return adapter.transaction(['ifThenPlans', 'events'], 'readwrite', async (tx) => {
    requireObstacle(obstacle);
    const plans = await tx.getAll('ifThenPlans');
    const current = plans.find((p) => p.active);
    const plan = {
      id: current?.id ?? crypto.randomUUID(),
      wish: current?.wish ?? '',
      createdAt: current?.createdAt ?? now,
      obstacle,
      ifText: String(ifText ?? '').trim(),
      thenText: String(thenText ?? '').trim(),
      active: true,
    };
    if (!validateIfThen(plan).ok) throw new Error('invalid_if_then');
    await tx.put('ifThenPlans', plan);
    await logEvent(tx, 'ifthen_updated', { obstacle }, now);
  });
}

/**
 * The committed plan's catch-up days (ISO dates), for display. Read-only; [] before commit.
 * @param {StorageAdapter} adapter
 * @param {number} now
 * @returns {Promise<string[]>}
 */
export function getCatchUpDates(adapter, now) {
  return adapter.transaction(['meta', 'courses', 'topics', 'slots'], 'readonly', async (/** @type {any} */ tx) => {
    const committedAt = await getMeta(tx, 'planCommittedAt');
    if (typeof committedAt !== 'number') return [];
    const settings = {
      sessionMinutes: (await getMeta(tx, 'sessionMinutes')) ?? 25,
      maxSessionsPerDay: (await getMeta(tx, 'maxSessionsPerDay')) ?? 2,
    };
    return catchUpDays({
      committedAt, now,
      courses: await tx.getAll('courses'),
      topics: await tx.getAll('topics'),
      slots: await tx.getAll('slots'),
      settings,
    });
  });
}
