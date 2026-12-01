// @ts-check
// App boot (spec Section 4): opens storage, routes to screens, re-checks the day and registers the service worker.
import { openIdbAdapter } from './data/idb.mjs';
import { SCHEMA } from './data/schema.mjs';
import { openDatabase, getMeta } from './data/repos.mjs';
import { todayLocal } from './core/dates.mjs';
import { clock } from './platform/clock.mjs';
import { isInstalled } from './platform/storage.mjs';
import { registerServiceWorker, shouldShowUpdateBanner } from './platform/swRegister.mjs';
import { parseHash, resolveRoute, startRouter } from './ui/router.mjs';
import { resolveTheme, applyTheme } from './ui/theme.mjs';
import { logAppOpened } from './services/eventLog.mjs';
import { runRollover } from './services/recoveryService.mjs';
import { retryPersistOnBoot } from './services/planService.mjs';
import { renderConsent } from './ui/screens/consentScreen.mjs';
import { renderWelcome, renderFinals, renderAvailability, renderIfThen } from './ui/screens/setupScreens.mjs';
import { renderPlanPreview, renderFullPlan } from './ui/screens/planScreens.mjs';
import { renderToday } from './ui/screens/todayScreen.mjs';
import { renderSession, renderSessionDone } from './ui/screens/sessionScreens.mjs';
import { renderRecovery } from './ui/screens/recoveryScreen.mjs';
import { renderData } from './ui/screens/dataScreen.mjs';

/** Route name to canonical hash (session routes carry an id, so they have none) and renderer. */
const SCREENS = {
  consent: ['#/consent', renderConsent],
  welcome: ['#/welcome', renderWelcome],
  setupFinals: ['#/setup/finals', renderFinals],
  setupAvailability: ['#/setup/availability', renderAvailability],
  setupIfThen: ['#/setup/if-then', renderIfThen],
  setupPlan: ['#/setup/plan', renderPlanPreview],
  today: ['#/today', renderToday],
  session: [null, renderSession],
  sessionDone: [null, renderSessionDone],
  recovery: ['#/recovery', renderRecovery],
  plan: ['#/plan', renderFullPlan],
  data: ['#/data', renderData],
};

/** @param {any} win */
function isIosSafari(win) {
  const agent = String(win.navigator?.userAgent ?? '');
  const apple = /iPhone|iPad|iPod/.test(agent) || (/Macintosh/.test(agent) && win.navigator.maxTouchPoints > 1);
  return apple && !/CriOS|FxiOS|EdgiOS/.test(agent);
}

