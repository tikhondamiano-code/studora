// Module installCard. Covers FR-39 (install prompts), T-58, §9 (install and persistence),
// §8 (Today screen and responsive layout) and §13 (Node tests, fake storage and document, injected time).
import { assert } from './_assert.mjs';
import { decideInstallUi, renderInstallCard } from '../src/ui/components/installCard.mjs';
import { renderToday } from '../src/ui/screens/todayScreen.mjs';

// T-58: every combination of the five inputs
for (let bits = 0; bits < 32; bits++) {
  const [committed, installed, promptAvailable, isIosSafari, iosCardDismissed] = [1, 2, 4, 8, 16].map((b) => Boolean(bits & b));
  let want = 'none';
  if (committed && !installed) {
    if (promptAvailable) want = 'button';
    else if (isIosSafari && !iosCardDismissed) want = 'ios_card';
  }
  const got = decideInstallUi({ committed, installed, promptAvailable, isIosSafari, iosCardDismissed });
  assert(got === want, `T-58: combination ${bits} gives ${want}, got ${got}`);
}

// §13: a small in-test storage fake with the adapter interface
function fakeAdapter(seed) {
  const stores = {};
  const rows = (name) => (stores[name] ||= new Map());
  let seq = 0;
  const copy = (x) => (x === undefined ? undefined : structuredClone(x));
  const adapter = {
    async get(store, key) { return copy(rows(store).get(key)); },
    async getAll(store, index, value) {
      return [...rows(store).values()].filter((r) => index === undefined || value === undefined || r[index] === value).map(copy);
    },
    async put(store, record) {
      const r = copy(record);
      if (store === 'events' && r.seq === undefined) r.seq = ++seq;
      rows(store).set(store === 'meta' ? r.key : store === 'events' ? r.seq : r.id, r);
    },
    async bulkPut(store, records) { for (const r of records) await adapter.put(store, r); },
    async delete(store, key) { rows(store).delete(key); },
    async clear(store) { rows(store).clear(); },
    async transaction(names, mode, fn) { return fn(adapter); },
    async persist() { return true; },
  };
  for (const [store, records] of Object.entries(seed)) {
    for (const r of records) rows(store).set(store === 'meta' ? r.key : r.id, copy(r));
  }
  return adapter;
}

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
const all = (n) => [n, ...(n.childNodes || []).flatMap(all)];
const textOf = (n) => (n.textContent !== undefined ? n.textContent : (n.childNodes || []).map(textOf).join(' '));
const action = (root, name, id) => all(root).find((n) => n.attributes?.['data-action'] === name
  && (id === undefined || n.attributes['data-session'] === id));

// FR-39, §9: the install card
const committed = { meta: [{ key: 'planCommittedAt', value: 1000 }] };
const root = node('div');
let prompted = 0;
let used = 0;
const installPrompt = { prompt: async () => { prompted += 1; }, userChoice: Promise.resolve({ outcome: 'accepted' }) };
const before = await renderInstallCard(root, { adapter: fakeAdapter({}), document, installPrompt });
assert(before === 'none' && root.childNodes.length === 0, 'FR-39: nothing before commit');
const installed = await renderInstallCard(root, { adapter: fakeAdapter(committed), document, installPrompt, installed: true });
assert(installed === 'none' && root.childNodes.length === 0, 'FR-39: nothing when installed');
const offered = await renderInstallCard(root, { adapter: fakeAdapter(committed), document, installPrompt, onInstallPromptUsed: () => { used += 1; } });
assert(offered === 'button' && textOf(action(root, 'install')) === 'Install Studora', '§9: the Install Studora button is shown');
const press = action(root, 'install').listeners.click;
await press();
await press();
assert(prompted === 1 && used === 1 && root.childNodes.length === 0, '§9: the saved prompt is used once');

const iosDb = fakeAdapter(committed);
const ios = { adapter: iosDb, document, isIosSafari: true };
assert((await renderInstallCard(root, ios)) === 'ios_card' && textOf(root).includes('Add to Home Screen'), '§9: iOS steps are shown');
await action(root, 'dismiss-install').listeners.click();
assert((await iosDb.get('meta', 'iosCardDismissed'))?.value === true && root.childNodes.length === 0, '§9: dismissing sets iosCardDismissed');
assert((await renderInstallCard(root, ios)) === 'none', 'FR-39: the iOS card stays dismissed');

