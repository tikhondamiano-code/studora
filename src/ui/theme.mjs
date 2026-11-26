// @ts-check
// Theme selection (spec Section 8, FR-34). No global DOM access: the document is passed in.

/** @typedef {'light'|'dark'} Theme */

/**
 * Turn the saved setting into the theme to show.
 * @param {'light'|'dark'|'system'} setting  saved as meta.theme
 * @param {boolean} prefersDark  whether the device asks for a dark colour scheme
 * @returns {Theme}
 */
export function resolveTheme(setting, prefersDark) {
  if (setting === 'dark') return 'dark';
  if (setting === 'system' && prefersDark === true) return 'dark';
  return 'light';
}

/**
 * Set data-theme on the html element.
 * @param {{ documentElement: { setAttribute: (name: string, value: string) => void } }} doc
 * @param {Theme} theme
 * @returns {void}
 */
export function applyTheme(doc, theme) {
  doc.documentElement.setAttribute('data-theme', theme);
}
