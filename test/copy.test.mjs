// Tests for module `copy`.
// Covers FR-26, FR-27, T-41, T-42, §13 (testing strategy), §7 (missed-session recovery and skips).
import { assert } from './_assert.mjs';
import { readFileSync } from 'node:fs';
import * as copy from '../src/core/copy.mjs';

const { OBSTACLE_KEYS, OBSTACLES, RECOVERY_COPY } = copy;
const EXPECTED_KEYS = ['tired', 'practice_late', 'phone', 'forgot', 'no_start'];
const BANNED = ['streak', 'failed', 'lazy', 'behind', 'you missed', '!!'];
const filled = (value) => typeof value === 'string' && value.trim().length > 0;

// §13: static checks read files from disk with node:fs.
const source = readFileSync(new URL('../src/core/copy.mjs', import.meta.url), 'utf8');
assert(source.split('\n')[0].trim() === '// @ts-check', 'copy.mjs starts with // @ts-check');

assert(
  Object.keys(copy).sort().join(',') === 'OBSTACLES,OBSTACLE_KEYS,RECOVERY_COPY',
  'copy.mjs exports exactly OBSTACLE_KEYS, OBSTACLES and RECOVERY_COPY',
);

// FR-26 / T-41: each of the five obstacle keys maps to non-empty if and then text.
assert(
  Array.isArray(OBSTACLE_KEYS) && OBSTACLE_KEYS.join(',') === EXPECTED_KEYS.join(','),
  'T-41 OBSTACLE_KEYS holds the five obstacle keys',
);
assert(
  Object.keys(OBSTACLES).sort().join(',') === [...EXPECTED_KEYS].sort().join(','),
  'T-41 OBSTACLES has exactly the five obstacle keys',
);
for (const key of EXPECTED_KEYS) {
  assert(filled(OBSTACLES[key]?.ifText), `T-41 ${key} has non-empty if text`);
  assert(filled(OBSTACLES[key]?.thenText), `T-41 ${key} has non-empty then text`);
  assert(filled(RECOVERY_COPY.obstacleLabels[key]), `§7 ${key} has an answer label`);
}

// §7: wording fixed by the "What the student sees" table and the obstacle question.
assert(RECOVERY_COPY.movedOnTrack.title === "Yesterday didn't happen. That's normal.", '§7 on-track title');
assert(RECOVERY_COPY.movedOnTrack.status === 'Still on track', '§7 on-track status');
assert(RECOVERY_COPY.movedAtRisk.headsUp.includes('{course}'), '§7 at-risk heads-up names the course');
assert(filled(RECOVERY_COPY.movedAtRisk.addSlotOption), '§7 at-risk option: add a study slot');
assert(filled(RECOVERY_COPY.movedAtRisk.raiseCapOption), '§7 at-risk option: raise the daily cap');
assert(filled(RECOVERY_COPY.welcomeBack.title), '§7 welcome-back title');
assert(filled(RECOVERY_COPY.welcomeBack.body), '§7 welcome-back fresh plan text');
assert(RECOVERY_COPY.obstacleQuestion === 'What got in the way?', '§7 obstacle question');

// FR-27 / T-42: no exported string uses guilt wording.
function collect(value, out) {
  if (typeof value === 'string') out.push(value);
  else if (value && typeof value === 'object') {
    for (const child of Object.values(value)) collect(child, out);
  }
  return out;
}
const strings = collect({ ...copy }, []);
assert(strings.length > EXPECTED_KEYS.length * 3, 'T-42 exported strings were collected');
for (const text of strings) {
  assert(filled(text), 'FR-27 every exported string is non-empty');
  for (const word of BANNED) {
    assert(!text.toLowerCase().includes(word), `T-42 "${text}" must not contain "${word}"`);
  }
}
// T-42 also holds for the file as a whole, comments included.
for (const word of BANNED) {
  assert(!source.toLowerCase().includes(word), `T-42 copy.mjs source must not contain "${word}"`);
}
