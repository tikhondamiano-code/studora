// Module exportService. Covers FR-42 (delivery and file names), FR-43 (re-export prompt), T-63, T-64,
// §10 (calendar export), §11 (ics_exported event) and §13 (Node tests, memory backend, injected time).
process.env.TZ = 'America/New_York';

import { assert } from './_assert.mjs';
import { freshDb, readAll } from './_db.mjs';
import { readFileSync } from 'node:fs';
import { saveFinals, saveAvailability, saveIfThen, startOnboarding } from '../src/services/setupService.mjs';
import { commitPlan, editAfterCommit } from '../src/services/planService.mjs';
import { unfold } from '../src/core/ics.mjs';
import { exportCalendar } from '../src/services/exportService.mjs';
import { chooseDelivery, icsFileName, backupFileName, statsFileName, downloadBlob } from '../src/platform/files.mjs';
import { canShareFiles, shareFiles } from '../src/platform/share.mjs';

const rows = async (db, store) => {
  const found = await readAll(db, store);
  return Array.isArray(found) ? found : found[store];
};
const metaValue = async (db, key) => (await rows(db, 'meta')).find((r) => r.key === key)?.value;
const exportsLogged = async (db) => (await rows(db, 'events')).filter((e) => e.type === 'ics_exported');

// T-63: delivery choice
assert(chooseDelivery(true) === 'share', 'T-63: share when files can be shared');
assert(chooseDelivery(false) === 'download', 'T-63: download otherwise');

// T-63: file names use the local date (late evening is already the next day in UTC)
const late = new Date(2027, 0, 4, 23, 59).getTime();
assert(icsFileName(late) === 'studora-plan-2027-01-04.ics', 'T-63: calendar file name');
assert(backupFileName(late) === 'studora-backup-2027-01-04.json', 'T-63: backup file name');
assert(statsFileName('P07', late) === 'studora-stats-P07-2027-01-04.csv', 'T-63: stats file name');
assert(icsFileName(new Date(2027, 0, 5, 0, 0)) === 'studora-plan-2027-01-05.ics', 'T-63: a Date at local midnight');

// FR-42: share wrappers
const files = [{ name: 'a.ics' }];
let shared = null;
const nav = { canShare: (data) => data.files === files, share: async (data) => { shared = data; } };
assert(canShareFiles(nav, files) === true, 'FR-42: canShareFiles asks navigator.canShare with the files');
assert(canShareFiles(nav, []) === false, 'FR-42: a refusal is false');
for (const bad of [undefined, {}, { share: nav.share }, { canShare: () => true }, { share: nav.share, canShare: () => { throw new Error('no'); } }]) {
  assert(canShareFiles(bad, files) === false, 'FR-42: unsupported or failing browsers cannot share');
}
await shareFiles(nav, files);
assert(shared?.files === files, 'FR-42: shareFiles passes the files to navigator.share');

// FR-42: download through a fake document
const steps = [];
const link = { click: () => steps.push('click'), remove: () => steps.push('remove') };
const doc = {
  defaultView: {
    URL: { createObjectURL: () => 'blob:1', revokeObjectURL: (url) => steps.push(`revoke ${url}`) },
    setTimeout: (fn) => fn(),
  },
  body: { appendChild: () => steps.push('append') },
  createElement: () => link,
};
downloadBlob(doc, new Blob(['x']), 'x.ics');
assert(link.href === 'blob:1' && link.download === 'x.ics', 'FR-42: the link carries the URL and file name');
assert(steps.join() === 'append,click,remove,revoke blob:1', 'FR-42: the link is clicked, removed and the URL revoked');

// T-64: export, then a rebuild that moves sessions
const now = new Date(2027, 0, 4, 8, 0).getTime();
const courses = [{ id: 'c1', name: 'Biology', color: 'teal', examDate: '2027-01-25', confidence: 2 }];
const topics = [
  { id: 't1', courseId: 'c1', name: 'Cells', order: 0, confidence: 2 },
  { id: 't2', courseId: 'c1', name: 'Genes', order: 1, confidence: 2 },
];
const slots = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ id: `s${weekday}`, weekday, start: 960, end: 1080 }));

