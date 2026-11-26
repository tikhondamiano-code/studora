// Module adapter. Covers FR-5 (storage adapter), T-7, T-8 and §13 (Node tests, memory backend only).
import { assert } from './_assert.mjs';
import { STORE_NAMES } from '../src/data/adapter.mjs';
import { createMemoryAdapter } from '../src/data/memory.mjs';
import { openIdbAdapter } from '../src/data/idb.mjs';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const rejects = async (fn) => {
  try {
    await fn();
    return false;
  } catch {
    return true;
  }
};

const indexes = { topics: ['courseId'], events: ['type', 'at'] };
const schema = { version: 1, stores: STORE_NAMES.map((name) => ({ name, indexes: indexes[name] || [] })) };

assert(STORE_NAMES.length === 8, 'FR-5: eight store names');
assert(typeof openIdbAdapter === 'function', 'FR-5: idb.mjs loads in Node without indexedDB');

const db = createMemoryAdapter(schema);

// T-7: put/get, getAll by index, delete
const topic = { id: 't1', courseId: 'c1', name: 'Cells', order: 0 };
await db.put('topics', topic);
assert(same(await db.get('topics', 't1'), topic), 'T-7: get returns a record equal to the one put');
topic.name = 'changed outside';
assert((await db.get('topics', 't1')).name === 'Cells', 'T-7: stored record is a copy');
await db.bulkPut('topics', [
  { id: 't3', courseId: 'c1', name: 'Genes', order: 1 },
  { id: 't2', courseId: 'c2', name: 'Maps', order: 0 },
]);
const c1 = await db.getAll('topics', 'courseId', 'c1');
assert(same(c1.map((t) => t.id), ['t1', 't3']), 'T-7: getAll by index returns only matching records');
assert((await db.getAll('topics')).length === 3, 'T-7: getAll without an index returns every record');
await db.delete('topics', 't1');
assert((await db.get('topics', 't1')) === undefined, 'T-7: delete removes the record');

// FR-5: events use an auto-increment seq key
await db.put('events', { type: 'a', at: 1 });
await db.put('events', { seq: undefined, type: 'b', at: 2 });
assert(same((await db.getAll('events')).map((e) => e.seq), [1, 2]), 'FR-5: events get increasing seq keys');

// T-8: a throwing transaction leaves no writes visible
await db.put('meta', { key: 'theme', value: 'system' });
const before = {
  topics: await db.getAll('topics'),
  meta: await db.getAll('meta'),
  events: await db.getAll('events'),
};
let message = '';
try {
  await db.transaction(['topics', 'meta', 'events'], 'readwrite', async (tx) => {
    await tx.put('topics', { id: 't9', courseId: 'c9', name: 'New', order: 0 });
    await tx.delete('topics', 't2');
    await tx.put('meta', { key: 'theme', value: 'dark' });
    await tx.put('events', { type: 'c', at: 3 });
    await tx.clear('topics');
    throw new Error('boom');
  });
} catch (error) {
  message = error.message;
}
assert(message === 'boom', 'T-8: the callback error reaches the caller');
for (const store of ['topics', 'meta', 'events']) {
  assert(same(await db.getAll(store), before[store]), `T-8: ${store} is unchanged after a throwing transaction`);
}
await db.put('events', { type: 'd', at: 4 });
assert((await db.getAll('events')).at(-1).seq === 3, 'T-8: an aborted transaction does not use up a seq key');

// FR-5: a resolving transaction commits; concurrent ones do not lose writes
await Promise.all(['x', 'y'].map((id) => db.transaction(['topics'], 'readwrite', async (tx) => {
  await tx.getAll('topics');
  await tx.put('topics', { id, courseId: 'c3', name: id, order: 0 });
})));
assert((await db.getAll('topics', 'courseId', 'c3')).length === 2, 'FR-5: both concurrent transactions commit');
assert(await rejects(() => db.transaction(['topics'], 'readonly', (tx) => tx.delete('topics', 'x'))), 'FR-5: readonly transaction refuses writes');
assert(await rejects(() => db.bulkPut('topics', [{ id: 'z', courseId: 'c4' }, { courseId: 'c4' }])), 'FR-5: a record without a key is refused');
assert((await db.get('topics', 'z')) === undefined, 'FR-5: a failed bulkPut writes nothing');
assert((await db.persist()) === true, 'FR-5: memory persist() returns true');
