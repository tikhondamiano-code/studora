// @ts-check
// Service-worker registration and update flow (FR-38, Section 9).
// Nothing here touches browser globals at import time.

/**
 * The update banner may show only when a new worker is waiting and no session is running.
 * An unknown session list hides the banner, so it can never interrupt a session.
 *
 * @param {unknown} hasWaitingWorker
 * @param {ReadonlyArray<{status: string}>} sessions
 * @returns {boolean}
 */
export function shouldShowUpdateBanner(hasWaitingWorker, sessions) {
  if (!hasWaitingWorker || !Array.isArray(sessions)) return false;
  return !sessions.some((session) => session.status === 'in_progress');
}

/**
 * Registers ./sw.js and reports when an update is waiting.
 * `onUpdateReady` receives `applyUpdate()`; calling it posts the string 'SKIP_WAITING'
 * to the waiting worker. The page then reloads once on `controllerchange`.
 * The first worker claiming an uncontrolled page does not cause a reload.
 *
 * @param {any} [nav] a Navigator or a fake; defaults to the global navigator at call time
 * @param {(applyUpdate: () => void) => void} [onUpdateReady]
 * @returns {Promise<any>} the registration, or null if unsupported or registration failed
 */
export async function registerServiceWorker(nav, onUpdateReady) {
  const target = nav ?? globalThis.navigator;
  const container = /** @type {any} */ (target)?.serviceWorker;
  if (!container) return null;

  let controlled = Boolean(container.controller);
  let requested = false;
  let reloaded = false;

  container.addEventListener('controllerchange', () => {
    const shouldReload = controlled || requested;
    controlled = true;
    if (!shouldReload || reloaded) return;
    reloaded = true;
    globalThis.location.reload();
  });

  let registration;
  try {
    registration = await container.register('./sw.js', { updateViaCache: 'none' });
  } catch {
    return null;
  }

  const announced = new Set();
  /** @param {any} worker */
  const announce = (worker) => {
    if (announced.has(worker)) return;
    announced.add(worker);
    onUpdateReady?.(() => {
      requested = true;
      (registration.waiting ?? worker).postMessage('SKIP_WAITING');
    });
  };

  /** @param {any} worker */
  const watch = (worker) => {
    if (!worker) return;
    const check = () => {
      const isUpdate = container.controller || (registration.active && registration.active !== worker);
      if (worker.state === 'installed' && isUpdate) announce(worker);
    };
    worker.addEventListener('statechange', check);
    check();
  };

  registration.addEventListener('updatefound', () => watch(registration.installing));

  if (registration.waiting && (container.controller || registration.active)) {
    announce(registration.waiting);
  }
  watch(registration.installing);

  return registration;
}
