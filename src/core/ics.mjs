// @ts-check
// Calendar export: builds an RFC 5545 .ics file from the plan (spec Section 10).
// Pure: no DOM, no storage, no clock reads; `today` and `now` are passed in.
import { addDays, toUtcStamp } from './dates.mjs';

/** @typedef {import('../types.mjs').Session} Session */

const CRLF = '\r\n';
const MAX_OCTETS = 75;
const MINUTES_PER_DAY = 1440;

/**
 * Escapes a TEXT value: backslash, semicolon, comma and newline.
 * @param {string} text
 * @returns {string}
 */
function escapeText(text) {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n');
}

/**
 * UTF-8 length of one code point.
 * @param {string} char
 * @returns {number}
 */
function octets(char) {
  const code = char.codePointAt(0) ?? 0;
  if (code < 0x80) return 1;
  if (code < 0x800) return 2;
  return code < 0x10000 ? 3 : 4;
}

/**
 * Folds one content line so that no physical line exceeds 75 UTF-8 bytes,
 * counting the leading space of a continuation line. Never splits a character.
 * @param {string} line
 * @returns {string}
 */
function fold(line) {
  let folded = '';
  let used = 0;
  for (const char of line) {
    const size = octets(char);
    if (used + size > MAX_OCTETS) {
      folded += CRLF + ' ';
      used = 1;
    }
    folded += char;
    used += size;
  }
  return folded;
}

/**
 * Formats an instant as a UTC stamp, YYYYMMDDTHHMMSSZ.
 * @param {number} ms  epoch milliseconds
 * @returns {string}
 */
function instantStamp(ms) {
  return new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, '');
}

/**
 * UTC stamp for the end of a session, rolling over to later dates past midnight.
 * @param {Session} session
 * @returns {string}
 */
function endStamp(session) {
  const end = session.start + session.minutes;
  const date = addDays(session.date, Math.floor(end / MINUTES_PER_DAY));
  return toUtcStamp(date, end % MINUTES_PER_DAY);
}

/**
 * Builds the calendar file: one event with a 10-minute alarm for each session
 * that is still scheduled and dated today or later.
 * @param {Object} input
 * @param {Session[]} input.sessions
 * @param {Object<string, string>} input.titles     session id to title
 * @param {Object<string, string[]>} input.details  session id to item lines
 * @param {string} input.ifThenText
 * @param {string} input.installId
 * @param {number} input.exportCount
 * @param {number} input.now        export time in epoch ms
 * @param {string} input.today      local ISO date
 * @param {string} input.appVersion
 * @returns {string}
 */
export function buildIcs({ sessions, titles, details, ifThenText, installId, exportCount, now, today, appVersion }) {
  const stamp = instantStamp(now);
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    `PRODID:-//Studora//Studora ${appVersion}//EN`,
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
  ];
  for (const session of sessions) {
    if (session.status !== 'scheduled' || session.date < today) continue;
    const summary = escapeText(titles[session.id] ?? 'Study session');
    const description = [...(details[session.id] ?? []), ifThenText].filter(Boolean).join('\n');
    lines.push(
      'BEGIN:VEVENT',
      `UID:${installId}-${session.id}`,
      `SEQUENCE:${exportCount}`,
      `DTSTAMP:${stamp}`,
      `DTSTART:${toUtcStamp(session.date, session.start)}`,
      `DTEND:${endStamp(session)}`,
      `SUMMARY:${summary}`,
      `DESCRIPTION:${escapeText(description)}`,
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      'TRIGGER:-PT10M',
      `DESCRIPTION:${summary}`,
      'END:VALARM',
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return lines.map((line) => fold(line) + CRLF).join('');
}

/**
 * Removes RFC 5545 folds (CRLF followed by one space or tab).
 * @param {string} text
 * @returns {string}
 */
export function unfold(text) {
  return text.replace(/\r\n[ \t]/g, '');
}
