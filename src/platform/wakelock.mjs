// @ts-check
// Screen Wake Lock wrapper. Unsupported browsers and refused requests are not errors.

/**
 * @param {any} nav  the browser's navigator, or a fake in tests
 * @returns {{ acquire: () => Promise<boolean>, release: () => Promise<void> }}
 */
export function createWakeLock(nav) {
  /** @type {any} */
  let sentinel = null;
  /** @type {Promise<boolean>|null} */
  let pending = null;
  let wanted = false;

  /** @param {any} lock */
  async function drop(lock) {
    try {
      await lock.release();
    } catch {
      // The browser may already have released it.
    }
  }

  async function request() {
    try {
      const lock = await nav.wakeLock.request('screen');
      if (!wanted) {
        await drop(lock);
        return false;
      }
      sentinel = lock;
      return true;
    } catch {
      return false;
    }
  }

  return {
    // Safe to call repeatedly: asks again only if the browser has released the lock.
    acquire() {
      wanted = true;
      if (sentinel && !sentinel.released) return Promise.resolve(true);
      if (!nav?.wakeLock?.request) return Promise.resolve(false);
      if (!pending) pending = request().finally(() => { pending = null; });
      return pending;
    },
    async release() {
      wanted = false;
      const held = sentinel;
      sentinel = null;
      if (held) await drop(held);
    },
  };
}
