// PINNED acceptance test for module `plan` (hand-written from spec Section 6; read-only for the build).
// Covers FR-8, FR-9, FR-10, FR-11, FR-12, FR-13, FR-14, FR-15, FR-16, FR-17, FR-18, FR-19, FR-20:
// T-17, T-18, T-19, T-20, T-21, T-22, T-23, T-24, T-25, T-26, T-27, T-28,
// T-29, T-30, T-31, T-32, T-33. Context: §6, §13.
// Interface under test (also stated in the plan scope):
//   buildPlan(input: PlanInput) -> PlanResult                       (src/core/plan.mjs)
//   sessionTitle(sessionItems, topics, courses) -> string           (src/core/plan.mjs; titled from sessionItems[0])
//   computeRisk(items, courses) -> { [courseId]: 'on_track'|'at_risk' }   (src/core/risk.mjs)
// Item ids are '<topicId>:<kind>' or '<courseId>:final'. PlanResult.items holds the planned items (placed or
// unplaced); PlanResult.dropped holds the dropped ones. Tests read placement only through sessionId -> session.date.
import { assert } from './_assert.mjs';
import { deepEqual } from './_eq.mjs';
import { rand, int, pick } from './_rand.mjs';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { buildPlan, sessionTitle } from '../src/core/plan.mjs';
import { computeRisk } from '../src/core/risk.mjs';
import { addDays, diffDays, weekday } from '../src/core/dates.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = dirname(here);
const fixture = (n) => JSON.parse(readFileSync(join(here, 'fixtures', `${n}.json`), 'utf8'));
const clone = (x) => JSON.parse(JSON.stringify(x));
const SEEDS = 500;

assert(typeof buildPlan === 'function' && typeof sessionTitle === 'function', 'FR-8: plan.mjs exports buildPlan() and sessionTitle()');
assert(typeof computeRisk === 'function', 'FR-16: risk.mjs exports computeRisk()');

// ---------- helpers ----------
const course = (id, examDate, confidence = 2, name = `Course ${id}`) => ({ id, name, color: 'blue', examDate, confidence, targetPercent: 90, createdAt: 0, updatedAt: 0 });
const topic = (id, courseId, order, confidence, name = `Topic ${id}`) => ({ id, courseId, name, order, ...(confidence ? { confidence } : {}) });
const daily = (start, end) => [0, 1, 2, 3, 4, 5, 6].map((w) => ({ id: `s${w}`, weekday: w, start, end }));
const input = (o) => ({ nowMinutes: 0, settings: { sessionMinutes: 25, maxSessionsPerDay: 2 }, locked: { sessions: [], items: [] }, ...o });
function view(res) {
  const byId = new Map(res.sessions.map((s) => [s.id, s]));
  const dateOf = (itemId) => { const it = res.items.find((i) => i.id === itemId); const s = it && it.sessionId ? byId.get(it.sessionId) : null; return s ? s.date : null; };
  const droppedIds = new Set(res.dropped.map((i) => i.id));
  return { byId, dateOf, droppedIds };
}
function hasCapacity(inp, d) {
  if (inp.settings.maxSessionsPerDay < 1) return false;
  return inp.slots.some((s) => s.weekday === weekday(d) && Math.floor((s.end - (d === inp.today ? Math.max(s.start, inp.nowMinutes) : s.start)) / inp.settings.sessionMinutes) >= 1);
}
function expectedBuffers(inp) {
  const last = inp.courses.map((c) => c.examDate).sort().at(-1);
  const end = addDays(last, -1);
  const n = diffDays(inp.today, end) + 1;
  const eves = new Set(inp.courses.map((c) => addDays(c.examDate, -1)));
  const out = [];
  for (let b = 0; b < n; b += 6) {
    let pickD = null;
    for (let i = b; i < Math.min(b + 6, n); i++) { const d = addDays(inp.today, i); if (hasCapacity(inp, d) && !eves.has(d)) pickD = d; }
    if (pickD) out.push(pickD);
  }
  return out;
}
const KIND_RANK = { learn: 0, review1: 1, review2: 2, review3: 3 };
function randomInput(r, today) {
  const nC = int(r, 1, 4), courses = [], topics = [];
  for (let c = 0; c < nC; c++) {
    const id = `c${c}`;
    courses.push(course(id, addDays(today, int(r, 2, 30)), int(r, 1, 5)));
    const nT = int(r, 1, 4);
    for (let t = 0; t < nT; t++) topics.push(topic(`${id}t${t}`, id, t, r() < 0.8 ? int(r, 1, 5) : undefined));
  }
  const slots = [];
  for (let w = 0; w < 7; w++) {
    if (r() < 0.25) continue;
    const k = int(r, 1, 2);
    for (let j = 0; j < k; j++) { const start = int(r, 14, 20) * 60 + pick(r, [0, 15, 30]); slots.push({ id: `w${w}j${j}`, weekday: w, start, end: start + pick(r, [20, 25, 30, 45, 50, 60, 90, 120]) }); }
  }
  if (!slots.length) slots.push({ id: 'w1j0', weekday: 1, start: 960, end: 1020 });
  return input({ today, nowMinutes: int(r, 0, 1439), courses, topics, slots, settings: { sessionMinutes: 25, maxSessionsPerDay: int(r, 1, 3) } });
}

