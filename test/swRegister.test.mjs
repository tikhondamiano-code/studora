// Tests for module swRegister. Covers FR-38, T-57, Section 9 (§9) and Section 13 (§13).
import { assert } from './_assert.mjs';

// §9: importing the module must not read navigator.
const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
let navigatorReads = 0;
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  get() { navigatorReads++; return undefined; },
});
const { shouldShowUpdateBanner, registerServiceWorker } = await import('../src/platform/swRegister.mjs');
assert(navigatorReads === 0, '§9: import does not read navigator');
assert(await registerServiceWorker(undefined, () => {}) === null, '§9: no service worker support returns null');
assert(navigatorReads === 1, '§9: navigator is read when called without nav');
if (navigatorDescriptor) Object.defineProperty(globalThis, 'navigator', navigatorDescriptor);
else Reflect.deleteProperty(globalThis, 'navigator');

// FR-38 / T-57: banner only with a waiting worker and no session in progress.
const idle = ['scheduled', 'done', 'missed', 'skipped'].map((status) => ({ status }));
assert(shouldShowUpdateBanner(true, []) === true, 'T-57: waiting worker, no sessions');
assert(shouldShowUpdateBanner(true, idle) === true, 'T-57: waiting worker, no session in progress');
assert(shouldShowUpdateBanner(true, [...idle, { status: 'in_progress' }]) === false, 'T-57: hidden during a session');
assert(shouldShowUpdateBanner(false, []) === false, 'T-57: no waiting worker');
assert(shouldShowUpdateBanner(false, [{ status: 'in_progress' }]) === false, 'T-57: neither condition');

function emitter(props) {
  const listeners = {};
  return {
    ...props,
    addEventListener(type, fn) { (listeners[type] ??= []).push(fn); },
    emit(type) { for (const fn of listeners[type] ?? []) fn(); },
  };
}

function fakeWorker(state) {
  const messages = [];
  return emitter({ state, messages, postMessage(m) { messages.push(m); } });
}

function fakeNav({ controller = null, waiting = null, active = null } = {}) {
  const calls = [];
  const registration = emitter({ waiting, active, installing: null });
  const container = emitter({
    controller,
    async register(url, options) { calls.push({ url, options }); return registration; },
  });
  return { nav: { serviceWorker: container }, container, registration, calls };
}

const locationDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'location');
let reloads = 0;
Object.defineProperty(globalThis, 'location', {
  configurable: true,
  writable: true,
  value: { reload() { reloads++; } },
});

// §9 / FR-38: registration options, waiting worker, SKIP_WAITING, reload.
{
  const waiting = fakeWorker('installed');
  const f = fakeNav({ controller: {}, waiting, active: {} });
  let apply = null;
  const result = await registerServiceWorker(f.nav, (fn) => { apply = fn; });
  assert(result === f.registration, '§9: resolves to the registration');
  assert(f.calls.length === 1 && f.calls[0].url === './sw.js', '§9: registers ./sw.js');
  assert(f.calls[0].options.updateViaCache === 'none', '§9: updateViaCache none');
  assert(typeof apply === 'function', 'FR-38: reports an already waiting worker');
  assert(waiting.messages.length === 0, 'FR-38: nothing posted before the request');
  apply?.();
  assert(waiting.messages.length === 1 && waiting.messages[0] === 'SKIP_WAITING', 'FR-38: posts SKIP_WAITING on request');
  assert(reloads === 0, '§9: no reload before controllerchange');
  f.container.emit('controllerchange');
  f.container.emit('controllerchange');
  assert(reloads === 1, '§9: reloads once on controllerchange');
}

// §9: an update found after registration is reported once it is installed.
{
  const f = fakeNav({ controller: {}, active: {} });
  let ready = 0;
  await registerServiceWorker(f.nav, () => { ready++; });
  const worker = fakeWorker('installing');
  f.registration.installing = worker;
  f.registration.emit('updatefound');
  assert(ready === 0, 'FR-38: not reported while installing');
  worker.state = 'installed';
  worker.emit('statechange');
  worker.emit('statechange');
  assert(ready === 1, 'FR-38: installed update reported once');
}

// §9: the first install is not an update and does not reload.
{
  reloads = 0;
  const f = fakeNav();
  let ready = 0;
  await registerServiceWorker(f.nav, () => { ready++; });
  const worker = fakeWorker('installing');
  f.registration.installing = worker;
  f.registration.emit('updatefound');
  worker.state = 'installed';
  f.registration.waiting = worker;
  worker.emit('statechange');
  f.container.emit('controllerchange');
  assert(ready === 0, '§9: first install shows no update');
  assert(reloads === 0, '§9: first claim does not reload');
}

// §9: a failed registration does not reject.
{
  const f = fakeNav();
  f.container.register = async () => { throw new Error('offline'); };
  assert(await registerServiceWorker(f.nav, () => {}) === null, '§9: failed registration returns null');
}

if (locationDescriptor) Object.defineProperty(globalThis, 'location', locationDescriptor);
else Reflect.deleteProperty(globalThis, 'location');
