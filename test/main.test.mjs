// Module main. Covers FR-36 (manifest), T-54, §9 (PWA packaging), §12 (Content Security Policy),
// §13 (Node static checks read files with node:fs; main.mjs is not imported) and §14 (relative paths).
import { assert } from './_assert.mjs';
import { readFileSync, existsSync } from 'node:fs';

const url = (path) => new URL(`../${path}`, import.meta.url);
const read = (path) => readFileSync(url(path), 'utf8');

// FR-36, T-54, §9: manifest values and icons
const manifest = JSON.parse(read('manifest.webmanifest'));
for (const [key, value] of Object.entries({
  name: 'Studora', short_name: 'Studora', start_url: './#/today', scope: './', display: 'standalone',
  orientation: 'any', background_color: '#F6F5F1', theme_color: '#2F4BD8',
  description: 'Your finals study plan, built for you and fixed when you miss a day.',
})) {
  assert(manifest[key] === value, `T-54: manifest ${key} is ${value}`);
}
assert(!manifest.start_url.startsWith('/') && !manifest.scope.startsWith('/'), 'T-54: start_url and scope are relative');
const icons = ['icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png'];
assert(manifest.icons.map((i) => i.src).join() === icons.join(), 'T-54: the three icons are listed');
assert(manifest.icons.every((i) => existsSync(url(i.src))), 'T-54: every listed icon file exists');
assert(manifest.icons[2].purpose === 'maskable', '§9: the maskable icon has purpose maskable');

// §9, §12: index.html
const html = read('index.html');
const csp = html.match(/http-equiv="Content-Security-Policy" content="([^"]*)"/)?.[1] ?? '';
for (const directive of [
  "default-src 'self'", "script-src 'self'", "style-src 'self'", "img-src 'self' data:", "connect-src 'self'",
  "manifest-src 'self'", "worker-src 'self'", "object-src 'none'", "base-uri 'none'", "form-action 'none'",
]) {
  assert(csp.split(';').map((d) => d.trim()).includes(directive), `§12: CSP has ${directive}`);
}
const scripts = html.match(/<script\b[^>]*>[\s\S]*?<\/script>/g) ?? [];
assert(scripts.length === 1 && scripts[0] === '<script type="module" src="./src/main.mjs"></script>', '§12: one external module script');
assert(!/<[^>]*\sstyle\s*=/.test(html) && !/<style\b/.test(html) && !/<[^>]*\son\w+\s*=/.test(html), '§12: no inline style or handler');
assert(html.includes('rel="manifest" href="./manifest.webmanifest"'), '§9: manifest link');
assert(html.includes('rel="apple-touch-icon" href="./icons/apple-touch-180.png"'), '§9: apple-touch icon link');
assert(existsSync(url('icons/apple-touch-180.png')), '§9: the apple-touch icon exists');
for (const scheme of ['light', 'dark']) {
  assert(html.includes(`name="theme-color" media="(prefers-color-scheme: ${scheme})"`), `§9: ${scheme} theme-color`);
}
for (const sheet of ['tokens', 'base', 'layout']) {
  assert(html.includes(`href="./src/styles/${sheet}.css"`), `§9: ${sheet}.css is linked`);
}

// §14: no root-relative URLs
const source = read('src/main.mjs');
for (const [name, text] of [['index.html', html], ['manifest.webmanifest', read('manifest.webmanifest')], ['main.mjs', source]]) {
  assert(!/["'`]\/[A-Za-z#]/.test(text), `§14: ${name} has no root-relative URL`);
}

// §12, §13: main.mjs as text
assert(source.startsWith('// @ts-check'), '§13: main.mjs starts with // @ts-check');
assert(/export function boot\(win\)/.test(source), '§13: main.mjs exports boot(win)');
assert(source.includes("await import('./version.mjs')") && !/^import[^\n]*version\.mjs/m.test(source), '§14: version.mjs is loaded dynamically');
assert(source.includes("if (typeof window !== 'undefined') boot(window);"), '§13: boot runs only with a window');
for (const call of ['openIdbAdapter(', 'openDatabase(', 'resolveRoute(', 'runRollover(', "'visibilitychange'", 'scheduleMidnight()', 'logAppOpened(', 'registerServiceWorker(']) {
  assert(source.includes(call), `§9: boot sequence uses ${call}`);
}
for (const banned of ['innerHTML', "setAttribute('style'", 'eval(', 'new Function(', 'fetch(']) {
  assert(!source.includes(banned), `§12: main.mjs does not contain ${banned}`);
}
