// @ts-check
// Default plan engine configuration (spec Section 6).

/**
 * @typedef {Object} EngineConfig
 * @property {number} learnMinutes
 * @property {readonly number[]} reviewMinutes    review 1, 2, 3
 * @property {number} finalMinutes
 * @property {number} finalWindowDays              final is placed in this many days before the exam
 * @property {readonly number[]} reviewOffsets    days after learn for review 1, 2, 3
 * @property {number} skipLearnConfidence          topics at or above this start at review 1
 * @property {number} learnDeadlineDays            last day for new learning is exam minus this
 * @property {number} bufferBlockDays              one catch-up day per block of this length
 * @property {number} sessionMinutes
 * @property {number} maxSessionsPerDay
 */

/** @type {Readonly<EngineConfig>} */
export const DEFAULT_CONFIG = Object.freeze({
  learnMinutes: 20,
  reviewMinutes: Object.freeze([15, 10, 5]),
  finalMinutes: 20,
  finalWindowDays: 3,
  reviewOffsets: Object.freeze([1, 3, 7]),
  skipLearnConfidence: 4,
  learnDeadlineDays: 2,
  bufferBlockDays: 6,
  sessionMinutes: 25,
  maxSessionsPerDay: 2,
});
