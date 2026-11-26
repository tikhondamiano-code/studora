// @ts-check
import { buildPlan } from '../core/plan.mjs';
import { todayLocal, minutesOfDay } from '../core/dates.mjs';
import { getMeta, setMeta } from '../data/repos.mjs';
import { META_DEFAULTS } from '../data/schema.mjs';
import { logEvent } from './eventLog.mjs';
import { saveFinals, saveAvailability } from './setupService.mjs';
import { requestPersist } from '../platform/storage.mjs';

/** @typedef {import('../types.mjs').Session} Session */
/** @typedef {import('../types.mjs').WorkItem} WorkItem */

const PLAN_STORES = /** @type {any[]} */ (['meta', 'courses', 'topics', 'slots', 'sessions', 'workItems', 'events']);
/** Sessions whose record and items a rebuild must not touch. */
const LOCKED_WITH_ITEMS = ['done', 'skipped', 'in_progress'];

/** @param {number|Date} now */
function clock(now) {
  const date = new Date(now);
  return { at: date.getTime(), today: todayLocal(date), nowMinutes: minutesOfDay(date) };
}

/** @param {any} tx @param {'sessionMinutes'|'maxSessionsPerDay'} key */
async function setting(tx, key) {
  return (await getMeta(tx, key)) ?? META_DEFAULTS[key];
}

/** @param {any} tx */
async function readState(tx) {
  return {
    courses: await tx.getAll('courses'),
    topics: await tx.getAll('topics'),
    slots: await tx.getAll('slots'),
    sessions: await tx.getAll('sessions'),
    items: await tx.getAll('workItems'),
    settings: {
      sessionMinutes: await setting(tx, 'sessionMinutes'),
      maxSessionsPerDay: await setting(tx, 'maxSessionsPerDay'),
    },
  };
}

/**
 * History a rebuild keeps. Missed sessions stay as records (stats count them),
 * but their unfinished items are planned again.
 * @param {{sessions: Session[], items: WorkItem[]}} state
 */
function lockedWork(state) {
  const sessions = state.sessions.filter((s) => LOCKED_WITH_ITEMS.includes(s.status) || s.status === 'missed');
  const withItems = new Set(state.sessions.filter((s) => LOCKED_WITH_ITEMS.includes(s.status)).map((s) => s.id));
  const items = state.items.filter((i) => i.status === 'done' || (i.sessionId !== null && withItems.has(i.sessionId)));
  return { sessions, items };
}

/** @param {any} state @param {{today: string, nowMinutes: number}} time @param {boolean} lighter */
function build(state, time, lighter) {
  return buildPlan({
    today: time.today,
    nowMinutes: time.nowMinutes,
    courses: state.courses,
    topics: state.topics,
    slots: state.slots,
    settings: state.settings,
    locked: lockedWork(state),
    lighter,
  });
}

/**
 * Replace the stored sessions and items with a build, keeping locked records as they were.
 * @param {any} tx @param {any} state @param {any} result
 */
async function writePlan(tx, state, result) {
  const locked = lockedWork(state);
  const sessions = new Map();
  for (const s of [...result.sessions, ...locked.sessions]) sessions.set(s.id, s);
  const items = new Map();
  for (const i of result.items) items.set(i.id, i);
  for (const i of result.dropped) items.set(i.id, { ...i, sessionId: null, status: 'dropped' });
  for (const i of locked.items) items.set(i.id, i);
  await tx.clear('sessions');
  await tx.clear('workItems');
  await tx.bulkPut('sessions', [...sessions.values()]);
  await tx.bulkPut('workItems', [...items.values()]);
  return [...sessions.values()];
}

/** @param {any} value */
const finite = (value) => (Number.isFinite(value) ? value : 0);

/** @param {() => Promise<boolean>} persist */
async function askToPersist(persist) {
  try {
    return (await persist()) === true;
  } catch {
    return false;
  }
}

const browserPersist = () => requestPersist(globalThis.navigator);

/**
 * Build the plan without saving it. With `lighter`, also logs plan_lightened.
 * @param {any} adapter
 * @param {{now: number|Date, lighter?: boolean}} options
 */
export function previewPlan(adapter, { now, lighter = false }) {
  const time = clock(now);
  return adapter.transaction(PLAN_STORES, lighter ? 'readwrite' : 'readonly', async (/** @type {any} */ tx) => {
    const state = await readState(tx);
    const result = build(state, time, lighter);
    const preview = { ...result, courses: state.courses, topics: state.topics, today: time.today, lighter };
    if (!lighter) return preview;
    const before = finite(build(state, time, false).stats.avgMinutesPerDay);
    const after = finite(result.stats.avgMinutesPerDay);
    await logEvent(tx, 'plan_lightened', { minutesPerDayBefore: before, minutesPerDayAfter: after }, time.at);
    return { ...preview, minutesPerDayBefore: before };
  });
}

