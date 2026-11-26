// @ts-check
import { STORE_NAMES } from './adapter.mjs';

/** Version of the stored data layout (FR-6). */
export const SCHEMA_VERSION = 1;

/** Key and indexes of each store (Section 5). */
const STORE_DEFS = {
  meta: { keyPath: 'key', autoIncrement: false, indexes: [] },
  courses: { keyPath: 'id', autoIncrement: false, indexes: ['examDate'] },
  topics: { keyPath: 'id', autoIncrement: false, indexes: ['courseId'] },
  slots: { keyPath: 'id', autoIncrement: false, indexes: ['weekday'] },
  ifThenPlans: { keyPath: 'id', autoIncrement: false, indexes: ['active'] },
  workItems: { keyPath: 'id', autoIncrement: false, indexes: ['courseId', 'topicId', 'sessionId', 'status'] },
  sessions: { keyPath: 'id', autoIncrement: false, indexes: ['date', 'status'] },
  events: { keyPath: 'seq', autoIncrement: true, indexes: ['type', 'at'] },
};

/** The store list read by both storage backends. */
export const SCHEMA = Object.freeze({
  version: SCHEMA_VERSION,
  stores: Object.freeze(STORE_NAMES.map((name) => Object.freeze({ name, ...STORE_DEFS[name] }))),
});

/**
 * Meta keys with a fixed default. installId, installedAt and lastRolloverDate
 * depend on the first boot, so openDatabase creates them.
 */
export const META_DEFAULTS = Object.freeze({
  schemaVersion: SCHEMA_VERSION,
  consentConfirmedAt: null,
  participantCode: null,
  onboardingDone: false,
  sessionMinutes: 25,
  maxSessionsPerDay: 2,
  theme: 'system',
  planCommittedAt: null,
  planChangedSinceExport: false,
  icsExportCount: 0,
  lastBackupAt: null,
  persistGranted: false,
  iosCardDismissed: false,
});
