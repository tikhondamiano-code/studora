// Module planService. Covers FR-33 (editing after commit), T-50, FR-40 (persistent storage), T-59,
// §6 (plan engine, Make it lighter), §8 (setup plan and full plan screens), §9 (install and persistence),
// §11 (plan events) and §13 (Node tests, memory backend, injected time).
import { assert } from './_assert.mjs';
import { freshDb, readAll } from './_db.mjs';
import { saveFinals, saveAvailability, startOnboarding } from '../src/services/setupService.mjs';
import { previewPlan, commitPlan, editAfterCommit, retryPersistOnBoot } from '../src/services/planService.mjs';
import { requestPersist, isInstalled } from '../src/platform/storage.mjs';
import { renderPlanPreview, renderFullPlan } from '../src/ui/screens/planScreens.mjs';

const rows = async (db, store) => {
  const found = await readAll(db, store);
  return Array.isArray(found) ? found : found[store];
};
const metaValue = async (db, key) => (await rows(db, 'meta')).find((r) => r.key === key)?.value;
const eventsOf = async (db, type) => (await rows(db, 'events')).filter((e) => e.type === type);
const stable = (value) => JSON.stringify(value, (key, v) => (v && typeof v === 'object' && !Array.isArray(v)
  ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
  : v));

assert(typeof renderPlanPreview === 'function' && typeof renderFullPlan === 'function', '§8: planScreens exports both screens');

const now = new Date(2027, 0, 4, 8, 0).getTime();
const courses = [{ id: 'c1', name: 'Biology', color: 'teal', examDate: '2027-01-25', confidence: 2 }];
const topics = [
  { id: 't1', courseId: 'c1', name: 'Cells', order: 0, confidence: 2 },
  { id: 't2', courseId: 'c1', name: 'Genes', order: 1, confidence: 4 },
];
const slots = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ id: `s${weekday}`, weekday, start: 960, end: 1080 }));

const db = await freshDb();
await startOnboarding(db, now - 420000);
await saveFinals(db, { courses, topics }, now);
await saveAvailability(db, { slots, maxSessionsPerDay: 2 }, now);

// §6, §11: preview, normal and lighter
const normal = await previewPlan(db, { now, lighter: false });
assert(normal.sessions.length > 0, '§6: the preview builds sessions');
assert((await rows(db, 'sessions')).length === 0 && (await eventsOf(db, 'plan_lightened')).length === 0, '§6: a normal preview writes nothing');
const light = await previewPlan(db, { now, lighter: true });
assert(!light.items.some((i) => i.id === 't2:review3' && i.sessionId), '§6: the lighter preview has no review 3 of a confident topic');
assert((await eventsOf(db, 'plan_lightened')).length === 1, '§11: Make it lighter logs plan_lightened');
assert((await rows(db, 'sessions')).length === 0, '§6: a lighter preview saves no sessions');

// §9: no retry before onboarding
let calls = 0;
const refuse = async () => { calls += 1; return false; };
await retryPersistOnBoot(db, { persist: refuse, installed: true });
assert(calls === 0, 'T-59: no persist request before onboarding');

// T-59: commit
let doneWhenAsked = false;
await commitPlan(db, {
  now,
  lighter: false,
  persist: async () => {
    doneWhenAsked = (await metaValue(db, 'onboardingDone')) === true;
    return refuse();
  },
});
assert(calls === 1 && doneWhenAsked, 'T-59: completing onboarding calls persist exactly once, after saving');
assert((await metaValue(db, 'persistGranted')) === false, 'T-59: a refusal is saved');
assert((await metaValue(db, 'planCommittedAt')) === now, 'FR-40: planCommittedAt is saved');
assert((await rows(db, 'sessions')).length === normal.sessions.length, '§6: commit writes the sessions');
assert((await rows(db, 'workItems')).length === normal.items.length + normal.dropped.filter((d) => !normal.items.some((i) => i.id === d.id)).length, '§6: commit writes the items');
assert((await eventsOf(db, 'plan_committed')).length === 1, '§11: plan_committed is logged');
const completed = await eventsOf(db, 'onboarding_completed');
assert(completed.length === 1 && completed[0].data.durationSeconds === 420, '§11: onboarding_completed carries the duration');
await commitPlan(db, { now: now + 1000, persist: refuse });
assert(calls === 1 && (await eventsOf(db, 'plan_committed')).length === 1, 'T-59: a repeat commit does nothing');