/**
 * Save the plan and complete onboarding, then ask for persistent storage once.
 * A repeat call after onboarding changes nothing.
 * @param {any} adapter
 * @param {{now: number|Date, lighter?: boolean, persist?: () => Promise<boolean>}} options
 */
export async function commitPlan(adapter, { now, lighter = false, persist = browserPersist }) {
  const time = clock(now);
  const result = await adapter.transaction(PLAN_STORES, 'readwrite', async (/** @type {any} */ tx) => {
    if ((await getMeta(tx, 'onboardingDone')) === true) return null;
    const state = await readState(tx);
    const plan = build(state, time, lighter);
    const sessions = await writePlan(tx, state, plan);
    const started = await tx.getAll('events', 'type', 'onboarding_started');
    const startedAt = started.length ? Math.min(...started.map((/** @type {any} */ e) => e.at)) : time.at;
    await setMeta(tx, 'onboardingDone', true);
    await setMeta(tx, 'planCommittedAt', time.at);
    await logEvent(tx, 'plan_committed', {
      courses: state.courses.length,
      topics: state.topics.length,
      sessions: sessions.length,
      avgMinutesPerDay: finite(plan.stats.avgMinutesPerDay),
    }, time.at);
    const durationSeconds = Math.max(0, Math.round((time.at - startedAt) / 1000));
    await logEvent(tx, 'onboarding_completed', { durationSeconds }, time.at);
    return plan;
  });
  if (result === null) return null;
  // Outside the transaction: a storage transaction cannot wait on the browser prompt.
  const granted = await askToPersist(persist);
  await adapter.transaction(['meta'], 'readwrite', (/** @type {any} */ tx) => setMeta(tx, 'persistGranted', granted));
  return result;
}

/** Let a setup save run inside the caller's transaction. @param {any} tx */
function joined(tx) {
  /** @type {any} */
  const inner = {};
  for (const method of ['get', 'getAll', 'put', 'bulkPut', 'delete', 'clear']) {
    inner[method] = (/** @type {any[]} */ ...args) => tx[method](...args);
  }
  inner.transaction = (/** @type {any} */ _stores, /** @type {any} */ _mode, /** @type {any} */ fn) => fn(inner);
  return inner;
}

/**
 * Save edits made after commit and rebuild with done and skipped work locked.
 * Each list in `changes` is the complete new list; omitted lists stay as they are.
 * @param {any} adapter
 * @param {{courses?: any[], topics?: any[], slots?: any[], maxSessionsPerDay?: number, sessionMinutes?: number, lighter?: boolean}} changes
 * @param {number|Date} now
 */
export function editAfterCommit(adapter, changes, now) {
  const time = clock(now);
  return adapter.transaction(PLAN_STORES, 'readwrite', async (/** @type {any} */ tx) => {
    if (!(await getMeta(tx, 'planCommittedAt'))) throw new Error('plan_not_committed');
    const { courses, topics, slots, maxSessionsPerDay, sessionMinutes } = changes;
    if (courses || topics) {
      const nextCourses = courses ?? (await tx.getAll('courses'));
      const ids = new Set(nextCourses.map((/** @type {any} */ c) => c.id));
      const nextTopics = (topics ?? (await tx.getAll('topics'))).filter((/** @type {any} */ t) => ids.has(t.courseId));
      await saveFinals(joined(tx), { courses: nextCourses, topics: nextTopics }, time.at);
    }
    if (slots || maxSessionsPerDay !== undefined || sessionMinutes !== undefined) {
      const nextSlots = slots ?? (await tx.getAll('slots'));
      await saveAvailability(joined(tx), { slots: nextSlots, maxSessionsPerDay, sessionMinutes }, time.at);
    }
    const state = await readState(tx);
    const result = build(state, time, changes.lighter === true);
    const sessions = await writePlan(tx, state, result);
    const placed = new Map(sessions.map((s) => [s.id, s]));
    const moved = state.sessions.filter((/** @type {Session} */ old) => {
      if (old.status !== 'scheduled') return false;
      const next = placed.get(old.id);
      return !next || next.date !== old.date || next.start !== old.start || next.courseId !== old.courseId;
    }).length;
    await setMeta(tx, 'planChangedSinceExport', true);
    await logEvent(tx, 'plan_edited', { sessionsMoved: moved }, time.at);
    return result;
  });
}

/**
 * On boot after onboarding, ask again only while persistence is not granted and the app is installed.
 * @param {any} adapter
 * @param {{persist?: () => Promise<boolean>, installed: boolean}} options
 * @returns {Promise<boolean>} the current persistGranted value
 */
export async function retryPersistOnBoot(adapter, { persist = browserPersist, installed }) {
  if ((await getMeta(adapter, 'persistGranted')) === true) return true;
  if (installed !== true || (await getMeta(adapter, 'onboardingDone')) !== true) return false;
  const granted = await askToPersist(persist);
  await adapter.transaction(['meta'], 'readwrite', (/** @type {any} */ tx) => setMeta(tx, 'persistGranted', granted));
  return granted;
}
