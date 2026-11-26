// @ts-check
// Small subscribe/notify store for UI state (spec §8 screens read from it).

/**
 * Creates a store holding one value.
 *
 * `set` replaces the value; given a function, it stores what the function returns for the
 * current value. Subscribers are called with `(value, previous)` only when the value changes
 * (compared with `Object.is`), so update objects by returning a new one.
 *
 * @template T
 * @param {T} initial
 * @returns {{
 *   get: () => T,
 *   set: (next: T | ((current: T) => T)) => void,
 *   subscribe: (listener: (value: T, previous: T) => void) => () => void
 * }}
 */
export function createStore(initial) {
  let state = initial;
  let version = 0;
  /** @type {Set<{ listener: (value: T, previous: T) => void }>} */
  const subscriptions = new Set();

  return {
    get: () => state,
    set(next) {
      const value = typeof next === 'function' ? /** @type {(current: T) => T} */ (next)(state) : next;
      if (Object.is(value, state)) return;
      const previous = state;
      state = value;
      const current = ++version;
      for (const subscription of [...subscriptions]) {
        // A listener called set again: that call already delivered the newer value.
        if (current !== version) break;
        if (subscriptions.has(subscription)) subscription.listener(value, previous);
      }
    },
    subscribe(listener) {
      const subscription = { listener };
      subscriptions.add(subscription);
      return () => {
        subscriptions.delete(subscription);
      };
    },
  };
}