// §8: Today screen
const now = new Date(2027, 0, 5, 8, 0).getTime();
const ids = ['2027-01-05:s2:0', '2027-01-05:s2:1', '2027-01-05:s2:2'];
const session = (id, date, start) => ({
  id, date, slotId: 's2', start, minutes: 25, courseId: 'c1', status: 'scheduled', originalDate: date, movedCount: 0,
});
const item = (topicId, sessionId) => ({
  id: `${topicId}:learn`, courseId: 'c1', topicId, kind: 'learn', minutes: 20,
  earliest: '2027-01-05', deadline: '2027-01-18', sessionId, status: 'planned',
});
const db = fakeAdapter({
  meta: Object.entries({
    planCommittedAt: 1000, sessionMinutes: 25, maxSessionsPerDay: 3, planChangedSinceExport: false, lastRolloverDate: '2027-01-05',
  }).map(([key, value]) => ({ key, value })),
  courses: [{ id: 'c1', name: 'Biology', color: 'teal', examDate: '2027-01-20', confidence: 2, targetPercent: 90, createdAt: 0, updatedAt: 0 }],
  topics: ['Cells', 'Genes', 'Plants'].map((name, order) => ({ id: `t${order}`, courseId: 'c1', name, order, confidence: 2 })),
  slots: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ id: `s${weekday}`, weekday, start: 960, end: 1080 })),
  ifThenPlans: [{ id: 'p1', wish: 'w', obstacle: 'phone', ifText: 'I get home', thenText: 'I study first', active: true, createdAt: 0 }],
  sessions: [session(ids[0], '2027-01-05', 960), session(ids[1], '2027-01-05', 985), session(ids[2], '2027-01-05', 1010), session('2027-01-07:s4:0', '2027-01-07', 960)],
  workItems: [item('t0', ids[0]), item('t1', ids[1]), item('t2', ids[2])],
});
const listeners = new Set();
const media = {
  matches: false,
  addEventListener: (type, fn) => listeners.add(fn),
  removeEventListener: (type, fn) => listeners.delete(fn),
};
const visited = [];
const screen = node('main');
const stop = await renderToday(screen, {
  adapter: db, document, now: () => now, navigate: (hash) => visited.push(hash),
  window: { matchMedia: () => media }, installPrompt,
});
const byClass = (name) => all(screen).find((n) => String(n.className).split(' ').includes(name));
assert(textOf(screen).includes('Learn: Cells'), '§8: today sessions are titled');
assert(['start', 'skip-already_know', 'skip-other_way', 'cant-today'].every((name) => action(screen, name, ids[0])), '§8: Start, Skip and Can\'t today are offered');
assert(textOf(screen).includes('I get home') && textOf(screen).includes('I study first'), '§8: the if-then card is shown');
assert(textOf(screen).includes('Biology: in 15 days'), '§8: the finals countdown is shown');
assert(Boolean(action(screen, 'install')), '§9: Today shows the install button after commit');
assert(byClass('today-week').hidden === true, '§8: the week is hidden below 1024px');
media.matches = true;
for (const fn of listeners) fn();
assert(byClass('today-week').hidden === false && byClass('today-layout').style.display === 'grid', '§8: at 1024px the week is beside today');

await action(screen, 'start', ids[0]).listeners.click();
assert((await db.get('sessions', ids[0])).status === 'in_progress', '§8: Start starts the session');
assert(visited.at(-1) === `#/session/${encodeURIComponent(ids[0])}`, '§8: Start opens the session screen');
await action(screen, 'skip-other_way', ids[1]).listeners.click();
assert((await db.get('sessions', ids[1])).status === 'skipped', '§8: Skip skips the session');
assert(!action(screen, 'start', ids[1]), '§8: a skipped session has no actions after the redraw');
await action(screen, 'cant-today', ids[2]).listeners.click();
assert((await db.get('sessions', ids[2])).status === 'missed' && visited.at(-1) === '#/recovery', '§8: Can\'t today runs recovery');
stop();
assert(listeners.size === 0, '§8: stop removes the width listener');