// ---------- T-18: deterministic, no clock or randomness ----------
{
  const two = fixture('two-courses').input;
  const a = buildPlan(clone(two)), b = buildPlan(clone(two));
  assert(deepEqual(a, b), 'T-18 two builds of the same input (two-courses) are deep-equal');
  const r = rand(18);
  let same = true;
  for (let i = 0; i < 20; i++) { const inp = randomInput(r, '2027-01-04'); if (!deepEqual(buildPlan(clone(inp)), buildPlan(clone(inp)))) same = false; }
  assert(same, 'T-18 20 random inputs each build deep-equal twice');
  const strip = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  for (const f of ['plan.mjs', 'risk.mjs']) {
    const src = strip(readFileSync(join(root, 'src', 'core', f), 'utf8'));
    for (const bad of ['Date.now', 'new Date(', 'Math.random', 'crypto.randomUUID']) {
      assert(!src.includes(bad), `T-18 src/core/${f} contains no ${bad}`);
    }
  }
}

// ---------- T-19: window and capacity on day 0 ----------
{
  const today = '2027-01-04';
  const courses = ['A', 'B', 'C', 'D'].map((id) => course(id, addDays(today, 20)));
  const topics = courses.map((c) => topic(`${c.id}1`, c.id, 0, 1));
  const slots = [0, 1, 2, 3, 4, 5, 6].map((w) => ({ id: `s${w}`, weekday: w, start: 1020, end: 1110 }));
  for (const [now, want] of [[960, 3], [1060, 2], [1090, 0]]) {
    const res = buildPlan(input({ today, nowMinutes: now, courses, topics, slots, settings: { sessionMinutes: 25, maxSessionsPerDay: 3 } }));
    const todays = res.sessions.filter((s) => s.date === today);
    assert(todays.length === want, `T-19 nowMinutes ${now}: room for ${want} sessions today (4 courses each want one), got ${todays.length}`);
    assert(todays.every((s) => s.start >= now && s.start + s.minutes <= 1110), `T-19 nowMinutes ${now}: today's sessions start after now and end by 18:30`);
  }
}

