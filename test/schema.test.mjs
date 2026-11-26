// Module schema. Covers FR-6 (schema and migrations), T-9, T-10 and §13 (Node tests, memory backend, injected time).
import { assert } from './_assert.mjs';
import { STORE_NAMES } from '../src/data/adapter.mjs';
import { createMemoryAdapter } from '../src/data/memory.mjs';
import { SCHEMA_VERSION, SCHEMA, META_DEFAULTS } from '../src/data/schema.mjs';
import { MIGRATIONS, runMigrations } from '../src/data/migrations.mjs';
import { openDatabase, getMeta, setMeta } from '../src/data/repos.mjs';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const failure = async (fn) => {
  try {
    await fn();
    return null;
  } catch (error) {
    return error;
  }
};

// FR-6: store list, keys and indexes
const expected = {
  meta: ['key', []],
  courses: ['id', ['examDate']],
  topics: ['id', ['courseId']],
  slots: ['id', ['weekday']],
  ifThenPlans: ['id', ['active']],
  workItems: ['id', ['courseId', 'topicId', 'sessionId', 'status']],
  sessions: ['id', ['date', 'status']],
  events: ['seq', ['type', 'at']],
};
assert(SCHEMA_VERSION === 1, 'FR-6: SCHEMA_VERSION is 1');
assert(SCHEMA.stores.length === 8, 'FR-6: eight stores');
for (const [name, [keyPath, indexes]] of Object.entries(expected)) {
  const store = SCHEMA.stores.find((s) => s.name === name);
  assert(store && store.keyPath === keyPath && same(store.indexes, indexes), `FR-6: ${name} key and indexes`);
}
assert(SCHEMA.stores.find((s) => s.name === 'events').autoIncrement === true, 'FR-6: events key auto-increments');
assert(MIGRATIONS.every((m, i) => typeof m.up === 'function' && (i === 0 || m.version > MIGRATIONS[i - 1].version)), 'FR-6: MIGRATIONS are ordered steps');
assert(MIGRATIONS.at(-1).version === SCHEMA_VERSION, 'FR-6: MIGRATIONS reach SCHEMA_VERSION');

// T-9: opening an empty memory database
const db = createMemoryAdapter(SCHEMA);
await openDatabase(db, { now: 1000, today: '2027-01-04' });
for (const name of STORE_NAMES) {
  assert((await failure(() => db.getAll(name))) === null, `T-9: store ${name} exists`);
}
assert((await getMeta(db, 'schemaVersion')) === SCHEMA_VERSION, 'T-9: meta.schemaVersion is SCHEMA_VERSION');
for (const [key, value] of Object.entries(META_DEFAULTS)) {
  assert((await getMeta(db, key)) === value, `FR-6: default meta ${key}`);
}
const installId = await getMeta(db, 'installId');
assert(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(installId), 'FR-6: installId is a UUID');
assert((await getMeta(db, 'installedAt')) === 1000, 'FR-6: installedAt is the passed time');
assert((await getMeta(db, 'lastRolloverDate')) === '2027-01-04', 'FR-6: lastRolloverDate is the passed date');

// FR-6: reopening keeps existing values
await db.transaction(['meta'], 'readwrite', (tx) => setMeta(tx, 'theme', 'dark'));
await openDatabase(db, { now: 2000, today: '2027-01-05' });
assert((await getMeta(db, 'theme')) === 'dark', 'FR-6: reopen keeps a changed setting');
assert((await getMeta(db, 'installId')) === installId, 'FR-6: reopen keeps installId');
assert((await getMeta(db, 'installedAt')) === 1000, 'FR-6: reopen keeps installedAt');
assert((await getMeta(db, 'lastRolloverDate')) === '2027-01-04', 'FR-6: reopen keeps lastRolloverDate');
assert((await getMeta(db, 'noSuchKey')) === undefined, 'FR-6: a missing meta key reads as undefined');

// T-10: only steps above the stored version, ascending
const ran = [];
const steps = [4, 3, 1, 2].map((version) => ({ version, up: async () => { ran.push(version); } }));
const old = createMemoryAdapter(SCHEMA);
await setMeta(old, 'schemaVersion', 1);
await runMigrations(old, steps, 3);
assert(same(ran, [2, 3]), `T-10: applies steps 2 then 3, got ${ran}`);
assert((await getMeta(old, 'schemaVersion')) === 3, 'T-10: saves the new version');
await runMigrations(old, steps, 3);
assert(same(ran, [2, 3]), 'T-10: nothing runs when already current');

// T-10: a newer stored version is refused and nothing is written
const newer = createMemoryAdapter(SCHEMA);
await setMeta(newer, 'schemaVersion', SCHEMA_VERSION + 1);
const refused = await failure(() => openDatabase(newer, { now: 1, today: '2027-01-04' }));
assert(refused?.code === 'schema_too_new', 'T-10: refuses a newer stored version with schema_too_new');
assert((await newer.getAll('meta')).length === 1, 'T-10: a refused database is not written');
assert((await getMeta(newer, 'schemaVersion')) === SCHEMA_VERSION + 1, 'T-10: the stored version is unchanged');

// FR-6: all steps share one transaction
const broken = createMemoryAdapter(SCHEMA);
const boom = await failure(() => runMigrations(broken, [
  { version: 1, up: (tx) => setMeta(tx, 'theme', 'dark') },
  { version: 2, up: async () => { throw new Error('boom'); } },
], 2));
assert(boom?.message === 'boom', 'FR-6: a failing step reaches the caller');
assert((await broken.getAll('meta')).length === 0, 'FR-6: a failing step rolls back every step');
