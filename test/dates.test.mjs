// PINNED acceptance test for module `dates` (hand-written from spec Section 5; read-only for the build).
// Covers FR-7: T-11, T-12, T-13, T-14, T-15, T-16.
// Local-time checks run in America/New_York, set here before any Date is created (Section 13).
process.env.TZ = 'America/New_York';

import { assert } from './_assert.mjs';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import * as D from '../src/core/dates.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const eq = (got, want, msg) => assert(got === want, `${msg}: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);

// src/types.mjs is part of this module: it must load in Node and hold typedefs only.
await import('../src/types.mjs');
assert(readFileSync(join(root, 'src', 'types.mjs'), 'utf8').includes('@typedef'), 'dates module: src/types.mjs holds @typedef comments');

for (const fn of ['addDays', 'diffDays', 'weekday', 'todayLocal', 'minutesOfDay', 'toUtcStamp']) {
  assert(typeof D[fn] === 'function', `FR-7: dates.mjs exports ${fn}()`);
}

// T-11: month and year rollover
eq(D.addDays('2026-12-31', 1), '2027-01-01', 'T-11 addDays year rollover');
eq(D.addDays('2027-03-01', -1), '2027-02-28', 'T-11 addDays back across a month end');
eq(D.diffDays('2026-12-25', '2027-01-08'), 14, 'T-11 diffDays across a year end');
eq(D.diffDays('2027-01-08', '2026-12-25'), -14, 'T-11 diffDays is signed (b before a)');
eq(D.addDays('2027-01-31', 1), '2027-02-01', 'T-11 addDays month rollover');

// T-12: leap days
eq(D.addDays('2028-02-28', 1), '2028-02-29', 'T-12 addDays into a leap day');
eq(D.addDays('2028-02-29', 1), '2028-03-01', 'T-12 addDays out of a leap day');
eq(D.addDays('2027-02-28', 1), '2027-03-01', 'T-12 addDays in a non-leap year');
eq(D.weekday('2028-02-29'), 2, 'T-12 weekday of 2028-02-29 is Tuesday');
eq(D.weekday('2027-01-03'), 0, 'T-12 weekday 0 is Sunday');

// T-13: daylight saving, both directions (spring forward Mar 14 2027, fall back Nov 7 2027)
eq(D.diffDays('2027-03-13', '2027-03-15'), 2, 'T-13 diffDays across spring forward');
eq(D.diffDays('2027-11-06', '2027-11-08'), 2, 'T-13 diffDays across fall back');
eq(D.addDays('2027-03-13', 1), '2027-03-14', 'T-13 addDays into spring-forward day');
eq(D.addDays('2027-03-14', 1), '2027-03-15', 'T-13 addDays out of spring-forward day');
eq(D.addDays('2027-11-06', 1), '2027-11-07', 'T-13 addDays into fall-back day');
eq(D.addDays('2027-11-07', 1), '2027-11-08', 'T-13 addDays out of fall-back day');
eq(D.addDays('2027-03-15', -2), '2027-03-13', 'T-13 addDays backwards across spring forward');
eq(D.addDays('2027-11-08', -2), '2027-11-06', 'T-13 addDays backwards across fall back');
eq(D.weekday('2027-03-14'), 0, 'T-13 weekday on spring-forward day (Sunday)');

// T-14: midnight boundary in local time
const lastMs = new Date(2027, 0, 4, 23, 59, 59, 999);
const firstMs = new Date(2027, 0, 5, 0, 0, 0, 0);
eq(D.todayLocal(lastMs), '2027-01-04', 'T-14 todayLocal at 23:59:59.999 on Jan 4');
eq(D.todayLocal(firstMs), '2027-01-05', 'T-14 todayLocal at 00:00:00.000 on Jan 5');
eq(D.minutesOfDay(lastMs), 1439, 'T-14 minutesOfDay at 23:59:59.999');
eq(D.minutesOfDay(firstMs), 0, 'T-14 minutesOfDay at midnight');

// T-15: UTC conversion across daylight saving
eq(D.toUtcStamp('2027-03-13', 540), '20270313T140000Z', 'T-15 9:00 EST before spring forward');
eq(D.toUtcStamp('2027-03-14', 540), '20270314T130000Z', 'T-15 9:00 EDT on spring-forward day');
eq(D.toUtcStamp('2027-11-06', 540), '20271106T130000Z', 'T-15 9:00 EDT before fall back');
eq(D.toUtcStamp('2027-11-07', 540), '20271107T140000Z', 'T-15 9:00 EST on fall-back day');
eq(D.toUtcStamp('2027-01-04', 1439), '20270105T045900Z', 'T-15 23:59 local is the next UTC day');

// T-16: a skipped local time (2:30 a.m. Mar 14) and a repeated one (1:30 a.m. Nov 7)
const STAMP = /^\d{8}T\d{6}Z$/;
for (const [date, mins, allowed] of [
  ['2027-03-14', 150, ['20270314T063000Z', '20270314T073000Z']],   // 2:30 read as EDT or EST
  ['2027-11-07', 90, ['20271107T053000Z', '20271107T063000Z']],    // 1:30 read as EDT or EST
]) {
  let a = null, b = null, threw = false;
  try { a = D.toUtcStamp(date, mins); b = D.toUtcStamp(date, mins); } catch { threw = true; }
  assert(!threw, `T-16 toUtcStamp(${date}, ${mins}) does not throw`);
  assert(typeof a === 'string' && STAMP.test(a), `T-16 toUtcStamp(${date}, ${mins}) is a valid stamp, got ${a}`);
  assert(a === b, `T-16 toUtcStamp(${date}, ${mins}) is the same on every run`);
  assert(allowed.includes(String(a)), `T-16 toUtcStamp(${date}, ${mins}) is one of ${allowed.join(' or ')}, got ${a}`);
}