const db = await freshDb();
await startOnboarding(db, now - 60000);
await saveFinals(db, { courses, topics }, now);
await saveAvailability(db, { slots, maxSessionsPerDay: 2 }, now);
await saveIfThen(db, { wish: '90 percent', obstacle: 'phone', ifText: 'I get home', thenText: 'I study' }, now);
await commitPlan(db, { now, persist: async () => true });
await db.put('meta', { key: 'installId', value: 'inst-1' });
await db.put('meta', { key: 'icsExportCount', value: 0 });
await db.put('meta', { key: 'planChangedSinceExport', value: true });

const delivered = [];
const platform = { deliver: async (file) => { delivered.push(file); } };
await exportCalendar(db, { now, deliver: platform.deliver, appVersion: '9.8.7' });

assert(delivered.length === 1 && delivered[0].fileName === 'studora-plan-2027-01-04.ics', 'FR-42: one file is delivered with the dated name');
assert(delivered[0].type === 'text/calendar', 'FR-42: the file is a calendar');
const lines = unfold(delivered[0].text).split('\r\n');
const scheduled = (await rows(db, 'sessions')).filter((s) => s.status === 'scheduled');
assert(scheduled.length > 0 && lines.filter((l) => l === 'BEGIN:VEVENT').length === scheduled.length, '§10: one event per scheduled session');
assert(scheduled.every((s) => lines.includes(`UID:inst-1-${s.id}`)), '§10: UIDs use the install id');
assert(lines.includes('PRODID:-//Studora//Studora 9.8.7//EN'), '§10: the passed app version is used');
assert(lines.includes('SEQUENCE:0'), '§10: SEQUENCE is the stored export count');
assert(lines.some((l) => l.startsWith('SUMMARY:Learn: ')), '§10: SUMMARY is the session title');
assert(lines.some((l) => l.startsWith('DESCRIPTION:') && l.includes('min)') && l.includes('I get home') && l.includes('I study')), '§10: DESCRIPTION has items and the if-then text');
assert((await metaValue(db, 'icsExportCount')) === 1, 'T-64: the export count goes up');
assert((await metaValue(db, 'planChangedSinceExport')) === false, 'T-64: the changed flag is cleared');
const logged = await exportsLogged(db);
assert(logged.length === 1 && logged[0].at === now, '§11: ics_exported is logged at the passed time');

const startsBefore = scheduled.map((s) => `${s.date}@${s.start}`).sort().join();
await editAfterCommit(db, { slots: slots.map((s) => ({ ...s, start: 1080, end: 1200 })) }, now + 60000);
const startsAfter = (await rows(db, 'sessions')).filter((s) => s.status === 'scheduled').map((s) => `${s.date}@${s.start}`).sort().join();
assert(startsAfter !== startsBefore, 'T-64: the rebuild moves sessions');
assert((await metaValue(db, 'planChangedSinceExport')) === true, 'T-64: a rebuild that moves a session sets the flag again');

// FR-43: a failed delivery keeps the prompt
let message = '';
try {
  await exportCalendar(db, { now: now + 120000, deliver: async () => { throw new Error('cancelled'); } });
} catch (error) {
  message = error.message;
}
assert(message === 'cancelled', 'FR-42: a delivery error reaches the caller');
assert((await metaValue(db, 'planChangedSinceExport')) === true, 'FR-43: a failed delivery keeps the prompt');

await exportCalendar(db, { now: now + 180000, deliver: platform.deliver, appVersion: '9.8.7' });
assert(unfold(delivered.at(-1).text).split('\r\n').includes('SEQUENCE:2'), '§10: SEQUENCE rises with every export');
assert((await metaValue(db, 'icsExportCount')) === 3, 'T-64: every export is counted');
assert((await metaValue(db, 'planChangedSinceExport')) === false, 'T-64: exporting again clears the flag');

// §10: the app version is passed in, never imported
const source = readFileSync(new URL('../src/services/exportService.mjs', import.meta.url), 'utf8');
assert(!source.includes('version.mjs'), '§10: exportService does not import version.mjs');
