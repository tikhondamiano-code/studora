// Module setupService. Covers FR-30 (setup validation and autosave), T-46, T-47,
// §8 (setup continue rules), §11 (onboarding_started event) and §13 (Node tests, memory backend, injected time).
import { assert } from './_assert.mjs';
import { freshDb, readAll } from './_db.mjs';
import {
  validateFinals, validateAvailability, validateIfThen,
  saveFinals, saveAvailability, saveIfThen, startOnboarding,
} from '../src/services/setupService.mjs';
import * as screens from '../src/ui/screens/setupScreens.mjs';

const rows = async (db, store) => {
  const found = await readAll(db, store);
  return Array.isArray(found) ? found : found[store];
};
const metaValue = async (db, key) => (await rows(db, 'meta')).find((r) => r.key === key)?.value;
const rejects = async (fn) => {
  try {
    await fn();
    return false;
  } catch {
    return true;
  }
};

for (const name of ['renderWelcome', 'renderFinals', 'renderAvailability', 'renderIfThen']) {
  assert(typeof screens[name] === 'function', `§8: setupScreens exports ${name}`);
}

// T-46: finals
const today = '2027-01-04';
const course = { id: 'c1', name: 'Biology', color: 'teal', examDate: '2027-01-05', confidence: 2 };
const topic = { id: 't1', courseId: 'c1', name: 'Cells' };
assert(validateFinals([course], [topic], today).ok === true, 'T-46: an exam tomorrow with a topic passes');
assert(validateFinals([], [], today).ok === false, 'T-46: no course is refused');
assert(validateFinals([course], [], today).ok === false, 'T-46: no topic is refused');
assert(validateFinals([course], [{ ...topic, courseId: 'other' }], today).ok === false, 'T-46: a topic of another course does not count');
for (const examDate of ['2027-01-04', '2027-01-03', '2026-12-31', '', '2027-02-30', undefined]) {
  const check = validateFinals([{ ...course, examDate }], [topic], today);
  assert(check.ok === false && check.errors.length > 0, `T-46: exam date ${String(examDate)} is refused`);
}
assert(validateFinals([course, { ...course, id: 'c2', examDate: today }], [topic], today).ok === false, 'T-46: any exam date of today is refused');

// T-46: availability
const slot = (id, weekday) => ({ id, weekday, start: 960, end: 1020 });
const three = [slot('s1', 1), slot('s2', 2), slot('s3', 3)];
assert(validateAvailability(three).ok === true, 'T-46: three slots pass');
assert(validateAvailability(three.slice(0, 2)).ok === false, 'T-46: two slots are refused');
assert(validateAvailability([]).ok === false, 'T-46: no slots are refused');
for (const bad of [{ end: 960 }, { end: 900 }, { start: null }, { weekday: 7 }, { end: 1441 }]) {
  assert(validateAvailability([...three.slice(0, 2), { ...three[2], ...bad }]).ok === false, `T-46: refuses slot ${JSON.stringify(bad)}`);
}

// T-46: if-then
const plan = { wish: '90 percent', obstacle: 'phone', ifText: 'I get home', thenText: 'I study' };
assert(validateIfThen(plan).ok === true, 'T-46: if and then text pass');
for (const bad of [{ ifText: '' }, { ifText: '   ' }, { thenText: '' }, { thenText: undefined }]) {
  assert(validateIfThen({ ...plan, ...bad }).ok === false, `T-46: refuses ${JSON.stringify(bad)}`);
}

// §11: onboarding_started
const db = await freshDb();
await startOnboarding(db, 1000);
const started = (await rows(db, 'events')).filter((e) => e.type === 'onboarding_started');
assert(started.length === 1 && started[0].at === 1000, '§11: startOnboarding logs onboarding_started once at the passed time');

// T-47: each step survives a fresh read
await saveFinals(db, { courses: [course], topics: [topic] }, 2000);
let courses = await rows(db, 'courses');
let topics = await rows(db, 'topics');
assert(courses.length === 1 && courses[0].name === 'Biology' && courses[0].examDate === '2027-01-05', 'T-47: the course is saved');
assert(courses[0].targetPercent === 90 && courses[0].createdAt === 2000 && courses[0].updatedAt === 2000, 'T-47: course defaults and times are set');
assert(topics.length === 1 && topics[0].name === 'Cells' && topics[0].order === 0 && topics[0].confidence === 2, 'T-47: the topic is saved with the course confidence');
await saveFinals(db, { courses: [course], topics: [topic] }, 3000);
courses = await rows(db, 'courses');
assert(courses.length === 1 && courses[0].createdAt === 2000 && courses[0].updatedAt === 3000, 'T-47: saving again keeps createdAt and adds no duplicate');
await saveFinals(db, { courses: [course], topics: [] }, 3500);
topics = await rows(db, 'topics');
assert(topics.length === 0, 'T-47: a removed topic stays removed');

await saveAvailability(db, { slots: three, maxSessionsPerDay: 3 }, 4000);
assert((await rows(db, 'slots')).length === 3, 'T-47: slots are saved');
assert((await metaValue(db, 'maxSessionsPerDay')) === 3, 'T-47: maxSessionsPerDay is saved');
assert(await rejects(() => saveAvailability(db, { slots: [], maxSessionsPerDay: 4 }, 4100)), 'T-47: a daily cap of 4 is refused');
assert((await rows(db, 'slots')).length === 3, 'T-47: a refused save writes nothing');
await saveAvailability(db, { slots: three.slice(0, 1), sessionMinutes: 30 }, 4200);
assert((await rows(db, 'slots')).length === 1, 'T-47: removed slots stay removed');
assert((await metaValue(db, 'maxSessionsPerDay')) === 3 && (await metaValue(db, 'sessionMinutes')) === 30, 'T-47: only passed settings change');

await saveIfThen(db, plan, 5000);
await saveIfThen(db, { ...plan, thenText: 'I do one session' }, 6000);
const plans = await rows(db, 'ifThenPlans');
assert(plans.length === 1 && plans[0].thenText === 'I do one session', 'T-47: the if-then plan is saved and updated in place');
assert(plans[0].active === true && plans[0].createdAt === 5000 && typeof plans[0].id === 'string', 'T-47: the saved plan is active and keeps createdAt');
