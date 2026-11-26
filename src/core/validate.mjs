// @ts-check
// Backup validator (spec Section 10). Pure: no DOM, storage or clock reads.

/** @typedef {(value: any) => boolean} Check */
/**
 * @typedef {{ ok: true } | { ok: false, error: 'bad_json'|'not_studora'|'schema_too_new'|'invalid_record', store?: string, index?: number|null }} Validation
 */

// Newest backup schema this validator understands. Core cannot import from data,
// so the tests check that it matches the data layer's schema version.
const NEWEST_SCHEMA = 1;

/** @type {Check} */
const text = (v) => typeof v === 'string';
/** @type {Check} */
const num = (v) => Number.isFinite(v);
/** @type {Check} */
const bool = (v) => typeof v === 'boolean';
/** @type {Check} */
const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
/** @type {(...allowed: any[]) => Check} */
const oneOf = (...allowed) => (v) => allowed.includes(v);
/** @type {(check: Check) => Check} */
const orNull = (check) => (v) => v === null || check(v);
/** @type {Check} */
const isoDate = (v) => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const stamp = Date.parse(`${v}T12:00:00Z`);
  return Number.isFinite(stamp) && new Date(stamp).toISOString().startsWith(v);
};
const confidence = oneOf(1, 2, 3, 4, 5);
/** @type {Check} */
const eventData = (v) => object(v) && Object.values(v).every((x) => text(x) || num(x) || bool(x));

/** @type {Record<string, Check>} */
const META_VALUES = {
  schemaVersion: num,
  installId: text,
  installedAt: num,
  consentConfirmedAt: orNull(num),
  participantCode: orNull(text),
  onboardingDone: bool,
  sessionMinutes: num,
  maxSessionsPerDay: oneOf(1, 2, 3),
  theme: oneOf('light', 'dark', 'system'),
  planCommittedAt: orNull(num),
  planChangedSinceExport: bool,
  icsExportCount: num,
  lastRolloverDate: isoDate,
  lastBackupAt: orNull(num),
  persistGranted: bool,
  iosCardDismissed: bool,
};

/** @type {Record<string, { required: Record<string, Check>, optional?: Record<string, Check> }>} */
const RECORDS = {
  meta: { required: { key: text } },
  courses: {
    required: {
      id: text, name: text, color: oneOf('orange', 'blue', 'teal', 'grey'), examDate: isoDate,
      confidence, targetPercent: num, createdAt: num, updatedAt: num,
    },
  },
  topics: { required: { id: text, courseId: text, name: text, order: num }, optional: { confidence } },
  slots: { required: { id: text, weekday: oneOf(0, 1, 2, 3, 4, 5, 6), start: num, end: num } },
  ifThenPlans: {
    required: { id: text, wish: text, obstacle: text, ifText: text, thenText: text, active: bool, createdAt: num },
  },
  workItems: {
    required: {
      id: text, courseId: text, topicId: orNull(text),
      kind: oneOf('learn', 'review1', 'review2', 'review3', 'final'), minutes: num,
      earliest: isoDate, deadline: isoDate, sessionId: orNull(text),
      status: oneOf('planned', 'done', 'dropped'),
    },
  },
  sessions: {
    required: {
      id: text, date: isoDate, slotId: text, start: num, minutes: num, courseId: text,
      status: oneOf('scheduled', 'in_progress', 'done', 'missed', 'skipped'),
      originalDate: isoDate, movedCount: num,
    },
    optional: {
      startedAt: num, pausedAt: num, pausedMs: num, completedAt: num, actualMinutes: num,
      selfScore: num, confidenceAfter: confidence, skipReason: oneOf('already_know', 'other_way'),
    },
  },
  events: { required: { type: text, at: num }, optional: { seq: num, data: eventData } },
};

/**
 * @param {string} store
 * @param {any} record
 */
function validRecord(store, record) {
  if (!object(record)) return false;
  const { required, optional = {} } = RECORDS[store];
  if (!Object.entries(required).every(([field, check]) => check(record[field]))) return false;
  // An optional field may be absent or null; when present it must have the right type.
  if (!Object.entries(optional).every(([field, check]) => record[field] === undefined || record[field] === null || check(record[field]))) return false;
  if (store !== 'meta') return true;
  if (record.value === undefined) return false;
  return !Object.hasOwn(META_VALUES, record.key) || META_VALUES[record.key](record.value);
}

/**
 * Checks the text of a backup file. A missing or non-array store reports index null.
 * @param {string} json
 * @returns {Validation}
 */
export function validateBackup(json) {
  if (typeof json !== 'string') return { ok: false, error: 'bad_json' };
  let backup;
  try {
    backup = JSON.parse(json);
  } catch {
    return { ok: false, error: 'bad_json' };
  }
  if (!object(backup) || backup.app !== 'studora') return { ok: false, error: 'not_studora' };
  const version = backup.schemaVersion;
  if (!Number.isInteger(version) || version < 0) return { ok: false, error: 'not_studora' };
  if (version > NEWEST_SCHEMA) return { ok: false, error: 'schema_too_new' };
  const data = object(backup.data) ? backup.data : {};
  for (const store of Object.keys(RECORDS)) {
    if (!Array.isArray(data[store])) return { ok: false, error: 'invalid_record', store, index: null };
  }
  for (const store of Object.keys(RECORDS)) {
    const index = data[store].findIndex((/** @type {any} */ record) => !validRecord(store, record));
    if (index !== -1) return { ok: false, error: 'invalid_record', store, index };
  }
  return { ok: true };
}