// ---------- T-20, T-21, T-22, T-25: invariants over 500 seeded random inputs ----------
{
  const fails = { t20: [], t21: [], t22: [], t25: [] };
  for (let seed = 1; seed <= SEEDS; seed++) {
    const r = rand(seed);
    const inp = randomInput(r, addDays('2027-01-04', int(r, 0, 60)));
    const res = buildPlan(clone(inp));
    const { byId, droppedIds } = view(res);
    const exam = Object.fromEntries(inp.courses.map((c) => [c.id, c.examDate]));
    const perDay = {}, perSession = {};
    for (const s of res.sessions) {
      perDay[s.date] = (perDay[s.date] || 0) + 1;
      if (s.date >= exam[s.courseId] || s.date < inp.today) fails.t20.push(`seed ${seed}: session ${s.id} on ${s.date}, exam ${exam[s.courseId]}`);
      const slot = inp.slots.find((x) => x.id === s.slotId);
      if (!slot || slot.weekday !== weekday(s.date) || s.start < slot.start || s.start + s.minutes > slot.end || (s.date === inp.today && s.start < inp.nowMinutes)) fails.t20.push(`seed ${seed}: session ${s.id} outside its slot or before now`);
    }
    for (const [d, n] of Object.entries(perDay)) if (n > inp.settings.maxSessionsPerDay) fails.t20.push(`seed ${seed}: ${n} sessions on ${d}`);
    for (const it of res.items) {
      if (!it.sessionId) continue;
      const s = byId.get(it.sessionId);
      if (!s) { fails.t20.push(`seed ${seed}: item ${it.id} points to a missing session`); continue; }
      if (s.courseId !== it.courseId) fails.t20.push(`seed ${seed}: item ${it.id} in another course's session`);
      perSession[s.id] = (perSession[s.id] || 0) + it.minutes;
    }
    for (const [sid, m] of Object.entries(perSession)) if (m > inp.settings.sessionMinutes) fails.t20.push(`seed ${seed}: session ${sid} holds ${m} min`);
    // T-21
    const want = expectedBuffers(inp);
    if (!deepEqual(res.bufferDates, want)) fails.t21.push(`seed ${seed}: bufferDates ${JSON.stringify(res.bufferDates)} != ${JSON.stringify(want)}`);
    // T-22
    const buf = new Set(res.bufferDates);
    for (const s of res.sessions) if (buf.has(s.date)) fails.t22.push(`seed ${seed}: session ${s.id} on catch-up day ${s.date}`);
    // T-25
    for (const t of inp.topics) {
      const placed = res.items.filter((i) => i.topicId === t.id && i.sessionId && !droppedIds.has(i.id)).map((i) => ({ k: KIND_RANK[i.kind], d: byId.get(i.sessionId)?.date })).sort((a, b) => a.k - b.k);
      for (let i = 0; i < placed.length; i++) {
        if (placed[i].d >= exam[t.courseId]) fails.t25.push(`seed ${seed}: ${t.id} item on/after exam`);
        if (i > 0 && !(placed[i].d > placed[i - 1].d)) fails.t25.push(`seed ${seed}: ${t.id} dates not strictly increasing ${JSON.stringify(placed)}`);
      }
    }
  }
  assert(!fails.t20.length, `T-20 cap, session size, exam-date and slot invariants hold over ${SEEDS} seeds: ${fails.t20.slice(0, 3).join('; ')}`);
  assert(!fails.t21.length, `T-21 one catch-up day per 6-day block, the last day with capacity that is not an exam eve, over ${SEEDS} seeds: ${fails.t21.slice(0, 3).join('; ')}`);
  assert(!fails.t22.length, `T-22 no session on a catch-up day after a fresh build: ${fails.t22.slice(0, 3).join('; ')}`);
  assert(!fails.t25.length, `T-25 each topic's placed items have strictly increasing dates, all before the exam: ${fails.t25.slice(0, 3).join('; ')}`);
}

// ---------- T-17: no two items of one topic on one date across DST, month ends and a leap day ----------
{
  const starts = ['2027-03-08', '2027-03-13', '2027-10-28', '2027-11-06', '2028-02-18', '2028-02-28', '2027-01-27', '2027-04-25'];
  const fails = [];
  for (let seed = 1; seed <= SEEDS; seed++) {
    const r = rand(1000 + seed);
    const today = addDays(starts[seed % starts.length], int(r, 0, 3));
    const res = buildPlan(clone(randomInput(r, today)));
    const { byId } = view(res);
    const seen = new Set();
    for (const it of res.items) {
      if (!it.sessionId || !it.topicId) continue;
      const d = byId.get(it.sessionId)?.date;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d)) || addDays(d, 0) !== d) fails.push(`seed ${seed}: invalid date ${d}`);
      const key = `${it.topicId}@${d}`;
      if (seen.has(key)) fails.push(`seed ${seed}: two items of ${it.topicId} on ${d}`);
      seen.add(key);
    }
  }
  assert(!fails.length, `T-17 no two items of one topic share a calendar date across DST, month-end and leap-day windows (${SEEDS} seeds): ${fails.slice(0, 3).join('; ')}`);
}