/** @param {any} win */
async function start(win) {
  const doc = win.document;
  const shell = doc.querySelector('.app');
  const nav = doc.querySelector('.app-nav');
  const main = doc.querySelector('.app-main');
  const banner = doc.querySelector('#update-banner');
  const dark = win.matchMedia?.('(prefers-color-scheme: dark)');
  let installPrompt = null;
  let applyUpdate = null;
  let current = '';
  let renders = 0;
  let cleanup = null;

  // Listen before any await so the browser's one-time event is not lost.
  win.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    installPrompt = event;
    if (current === 'today') render().catch(fail);
  });

  function fail(error) {
    console.error(error);
    main.textContent = error?.code === 'schema_too_new' || error?.message === 'schema_too_new'
      ? 'Please update Studora'
      : 'Something went wrong. Close Studora and open it again.';
  }

  const { APP_VERSION: appVersion } = await import('./version.mjs');
  let adapter;
  try {
    adapter = await openIdbAdapter('studora', SCHEMA);
    const now = clock.now();
    await openDatabase(adapter, { now, today: todayLocal(new Date(now)) });
  } catch (error) {
    fail(error);
    return;
  }

  async function showBanner() {
    const allowed = shouldShowUpdateBanner(Boolean(applyUpdate), await adapter.getAll('sessions'));
    // A session can start without a route change, so session screens never show the banner.
    banner.hidden = !allowed || current.startsWith('session');
  }

  async function paintTheme() {
    const setting = (await getMeta(adapter, 'theme')) ?? 'system';
    applyTheme(doc, resolveTheme(setting, Boolean(dark?.matches)));
  }

  function navigate(hash) {
    if (win.location.hash === hash) render().catch(fail);
    else win.location.hash = hash;
  }

  async function render() {
    const turn = ++renders;
    cleanup?.();
    cleanup = null;
    const meta = {
      consentConfirmedAt: await getMeta(adapter, 'consentConfirmedAt'),
      onboardingDone: await getMeta(adapter, 'onboardingDone'),
    };
    await paintTheme();
    if (turn !== renders) return;
    const hash = win.location.hash;
    const name = resolveRoute(hash, meta);
    const [canonical, renderScreen] = SCREENS[name];
    const parsed = parseHash(hash);
    if (parsed.name !== name && canonical) win.history.replaceState(null, '', canonical);
    current = name;
    // Highlight the current tab (Today, Plan or Data).
    for (const link of nav.querySelectorAll?.('a') ?? []) {
      if (link.getAttribute('href') === `#/${name}`) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    if (meta.onboardingDone) {
      nav.hidden = false;
      shell.prepend(nav);
    } else nav.remove();
    // Each render gets its own element, so a slow earlier screen cannot overwrite a newer one.
    const view = doc.createElement('div');
    main.replaceChildren(view);
    await showBanner();
    const stop = await renderScreen(view, {
      adapter,
      appVersion,
      document: doc,
      window: win,
      nav: win.navigator,
      now: () => clock.now(),
      navigate,
      sessionId: parsed.params?.id,
      setInterval: win.setInterval.bind(win),
      clearInterval: win.clearInterval.bind(win),
      installed: isInstalled(win),
      isIosSafari: isIosSafari(win),
      installPrompt,
      onInstallPromptUsed: () => { installPrompt = null; },
    });
    if (typeof stop !== 'function') return;
    if (turn === renders) cleanup = stop;
    else stop();
  }

  const logOpen = () => adapter.transaction(['events', 'meta'], 'readwrite', (tx) => logAppOpened(tx, clock.now()));
  const rollover = async () => Boolean(await getMeta(adapter, 'onboardingDone'))
    && (await runRollover(adapter, clock.now())).moved;

  let day = todayLocal(new Date(clock.now()));
  async function recheck() {
    const moved = await rollover();
    const today = todayLocal(new Date(clock.now()));
    const newDay = today !== day;
    day = today;
    if (moved) navigate('#/recovery');
    // Without moves, only refresh dated screens: a running session or a half-filled form stays put.
    else if (newDay && (current === 'today' || current === 'plan')) await render();
    else await showBanner();
  }
  let queue = Promise.resolve();
  const enqueue = (task) => { queue = queue.then(task).catch(fail); };

  function scheduleMidnight() {
    const now = new Date(clock.now());
    const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
    win.setTimeout(() => {
      enqueue(recheck);
      scheduleMidnight();
    }, next - now.getTime() + 1000);
  }

  try {
    await logOpen();
    await retryPersistOnBoot(adapter, { installed: isInstalled(win) });
    const moved = await rollover();
    if (await getMeta(adapter, 'onboardingDone')) {
      win.history.replaceState(null, '', moved ? '#/recovery' : '#/today');
    }
  } catch (error) {
    fail(error);
    return;
  }

  startRouter(win, () => { render().catch(fail); });
  doc.addEventListener('visibilitychange', () => {
    if (doc.visibilityState !== 'visible') return;
    enqueue(logOpen);
    enqueue(recheck);
  });
  dark?.addEventListener?.('change', () => { paintTheme().catch(fail); });
  scheduleMidnight();
  banner.addEventListener('click', async () => {
    await showBanner();
    if (!banner.hidden) applyUpdate?.();
  });
  registerServiceWorker(win.navigator, (apply) => {
    applyUpdate = apply;
    showBanner().catch(fail);
  });
}

/** @param {any} win  the browser window */
export function boot(win) {
  return start(win);
}

if (typeof window !== 'undefined') boot(window);
