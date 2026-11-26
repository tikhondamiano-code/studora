// Module backupService. Covers FR-44 (backup round trip), FR-45 (restore validation), T-65, T-66,
// §10 (backup and restore) and §13 (Node tests, memory backend, injected time).
process.env.TZ = 'America/New_York';

import { assert } from './_assert.mjs';
import { freshDb, readAll } from './_db.mjs';
import { SCHEMA, SCHEMA_VERSION } from '../src/data/schema.mjs';
import { saveBackup, restoreBackup } from '../src/services/backupService.mjs';
import { toBackup, summarizeBackup } from '../src/core/backup.mjs';
import { validateBackup } from '../src/core/validate.mjs';

const names = SCHEMA.stores.map((s) => s.name);
const rows = async (db, store) => {
  const found = await readAll(db, store);
  return Array.isArray(found) ? found : found[store];
};
const stable = (value) => JSON.stringify(value, (key, v) => (v && typeof v === 'object' && !Array.isArray(v)
  ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
  : v));
const contents = async (db) => {
  const out = {};
  for (const name of names) out[name] = (await rows(db, name)).map(stable).sort();
  return out;
};
const metaValue = async (db, key) => (await rows(db, 'meta')).find((r) => r.key === key)?.value;

const now = Date.UTC(2027, 0, 25, 22, 15, 0);
const source = await freshDb();
await source.put('courses', { id: 'c1', name: 'Biology', color: 'teal', examDate: '2027-02-10', confidence: 2, targetPercent: 90, createdAt: 1, updatedAt: 2 });
await source.put('topics', { id: 't1', courseId: 'c1', name: 'Cells', order: 0, confidence: 3 });
await source.put('slots', { id: 's1', weekday: 1, start: 960, end: 1020 });
await source.put('ifThenPlans', { id: 'p1', wish: '90', obstacle: 'phone', ifText: 'I get home', thenText: 'I study', active: true, createdAt: 3 });
await source.put('workItems', { id: 'c1:final', courseId: 'c1', topicId: null, kind: 'final', minutes: 20, earliest: '2027-02-07', deadline: '2027-02-09', sessionId: null, status: 'planned' });
await source.put('sessions', { id: '2027-01-26:s1:0', date: '2027-01-26', slotId: 's1', start: 960, minutes: 25, courseId: 'c1', status: 'scheduled', originalDate: '2027-01-26', movedCount: 0 });
await source.put('events', { type: 'consent_confirmed', at: 10 });
await source.put('events', { type: 'session_started', at: 20, data: { sessionId: '2027-01-26:s1:0' } });

// §10: save
const delivered = [];
await saveBackup(source, { now, deliver: async (file) => { delivered.push(file); }, appVersion: '9.8.7' });
assert(delivered.length === 1 && delivered[0].fileName === 'studora-backup-2027-01-25.json', '§10: one file with the dated name is delivered');
const text = delivered[0].text;
const backup = JSON.parse(text);
assert(backup.app === 'studora' && backup.schemaVersion === SCHEMA_VERSION && backup.appVersion === '9.8.7', '§10: the header fields are written');
assert(backup.exportedAt === '2027-01-25T22:15:00Z', '§10: exportedAt is the passed time in UTC');
assert(stable(Object.keys(backup.data).sort()) === stable([...names].sort()), '§10: all eight stores are in the file');
assert((await metaValue(source, 'lastBackupAt')) === now, '§10: lastBackupAt is updated');
assert((await rows(source, 'events')).filter((e) => e.type === 'backup_saved' && e.at === now).length === 1, '§10: backup_saved is logged');
assert(validateBackup(text).ok === true, 'FR-45: a saved backup is valid');

// §10: a failed delivery records no backup
const beforeFailure = await contents(source);
let message = '';
try {
  await saveBackup(source, { now: now + 1000, deliver: async () => { throw new Error('cancelled'); } });
} catch (error) {
  message = error.message;
}
assert(message === 'cancelled', '§10: a delivery error reaches the caller');
assert(stable(await contents(source)) === stable(beforeFailure), '§10: a failed delivery leaves lastBackupAt and the log unchanged');

