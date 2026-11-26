// @ts-check

/**
 * Ask the browser to keep this site's data. Never throws.
 * @param {any} nav  the browser navigator (tests pass a fake)
 * @returns {Promise<boolean>} true only when persistence is granted
 */
export async function requestPersist(nav) {
  const storage = nav?.storage;
  if (!storage || typeof storage.persist !== 'function') return false;
  try {
    return (await storage.persist()) === true;
  } catch {
    return false;
  }
}

/**
 * Whether the app runs as an installed (home-screen) app.
 * @param {any} win  the browser window (tests pass a fake)
 * @returns {boolean}
 */
export function isInstalled(win) {
  if (win?.navigator?.standalone === true) return true;
  if (typeof win?.matchMedia !== 'function') return false;
  return win.matchMedia('(display-mode: standalone)')?.matches === true;
}