// ---------- T-23: work items for one course ----------
{
  const today = '2027-01-04', exam = '2027-01-24';
  const res = buildPlan(input({ today, courses: [course('A', exam, 2)], topics: [topic('t1', 'A', 0, 2), topic('t2', 'A', 1, 2), topic('t3', 'A', 2, 4)], slots: daily(900, 1080) }));
  const all = [...res.items, ...res.dropped];
  const of = (k) => all.filter((i) => i.kind === k);
  assert(of('learn').length === 2 && of('learn').every((i) => i.minutes === 20), 'T-23 two learn items of 20 min (the confidence-4 topic has none)');
  assert(!all.some((i) => i.id === 't3:learn'), 'T-23 no learn item for the confidence-4 topic');
  const reviews = all.filter((i) => i.kind.startsWith('review'));
  assert(reviews.length === 9, `T-23 nine reviews (3 per topic), got ${reviews.length}`);
  assert(of('review1').length === 3 && of('review1').every((i) => i.minutes === 15), 'T-23 review 1 items are 15 min');
  assert(of('review2').length === 3 && of('review2').every((i) => i.minutes === 10), 'T-23 review 2 items are 10 min');
  assert(of('review3').length === 3 && of('review3').every((i) => i.minutes === 5), 'T-23 review 3 items are 5 min');
  assert(of('final').length === 1 && of('final')[0].minutes === 20 && of('final')[0].id === 'A:final' && of('final')[0].topicId === null, 'T-23 one 20-min final with id A:final and topicId null');
  assert(of('learn').every((i) => i.deadline === addDays(exam, -2)), 'T-23 learn deadlines are exam - 2');
  assert(all.filter((i) => i.kind !== 'learn').every((i) => i.deadline === addDays(exam, -1)), 'T-23 review and final deadlines are exam - 1');
  assert(['t1:learn', 't1:review1', 't1:review2', 't1:review3', 't3:review1'].every((id) => all.some((i) => i.id === id)), "T-23 item ids are '<topicId>:<kind>'");
}

// ---------- T-24: learn placement order (fixture two-courses) ----------
{
  const fx = fixture('two-courses');
  const res = buildPlan(clone(fx.input));
  const { dateOf } = view(res);
  for (const [id, d] of Object.entries(fx.expected.learnDates)) {
    assert(dateOf(id) === d, `T-24 ${id} placed on ${d} (${fx.expected.learnWhy.slice(0, 60)}...), got ${dateOf(id)}`);
  }
  assert(deepEqual(res.bufferDates, fx.expected.bufferDates), `T-24 two-courses catch-up days are ${fx.expected.bufferDates}, got ${JSON.stringify(res.bufferDates)}`);
}

// ---------- T-26: squeezed reviews, strict spacing ----------
{
  const exam = '2027-01-15';
  const far = course('Z', '2027-02-10');            // keeps the catch-up day out of the way (step 3); no topics, final only
  const mk = (today) => buildPlan(input({ today, courses: [course('X', exam, 2), far], topics: [topic('x1', 'X', 0, 2)], slots: daily(960, 1035), settings: { sessionMinutes: 25, maxSessionsPerDay: 3 } }));
  {
    const res = mk(addDays(exam, -4)); const { dateOf } = view(res);
    assert(dateOf('x1:learn') === addDays(exam, -4), `T-26 learn on exam - 4, got ${dateOf('x1:learn')}`);
    assert(dateOf('x1:review1') === addDays(exam, -3), `T-26 learn on exam - 4 gives review 1 on exam - 3, got ${dateOf('x1:review1')}`);
    assert(dateOf('x1:review2') === addDays(exam, -2), `T-26 review 2 on exam - 2, got ${dateOf('x1:review2')}`);
    assert(dateOf('x1:review3') === addDays(exam, -1), `T-26 review 3 on exam - 1, got ${dateOf('x1:review3')}`);
  }
  {
    const res = mk(addDays(exam, -2)); const { dateOf, droppedIds } = view(res);
    assert(dateOf('x1:learn') === addDays(exam, -2), `T-26 learn on exam - 2, got ${dateOf('x1:learn')}`);
    assert(dateOf('x1:review1') === addDays(exam, -1), `T-26 learn on exam - 2 gives review 1 on exam - 1, got ${dateOf('x1:review1')}`);
    assert(droppedIds.has('x1:review2') && droppedIds.has('x1:review3'), 'T-26 reviews 2 and 3 are dropped');
    assert(res.risk.X === 'at_risk', `T-26 the course is at_risk, got ${res.risk.X}`);
  }
}

