// Tests for module `timer`.
// Covers FR-31 (session timer with Pause), T-48, §8 (Session timer with Pause) and §13 (Node tests,
// one file per module, injected time, no real clock reads).
import { assert } from './_assert.mjs';
import { timeLeftMs, pause, resume } from '../src/core/timer.mjs';
import { clock } from '../src/platform/clock.mjs';

const eq = (got, want, msg) => assert(got === want, `${msg}: expected ${want}, got ${got}`);
const MIN = 60000;

// T-48 / FR-31: 25-minute session started at t, paused at t+5, resumed at t+8, read at t+10.
// Run once with an ordinary timestamp and once with t = 0, so a zero timestamp is not read as "unset".
for (const t of [1799161200000, 0]) {
  const started = Object.freeze({
    id: '2027-01-05:s1:0',
    date: '2027-01-05',
    slotId: 's1',
    start: 960,
    minutes: 25,
    courseId: 'bio',
    status: 'in_progress',
    originalDate: '2027-01-05',
    movedCount: 0,
    startedAt: t,
  });

  eq(timeLeftMs(started, t), 25 * MIN, `FR-31 full length at the start (t=${t})`);
  eq(timeLeftMs(started, t + 5 * MIN), 20 * MIN, `FR-31 20 minutes left after 5 (t=${t})`);

  const paused = Object.freeze(pause(started, t + 5 * MIN));
  assert(paused !== started, `FR-31 pause returns a copy (t=${t})`);
  eq(paused.pausedAt, t + 5 * MIN, `FR-31 pause stores pausedAt (t=${t})`);
  eq(paused.status, 'in_progress', `§8 a paused session stays in_progress (t=${t})`);
  assert(!('pausedAt' in started), `FR-31 pause leaves its input unchanged (t=${t})`);

  // T-48: while paused, time left does not change.
  for (const at of [5 * MIN, 5 * MIN + 1, 6 * MIN, 8 * MIN, 600 * MIN]) {
    eq(timeLeftMs(paused, t + at), 20 * MIN, `T-48 time left frozen while paused at +${at} ms (t=${t})`);
  }

  const pausedAgain = pause(paused, t + 7 * MIN);
  eq(pausedAgain.pausedAt, t + 5 * MIN, `FR-31 pausing twice keeps the first pause time (t=${t})`);

  const resumed = Object.freeze(resume(paused, t + 8 * MIN));
  assert(resumed !== paused, `FR-31 resume returns a copy (t=${t})`);
  assert(!('pausedAt' in resumed), `FR-31 resume clears pausedAt (t=${t})`);
  eq(resumed.pausedMs, 3 * MIN, `FR-31 resume adds the pause to pausedMs (t=${t})`);
  eq(paused.pausedAt, t + 5 * MIN, `FR-31 resume leaves its input unchanged (t=${t})`);
  eq(timeLeftMs(resumed, t + 10 * MIN), 18 * MIN, `T-48 18 minutes left at +10 (t=${t})`);

  // T-48: recomputing from the stored fields alone, as after a reload.
  const reloaded = JSON.parse(JSON.stringify(resumed));
  eq(timeLeftMs(reloaded, t + 10 * MIN), 18 * MIN, `T-48 same value from stored fields (t=${t})`);
  const fieldsOnly = { minutes: 25, startedAt: t, pausedMs: 3 * MIN };
  eq(timeLeftMs(fieldsOnly, t + 10 * MIN), 18 * MIN, `T-48 same value from the timer fields alone (t=${t})`);
  const reloadedPaused = JSON.parse(JSON.stringify(paused));
  eq(timeLeftMs(reloadedPaused, t + 30 * MIN), 20 * MIN, `T-48 paused session reloads with the same time left (t=${t})`);

  const resumedAgain = resume(resumed, t + 9 * MIN);
  eq(resumedAgain.pausedMs, 3 * MIN, `FR-31 resuming a running session changes nothing (t=${t})`);

  const twice = resume(pause(resumed, t + 10 * MIN), t + 12 * MIN);
  eq(twice.pausedMs, 5 * MIN, `FR-31 pauses add up (t=${t})`);
  eq(timeLeftMs(twice, t + 12 * MIN), 18 * MIN, `FR-31 second pause does not use session time (t=${t})`);

  eq(timeLeftMs(resumed, t + 28 * MIN), 0, `FR-31 zero at the end (t=${t})`);
  eq(timeLeftMs(resumed, t + 90 * MIN), 0, `FR-31 never below zero (t=${t})`);
}

// A session that has not started has its full length left and cannot be paused.
const idle = { minutes: 25, status: 'scheduled' };
eq(timeLeftMs(idle, 1000), 25 * MIN, 'FR-31 unstarted session has its full length');
assert(!('pausedAt' in pause(idle, 1000)), 'FR-31 pausing an unstarted session sets nothing');

// clock.now() delegates to Date.now at call time. Date.now is faked so no real clock is read (§13).
const realNow = Date.now;
try {
  Date.now = () => 1234;
  eq(clock.now(), 1234, 'FR-31 clock.now() returns the current time');
  Date.now = () => 5678;
  eq(clock.now(), 5678, 'FR-31 clock.now() reads the time on each call');
} finally {
  Date.now = realNow;
}
