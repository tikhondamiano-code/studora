// Module dataScreen. Covers FR-46 (backup reminder), T-67, §10 (calendar export and backup),
// §11 (pilot stats and stats export) and §13 (Node tests, fake document and storage, injected time).
import { assert } from './_assert.mjs';
import { readFileSync } from 'node:fs';
import { needsBackupReminder, renderData } from '../src/ui/screens/dataScreen.mjs';

// T-67 (FR-46)
const DAY = 24 * 60 * 60 * 1000;
const now = Date.UTC(2027, 0, 20, 15, 0, 0);
for (const [committed, backup, want, label] of [
  [null, null, false, 'no plan and no backup'],
  [now - DAY, null, false, 'committed 1 day ago, no backup'],
  [now - 2 * DAY, null, false, 'committed exactly 2 days ago'],
  [now - 2 * DAY - 1, null, true, 'committed over 2 days ago, no backup'],
  [now - 30 * DAY, now - DAY, false, 'recent backup'],
  [now - 30 * DAY, now - 7 * DAY, false, 'backup exactly 7 days old'],
  [now - 30 * DAY, now - 7 * DAY - 1, true, 'backup over 7 days old'],
  [null, now - 8 * DAY, true, 'old backup without a commit time'],
]) {
  assert(needsBackupReminder(now, committed, backup) === want, `T-67 ${label} is ${want}`);
}

// A minimal fake document
function element(tag, downloads) {
  let children = [];
  const node = {
    nodeType: 1,
    tagName: tag,
    className: '',
    parentNode: null,
    attributes: {},
    listeners: {},
    style: { setProperty() {} },
    get childNodes() { return children; },
    get textContent() { return children.map((c) => c.textContent).join(''); },
    set textContent(value) {
      for (const child of children) child.parentNode = null;
      children = value === '' ? [] : [{ nodeType: 3, textContent: String(value) }];
    },
    appendChild(child) { child.parentNode = node; children.push(child); return child; },
    setAttribute(name, value) { node.attributes[name] = value; },
    addEventListener(type, fn) { node.listeners[type] = fn; },
    click() { downloads.push(node.download); },
    remove() {},
  };
  return node;
}

function fakePage() {
  const downloads = [];
  const themes = [];
  const window = {
    URL: { createObjectURL: () => 'blob:1', revokeObjectURL: () => {} },
    setTimeout: (fn) => fn(),
    matchMedia: () => ({ matches: true }),
    navigator: {},
  };
  const document = {
    defaultView: window,
    documentElement: { setAttribute: (name, value) => themes.push(value) },
    body: { appendChild() {} },
    createElement: (tag) => element(tag, downloads),
    createTextNode: (text) => ({ nodeType: 3, textContent: String(text) }),
  };
  const root = element('main', downloads);
  root.ownerDocument = document;
  return { root, window, downloads, themes };
}

// A minimal fake storage adapter
function fakeAdapter(seed) {
  const keyOf = (store, record) => record[store === 'meta' ? 'key' : store === 'events' ? 'seq' : 'id'];
  const data = new Map(['meta', 'courses', 'topics', 'slots', 'ifThenPlans', 'workItems', 'sessions', 'events']
    .map((name) => [name, new Map()]));
  let seq = 0;
  const db = {
    async get(store, key) { return data.get(store).get(key); },
    async getAll(store, index, value) {
      const all = [...data.get(store).values()];
      return index === undefined || value === undefined ? all : all.filter((r) => r[index] === value);
    },
    async put(store, record) {
      const copy = { ...record };
      if (store === 'events') {
        if (copy.seq === undefined) copy.seq = seq + 1;
        seq = Math.max(seq, copy.seq);
      }
      data.get(store).set(keyOf(store, copy), copy);
    },
    async bulkPut(store, records) { for (const record of records) await db.put(store, record); },
    async delete(store, key) { data.get(store).delete(key); },
    async clear(store) { data.get(store).clear(); },
    async transaction(stores, mode, fn) { return fn(db); },
    async persist() { return true; },
  };
  for (const [store, records] of Object.entries(seed)) {
    for (const record of records) db.put(store, record);
  }
  return db;
}

const all = (node, match, found = []) => {
  if (node.nodeType !== 1) return found;
  if (match(node)) found.push(node);
  for (const child of node.childNodes) all(child, match, found);
  return found;
};
const buttonNamed = (root, label) => all(root, (n) => n.tagName === 'button' && n.textContent === label)[0];
const inputOf = (root, type, value) => all(root, (n) => n.tagName === 'input' && n.attributes.type === type && (value === undefined || n.value === value))[0];
const until = async (check) => {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 0));
  return check();
};

