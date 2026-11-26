// Module sessionService. Covers FR-25 (skip), FR-32 (session done), T-40, T-49,
// §7 (skip without a miss), §8 (session timer and screens), §11 (session events)
// and §13 (Node tests, memory backend, injected time).
import { assert } from './_assert.mjs';
import { freshDb, readAll } from './_db.mjs';
import {
  startSession, pauseSession, resumeSession, finishSession, skipSession,
} from '../src/services/sessionService.mjs';
import { createWakeLock } from '../src/platform/wakelock.mjs';
import { renderSession, renderSessionDone } from '../src/ui/screens/sessionScreens.mjs';

const MIN = 60000;
const T = 1799161200000;
const rows = async (db, store) => {
  const found = await readAll(db, store);
  return Array.isArray(found) ? found : found[store];
};
const row = async (db, store, id) => (await rows(db, store)).find((r) => r.id === id);
const eventsOf = async (db, type) => (await rows(db, 'events')).filter((e) => e.type === type);
const rejects = async (fn) => {
  try {
    await fn();
    return false;
  } catch {
    return true;
  }
};

const session = (id, courseId = 'c1') => ({
  id, date: '2027-01-05', slotId: 's1', start: 960, minutes: 25, courseId,
  status: 'scheduled', originalDate: '2027-01-05', movedCount: 0,
});
const item = (id, topicId, kind, sessionId) => ({
  id, courseId: 'c1', topicId, kind, minutes: 10, earliest: '2027-01-05',
  deadline: '2027-01-20', sessionId, status: 'planned',
});
const A = '2027-01-05:s1:0';
const B = '2027-01-05:s1:1';
const C = '2027-01-05:s1:2';
async function seeded() {
  const db = await freshDb();
  for (const id of ['t1', 't2', 't3', 't4']) {
    await db.put('topics', { id, courseId: 'c1', name: id, order: 0, confidence: 2 });
  }
  for (const id of [A, B, C]) await db.put('sessions', session(id));
  await db.put('workItems', item('t1:learn', 't1', 'learn', A));
  await db.put('workItems', item('t2:review1', 't2', 'review1', B));
  await db.put('workItems', item('c1:final', null, 'final', B));
  await db.put('workItems', item('t3:review1', 't3', 'review1', C));
  return db;
}

// §8, §11: start, pause, resume
const db = await seeded();
assert(await rejects(() => pauseSession(db, A, T)), '§8: a session that has not started cannot be paused');
await startSession(db, A, T);
await startSession(db, A, T + 1000);
let a = await row(db, 'sessions', A);
assert(a.status === 'in_progress' && a.startedAt === T, '§8: start stores startedAt once');
assert((await eventsOf(db, 'session_started')).length === 1, '§11: session_started is logged once');
await pauseSession(db, A, T + 5 * MIN);
await pauseSession(db, A, T + 6 * MIN);
a = await row(db, 'sessions', A);
assert(a.pausedAt === T + 5 * MIN && a.status === 'in_progress', '§8: pause keeps the session in_progress');
assert((await eventsOf(db, 'session_paused')).length === 1, '§11: session_paused is logged once');
await resumeSession(db, A, T + 8 * MIN);
await resumeSession(db, A, T + 9 * MIN);
a = await row(db, 'sessions', A);
assert(a.pausedAt === undefined && a.pausedMs === 3 * MIN, '§8: resume adds the pause to pausedMs');
const resumed = await eventsOf(db, 'session_resumed');
assert(resumed.length === 1 && resumed[0].data.sessionId === A, '§11: session_resumed carries the session id');

// FR-32, T-49: invalid ratings write nothing
for (const bad of [
  { selfScore: -1, confidenceAfter: 3 }, { selfScore: 101, confidenceAfter: 3 },
  { selfScore: '80', confidenceAfter: 3 }, { selfScore: 80, confidenceAfter: 0 },
  { selfScore: 80, confidenceAfter: 6 }, { selfScore: 80 },
]) {
  assert(await rejects(() => finishSession(db, A, bad, T + 23 * MIN)), `T-49: refuses ${JSON.stringify(bad)}`);
}
assert((await row(db, 'sessions', A)).status === 'in_progress', 'T-49: a refused finish writes nothing');

