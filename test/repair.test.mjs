// Tests for module `repair` (spec Section 7).
// Covers FR-23, T-36, T-37, T-38, T-76. Context: §6 (strict spacing, locked work), §7 (repair steps), §13 (testing).
import { assert } from './_assert.mjs';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { repairPlan } from '../src/core/repair.mjs';
import { computeRisk } from '../src/core/risk.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = dirname(here);
const fixture = (name) => JSON.parse(readFileSync(join(here, 'fixtures', `${name}.json`), 'utf8'));
const clone = (x) => JSON.parse(JSON.stringify(x));
const canon = (x) => JSON.stringify(x, (_k, v) => (v && typeof v === 'object' && !Array.isArray(v)
  ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]]))
  : v));
const same = (a, b) => canon(a) === canon(b);
const byItem = (a, b) => (a.itemId < b.itemId ? -1 : a.itemId > b.itemId ? 1 : 0);
const dateOf = (res, itemId) => {
  const item = res.items.find((i) => i.id === itemId);
  const session = item && res.sessions.find((s) => s.id === item.sessionId);
  return session ? session.date : null;
};

// T-36 (FR-23): one-miss
{
  const fx = fixture('one-miss');
  const input = clone(fx.input);
  const res = repairPlan(input);
  assert(same(input, fx.input), 'FR-23 repairPlan does not mutate its input');
  assert(res.rebuilt === false, 'T-36 one-miss needs no rebuild');
  for (const [itemId, sessionId] of Object.entries(fx.expected.itemSessions)) {
    const item = res.items.find((i) => i.id === itemId);
    assert(item && item.sessionId === sessionId, `T-36 ${itemId} moves to ${sessionId}, got ${item && item.sessionId}`);
    assert(dateOf(res, itemId) === fx.expected.catchUpDate, `T-36 ${itemId} lands on the earliest catch-up day`);
  }
  for (const old of fx.input.plan.sessions) {
    const now = res.sessions.find((s) => s.id === old.id);
    if (fx.input.missedSessionIds.includes(old.id)) {
      assert(now && now.status === 'missed' && now.date === old.date, `FR-23 ${old.id} is kept as missed`);
    } else {
      assert(same(now, old), `T-36 uninvolved session ${old.id} keeps its id and date`);
    }
  }
  assert(res.sessions.length === fx.input.plan.sessions.length + 1, 'T-36 exactly one new catch-up session');
  for (const old of fx.input.plan.items) {
    if (old.id in fx.expected.itemSessions) continue;
    assert(same(res.items.find((i) => i.id === old.id), old), `T-36 uninvolved item ${old.id} is unchanged`);
  }
  assert(same([...res.diff.moves].sort(byItem), fx.expected.moves), `T-36 diff lists each move, got ${JSON.stringify(res.diff.moves)}`);
  assert(same(res.diff.riskChanges, []), 'T-36 no course changes status');
  assert(same(res.risk, fx.expected.risk), 'T-36 course stays on track');
}

// T-37: a missed learn drags its remaining reviews along under strict spacing (§6 step 8)
{
  const item = (kind, minutes, earliest, deadline, sessionId) => ({ id: `t1:${kind}`, courseId: 'A', topicId: 't1', kind, minutes, earliest, deadline, sessionId, status: 'planned' });
  const session = (date, slotId) => ({ id: `${date}:${slotId}:0`, date, slotId, start: 960, minutes: 25, courseId: 'A', status: 'scheduled', originalDate: date, movedCount: 0 });
  const sessions = [session('2027-01-05', 's2'), session('2027-01-06', 's3'), session('2027-01-08', 's5'), session('2027-01-12', 's2')];
  const res = repairPlan({
    plan: {
      sessions,
      items: [
        item('learn', 20, '2027-01-05', '2027-01-18', sessions[0].id),
        item('review1', 15, '2027-01-06', '2027-01-19', sessions[1].id),
        item('review2', 10, '2027-01-08', '2027-01-19', sessions[2].id),
        item('review3', 5, '2027-01-12', '2027-01-19', sessions[3].id),
      ],
      bufferDates: ['2027-01-09', '2027-01-15'],
    },
    missedSessionIds: [sessions[0].id],
    today: '2027-01-06',
    nowMinutes: 0,
    courses: [{ id: 'A', name: 'Biology', color: 'teal', examDate: '2027-01-20', confidence: 2, targetPercent: 90, createdAt: 0, updatedAt: 0 }],
    topics: [{ id: 't1', courseId: 'A', name: 'Cells', order: 0, confidence: 2 }],
    slots: [0, 1, 2, 3, 4, 5, 6].map((w) => ({ id: `s${w}`, weekday: w, start: 960, end: 1035 })),
    settings: { sessionMinutes: 25, maxSessionsPerDay: 2 },
  });
  const dates = ['learn', 'review1', 'review2', 'review3'].map((k) => dateOf(res, `t1:${k}`));
  assert(res.rebuilt === false, 'T-37 repair fits without a rebuild');
  assert(dates[0] === '2027-01-09', `T-37 the missed learn lands on the catch-up day, got ${dates[0]}`);
  assert(dates.every((d, i) => d !== null && d < '2027-01-20' && (i === 0 || d > dates[i - 1])), `T-37 reviews stay strictly after the previous item: ${dates}`);
  assert(res.items.every((i) => i.id === 't1:learn' || i.earliest > dates[0]), 'T-37 review earliest days are recomputed');
}

// T-38 (FR-23): no-room falls back to a rebuild
{
  const fx = fixture('no-room');
  const res = repairPlan(clone(fx.input));
  assert(res.rebuilt === true, 'T-38 no-room rebuilds');
  for (const id of fx.expected.lockedSessionIds) {
    assert(same(res.sessions.find((s) => s.id === id), fx.input.plan.sessions.find((s) => s.id === id)), `T-38 locked session ${id} is unchanged`);
  }
  for (const id of fx.expected.lockedItemIds) {
    assert(same(res.items.find((i) => i.id === id), fx.input.plan.items.find((i) => i.id === id)), `T-38 locked item ${id} is unchanged`);
  }
  assert(same(res.risk, computeRisk(res.items, fx.input.courses)), 'T-38 risk is recomputed from the rebuilt items');
  assert(res.risk.A === 'at_risk', `T-38 course A is at risk, got ${res.risk.A}`);
  assert(res.diff.riskChanges.some((c) => same(c, fx.expected.riskChange)), 'T-38 diff reports the status change');
  assert(res.diff.moves.some((m) => same(m, fx.expected.move)), 'T-38 diff reports the learn that no longer fits');
  assert(res.sessions.some((s) => s.id === fx.input.missedSessionIds[0] && s.status === 'missed'), 'FR-23 the missed session is kept as history');
}

// T-76: no clock reads or randomness
{
  const source = readFileSync(join(root, 'src', 'core', 'repair.mjs'), 'utf8');
  for (const banned of ['Date.now', 'new Date(', 'Math.random', 'crypto.randomUUID']) {
    assert(!source.includes(banned), `T-76 repair.mjs contains no ${banned}`);
  }
}
