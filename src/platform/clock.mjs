// @ts-check
// Real clock (Section 4, platform layer). Services and UI pass its time into the pure core;
// tests pass fakes. The time is read only inside now(), never when the module loads.

export const clock = Object.freeze({
  /** @returns {number} milliseconds since the Unix epoch */
  now() {
    return Date.now();
  },
});
