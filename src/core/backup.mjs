// @ts-check
// Backup file format (spec Section 10). Pure: the export time and app version are passed in.

const STORES = ['meta', 'courses', 'topics', 'slots', 'ifThenPlans', 'workItems', 'sessions', 'events'];

/**
 * @typedef {Object} Backup
 * @property {'studora'} app
 * @property {number} schemaVersion
 * @property {string} appVersion
 * @property {string} exportedAt   UTC, 'YYYY-MM-DDTHH:MM:SSZ'
 * @property {Record<string, any[]>} data
 */

/**
 * @param {Record<string, any[]>} data   records by store name
 * @param {{ schemaVersion: number, appVersion: string, exportedAt: number|string|Date }} meta
 * @returns {Backup}
 */
export function toBackup(data, meta) {
  return {
    app: 'studora',
    schemaVersion: meta.schemaVersion,
    appVersion: meta.appVersion,
    exportedAt: new Date(meta.exportedAt).toISOString().replace(/\.\d{3}Z$/, 'Z'),
    data: Object.fromEntries(STORES.map((store) => [store, [...(data[store] ?? [])]])),
  };
}

/**
 * @param {number} count
 * @param {string} one
 * @param {string} many
 */
const counted = (count, one, many) => `${count} ${count === 1 ? one : many}`;

/**
 * Plain-language summary shown before a restore, such as '5 classes, 64 sessions, saved Jan 25'.
 * The saved date is the local date of the export; it is left out if the file has no readable time.
 * @param {Backup} backup
 * @returns {string}
 */
export function summarizeBackup(backup) {
  const parts = [
    counted(backup.data.courses.length, 'class', 'classes'),
    counted(backup.data.sessions.length, 'session', 'sessions'),
  ];
  const saved = new Date(backup.exportedAt);
  if (!Number.isNaN(saved.getTime())) {
    parts.push(`saved ${new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(saved)}`);
  }
  return parts.join(', ');
}