// T-65: round trip into another database, replacing whatever it held
const target = await freshDb();
await target.put('courses', { id: 'stale', name: 'Old', color: 'blue', examDate: '2027-03-01', confidence: 1, targetPercent: 90, createdAt: 0, updatedAt: 0 });
let asked = '';
const restored = await restoreBackup(target, text, { confirm: async (summary) => { asked = summary; return true; }, now: now + 5000 });
assert(restored.ok === true, 'T-65: the restore succeeds');
assert(asked === '1 class, 1 session, saved Jan 25', `§10: the summary is shown for confirmation, got ${asked}`);
const expected = await contents(source);
const actual = await contents(target);
const logged = (await rows(target, 'events')).filter((e) => e.type === 'backup_restored');
assert(logged.length === 1 && logged[0].at === now + 5000, '§10: backup_restored is logged');
actual.events = actual.events.filter((e) => JSON.parse(e).type !== 'backup_restored');
for (const name of names) {
  assert(stable(actual[name]) === stable(expected[name]), `T-65: ${name} is deep-equal after the round trip`);
}

// T-66: every rejection leaves existing data unchanged
const changed = (edit) => {
  const copy = JSON.parse(text);
  edit(copy);
  return JSON.stringify(copy);
};
const cases = [
  ['bad_json', '{ not json'],
  ['not_studora', changed((b) => { b.app = 'other'; })],
  ['not_studora', 'null'],
  ['schema_too_new', changed((b) => { b.schemaVersion = SCHEMA_VERSION + 1; })],
  ['invalid_record', changed((b) => { delete b.data.courses[0].examDate; }), 'courses', 0],
  ['invalid_record', changed((b) => { b.data.sessions.push({ ...b.data.sessions[0], minutes: '25' }); }), 'sessions', 1],
  ['invalid_record', changed((b) => { delete b.data.slots; }), 'slots', null],
  ['invalid_record', changed((b) => { b.data.topics = {}; }), 'topics', null],
];
for (const name of names) {
  cases.push(['invalid_record', changed((b) => { b.data[name] = [{}]; }), name, 0]);
}
const untouched = await contents(target);
let confirms = 0;
const yes = () => { confirms += 1; return true; };
for (const [error, input, store, index] of cases) {
  const checked = validateBackup(input);
  assert(checked.ok === false && checked.error === error, `FR-45: validateBackup reports ${error}`);
  const result = await restoreBackup(target, input, { confirm: yes, now: now + 6000 });
  assert(result.ok === false && result.error === error, `T-66: restore rejects with ${error}`);
  if (store) assert(result.store === store && result.index === index, `T-66: reports ${store} index ${index}`);
  assert(stable(await contents(target)) === stable(untouched), `T-66: data is unchanged after ${error}`);
}
assert(confirms === 0, '§10: an invalid file is never offered for confirmation');

// §10: declining changes nothing
const declined = await restoreBackup(target, text, { confirm: () => false, now: now + 7000 });
assert(declined.ok === false && stable(await contents(target)) === stable(untouched), '§10: a declined restore writes nothing');

// FR-45: a failure part way through the write rolls everything back
const failing = {
  transaction: (stores, mode, fn) => target.transaction(stores, mode, (tx) => fn({
    get: (...a) => tx.get(...a),
    getAll: (...a) => tx.getAll(...a),
    put: (...a) => tx.put(...a),
    delete: (...a) => tx.delete(...a),
    clear: (...a) => tx.clear(...a),
    bulkPut: async (store, records) => {
      if (store === 'sessions') throw new Error('write_failed');
      return tx.bulkPut(store, records);
    },
  })),
};
let failure = '';
try {
  await restoreBackup(failing, text, { confirm: yes, now: now + 8000 });
} catch (error) {
  failure = error.message;
}
assert(failure === 'write_failed', 'FR-45: a write error reaches the caller');
assert(stable(await contents(target)) === stable(untouched), 'FR-45: a failed write leaves existing data untouched');

// §10: an older schema is migrated during the restore
const older = await freshDb();
const migrated = await restoreBackup(older, changed((b) => { b.schemaVersion = SCHEMA_VERSION - 1; }), { confirm: yes, now });
assert(migrated.ok === true && (await metaValue(older, 'schemaVersion')) === SCHEMA_VERSION, '§10: an older backup is migrated to the current schema');
assert((await rows(older, 'courses')).length === 1, '§10: a migrated restore keeps the records');

// §10: pure format helpers
const empty = toBackup({}, { schemaVersion: SCHEMA_VERSION, appVersion: '1.0.0', exportedAt: now });
assert(names.every((name) => Array.isArray(empty.data[name])), '§10: toBackup writes every store as an array');
assert(summarizeBackup(empty) === '0 classes, 0 sessions, saved Jan 25', '§10: summarizeBackup counts classes and sessions');
