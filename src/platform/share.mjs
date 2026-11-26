// @ts-check
// Thin wrappers over Web Share for files (Section 10, FR-42).

/**
 * @param {any} nav  the browser navigator
 * @param {any[]} files
 * @returns {boolean} true only when the browser says it can share these files
 */
export function canShareFiles(nav, files) {
  if (typeof nav?.share !== 'function' || typeof nav.canShare !== 'function') return false;
  try {
    return nav.canShare({ files }) === true;
  } catch {
    return false;
  }
}

/**
 * Opens the share sheet. A cancelled or failed share rejects.
 * @param {any} nav  the browser navigator
 * @param {any[]} files
 * @returns {Promise<void>}
 */
export async function shareFiles(nav, files) {
  await nav.share({ files });
}