// ---------- T-27 and T-29 (ample-capacity) ----------
{
  const fx = fixture('ample-capacity');
  const res = buildPlan(clone(fx.input));
  const { dateOf } = view(res);
  assert(deepEqual(res.bufferDates, fx.expected.bufferDates), `T-27 ample-capacity catch-up days are ${fx.expected.bufferDates}, got ${JSON.stringify(res.bufferDates)}`);
  const seen = new Set(); let dup = null;
  for (const s of res.sessions) { const k = `${s.date}/${s.courseId}`; if (seen.has(k)) dup = k; seen.add(k); }
  assert(dup === null, `T-27 no day holds two sessions of the same course (found ${dup})`);
  for (const [id, ok] of Object.entries(fx.expected.finalDates)) {
    assert(ok.includes(dateOf(id)), `T-27 ${id} falls in the 3 days before its exam on a non-catch-up day (${ok.join(' or ')}), got ${dateOf(id)}`);
  }
  assert(res.dropped.length === 0 && res.items.every((i) => i.sessionId), 'T-29 ample-capacity: nothing dropped or unplaced');
  assert(deepEqual(res.risk, fx.expected.risk), `T-29 ample-capacity: every course on_track, got ${JSON.stringify(res.risk)}`);
}

// ---------- T-28 and T-29 (overloaded) ----------
{
  const fx = fixture('overloaded');
  const res = buildPlan(clone(fx.input));
  const { droppedIds } = view(res);
  const conf = Object.fromEntries(fx.input.topics.map((t) => [t.id, t.confidence]));
  assert(res.dropped.every((i) => i.kind === 'review3' || i.kind === 'review2'), `T-28 dropped holds only review 3 and review 2 items: ${res.dropped.map((i) => i.id)}`);
  assert(!res.dropped.some((i) => fx.expected.neverDroppedKinds.includes(i.kind)), 'T-28 no learn, review 1 or final item is dropped');
  assert(!res.dropped.some((i) => i.kind === 'review2' && conf[i.topicId] < 4), 'T-28 no review 2 of a confidence-1..3 topic is dropped (step 11 order)');
  assert(fx.expected.mustBeDropped.every((id) => droppedIds.has(id)), `T-28 review 3 of the confidence-4 topics is dropped first: ${fx.expected.mustBeDropped}`);
  assert(fx.expected.someDroppedFrom.some((id) => droppedIds.has(id)), `T-28 trimming reaches review 2 of a confidence-4 topic (${fx.expected.why.slice(0, 50)}...)`);
  assert(fx.expected.mustNotBeDropped.every((id) => !droppedIds.has(id)), 'T-28 learn, review 1, Y review 2 and finals are kept');
  assert(deepEqual(res.risk, fx.expected.risk), `T-29 overloaded: X (review 2 dropped) at_risk, Y on_track, got ${JSON.stringify(res.risk)}`);
  // computeRisk itself (step 12)
  const its = [{ id: 'a', courseId: 'P', topicId: 't', kind: 'review3', minutes: 5, earliest: '2027-01-01', deadline: '2027-01-02', sessionId: null, status: 'dropped' },
               { id: 'b', courseId: 'Q', topicId: 'u', kind: 'review2', minutes: 10, earliest: '2027-01-01', deadline: '2027-01-02', sessionId: null, status: 'dropped' },
               { id: 'c', courseId: 'R', topicId: 'v', kind: 'review1', minutes: 15, earliest: '2027-01-01', deadline: '2027-01-02', sessionId: null, status: 'planned' }];
  const rk = computeRisk(its, [course('P', '2027-01-09'), course('Q', '2027-01-09'), course('R', '2027-01-09'), course('S', '2027-01-09')]);
  assert(rk.P === 'on_track' && rk.Q === 'at_risk' && rk.R === 'at_risk' && rk.S === 'on_track', `T-29 computeRisk: only learn, review 1, review 2 or final unplaced/dropped make a course at_risk, got ${JSON.stringify(rk)}`);
}