const meta = Object.entries({
  schemaVersion: 1,
  installId: 'inst-1',
  participantCode: 'P07',
  planCommittedAt: now - 3 * DAY,
  lastBackupAt: null,
  planChangedSinceExport: true,
  icsExportCount: 0,
  theme: 'system',
}).map(([key, value]) => ({ key, value }));
const db = fakeAdapter({
  meta,
  courses: [{ id: 'c1', name: 'Biology', color: 'teal', examDate: '2027-02-10', confidence: 2, targetPercent: 90, createdAt: 1, updatedAt: 1 }],
});
const metaValue = async (key) => (await db.get('meta', key))?.value;

const page = fakePage();
await renderData(page.root, { adapter: db, appVersion: '9.8.7', now: () => now, window: page.window });
const text = () => page.root.textContent;

// §10: prompts, privacy note and version
assert(text().includes('Your plan changed. Add it to your calendar again.'), '§10 the plan-changed prompt is shown');
assert(text().includes('Save a backup so you do not lose your plan.'), 'FR-46 the backup reminder is shown');
assert(text().includes('not encrypted') && text().includes('keep it private'), '§10 the privacy note is shown');
assert(text().includes('Studora 9.8.7'), '§10 the passed app version is shown');
assert(page.themes.at(-1) === 'dark', '§10 the system theme follows the device');

// §11: stats
for (const label of ['Setup time', 'Sessions done', 'Back within 48 hrs', 'Started before 1st final', 'Active days', 'Skips']) {
  assert(text().includes(label), `§11 the ${label} stat is shown`);
}

// §10: calendar export
await buttonNamed(page.root, 'Add to calendar').listeners.click();
assert(page.downloads.at(-1)?.startsWith('studora-plan-'), '§10 the calendar file is downloaded');
assert(!text().includes('Your plan changed.'), '§10 the prompt clears after export');

// §10: save backup, through Web Share when files can be shared
let shared = null;
page.window.File = class { constructor(parts, name) { this.parts = parts; this.name = name; } };
page.window.navigator = { canShare: () => true, share: async (payload) => { shared = payload; } };
await buttonNamed(page.root, 'Save backup').listeners.click();
assert(shared?.files[0].name.startsWith('studora-backup-'), '§10 the backup is shared');
assert((await metaValue('lastBackupAt')) === now, '§10 the backup time is saved');
assert(!text().includes('Save a backup so you do not lose your plan.'), 'FR-46 the reminder clears after a backup');
const backupText = await shared.files[0].parts[0].text();
page.window.File = undefined;

// §10: restore asks for confirmation with a summary
const pick = (content) => inputOf(page.root, 'file').listeners.change({
  target: { files: [{ text: async () => content }], value: 'x' },
});
await db.put('courses', { id: 'extra', name: 'Extra', color: 'blue', examDate: '2027-03-01', confidence: 1, targetPercent: 90, createdAt: 1, updatedAt: 1 });
const cancelled = pick(backupText);
assert(await until(() => buttonNamed(page.root, 'Cancel')), '§10 a confirmation is requested');
assert(text().includes('1 class'), '§10 the confirmation shows the backup summary');
buttonNamed(page.root, 'Cancel').listeners.click();
await cancelled;
assert((await db.getAll('courses')).length === 2 && text().includes('Restore cancelled'), '§10 cancelling changes nothing');

const accepted = pick(backupText);
assert(await until(() => buttonNamed(page.root, 'Restore this backup')), '§10 confirmation is offered again');
buttonNamed(page.root, 'Restore this backup').listeners.click();
await accepted;
assert((await db.getAll('courses')).length === 1 && text().includes('Backup restored.'), '§10 a confirmed restore replaces the data');

await pick('{ not json');
assert(text().includes('could not be read') && text().includes('unchanged'), '§10 a bad file shows a plain message');

// §10: theme choice
for (const value of ['light', 'dark', 'system']) {
  assert(Boolean(inputOf(page.root, 'radio', value)), `§10 the ${value} theme choice is offered`);
}
await inputOf(page.root, 'radio', 'light').listeners.change();
assert((await metaValue('theme')) === 'light' && page.themes.at(-1) === 'light', '§10 the chosen theme is saved and applied');

// §11: stats export
await buttonNamed(page.root, 'Export stats').listeners.click();
assert(page.downloads.at(-1)?.startsWith('studora-stats-P07-') && page.downloads.at(-1).endsWith('.csv'), '§11 the stats CSV is downloaded');

// §13: static checks on the owned source file
const source = readFileSync(new URL('../src/ui/screens/dataScreen.mjs', import.meta.url), 'utf8');
assert(source.startsWith('// @ts-check'), '§13 dataScreen.mjs starts with // @ts-check');
assert(!source.includes('version.mjs'), '§10 dataScreen does not import version.mjs');
