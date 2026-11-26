// @ts-check
// Risk status per course (spec Section 6, step 12).

/** @typedef {import('../types.mjs').Course} Course */
/** @typedef {import('../types.mjs').WorkItem} WorkItem */

const ESSENTIAL = new Set(['learn', 'review1', 'review2', 'final']);

/**
 * A course is at risk when any learn, review 1, review 2 or final item is dropped,
 * or is still planned without a session.
 * @param {WorkItem[]} items  planned and dropped items together
 * @param {Course[]} courses
 * @returns {Object<string, 'on_track'|'at_risk'>}
 */
export function computeRisk(items, courses) {
  /** @type {Object<string, 'on_track'|'at_risk'>} */
  const risk = {};
  for (const c of courses) risk[c.id] = 'on_track';
  for (const it of items) {
    if (!ESSENTIAL.has(it.kind) || !(it.courseId in risk)) continue;
    if (it.status === 'dropped' || (it.status === 'planned' && it.sessionId === null)) risk[it.courseId] = 'at_risk';
  }
  return risk;
}
