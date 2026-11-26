// @ts-check
/** @typedef {import('../types.mjs').ISODate} ISODate */
/** @typedef {import('../types.mjs').Minutes} Minutes */

const DAY_MS = 86400000;

/**
 * @param {ISODate} date
 * @returns {[number, number, number]} year, month (1-12), day
 */
function parts(date) {
  const [y, m, d] = date.split('-').map(Number);
  return [y, m, d];
}

/**
 * @param {ISODate} date
 * @returns {number} timestamp of 12:00 UTC on that date
 */
function utcNoon(date) {
  const [y, m, d] = parts(date);
  return Date.UTC(y, m - 1, d, 12);
}

/**
 * @param {number} value
 * @param {number} [width]
 * @returns {string}
 */
function pad(value, width = 2) {
  return String(value).padStart(width, '0');
}

/**
 * @param {ISODate} date
 * @param {number} n whole days, may be negative
 * @returns {ISODate}
 */
export function addDays(date, n) {
  const t = new Date(utcNoon(date) + n * DAY_MS);
  return `${pad(t.getUTCFullYear(), 4)}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

/**
 * @param {ISODate} a
 * @param {ISODate} b
 * @returns {number} whole days from a to b
 */
export function diffDays(a, b) {
  return Math.round((utcNoon(b) - utcNoon(a)) / DAY_MS);
}

/**
 * @param {ISODate} date
 * @returns {0|1|2|3|4|5|6} 0 = Sunday
 */
export function weekday(date) {
  return /** @type {0|1|2|3|4|5|6} */ (new Date(utcNoon(date)).getUTCDay());
}

/**
 * @param {Date} now
 * @returns {ISODate} local calendar date
 */
export function todayLocal(now) {
  return `${pad(now.getFullYear(), 4)}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/**
 * @param {Date} now
 * @returns {Minutes} local minutes after midnight
 */
export function minutesOfDay(now) {
  return now.getHours() * 60 + now.getMinutes();
}

/**
 * UTC stamp for a local date and time. The Date constructor resolves the two
 * daylight-saving edge cases deterministically: a skipped time uses the offset
 * in force before the change, and a repeated time means its first occurrence.
 *
 * @param {ISODate} date
 * @param {Minutes} minutes
 * @returns {string} 'YYYYMMDDTHHMMSSZ'
 */
export function toUtcStamp(date, minutes) {
  const [y, m, d] = parts(date);
  const t = new Date(y, m - 1, d, Math.floor(minutes / 60), minutes % 60);
  return `${pad(t.getUTCFullYear(), 4)}${pad(t.getUTCMonth() + 1)}${pad(t.getUTCDate())}`
    + `T${pad(t.getUTCHours())}${pad(t.getUTCMinutes())}${pad(t.getUTCSeconds())}Z`;
}
