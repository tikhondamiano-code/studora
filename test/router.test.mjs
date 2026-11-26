// Module router. Covers FR-28 (consent gate), FR-29 (routing), T-43, T-44, T-45,
// §8 (screens and routing) and §13 (Node tests, in-memory storage, injected time).
import { assert } from './_assert.mjs';
import { ROUTES, parseHash, isValidParticipantCode, resolveRoute, startRouter } from '../src/ui/router.mjs';
import { confirmConsent } from '../src/services/consentService.mjs';

const table = [
  ['#/consent', 'consent'],
  ['#/welcome', 'welcome'],
  ['#/setup/finals', 'setupFinals'],
  ['#/setup/availability', 'setupAvailability'],
  ['#/setup/if-then', 'setupIfThen'],
  ['#/setup/plan', 'setupPlan'],
  ['#/today', 'today'],
  ['#/session/2027-01-05:s1:0', 'session'],
  ['#/session/2027-01-05:s1:0/done', 'sessionDone'],
  ['#/recovery', 'recovery'],
  ['#/plan', 'plan'],
  ['#/data', 'data'],
];
const unknown = ['', '#', '#/', '#/nope', '#/session', '#/session/', '#/session//done', '#/today/x', '#/session/%'];
const unconfirmed = { consentConfirmedAt: null, onboardingDone: false };
const fresh = { consentConfirmedAt: 1000, onboardingDone: false };
const onboarded = { consentConfirmedAt: 1000, onboardingDone: true };

assert(ROUTES.length === 12, '§8: twelve routes');
for (const [hash, name] of table) {
  assert(parseHash(hash).name === name, `§8: ${hash} parses to ${name}`);
}
assert(parseHash('#/session/2027-01-05%3As1%3A0').params.id === '2027-01-05:s1:0', '§8: the session id is decoded');
assert(parseHash('#/session/abc/done').params.id === 'abc', '§8: the done route carries the id');
for (const hash of unknown) {
  assert(parseHash(hash).name === null, `§8: ${hash} is unknown`);
}

// T-43: the consent gate
for (const hash of [...table.map(([h]) => h), ...unknown]) {
  assert(resolveRoute(hash, unconfirmed) === 'consent', `T-43: ${hash} is gated`);
  assert(resolveRoute(hash, { consentConfirmedAt: null, onboardingDone: true }) === 'consent', `T-43: ${hash} is gated even when onboarded`);
}
assert(resolveRoute('#/today', onboarded) === 'today', 'T-43: the requested screen once consent is set');
assert(resolveRoute('#/setup/finals', fresh) === 'setupFinals', 'T-43: the requested setup screen once consent is set');

// T-44: participant codes
for (const code of ['P01', 'P123']) {
  assert(isValidParticipantCode(code) === true, `T-44: accepts ${code}`);
}
for (const code of ['', 'p01', 'P1', 'Alex', 'P01a', ' P01', undefined, null, 7]) {
  assert(isValidParticipantCode(code) === false, `T-44: rejects ${String(code)}`);
}

// T-45: onboarding redirects and the unknown-route fallback
for (const [hash, name] of table) {
  const isSetup = name.startsWith('setup');
  const before = isSetup || name === 'welcome' ? name : 'welcome';
  const after = isSetup || name === 'welcome' || name === 'consent' ? 'today' : name;
  assert(resolveRoute(hash, fresh) === before, `T-45: before onboarding ${hash} shows ${before}`);
  assert(resolveRoute(hash, onboarded) === after, `T-45: after onboarding ${hash} shows ${after}`);
}
for (const hash of unknown) {
  assert(resolveRoute(hash, onboarded) === 'today', `T-45: unknown ${hash} goes to today`);
  assert(resolveRoute(hash, fresh) === 'welcome', `T-45: unknown ${hash} goes to welcome before onboarding`);
}

// FR-29: startRouter reports the current route and later changes
const listeners = new Set();
const win = {
  location: { hash: '#/today' },
  addEventListener: (type, fn) => { if (type === 'hashchange') listeners.add(fn); },
  removeEventListener: (type, fn) => { if (type === 'hashchange') listeners.delete(fn); },
};
const seen = [];
const stop = startRouter(win, (route) => seen.push(route.name));
win.location.hash = '#/data';
for (const fn of listeners) fn();
assert(seen.join() === 'today,data', 'FR-29: startRouter reports the first route and each change');
stop();
assert(listeners.size === 0, 'FR-29: the stop function removes the listener');

// FR-28: confirmConsent against an in-memory, all-or-nothing storage stub
function stubStorage(failOn) {
  let data = { meta: [], events: [] };
  return {
    rows: (store) => data[store],
    async transaction(stores, mode, fn) {
      const draft = { meta: [...data.meta], events: [...data.events] };
      await fn({
        async put(store, record) {
          if (store === failOn) throw new Error('write_failed');
          draft[store].push({ ...record });
        },
      });
      data = draft;
    },
  };
}
const fails = async (fn) => {
  try {
    await fn();
    return false;
  } catch {
    return true;
  }
};

const db = stubStorage();
await confirmConsent(db, { agreed: true, participantCode: 'P07' }, 5000);
const meta = Object.fromEntries(db.rows('meta').map((row) => [row.key, row.value]));
assert(meta.consentConfirmedAt === 5000, 'FR-28: saves consentConfirmedAt');
assert(meta.participantCode === 'P07', 'FR-28: saves participantCode');
const events = db.rows('events');
assert(events.length === 1 && events[0].type === 'consent_confirmed' && events[0].at === 5000, 'FR-28: logs consent_confirmed');

for (const input of [
  { agreed: false, participantCode: 'P07' },
  { agreed: true, participantCode: 'P1' },
  { agreed: true, participantCode: 'Alex' },
  { agreed: true, participantCode: '' },
]) {
  const empty = stubStorage();
  assert(await fails(() => confirmConsent(empty, input, 1)), `FR-28: refuses ${JSON.stringify(input)}`);
  assert(empty.rows('meta').length === 0 && empty.rows('events').length === 0, 'FR-28: a refused consent writes nothing');
}

const broken = stubStorage('events');
assert(await fails(() => confirmConsent(broken, { agreed: true, participantCode: 'P07' }, 1)), 'FR-28: a failed event write reaches the caller');
assert(broken.rows('meta').length === 0, 'FR-28: consent and its event share one transaction');
