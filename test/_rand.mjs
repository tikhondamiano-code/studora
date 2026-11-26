// Seeded random generator for property tests (Section 13). Harness helper: do not edit.
/** mulberry32: returns a function giving floats in [0, 1). @param {number} seed */
export function rand(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** Integer in [lo, hi] inclusive. */
export const int = (r, lo, hi) => lo + Math.floor(r() * (hi - lo + 1));
/** One element of a non-empty array. */
export const pick = (r, arr) => arr[Math.floor(r() * arr.length)];
