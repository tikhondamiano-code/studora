// Module recoveryService. Covers FR-22 (can't today), T-35, §7 (missed-session recovery),
// §8 (recovery screen), §11 (recovery events) and §13 (Node tests, memory backend, injected time).
import { assert } from './_assert.mjs';
import { freshDb, readAll } from './_db.mjs';
import { readFileSync } from 'node:fs';
import { runRollover, cantToday, reportObstacle, acceptSuggestedPlan } from '../src/services/recoveryService.mjs';
import { renderRecovery } from '../src/ui/screens/recoveryScreen.mjs';
import { OBSTACLES, RECOVERY_COPY } from '../src/core/copy.mjs';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/one-miss.json', import.meta.url), 'utf8')).input;
const MISSED = '2027-01-05:s2:0';
const rows = async (db, store) => {
  const found = await readAll(db, store);
  return Array.isArray(found) ? found : found[store];
};
const metaValue = async (db, key) => (await rows(db, 'meta')).find((r) => r.key === key)?.value;
const eventsOf = async (db, type) => (await rows(db, 'events')).filter((e) => e.type === type);
const rejects = async (fn) => {
  try {
    await fn();
    return false;
  } catch {
    return true;
  }
};

async function seeded() {
  const db = await freshDb();
  await db.bulkPut('courses', fixture.courses);
  await db.bulkPut('topics', fixture.topics);
  await db.bulkPut('slots', fixture.slots);
  await db.bulkPut('sessions', fixture.plan.sessions.map((s) => (s.id === MISSED ? { ...s, status: 'scheduled' } : s)));
  await db.bulkPut('workItems', fixture.plan.items);
  const meta = {
    sessionMinutes: 25,
    maxSessionsPerDay: 2,
    planCommittedAt: new Date(2027, 0, 4, 0, 0).getTime(),
    planChangedSinceExport: false,
    lastRolloverDate: '2027-01-05',
  };
  for (const [key, value] of Object.entries(meta)) await db.put('meta', { key, value });
  return db;
}

// §7, §11: rollover then repair
const db = await seeded();
const now = new Date(2027, 0, 6, 8, 0).getTime();
const result = await runRollover(db, now);
assert(result.moved === true && result.missedSessionIds.join() === MISSED, '§7: rollover repairs the missed session');
assert((await rows(db, 'sessions')).find((s) => s.id === MISSED).status === 'missed', '§7: the past session is missed');
const missedEvents = await eventsOf(db, 'session_missed');
assert(missedEvents.length === 1 && missedEvents[0].data.reason === 'rollover', '§11: session_missed is logged per change');
const recovered = await eventsOf(db, 'plan_recovered');
assert(recovered.length === 1 && recovered[0].data.moves === result.diff.moves.length && recovered[0].data.rebuild === false, '§11: plan_recovered is logged');
assert((await metaValue(db, 'planChangedSinceExport')) === true, '§7: moved sessions mark the export as out of date');
assert((await metaValue(db, 'lastRolloverDate')) === '2027-01-06', '§7: the rollover date is saved');
const sessions = await rows(db, 'sessions');
for (const item of (await rows(db, 'workItems')).filter((i) => ['t1:review1', 't2:review2'].includes(i.id))) {
  const session = sessions.find((s) => s.id === item.sessionId);
  assert(session && session.date >= '2027-01-06' && session.status === 'scheduled', `§7: ${item.id} moved to a coming session`);
}
const again = await runRollover(db, now + 1000);
assert(again.moved === false && (await eventsOf(db, 'plan_recovered')).length === 1, '§7: a second run on the same day changes nothing');

// FR-22, T-35: can't today
const manual = await seeded();
const morning = new Date(2027, 0, 5, 8, 0).getTime();
await cantToday(manual, MISSED, morning);
assert((await rows(manual, 'sessions')).find((s) => s.id === MISSED).status === 'missed', 'T-35: the session is missed');
const events = await eventsOf(manual, 'session_missed');
assert(events.length === 1 && events[0].data.sessionId === MISSED && events[0].data.reason === 'manual', 'T-35: session_missed has reason manual');
assert((await eventsOf(manual, 'plan_recovered')).length === 1, 'T-35: repair runs');
const after = await rows(manual, 'sessions');
for (const item of (await rows(manual, 'workItems')).filter((i) => ['t1:review1', 't2:review2'].includes(i.id))) {
  const session = after.find((s) => s.id === item.sessionId);
  assert(session && session.date > '2027-01-05', `T-35: ${item.id} moves past today`);
}
assert(await rejects(() => cantToday(manual, MISSED, morning)), 'FR-22: a missed session cannot be marked again');
assert(await rejects(() => cantToday(manual, 'missing', morning)), 'FR-22: an unknown session is refused');

// §7, §11: obstacle and suggested plan
await reportObstacle(db, 'phone', now);
const reported = await eventsOf(db, 'obstacle_reported');
assert(reported.length === 1 && reported[0].data.obstacle === 'phone', '§11: obstacle_reported carries the key');
assert(await rejects(() => reportObstacle(db, 'other', now)), '§7: an unknown obstacle is refused');
await acceptSuggestedPlan(db, { obstacle: 'phone', ...OBSTACLES.phone }, now);
await acceptSuggestedPlan(db, { obstacle: 'tired', ifText: 'I am tired', thenText: 'I start small' }, now + 1);
const plans = await rows(db, 'ifThenPlans');
assert(plans.filter((p) => p.active).length === 1 && plans.find((p) => p.active).thenText === 'I start small', '§7: one active plan is kept');
assert((await eventsOf(db, 'ifthen_updated')).length === 2, '§11: ifthen_updated is logged');
assert(await rejects(() => acceptSuggestedPlan(db, { obstacle: 'tired', ifText: ' ', thenText: 'x' }, now)), '§7: empty text is refused');

// §8: screen with a fake document
function node(tag) {
  return {
    nodeType: 1, tagName: tag, className: '', childNodes: [], attributes: {}, listeners: {},
    style: { setProperty() {} },
    appendChild(child) { this.childNodes.push(child); return child; },
    replaceChildren(...children) { this.childNodes = children; },
    setAttribute(name, value) { this.attributes[name] = value; },
    addEventListener(type, fn) { this.listeners[type] = fn; },
  };
}
const document = { createElement: node, createTextNode: (text) => ({ nodeType: 3, textContent: text }) };
const root = node('main');
const all = (n) => [n, ...(n.childNodes || []).flatMap(all)];
const action = (name) => all(root).find((n) => n.attributes?.['data-action'] === name);
const text = () => all(root).map((n) => (n.nodeType === 3 ? n.textContent : '')).join(' ');
await renderRecovery(root, { adapter: db, document, now: () => now, navigate: () => {} });
assert(text().includes(RECOVERY_COPY.movedOnTrack.title) && text().includes(RECOVERY_COPY.movedOnTrack.status), '§8: the on-track recovery wording is shown');
assert(text().includes(RECOVERY_COPY.obstacleQuestion), '§8: the obstacle question is shown');
await action('obstacle-forgot').listeners.click();
await action('accept').listeners.click();
assert((await rows(db, 'ifThenPlans')).find((p) => p.active).obstacle === 'forgot', '§8: the screen accepts a suggested plan');
