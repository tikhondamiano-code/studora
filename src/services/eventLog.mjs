// @ts-check
/** @typedef {import('../data/adapter.mjs').StorageAdapter} StorageAdapter */

/** Every event type in the pilot event log table. */
export const EVENT_TYPES = Object.freeze([
  'consent_confirmed',
  'app_opened',
  'onboarding_started',
  'onboarding_completed',
  'plan_committed',
  'plan_lightened',
  'plan_edited',
  'session_started',
  'session_completed',
  'session_paused',
  'session_resumed',
  'session_skipped',
  'session_missed',
  'plan_recovered',
  'obstacle_reported',
  'ifthen_updated',
  'ics_exported',
  'backup_saved',
  'backup_restored',
]);

/** IDs and enum keys only: no spaces, so names and typed text do not fit. */
const SAFE_STRING = /^[A-Za-z0-9_:-]{1,64}$/;

const APP_OPENED_GAP_MS = 30 * 60 * 1000;

/** @param {unknown} value */
function isSafeValue(value) {
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value === 'boolean') return true;
  return typeof value === 'string' && SAFE_STRING.test(value);
}

/** @param {unknown} data */
function isPlainObject(data) {
  if (typeof data !== 'object' || data === null) return false;
  const proto = Object.getPrototypeOf(data);
  return proto === Object.prototype || proto === null;
}

/**
 * Reject without echoing the refused input, which may be typed text.
 * @param {string} reason
 * @returns {Promise<never>}
 */
function refuse(reason) {
  return Promise.reject(new Error(`logEvent: ${reason}`));
}

/**
 * Append one event to the events store. Nothing is written if the event is refused.
 * @param {StorageAdapter} tx           adapter or open transaction that includes 'events'
 * @param {string} type                 one of EVENT_TYPES
 * @param {Object<string, number|boolean|string>|null|undefined} data  omit for events without data
 * @param {number} now                  event time in milliseconds
 * @returns {Promise<void>}
 */
export function logEvent(tx, type, data, now) {
  if (!EVENT_TYPES.includes(type)) return refuse('unknown event type');
  /** @type {{type: string, at: number, data?: Object<string, number|boolean|string>}} */
  const record = { type, at: now };
  if (data !== undefined && data !== null) {
    if (!isPlainObject(data)) return refuse('data must be a plain object');
    const entries = Object.entries(data);
    if (!entries.every(([key, value]) => SAFE_STRING.test(key) && isSafeValue(value))) {
      return refuse('data may hold only IDs, numbers, booleans and enum keys');
    }
    record.data = Object.fromEntries(entries);
  }
  return tx.put('events', record);
}

/**
 * Log app_opened unless the last one is less than 30 minutes from `now`.
 * Call it inside a readwrite transaction so the read and the write are atomic.
 * @param {StorageAdapter} tx
 * @param {number} now
 * @returns {Promise<boolean>} true if an event was logged
 */
export function logAppOpened(tx, now) {
  return tx.getAll('events', 'type', 'app_opened').then((opened) => {
    const last = opened[opened.length - 1];
    // Absolute gap: a clock set far back must not silence the log until it catches up.
    if (last && Math.abs(now - last.at) < APP_OPENED_GAP_MS) return false;
    return logEvent(tx, 'app_opened', undefined, now).then(() => true);
  });
}
