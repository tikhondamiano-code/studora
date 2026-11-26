// PINNED acceptance test for module `ics` (hand-written from spec Section 10; read-only for the build).
// Covers FR-41: T-60, T-61, T-62. Context: §10, §13.
// Interface under test (also stated in the plan scope):
//   buildIcs({ sessions, titles, details, ifThenText, installId, exportCount, now, today, appVersion }) -> string
//     titles:  { [sessionId]: string }    session title, used for SUMMARY
//     details: { [sessionId]: string[] }  item lines; DESCRIPTION = these lines plus the if-then text
//     now:     epoch ms of the export (DTSTAMP)
//   unfold(text) -> text with RFC 5545 folds (CRLF + one space or tab) removed
process.env.TZ = 'America/New_York';

import { assert } from './_assert.mjs';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { buildIcs, unfold } from '../src/core/ics.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const fx = JSON.parse(readFileSync(join(here, 'fixtures', 'ics-week.json'), 'utf8'));
const esc = (s) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
const lines = (text) => unfold(text).split('\r\n');
const count = (arr, s) => arr.filter((l) => l === s).length;

assert(typeof buildIcs === 'function' && typeof unfold === 'function', 'FR-41: ics.mjs exports buildIcs() and unfold()');
assert(fx.input.now === Date.UTC(2027, 0, 5, 15, 0, 0), 'T-60 fixture sanity: now is 2027-01-05 15:00 UTC');