// FR-32, T-49: finish
await finishSession(db, A, { selfScore: 80, confidenceAfter: 4 }, T + 23 * MIN);
a = await row(db, 'sessions', A);
assert(a.status === 'done' && a.completedAt === T + 23 * MIN, 'T-49: the session is done');
assert(a.selfScore === 80 && a.confidenceAfter === 4 && a.actualMinutes === 20, 'T-49: score, confidence and actual minutes are stored');
assert((await row(db, 'workItems', 't1:learn')).status === 'done', 'T-49: its items are done');
assert((await row(db, 'workItems', 't3:review1')).status === 'planned', 'T-49: other items are unchanged');
assert((await row(db, 'topics', 't1')).confidence === 4, 'T-49: the topic confidence is updated');
assert((await row(db, 'topics', 't2')).confidence === 2, 'T-49: other topics are unchanged');
const completed = await eventsOf(db, 'session_completed');
assert(completed.length === 1 && completed[0].data.sessionId === A && completed[0].data.actualMinutes === 20
  && completed[0].data.selfScore === 80 && completed[0].data.confidence === 4, 'T-49: session_completed is logged');
assert(await rejects(() => finishSession(db, A, { selfScore: 1, confidenceAfter: 1 }, T + 30 * MIN)), 'FR-32: a done session cannot be finished again');
assert(await rejects(() => skipSession(db, A, 'other_way', T + 30 * MIN)), 'FR-25: a done session cannot be skipped');

// FR-25, T-40, §7: skip
assert(await rejects(() => skipSession(db, B, 'bored', T)), 'T-40: an unknown reason is refused');
const untouched = JSON.stringify(await row(db, 'sessions', C));
await skipSession(db, B, 'already_know', T + 31 * MIN);
const b = await row(db, 'sessions', B);
assert(b.status === 'skipped' && b.skipReason === 'already_know', 'T-40: the session is skipped with its reason');
assert((await row(db, 'workItems', 't2:review1')).status === 'done' && (await row(db, 'workItems', 'c1:final')).status === 'done', 'T-40: its items are done');
assert((await row(db, 'topics', 't2')).confidence === 5, 'T-40: already_know sets the topic confidence to 5');
const skipped = await eventsOf(db, 'session_skipped');
assert(skipped.length === 1 && skipped[0].data.sessionId === B && skipped[0].data.reason === 'already_know', 'T-40: session_skipped is logged');
assert(JSON.stringify(await row(db, 'sessions', C)) === untouched && (await rows(db, 'sessions')).length === 3
  && (await eventsOf(db, 'plan_recovered')).length === 0 && (await eventsOf(db, 'session_missed')).length === 0, '§7: skipping runs no repair and records no miss');
await startSession(db, C, T);
await pauseSession(db, C, T + MIN);
await skipSession(db, C, 'other_way', T + 2 * MIN);
const c = await row(db, 'sessions', C);
assert(c.status === 'skipped' && c.skipReason === 'other_way' && c.pausedAt === undefined, '§7: a paused session can be skipped');
assert((await row(db, 'topics', 't3')).confidence === 2, 'T-40: other_way leaves confidence unchanged');
assert(await rejects(() => startSession(db, C, T)), '§7: a skipped session cannot be started');
assert(await rejects(() => startSession(db, 'missing', T)), '§8: an unknown session is refused');

// §8: wake lock
let held = 0;
const nav = {
  buzz: 0,
  vibrate() { this.buzz += 1; },
  wakeLock: {
    async request() {
      held += 1;
      return { released: false, async release() { if (!this.released) { this.released = true; held -= 1; } } };
    },
  },
};
const lock = createWakeLock(nav);
assert((await lock.acquire()) === true && (await lock.acquire()) === true && held === 1, '§8: one wake lock is held');
await lock.release();
assert(held === 0, '§8: release drops the wake lock');
const early = lock.acquire();
await lock.release();
await early;
assert(held === 0, '§8: a release during a request leaves nothing held');
assert((await createWakeLock(undefined).acquire()) === false && (await createWakeLock({}).acquire()) === false, '§8: unsupported browsers return false');
assert((await createWakeLock({ wakeLock: { request: async () => { throw new Error('no'); } } }).acquire()) === false, '§8: a refused request returns false');