// ---------- T-30: session names ----------
{
  const cs = [course('bio', '2027-01-20', 2, 'Biology')];
  const ts = [topic('ct', 'bio', 0, 2, 'Cell transport')];
  const it = (kind) => ({ id: kind === 'final' ? 'bio:final' : `ct:${kind}`, courseId: 'bio', topicId: kind === 'final' ? null : 'ct', kind, minutes: 5, earliest: '2027-01-05', deadline: '2027-01-19', sessionId: 'x', status: 'planned' });
  assert(sessionTitle([it('learn'), it('review3')], ts, cs) === 'Learn: Cell transport', 'T-30 a learn-led session is titled "Learn: <topic>"');
  assert(sessionTitle([it('review2')], ts, cs) === 'Quiz yourself: Cell transport', 'T-30 a review-led session is titled "Quiz yourself: <topic>"');
  assert(sessionTitle([it('final'), it('review3')], ts, cs) === 'Mixed review: Biology', 'T-30 a final-led session is titled "Mixed review: <course>"');
}

// ---------- T-31: Make it lighter ----------
{
  const fx = fixture('ample-capacity');
  const inp = clone(fx.input);
  inp.topics.push(topic('a3', 'A', 2, 4, 'Sequences'), topic('b3', 'B', 2, 5, 'Gases'));
  const normal = buildPlan(clone(inp)), light = buildPlan({ ...clone(inp), lighter: true });
  const placedMin = (res) => res.items.filter((i) => i.sessionId).reduce((a, i) => a + i.minutes, 0);
  assert(!light.items.some((i) => i.sessionId && (i.id === 'a3:review3' || i.id === 'b3:review3')), 'T-31 lighter: no review 3 of a confidence-4+ topic is scheduled');
  assert(normal.items.some((i) => i.sessionId && i.id === 'a3:review3'), 'T-31 the normal build does schedule that review 3');
  assert(placedMin(light) <= placedMin(normal), `T-31 lighter total planned minutes (${placedMin(light)}) <= normal (${placedMin(normal)})`);
}

// ---------- T-32: locked work comes back unchanged ----------
{
  const fx = fixture('ample-capacity');
  const first = buildPlan(clone(fx.input));
  const sorted = [...first.sessions].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.start - b.start));
  const [s1, s2] = sorted;
  const lockedSessions = [{ ...s1, status: 'done', startedAt: 1, completedAt: 2, actualMinutes: 24, selfScore: 80, confidenceAfter: 4 }, { ...s2, status: 'skipped', skipReason: 'other_way' }];
  const lockedItems = first.items.filter((i) => i.sessionId === s1.id || i.sessionId === s2.id).map((i) => ({ ...i, status: 'done' }));
  const res = buildPlan({ ...clone(fx.input), locked: clone({ sessions: lockedSessions, items: lockedItems }) });
  for (const ls of lockedSessions) assert(deepEqual(res.sessions.find((s) => s.id === ls.id), ls), `T-32 locked ${ls.status} session ${ls.id} comes back unchanged`);
  for (const li of lockedItems) assert(deepEqual(res.items.find((i) => i.id === li.id), li), `T-32 locked item ${li.id} comes back unchanged`);
  const ids = res.items.map((i) => i.id);
  assert(new Set(ids).size === ids.length, 'T-32 locked items are not generated a second time');
  const perDay = {}; for (const s of res.sessions) perDay[s.date] = (perDay[s.date] || 0) + 1;
  assert(Object.values(perDay).every((n) => n <= fx.input.settings.maxSessionsPerDay), 'T-32 locked sessions count toward the daily cap');
}

// ---------- T-33: speed ----------
{
  const today = '2027-01-04';
  const courses = [], topics = [];
  for (let c = 0; c < 8; c++) { courses.push(course(`k${c}`, addDays(today, 22 + c), 1 + (c % 5))); for (let t = 0; t < 10; t++) topics.push(topic(`k${c}t${t}`, `k${c}`, t, 1 + ((c + t) % 5))); }
  const inp = input({ today, courses, topics, slots: [0, 1, 2, 3, 4, 5, 6].flatMap((w) => [{ id: `e${w}`, weekday: w, start: 960, end: 1080 }, { id: `f${w}`, weekday: w, start: 1140, end: 1260 }]), settings: { sessionMinutes: 25, maxSessionsPerDay: 3 } });
  const times = [];
  for (let i = 0; i < 5; i++) { const t0 = performance.now(); buildPlan(clone(inp)); times.push(performance.now() - t0); }
  times.sort((a, b) => a - b);
  assert(times[2] < 100, `T-33 buildPlan for 8 courses, 80 topics, ~30 days: median ${times[2].toFixed(1)} ms < 100 ms`);
}
