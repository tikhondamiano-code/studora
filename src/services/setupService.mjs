// @ts-check
import { addDays } from '../core/dates.mjs';
import { setMeta } from '../data/repos.mjs';
import { logEvent } from './eventLog.mjs';

/** @typedef {import('../types.mjs').Course} Course */
/** @typedef {import('../types.mjs').Topic} Topic */
/** @typedef {import('../types.mjs').Slot} Slot */
/** @typedef {import('../types.mjs').IfThenPlan} IfThenPlan */
/** @typedef {{ ok: boolean, errors: string[] }} Validation */

const MIN_SLOTS = 3;
const DAY_MINUTES = 24 * 60;

/** @param {string[]} errors @returns {Validation} */
const result = (errors) => ({ ok: errors.length === 0, errors });

/** @param {unknown} value */
function isDate(value) {
  if (typeof value !== 'string' || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value)) return false;
  try {
    return addDays(value, 0) === value;
  } catch {
    return false;
  }
}

/** @param {unknown} value */
const hasText = (value) => typeof value === 'string' && value.trim() !== '';

/**
 * Continue rule for step 1: at least one course with a topic, and every exam date after today.
 * @param {Course[]} courses
 * @param {Topic[]} topics
 * @param {string} today
 * @returns {Validation}
 */
export function validateFinals(courses, topics, today) {
  const list = courses || [];
  const errors = [];
  if (list.length === 0) errors.push('Add at least one class.');
  else if (!list.some((course) => (topics || []).some((topic) => topic.courseId === course.id))) {
    errors.push('Add at least one topic to a class.');
  }
  if (list.some((course) => !isDate(course.examDate) || course.examDate <= today)) {
    errors.push('Each class needs an exam date after today.');
  }
  return result(errors);
}

/**
 * Continue rule for step 2: at least three weekly slots, each with a real day and time range.
 * @param {Slot[]} slots
 * @returns {Validation}
 */
export function validateAvailability(slots) {
  const list = slots || [];
  const errors = [];
  if (list.length < MIN_SLOTS) errors.push('Add at least three times each week.');
  const valid = (/** @type {Slot} */ slot) =>
    Number.isInteger(slot.weekday) && slot.weekday >= 0 && slot.weekday <= 6
    && Number.isInteger(slot.start) && Number.isInteger(slot.end)
    && slot.start >= 0 && slot.start < slot.end && slot.end <= DAY_MINUTES;
  if (!list.every(valid)) errors.push('Each time needs a day, and must end after it starts.');
  return result(errors);
}

/**
 * Continue rule for step 3: non-empty if and then text.
 * @param {Partial<IfThenPlan>} ifThenPlan
 * @returns {Validation}
 */
export function validateIfThen(ifThenPlan) {
  const errors = [];
  if (!hasText(ifThenPlan?.ifText)) errors.push('Fill in the “if” part.');
  if (!hasText(ifThenPlan?.thenText)) errors.push('Fill in the “then” part.');
  return result(errors);
}

/**
 * Autosave step 1. The given lists replace the saved ones, so removed rows stay removed.
 * Partial input is saved as it is; validateFinals decides whether the student may continue.
 * @param {any} adapter
 * @param {{ courses: any[], topics: any[] }} finals
 * @param {number} now
 */
export function saveFinals(adapter, { courses, topics }, now) {
  return adapter.transaction(['courses', 'topics'], 'readwrite', async (/** @type {any} */ tx) => {
    const previous = new Map((await tx.getAll('courses')).map((/** @type {any} */ c) => [c.id, c]));
    const savedCourses = courses.map((course) => {
      const id = course.id || crypto.randomUUID();
      return {
        ...course,
        id,
        targetPercent: course.targetPercent ?? 90,
        createdAt: course.createdAt ?? previous.get(id)?.createdAt ?? now,
        updatedAt: now,
      };
    });
    const byId = new Map(savedCourses.map((course) => [course.id, course]));
    /** @type {Map<string, number>} */
    const counts = new Map();
    const savedTopics = topics.map((topic) => {
      const order = counts.get(topic.courseId) ?? 0;
      counts.set(topic.courseId, order + 1);
      return {
        ...topic,
        id: topic.id || crypto.randomUUID(),
        order: topic.order ?? order,
        confidence: topic.confidence ?? byId.get(topic.courseId)?.confidence,
      };
    });
    await tx.clear('courses');
    await tx.clear('topics');
    await tx.bulkPut('courses', savedCourses);
    await tx.bulkPut('topics', savedTopics);
  });
}

/**
 * Autosave step 2: the weekly slots and the session settings that were passed.
 * @param {any} adapter
 * @param {{ slots: any[], maxSessionsPerDay?: number, sessionMinutes?: number }} availability
 * @param {number} now
 */
export async function saveAvailability(adapter, { slots, maxSessionsPerDay, sessionMinutes }, now) {
  if (maxSessionsPerDay !== undefined && ![1, 2, 3].includes(maxSessionsPerDay)) {
    throw new Error('invalid_max_sessions');
  }
  if (sessionMinutes !== undefined && !(Number.isInteger(sessionMinutes) && sessionMinutes > 0)) {
    throw new Error('invalid_session_minutes');
  }
  const records = slots.map((slot) => ({ ...slot, id: slot.id || crypto.randomUUID() }));
  await adapter.transaction(['slots', 'meta'], 'readwrite', async (/** @type {any} */ tx) => {
    await tx.clear('slots');
    await tx.bulkPut('slots', records);
    if (maxSessionsPerDay !== undefined) await setMeta(tx, 'maxSessionsPerDay', maxSessionsPerDay);
    if (sessionMinutes !== undefined) await setMeta(tx, 'sessionMinutes', sessionMinutes);
  });
}

/**
 * Autosave step 3. Keeps one active plan: repeated saves update it.
 * @param {any} adapter
 * @param {Partial<IfThenPlan>} ifThenPlan
 * @param {number} now
 */
export function saveIfThen(adapter, ifThenPlan, now) {
  return adapter.transaction(['ifThenPlans'], 'readwrite', async (/** @type {any} */ tx) => {
    const saved = await tx.getAll('ifThenPlans');
    const current = ifThenPlan.id
      ? saved.find((/** @type {any} */ p) => p.id === ifThenPlan.id)
      : saved.find((/** @type {any} */ p) => p.active);
    const record = {
      wish: '',
      obstacle: 'other',
      ifText: '',
      thenText: '',
      ...current,
      ...ifThenPlan,
      id: ifThenPlan.id || current?.id || crypto.randomUUID(),
      active: true,
      createdAt: ifThenPlan.createdAt ?? current?.createdAt ?? now,
    };
    for (const other of saved) {
      if (other.active && other.id !== record.id) await tx.put('ifThenPlans', { ...other, active: false });
    }
    await tx.put('ifThenPlans', record);
  });
}

/**
 * The Welcome button: logs onboarding_started.
 * @param {any} adapter
 * @param {number} now
 */
export function startOnboarding(adapter, now) {
  return adapter.transaction(['events'], 'readwrite', async (/** @type {any} */ tx) => {
    await logEvent(tx, 'onboarding_started', undefined, now);
  });
}
