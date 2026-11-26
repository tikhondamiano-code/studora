// Module eventLog. Covers FR-47 (event log), T-68, T-69, §11 (pilot event log) and §13 (Node tests, memory backend, injected time).
import { assert } from './_assert.mjs';
import { createMemoryAdapter } from '../src/data/memory.mjs';
import { SCHEMA } from '../src/data/schema.mjs';
import { EVENT_TYPES, logEvent, logAppOpened } from '../src/services/eventLog.mjs';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const rejects = async (fn) => {
  try {
    await fn();
    return false;
  } catch {
    return true;
  }
};
const write = (db, fn) => db.transaction(['events', 'meta'], 'readwrite', fn);

// §11: the event type table
const table = [
  'consent_confirmed', 'app_opened', 'onboarding_started', 'onboarding_completed', 'plan_committed',
  'plan_lightened', 'plan_edited', 'session_started', 'session_completed', 'session_paused',
  'session_resumed', 'session_skipped', 'session_missed', 'plan_recovered', 'obstacle_reported',
  'ifthen_updated', 'ics_exported', 'backup_saved', 'backup_restored',
];
assert(same([...EVENT_TYPES].sort(), [...table].sort()), '§11: EVENT_TYPES matches the event table');

// FR-47: events are appended with type, time and data
const db = createMemoryAdapter(SCHEMA);
const data = { sessionId: '2027-01-05:s1:0', actualMinutes: 25, rebuild: false, reason: 'already_know' };
await write(db, (tx) => logEvent(tx, 'session_completed', data, 1000));
await write(db, (tx) => logEvent(tx, 'consent_confirmed', undefined, 2000));
let events = await db.getAll('events');
assert(events.length === 2, 'FR-47: each call appends one event');
assert(events[0].type === 'session_completed' && events[0].at === 1000 && same(events[0].data, data), 'FR-47: type, time and data are stored');
assert(events[1].type === 'consent_confirmed' && events[1].at === 2000 && events[1].data === undefined, 'FR-47: an event without data is stored');
assert(events[1].seq > events[0].seq, 'FR-47: seq increases');
for (const type of EVENT_TYPES) {
  assert(!(await rejects(() => write(db, (tx) => logEvent(tx, type, {}, 3000)))), `T-68: accepts known type ${type}`);
}
assert(!(await rejects(() => logEvent(db, 'session_paused', { sessionId: 'a'.repeat(64) }, 3000))), 'T-68: accepts a 64 character string');
assert(!(await rejects(() => logEvent(db, 'session_paused', { sessionId: 'a' }, 3000))), 'T-68: accepts a 1 character string');

// T-68: unknown types and unsafe data are refused and nothing is written
const clean = createMemoryAdapter(SCHEMA);
for (const type of ['unknown', '', 'App_opened', undefined]) {
  assert(await rejects(() => write(clean, (tx) => logEvent(tx, type, {}, 1))), `T-68: rejects type ${String(type)}`);
}
const badValues = [
  'Marine Biology', 'Biology!', 'caf\u00e9', 'line\n', '', 'a'.repeat(65),
  null, undefined, NaN, Infinity, {}, ['a'], () => 1,
];
for (const [i, value] of badValues.entries()) {
  assert(await rejects(() => write(clean, (tx) => logEvent(tx, 'session_started', { sessionId: 's1', extra: value }, 1))), `T-68: rejects bad data value #${i}`);
}
for (const [i, bad] of ['text', 5, ['a'], new Date(0)].entries()) {
  assert(await rejects(() => write(clean, (tx) => logEvent(tx, 'session_started', bad, 1))), `T-68: rejects data that is not a plain object #${i}`);
}
assert(await rejects(() => logEvent(clean, 'plan_edited', { 'Marine Biology': 1 }, 1)), 'T-68: rejects typed text used as a data key');
assert((await clean.getAll('events')).length === 0, 'T-68: a refused event writes nothing');

// FR-47: a refused event aborts the surrounding transaction
await rejects(() => write(clean, async (tx) => {
  await tx.put('meta', { key: 'theme', value: 'dark' });
  await logEvent(tx, 'unknown', {}, 1);
}));
assert((await clean.get('meta', 'theme')) === undefined, 'FR-47: the use case rolls back with a refused event');

// T-69: app_opened at most once per 30 minutes
const MIN = 60 * 1000;
const start = 1800000000000;
const app = createMemoryAdapter(SCHEMA);
const open = (now) => write(app, (tx) => logAppOpened(tx, now));
const count = async () => (await app.getAll('events', 'type', 'app_opened')).length;
assert((await open(start)) === true && (await count()) === 1, 'T-69: the first open is logged');
assert((await open(start)) === false && (await count()) === 1, 'T-69: a repeat at the same time is not logged');
await logEvent(app, 'session_started', { sessionId: 's1' }, start + 20 * MIN);
assert((await open(start + 30 * MIN - 1)) === false && (await count()) === 1, 'T-69: not logged just under 30 minutes later');
assert((await open(start + 30 * MIN)) === true && (await count()) === 2, 'T-69: logged 30 minutes later');
assert((await open(start + 45 * MIN)) === false && (await count()) === 2, 'T-69: the window runs from the last app_opened event');
assert((await open(start + 60 * MIN)) === true && (await count()) === 3, 'T-69: logged after the next window');
assert((await open(start - 24 * 60 * MIN)) === true && (await count()) === 4, 'T-69: a clock set far back still logs');
assert((await open(start - 24 * 60 * MIN + MIN)) === false && (await count()) === 4, 'T-69: and is then limited again');
const opened = await app.getAll('events', 'type', 'app_opened');
assert(opened[0].at === start && opened[0].data === undefined, 'T-69: app_opened stores the injected time and no data');