// T-59: later boots
await retryPersistOnBoot(db, { persist: refuse, installed: false });
assert(calls === 1, 'T-59: no retry in a browser tab');
await retryPersistOnBoot(db, { persist: refuse, installed: true });
assert(calls === 2, 'T-59: an installed boot asks again while refused');
await retryPersistOnBoot(db, { persist: async () => { calls += 1; return true; }, installed: true });
assert(calls === 3 && (await metaValue(db, 'persistGranted')) === true, 'T-59: a grant is saved');
await retryPersistOnBoot(db, { persist: refuse, installed: true });
assert(calls === 3, 'T-59: no request once granted');

// T-50: edits keep done and skipped work
const ordered = (await rows(db, 'sessions')).sort((a, b) => a.date.localeCompare(b.date) || a.start - b.start);
const done = { ...ordered[0], status: 'done', completedAt: now, actualMinutes: 24, selfScore: 80 };
const skipped = { ...ordered[1], status: 'skipped', skipReason: 'other_way' };
await db.put('sessions', done);
await db.put('sessions', skipped);
for (const item of await rows(db, 'workItems')) {
  if (item.sessionId === done.id) await db.put('workItems', { ...item, status: 'done' });
}
const lockedItems = (await rows(db, 'workItems')).filter((i) => i.sessionId === done.id || i.sessionId === skipped.id);
const edits = [
  ['course', { courses: [{ ...courses[0], examDate: '2027-01-20' }] }],
  ['topic', { topics: [...topics, { id: 't3', courseId: 'c1', name: 'Plants', order: 2, confidence: 1 }] }],
  ['slot', { slots: slots.map((s) => ({ ...s, start: 1020, end: 1140 })) }],
];
for (const [index, [what, change]] of edits.entries()) {
  await db.put('meta', { key: 'planChangedSinceExport', value: false });
  await editAfterCommit(db, change, now + 60000);
  const sessions = await rows(db, 'sessions');
  const items = await rows(db, 'workItems');
  for (const locked of [done, skipped]) {
    assert(stable(sessions.find((s) => s.id === locked.id)) === stable(locked), `T-50: ${what} edit keeps the ${locked.status} session`);
  }
  for (const locked of lockedItems) {
    assert(stable(items.find((i) => i.id === locked.id)) === stable(locked), `T-50: ${what} edit keeps item ${locked.id}`);
  }
  assert((await metaValue(db, 'planChangedSinceExport')) === true, `T-50: ${what} edit sets planChangedSinceExport`);
  assert((await eventsOf(db, 'plan_edited')).length === index + 1, `FR-33: ${what} edit logs plan_edited`);
}
assert((await rows(db, 'workItems')).some((i) => i.topicId === 't3'), 'FR-33: the rebuild plans the new topic');
assert((await rows(db, 'sessions')).filter((s) => s.status === 'scheduled').every((s) => s.date < '2027-01-20' && s.start >= 1020), 'FR-33: the rebuild uses the new exam date and slots');

// §9: platform wrappers
assert((await requestPersist({ storage: { persist: async () => true } })) === true, '§9: requestPersist returns a grant');
assert((await requestPersist({})) === false && (await requestPersist(undefined)) === false, '§9: unsupported browsers return false');
assert((await requestPersist({ storage: { persist: async () => { throw new Error('no'); } } })) === false, '§9: a failure returns false');
assert(isInstalled({ matchMedia: () => ({ matches: true }) }) === true, '§9: standalone display mode is installed');
assert(isInstalled({ navigator: { standalone: true } }) === true, '§9: iOS standalone is installed');
assert(isInstalled({ matchMedia: () => ({ matches: false }), navigator: {} }) === false, '§9: a browser tab is not installed');
