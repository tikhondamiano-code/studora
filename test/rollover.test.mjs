// Tests for module `rollover` (spec Section 7 and Section 13).
// Covers: FR-21, FR-24, T-34, T-39, §7, §13.
// Time is injected; these tests never read the real clock.
import { assert } from './_assert.mjs';
import { checkRollover, classifyRecovery } from '../src/core/rollover.mjs';

const today = '2027-03-02';
const statuses = ['scheduled', 'in_progress', 'done', 'missed', 'skipped'];
const make = (date, status, n = 0) => ({
  id: `${date}:slot:${n}`, date, slotId: 'slot', start: 960, minutes: 25,
  courseId: 'c', status, originalDate: date, movedCount: 0,
});

// FR-21 / T-34: past, present and future sessions in every status.
const sessions = ['2027-02-28', '2027-03-01', today, '2027-03-03']
  .flatMap((date) => statuses.map((status, n) => make(date, status, n)));
const snapshot = JSON.stringify(sessions);
const first = checkRollover({ sessions, today, lastRolloverDate: '2027-02-27' });
const wantIds = ['2027-02-28:slot:0', '2027-02-28:slot:1', '2027-03-01:slot:0', '2027-03-01:slot:1'];
assert(JSON.stringify(first.changed.map((s) => s.id).sort()) === JSON.stringify(wantIds),
  'T-34 marks exactly the past scheduled and in_progress sessions');
assert(first.changed.every((s) => s.status === 'missed'), 'T-34 changed sessions are missed');
assert(first.events.length === first.changed.length, 'T-34 one event per change');
assert(first.changed.every((s) => first.events.filter((e) =>
  e.type === 'session_missed' && e.data.sessionId === s.id && e.data.reason === 'rollover').length === 1),
  'T-34 each change has its session_missed rollover event');
assert(first.lastRolloverDate === today, 'FR-21 records the rollover date');
assert(JSON.stringify(sessions) === snapshot, 'FR-21 input sessions are not mutated');

const updated = sessions.map((s) => first.changed.find((c) => c.id === s.id) ?? s);
for (const list of [updated, sessions]) {
  const second = checkRollover({ sessions: list, today, lastRolloverDate: first.lastRolloverDate });
  assert(second.changed.length === 0 && second.events.length === 0, 'T-34 second call on the same day changes nothing');
  assert(second.lastRolloverDate === today, 'T-34 second call keeps the rollover date');
}

// FR-24 / T-39: recovery screen state. The run crosses a month end.
const onTrack = { c: 'on_track' };
const atRisk = { c: 'at_risk' };
const classify = (list, riskAfter = onTrack) =>
  classifyRecovery({ sessions: list, riskBefore: onTrack, riskAfter, today });
const four = ['2027-02-26', '2027-02-27', '2027-02-28', '2027-03-01'].map((d) => make(d, 'missed'));
const three = four.slice(1);

assert(classify(four) === 'welcome_back', 'T-39 four missed-only days give welcome_back');
assert(classify([...four].reverse(), atRisk) === 'welcome_back', 'T-39 long absence wins over risk, in any order');
assert(classify(three) === 'moved_on_track', 'T-39 three days do not give welcome_back');
assert(classify(three, atRisk) === 'moved_at_risk', 'T-39 at-risk course gives moved_at_risk');
assert(classifyRecovery({ sessions: three, riskBefore: atRisk, riskAfter: atRisk, today }) === 'moved_at_risk',
  'FR-24 a course still at risk is not reported as on track');
for (const status of ['done', 'skipped']) {
  assert(classify([...four, make('2027-02-27', status, 1)]) === 'moved_on_track',
    `T-39 a ${status} session on one of the days prevents welcome_back`);
  assert(classify([...four, make(today, status, 1)]) === 'moved_on_track',
    `FR-24 an absence followed by a ${status} session is over`);
  assert(classify([make('2027-02-25', status, 1), ...four]) === 'welcome_back',
    `FR-24 a ${status} session before the absence does not hide it`);
}
const gap = ['2027-02-24', '2027-02-25', '2027-02-27', '2027-02-28'].map((d) => make(d, 'missed'));
assert(classify(gap) === 'moved_on_track', 'T-39 days must be consecutive');
assert(classify([...three, make('2027-03-01', 'missed', 1)]) === 'moved_on_track',
  'T-39 several misses on one day count as one day');