// ---- T-60: structure, CRLF, one VEVENT + VALARM per scheduled session dated today or later
const out = buildIcs(fx.input);
assert(typeof out === 'string', 'T-60 buildIcs returns a string');
assert(out.startsWith('BEGIN:VCALENDAR\r\n'), 'T-60 output starts with BEGIN:VCALENDAR');
assert(/END:VCALENDAR(\r\n)?$/.test(out), 'T-60 output ends with END:VCALENDAR');
assert(out.endsWith('\r\n'), 'T-60 the last line also ends with CRLF');
assert(!/[^\r]\n/.test(out) && !/\r[^\n]/.test(out), 'T-60 every line ends with CRLF (no bare LF or CR)');
const L = lines(out);
for (const h of ['VERSION:2.0', fx.expected.prodid, 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH']) {
  assert(L.includes(h), `T-60 header line ${h}`);
}
const nEvents = count(L, 'BEGIN:VEVENT');
assert(nEvents === fx.expected.veventCount, `T-60 one VEVENT per scheduled session dated today or later: expected ${fx.expected.veventCount}, got ${nEvents}`);
assert(count(L, 'END:VEVENT') === nEvents, 'T-60 every VEVENT is closed');
assert(count(L, 'BEGIN:VALARM') === nEvents && count(L, 'END:VALARM') === nEvents, 'T-60 one VALARM per VEVENT');
assert(count(L, 'TRIGGER:-PT10M') === nEvents, 'T-60 each VALARM has TRIGGER:-PT10M');
assert(count(L, 'ACTION:DISPLAY') === nEvents, 'T-60 each VALARM has ACTION:DISPLAY');
const uids = L.filter((l) => l.startsWith('UID:')).map((l) => l.slice(4));
assert(JSON.stringify(uids) === JSON.stringify(fx.expected.uids), `T-60 exactly the expected sessions are exported: got ${JSON.stringify(uids)}`);
for (const s of fx.input.sessions) {
  if (!(s.status === 'scheduled' && s.date >= fx.input.today)) {
    assert(!uids.includes(`${fx.input.installId}-${s.id}`), `T-60 ${s.status} session ${s.id} is left out`);
  }
}
// every VALARM carries a DESCRIPTION
const alarms = unfold(out).split('BEGIN:VALARM\r\n').slice(1).map((b) => b.split('END:VALARM')[0]);
assert(alarms.length === nEvents && alarms.every((b) => /(^|\r\n)DESCRIPTION:/.test(b)), 'T-60 each VALARM has a DESCRIPTION');

// first event's fields
const ev = unfold(out).split('BEGIN:VEVENT\r\n')[1].split('END:VEVENT')[0].split('\r\n');
const f = fx.expected.firstEvent;
assert(ev.includes(`UID:${f.uid}`), 'T-60 first event UID');
assert(ev.includes(`DTSTART:${f.dtstart}`), `T-60 first event DTSTART ${f.dtstart} (${f.why})`);
assert(ev.includes(`DTEND:${f.dtend}`), `T-60 first event DTEND ${f.dtend}`);
assert(ev.includes(`SUMMARY:${esc(f.summary)}`), 'T-60 first event SUMMARY is the session title');
assert(ev.includes(`DTSTAMP:${fx.expected.dtstamp}`), 'T-60 DTSTAMP is the export time in UTC');
assert(ev.includes(`SEQUENCE:${fx.expected.sequence}`), 'T-60 SEQUENCE is the export count');
const descLine = ev.find((l) => l.startsWith('DESCRIPTION:')) || '';
for (const d of fx.input.details[f.uid.replace(/^inst-0001-/, '')]) {
  assert(descLine.includes(esc(d)), `T-60 DESCRIPTION lists item "${d}"`);
}
assert(descLine.includes(esc(fx.input.ifThenText)), 'T-60 DESCRIPTION includes the if-then plan text');

// ---- T-61: escaping and folding at 75 UTF-8 bytes
const base = { id: '2027-01-06:slot-x:0', date: '2027-01-06', slotId: 'slot-x', start: 960, minutes: 25, courseId: 'c', status: 'scheduled', originalDate: '2027-01-06', movedCount: 0 };
const nasty = 'Bio, cells; a\\b\nnext line';
const long = ('Révision générale: équations, réactions chimiques et énergie — ').repeat(4).slice(0, 200);
assert([...long].length === 200, 'T-61 fixture sanity: the long description is 200 characters');
const out2 = buildIcs({ sessions: [base], titles: { [base.id]: nasty }, details: { [base.id]: [long] }, ifThenText: '', installId: 'i', exportCount: 0, now: Date.UTC(2027, 0, 5), today: '2027-01-05', appVersion: '1.0.0' });
const phys = out2.split('\r\n').filter((l, i, a) => i < a.length - 1 || l !== '');
const over = phys.filter((l) => Buffer.byteLength(l, 'utf8') > 75);
assert(over.length === 0, `T-61 no physical line exceeds 75 UTF-8 bytes (found ${over.length})`);
assert(phys.some((l) => l.startsWith(' ')), 'T-61 the long DESCRIPTION is folded (a continuation line starts with a space)');
const L2 = lines(out2);
assert(L2.includes('SUMMARY:' + 'Bio\\, cells\\; a\\\\b\\nnext line'), 'T-61 SUMMARY escapes comma, semicolon, backslash and newline');
const d2 = L2.find((l) => l.startsWith('DESCRIPTION:') && l.length > 100) || '';
assert(d2.includes(esc(long)), 'T-61 unfolding restores the original 200-character accented text exactly');
assert(!out2.includes('\uFFFD'), 'T-61 folding never splits a multi-byte character');

// ---- T-62: DTSTART across DST, UID and SEQUENCE
const s3 = { ...base, id: '2027-03-14:slot-m:0', date: '2027-03-14', slotId: 'slot-m', start: 540, originalDate: '2027-03-14' };
const out3 = lines(buildIcs({ sessions: [s3], titles: { [s3.id]: 'Learn: Optics' }, details: {}, ifThenText: '', installId: 'abc-123', exportCount: 7, now: Date.UTC(2027, 2, 1), today: '2027-03-01', appVersion: '1.0.0' }));
assert(out3.includes('DTSTART:20270314T130000Z'), 'T-62 9:00 a.m. on 2027-03-14 in New York is 20270314T130000Z');
assert(out3.includes('DTEND:20270314T132500Z'), 'T-62 DTEND is 25 minutes later');
assert(out3.includes('UID:abc-123-2027-03-14:slot-m:0'), 'T-62 UID is <installId>-<session id>');
assert(out3.includes('SEQUENCE:7'), 'T-62 SEQUENCE equals the export count passed in');
