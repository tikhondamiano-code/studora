// Tests for module `stats`. Covers FR-48, FR-49, T-70, T-71 (spec §11 pilot stats, §13 testing strategy).
// Local dates are checked in America/New_York, set here before any Date is created (§13).
process.env.TZ = 'America/New_York';

import { assert } from './_assert.mjs';
import { readFileSync } from 'node:fs';
import { computeStats, statsCsv } from '../src/core/stats.mjs';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/pilot-log.json', import.meta.url), 'utf8'));
const { events, sessions, courses, topics, today, participant } = fixture.input;
const want = fixture.expected;
const same = (got, expected, msg) =>
  assert(JSON.stringify(got) === JSON.stringify(expected), `${msg}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(got)}`);

// T-70 (FR-48): each stat in the §11 table
const stats = computeStats({ events, sessions, courses, today });
same(stats.setupSeconds, want.setupSeconds, 'T-70 setup time');
same(stats.sessionsDone.completed, want.sessionsDone.completed, 'T-70 sessions done: completed');
same(stats.sessionsDone.missed, want.sessionsDone.missed, 'T-70 sessions done: missed');
same(stats.sessionsDone.ratio, 4 / 7, 'T-70 sessions done: ratio');
same(stats.backWithin48h, want.backWithin48h, 'T-70 back within 48 hrs');
same(stats.startedDaysBeforeFirstFinal, want.startedDaysBeforeFirstFinal, 'T-70 started before 1st final');
same(stats.activeDays, want.activeDays, 'T-70 active days');
same(stats.skips, want.skips, 'T-70 skips by reason');

// T-70: skipped sessions count toward neither side of Sessions done
assert(sessions.some((s) => s.status === 'skipped' && s.date < today), 'T-70 fixture has past skipped sessions');
const noSkips = computeStats({ events, sessions: sessions.filter((s) => s.status !== 'skipped'), courses, today });
same(noSkips.sessionsDone, stats.sessionsDone, 'T-70 removing skipped sessions changes nothing');

// FR-48: one millisecond past 48 hours is not "back"
const miss = { type: 'session_missed', at: 1799107200000 };
const done = (after) => ({ type: 'session_completed', at: miss.at + after });
const backFor = (list) => computeStats({ events: list, sessions: [], courses: [], today }).backWithin48h.back;
same(backFor([miss, done(172800000)]), 1, 'FR-48 exactly 48 h counts');
same(backFor([miss, done(172800001)]), 0, 'FR-48 past 48 h does not count');
same(backFor([done(-1), miss]), 0, 'FR-48 an earlier completion does not count');

// FR-48: empty data gives nulls and zeros, never NaN
same(computeStats({ events: [], sessions: [], courses: [], today }), {
  setupSeconds: null,
  sessionsDone: { completed: 0, missed: 0, ratio: null },
  backWithin48h: { misses: 0, back: 0, ratio: null },
  startedDaysBeforeFirstFinal: null,
  activeDays: 0,
  skips: { total: 0, byReason: { already_know: 0, other_way: 0 } },
}, 'FR-48 empty log');

// A small RFC 4180 reader used only to check the output.
function parseCsv(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') field += ch;
      else if (text[i + 1] === '"') { field += '"'; i++; }
      else quoted = false;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\r' && text[i + 1] === '\n') { row.push(field); rows.push(row); row = []; field = ''; i++; }
    else field += ch;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

// T-71 (FR-49): header, rows, summary, quoting, participant, no names
const csv = statsCsv({ participant, events, stats });
const rows = parseCsv(csv);
assert(csv.startsWith('participant,seq,at,type,data\r\n'), 'T-71 header line');
same(rows.length, events.length + 2, 'T-71 header, one row per event and a summary row');
assert(rows.every((r) => r.length === 5), 'T-71 every row has five fields');
assert(rows.slice(1).every((r) => r[0] === participant), 'T-71 participant code on every row');
events.forEach((e, i) => {
  const r = rows[i + 1];
  same(r.slice(1, 4), [String(e.seq), new Date(e.at).toISOString(), e.type], `T-71 event row ${e.seq}`);
  same(JSON.parse(r[4]), e.data ?? {}, `T-71 event data ${e.seq}`);
});
same(rows[1][2], '2027-01-04T23:50:00.000Z', 'T-71 at is ISO time');
const last = rows[rows.length - 1];
same(last[3], 'summary', 'T-71 final row type');
same(JSON.parse(last[4]), stats, 'T-71 summary data holds the stats');
assert(csv.includes('"{""sessionId"":'), 'T-71 JSON data is quoted with doubled quotes');

const odd = 'P,"7"\r\nx';
const oddCsv = statsCsv({ participant: odd, events: events.slice(0, 1), stats });
assert(oddCsv.includes('"P,""7""\r\nx",1,'), 'T-71 commas, quotes and line breaks are quoted');
assert(parseCsv(oddCsv).slice(1).every((r) => r[0] === odd), 'T-71 quoted fields round-trip');

const names = [...courses, ...topics].map((x) => x.name);
assert(names.length > 0, 'T-71 fixture has names to look for');
for (const name of names) {
  assert(!csv.toLowerCase().includes(name.toLowerCase()), `T-71 CSV does not contain the name ${name}`);
}
