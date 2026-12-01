// @ts-check
// Study session and Session done screens. Text goes in through h() or textContent only,
// and every write goes through sessionService.
import { h } from '../h.mjs';
import { timeLeftMs } from '../../core/timer.mjs';
import { clock } from '../../platform/clock.mjs';
import { createWakeLock } from '../../platform/wakelock.mjs';
import {
  startSession, pauseSession, resumeSession, finishSession, skipSession,
} from '../../services/sessionService.mjs';

const RETRIEVAL_STEPS = [
  'Close your notes and write down everything you remember.',
  'Open your notes, check your answers and fill the gaps.',
  'Close them again and quiz yourself on what you missed.',
];
const SAVE_PROBLEM = 'That did not save. Please try again.';

/** @param {number} ms */
function formatTime(ms) {
  const seconds = Math.ceil(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** @param {any} root @param {any} deps */
function context(root, deps) {
  const document = deps.document ?? root.ownerDocument ?? globalThis.document;
  return {
    adapter: deps.adapter,
    sessionId: deps.sessionId ?? deps.params?.id,
    now: deps.now ?? (() => clock.now()),
    navigate: deps.navigate ?? ((/** @type {string} */ hash) => { globalThis.location.hash = hash; }),
    document,
    /** @type {(tag: string, props: Object<string, any>, ...children: any[]) => any} */
    el: (tag, props, ...children) => h(tag, { ...props, document }, ...children),
  };
}

/** @param {any} root @param {ReturnType<typeof context>} ctx @param {string} message */
function renderClosed(root, ctx, message) {
  const { el, navigate } = ctx;
  root.replaceChildren(el('section', { class: 'screen' },
    el('p', { role: 'status' }, message),
    el('button', { type: 'button', 'data-action': 'today', onClick: () => navigate('#/today') }, 'Back to Today')));
}

/**
 * Timer with Pause and Resume, three retrieval steps and Skip.
 * deps: { adapter, sessionId, now?, navigate?, document?, nav?, win?, setInterval?, clearInterval? }
 * @param {any} root
 * @param {any} deps
 * @returns {Promise<() => void>}  stops the timer and releases the wake lock
 */
export async function renderSession(root, deps) {
  const ctx = context(root, deps);
  const { adapter, sessionId, now, navigate, document, el } = ctx;
  let session = await adapter.get('sessions', sessionId);
  if (!session || (session.status !== 'scheduled' && session.status !== 'in_progress')) {
    renderClosed(root, ctx, 'This session is not open.');
    return () => {};
  }

  const nav = deps.nav ?? globalThis.navigator;
  const win = deps.win ?? globalThis.window;
  const every = deps.setInterval ?? ((/** @type {() => void} */ fn, /** @type {number} */ ms) => globalThis.setInterval(fn, ms));
  const cancel = deps.clearInterval ?? ((/** @type {any} */ id) => globalThis.clearInterval(id));
  const wakeLock = createWakeLock(nav);
  /** @type {any} */
  let ticker = null;
  let stopped = false;
  let busy = false;
  let buzzed = false;
  let announced = '';

  const running = () => session.status === 'in_progress' && session.pausedAt == null
    && timeLeftMs(session, now()) > 0;

  const time = el('p', { class: 'timer', role: 'timer', 'aria-label': 'Time left' });
  const status = el('p', { class: 'timer-status', role: 'status', 'aria-live': 'polite' });
  const start = el('button', {
    type: 'button', 'data-action': 'start', onClick: () => act(() => startSession(adapter, sessionId, now())),
  }, 'Start');
  const toggle = el('button', {
    type: 'button',
    'data-action': 'toggle',
    onClick: () => act(() => (session.pausedAt == null ? pauseSession : resumeSession)(adapter, sessionId, now())),
  }, 'Pause');
  const done = el('button', {
    type: 'button',
    'data-action': 'done',
    onClick: () => {
      stop();
      navigate(`#/session/${encodeURIComponent(sessionId)}/done`);
    },
  }, "I'm done");
  const skipButton = (/** @type {'already_know'|'other_way'} */ reason, /** @type {string} */ label) => el('button', {
    type: 'button',
    'data-action': `skip-${reason}`,
    onClick: async () => {
      if (await act(() => skipSession(adapter, sessionId, reason, now()))) {
        stop();
        navigate('#/today');
      }
    },
  }, label);

  // Announces state changes and whole minutes, not every second.
  function paint() {
    const left = timeLeftMs(session, now());
    time.textContent = formatTime(left);
    start.hidden = session.status !== 'scheduled';
    toggle.hidden = session.status !== 'in_progress' || left <= 0;
    done.hidden = session.status !== 'in_progress';
    toggle.textContent = session.pausedAt == null ? 'Pause' : 'Resume';
    const minutes = Math.ceil(left / 60000);
    const unit = minutes === 1 ? 'minute' : 'minutes';
    let message = `${minutes} ${unit} left`;
    if (session.status === 'scheduled') message = 'Ready when you are.';
    else if (left <= 0) message = "Time is up. Tap I'm done to wrap up.";
    else if (session.pausedAt != null) message = `Paused with ${minutes} ${unit} left`;
    if (message !== announced) {
      announced = message;
      status.textContent = message;
    }
    if (session.status === 'in_progress' && left <= 0 && !buzzed) {
      buzzed = true;
      nav?.vibrate?.(300);
    }
  }

  function stopTicker() {
    if (ticker !== null) cancel(ticker);
    ticker = null;
  }

  // The ticker and the wake lock are held only while the timer runs.
  function sync() {
    paint();
    if (running()) {
      wakeLock.acquire();
      if (ticker === null) ticker = every(tick, 1000);
    } else {
      stopTicker();
      wakeLock.release();
    }
  }

  function tick() {
    if (view.isConnected === false) stop();
    else if (running()) paint();
    else sync();
  }

  // The browser drops the wake lock when the page is hidden, so ask again on return.
  function onVisible() {
    if (view.isConnected === false) stop();
    else if (document.visibilityState !== 'hidden') sync();
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    stopTicker();
    wakeLock.release();
    document.removeEventListener?.('visibilitychange', onVisible);
    win?.removeEventListener?.('hashchange', stop);
  }

  /** @param {() => Promise<any>} useCase @returns {Promise<boolean>} */
  async function act(useCase) {
    if (busy || stopped) return false;
    busy = true;
    try {
      session = await useCase();
      if (!stopped) sync();
      return true;
    } catch {
      announced = SAVE_PROBLEM;
      status.textContent = SAVE_PROBLEM;
      return false;
    } finally {
      busy = false;
    }
  }

  const view = el('section', { class: 'screen session' },
    el('h1', {}, 'Study session'),
    time,
    status,
    el('div', { class: 'actions' }, start, toggle, done),
    el('ol', { class: 'steps' }, RETRIEVAL_STEPS.map((step) => el('li', {}, step))),
    el('div', { class: 'skip', role: 'group', 'aria-label': 'Skip this session' },
      el('p', {}, 'Skip this session'),
      skipButton('already_know', 'Already know this'),
      skipButton('other_way', 'Did it another way')));
  root.replaceChildren(view);
  document.addEventListener?.('visibilitychange', onVisible);
  win?.addEventListener?.('hashchange', stop);
  sync();
  return stop;
}

/**
 * Self-score slider and confidence 1 to 5. The finish time is when this screen opened,
 * so time spent rating is not counted as study time.
 * deps: { adapter, sessionId, now?, navigate?, document? }
 * @param {any} root
 * @param {any} deps
 */
export async function renderSessionDone(root, deps) {
  const ctx = context(root, deps);
  const { adapter, sessionId, now, navigate, el } = ctx;
  const openedAt = now();
  const session = await adapter.get('sessions', sessionId);
  if (!session || session.status !== 'in_progress') {
    renderClosed(root, ctx, session?.status === 'done' ? 'This session is saved.' : 'This session is not open.');
    return;
  }

  let selfScore = 70;
  /** @type {number|null} */
  let confidence = null;
  let busy = false;
  const score = el('output', { for: 'self-score' }, `${selfScore}`);
  const status = el('p', { role: 'status', 'aria-live': 'polite' });
  const slider = el('input', {
    type: 'range',
    id: 'self-score',
    min: 0,
    max: 100,
    step: 5,
    value: String(selfScore),
    onInput: (/** @type {any} */ event) => {
      selfScore = Number(event.target.value);
      score.textContent = String(selfScore);
    },
  });
  const choices = [1, 2, 3, 4, 5].map((level) => el('label', { class: 'choice' },
    el('input', {
      type: 'radio',
      name: 'confidence',
      value: String(level),
      onChange: () => { confidence = level; },
    }),
    `${level}`));
  const save = el('button', {
    type: 'button',
    class: 'primary',
    'data-action': 'save',
    onClick: async () => {
      if (busy) return;
      if (confidence === null) {
        status.textContent = 'Pick how confident you feel, from 1 to 5.';
        return;
      }
      busy = true;
      try {
        await finishSession(adapter, sessionId, { selfScore, confidenceAfter: confidence }, openedAt);
        navigate('#/today');
      } catch {
        busy = false;
        status.textContent = SAVE_PROBLEM;
      }
    },
  }, 'Save');

  root.replaceChildren(el('section', { class: 'screen session-done' },
    el('h1', {}, 'Session done'),
    el('label', { for: 'self-score' }, 'How much could you recall? (0 to 100)'),
    slider,
    score,
    el('fieldset', {},
      el('legend', {}, 'How confident do you feel now? (1 = not yet, 5 = very)'),
      choices),
    status,
    save));
}
