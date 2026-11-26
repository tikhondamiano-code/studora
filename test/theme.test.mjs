// Tests for module `theme` (src/ui/theme.mjs and src/styles/*.css).
// Spec anchors:
//   FR-34 themes: light and dark, following the device unless overridden.
//   T-51  resolveTheme returns dark for `dark`, and for `system` when prefersDark; otherwise light.
//   T-52  tokens.css defines every Section 8 token under both theme selectors.
//   §8    screens, routing and layout: tokens, breakpoints, touch targets, safe areas.
//   §13   testing strategy: plain Node test using assert(), static checks read files with node:fs.
import { assert } from './_assert.mjs';
import { readFileSync } from 'node:fs';
import { resolveTheme, applyTheme } from '../src/ui/theme.mjs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');

// T-51
for (const [setting, prefersDark, want] of [
  ['dark', false, 'dark'],
  ['dark', true, 'dark'],
  ['system', true, 'dark'],
  ['system', false, 'light'],
  ['light', true, 'light'],
  ['light', false, 'light'],
]) {
  assert(resolveTheme(setting, prefersDark) === want, `T-51 resolveTheme(${setting}, ${prefersDark}) is ${want}`);
}

// FR-34: applyTheme sets data-theme on the html element
const attributes = {};
const doc = { documentElement: { setAttribute(name, value) { attributes[name] = value; } } };
applyTheme(doc, 'dark');
assert(attributes['data-theme'] === 'dark', 'FR-34 applyTheme sets data-theme to dark');
applyTheme(doc, 'light');
assert(attributes['data-theme'] === 'light', 'FR-34 applyTheme replaces data-theme with light');

// T-52: parse tokens.css into declarations per theme selector
const tokens = stripComments(read('../src/styles/tokens.css'));
const themes = { light: new Map(), dark: new Map() };
for (const [, selectorList, body] of tokens.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
  const selectors = selectorList.split(',').map((s) => s.trim());
  for (const theme of ['light', 'dark']) {
    if (!selectors.includes(`[data-theme="${theme}"]`)) continue;
    for (const declaration of body.split(';')) {
      const colon = declaration.indexOf(':');
      if (colon < 0) continue;
      themes[theme].set(declaration.slice(0, colon).trim(), declaration.slice(colon + 1).trim());
    }
  }
}

const font = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const table = [
  ['--bg', '#F6F5F1', '#121318'],
  ['--surface', '#FFFFFF', '#1C1E25'],
  ['--ink', '#16181D', '#ECEDF1'],
  ['--ink-muted', '#4F5462', '#A8ADBA'],
  ['--accent', '#2F4BD8', '#8EA2FF'],
  ['--success', '#0F7B6C', '#4FC3AE'],
  ['--course-orange-bg', '#FCEBD7', '#3A2A1A'],
  ['--course-orange-fg', '#6B3A06', '#F5C28F'],
  ['--course-blue-bg', '#E8ECFC', '#1F2645'],
  ['--course-blue-fg', '#1E2A6B', '#B9C3F5'],
  ['--course-teal-bg', '#E2F2EE', '#16332E'],
  ['--course-teal-fg', '#0B4F45', '#8ED9C8'],
  ['--course-grey-bg', '#F0EEE8', '#2A2C33'],
  ['--course-grey-fg', '#3E414B', '#D4D6DC'],
  ['--font-body', font, font],
  ['--font-heading', font, font],
  ['--radius-s', '8px', '8px'],
  ['--radius-m', '12px', '12px'],
  ['--radius-l', '16px', '16px'],
];
for (const [name, light, dark] of table) {
  assert(themes.light.get(name) === light, `T-52 light ${name} is ${light}`);
  assert(themes.dark.get(name) === dark, `T-52 dark ${name} is ${dark}`);
}
assert(themes.dark.get('--accent-ink') === '#121318', '§8 dark button text on accent is #121318');
assert(themes.light.has('--accent-ink'), '§8 light theme defines button text on accent');

// §8: base and layout rules
const base = stripComments(read('../src/styles/base.css'));
const layout = stripComments(read('../src/styles/layout.css'));
assert(base.includes(':focus-visible'), '§8 base.css has focus styles');
assert(base.includes('min-height: 44px') && base.includes('min-width: 44px'), '§8 base.css has 44px targets');
assert(base.includes('prefers-reduced-motion: reduce'), '§8 base.css has reduced-motion rules');
assert(layout.includes('@media (min-width: 600px)') && layout.includes('max-width: 560px'), '§8 layout.css centres a 560px column from 600px');
assert(layout.includes('@media (min-width: 1024px)') && layout.includes('grid-template-columns'), '§8 layout.css has a side rail from 1024px');
for (const side of ['top', 'right', 'bottom', 'left']) {
  assert(layout.includes(`env(safe-area-inset-${side}`), `§8 layout.css respects the ${side} safe area`);
}
for (const [name, css] of [['base.css', base], ['layout.css', layout]]) {
  assert(!/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/.test(css), `§8 ${name} hard-codes no colours`);
}
for (const [name, css] of [['tokens.css', tokens], ['base.css', base], ['layout.css', layout]]) {
  assert(!css.includes('@font-face'), `§8 ${name} has no @font-face`);
}

// §13: static check on the source file this module owns
assert(read('../src/ui/theme.mjs').startsWith('// @ts-check'), '§13 theme.mjs starts with // @ts-check');