// §8: screens with a fake document
const document = {
  createElement(tag) {
    return {
      nodeType: 1, tagName: tag, className: '', childNodes: [], attributes: {}, listeners: {},
      style: { setProperty() {} },
      appendChild(child) { this.childNodes.push(child); return child; },
      setAttribute(name, value) { this.attributes[name] = value; },
      addEventListener(type, fn) { this.listeners[type] = fn; },
    };
  },
  createTextNode(text) { return { nodeType: 3, textContent: text }; },
};
const root = { childNodes: [], replaceChildren(...nodes) { this.childNodes = nodes; } };
const all = (node) => [node, ...(node.childNodes || []).flatMap(all)];
const nodes = () => root.childNodes.flatMap(all);
const find = (test) => nodes().find(test);
const action = (name) => find((n) => n.attributes?.['data-action'] === name);
const textOf = (node) => (node.textContent !== undefined ? node.textContent : (node.childNodes || []).map(textOf).join(''));

const ui = await seeded();
let time = T;
let ticker = null;
const visited = [];
const deps = {
  adapter: ui, sessionId: A, document, nav,
  now: () => time,
  navigate: (hash) => visited.push(hash),
  setInterval: (fn) => { ticker = fn; return 1; },
  clearInterval: () => { ticker = null; },
};
const stop = await renderSession(root, deps);
const clockNode = find((n) => n.attributes?.role === 'timer');
assert(textOf(clockNode) === '25:00', '§8: the timer shows the full length');
assert(nodes().filter((n) => n.tagName === 'li').length === 3, '§8: three retrieval steps');
const live = find((n) => n.attributes?.['aria-live'] === 'polite');
assert(Boolean(live), '§8: the screen has an aria-live region');
assert(Boolean(action('skip-already_know')) && Boolean(action('skip-other_way')), '§8: both Skip reasons are offered');
await action('start').listeners.click();
assert((await row(ui, 'sessions', A)).status === 'in_progress' && ticker !== null && held === 1, '§8: Start runs the timer and holds the wake lock');
time = T + 5 * MIN;
ticker();
assert(textOf(clockNode) === '20:00', '§8: the timer is computed from the clock');
await action('toggle').listeners.click();
assert(textOf(action('toggle')) === 'Resume' && ticker === null && held === 0, '§8: Pause stops the timer and releases the wake lock');
assert(textOf(live).startsWith('Paused'), '§8: the pause is announced');
time = T + 8 * MIN;
await action('toggle').listeners.click();
assert(textOf(action('toggle')) === 'Pause' && textOf(clockNode) === '20:00' && ticker !== null, '§8: Resume continues the timer');
time = T + 40 * MIN;
ticker();
assert(textOf(clockNode) === '0:00' && nav.buzz === 1 && ticker === null && held === 0, '§8: at zero it vibrates once and stops');
assert(textOf(live).startsWith('Time is up'), '§8: the prompt at zero is shown');
action('done').listeners.click();
assert(visited.at(-1) === `#/session/${encodeURIComponent(A)}/done`, '§8: I am done opens the done screen');
stop();

await renderSessionDone(root, deps);
time = T + 50 * MIN;
await action('save').listeners.click();
assert((await row(ui, 'sessions', A)).status === 'in_progress', 'FR-32: Save needs a confidence choice');
find((n) => n.attributes?.type === 'range').listeners.input({ target: { value: '85' } });
find((n) => n.attributes?.type === 'radio' && n.value === '3').listeners.change();
await action('save').listeners.click();
const saved = await row(ui, 'sessions', A);
assert(saved.status === 'done' && saved.selfScore === 85 && saved.confidenceAfter === 3, 'FR-32: the done screen saves the ratings');
assert(saved.completedAt === T + 40 * MIN && visited.at(-1) === '#/today', 'FR-32: rating time is not counted and Today opens');

await renderSession(root, { ...deps, sessionId: B });
await action('skip-other_way').listeners.click();
assert((await row(ui, 'sessions', B)).status === 'skipped' && visited.at(-1) === '#/today', 'FR-25: Skip on the session screen saves and returns to Today');
