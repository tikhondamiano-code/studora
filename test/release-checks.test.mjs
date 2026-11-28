// Module release-checks: whole-repo static checks and service-worker behaviour.
// Covers FR-1, FR-2, FR-3, FR-35, FR-37, FR-4, FR-50, FR-51, FR-52, FR-53,
// T-1, T-2, T-3, T-4, T-5, T-53, T-55, T-56, T-6, T-72, T-73, T-74, T-75,
// §9 (PWA packaging), §12 (non-functional), §13 (Node static checks with node:fs), §14 (release).
import { assert } from './_assert.mjs';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { posix } from 'node:path';
import { runInNewContext } from 'node:vm';
import { APP_VERSION } from '../src/version.mjs';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const walk = (dir) => readdirSync(new URL(`${dir}/`, root), { withFileTypes: true })
  .flatMap((entry) => (entry.isDirectory() ? walk(`${dir}/${entry.name}`) : [`${dir}/${entry.name}`]));
/** One regex rule over many files: asserts that no file matches. */
const scan = (label, files, pattern) => {
  const hits = files.filter((file) => pattern.test(read(file)));
  assert(hits.length === 0, `${label}: found in ${hits.join(', ')}`);
};

const srcFiles = walk('src');
const modules = srcFiles.filter((file) => file.endsWith('.mjs'));
const iconFiles = walk('icons');
const rootFiles = readdirSync(root, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name);
const html = read('index.html');
const sw = read('sw.js');
assert(modules.length > 0 && iconFiles.length > 0, '§13: the walker finds source and icon files');

// FR-1, T-1: relative import specifiers only
const IMPORT = /(?:^\s*(?:import|export)\b[^'"`;]*?\bfrom\s*|^\s*import\s*|\bimport\(\s*|\bimportScripts\(\s*)['"]([^'"]*)['"]/gm;
const specifiers = (file) => [...read(file).matchAll(IMPORT)].map((match) => match[1]);
for (const file of [...modules, 'sw.js']) {
  const bare = specifiers(file).filter((s) => !s.startsWith('./') && !s.startsWith('../'));
  assert(bare.length === 0, `T-1: ${file} imports only relative paths, found ${bare.join(', ')}`);
}

// FR-1, T-2: no package dependencies
if (existsSync(new URL('package.json', root))) {
  const pkg = JSON.parse(read('package.json'));
  for (const key of ['dependencies', 'devDependencies']) {
    assert(Object.keys(pkg[key] ?? {}).length === 0, `T-2: package.json ${key} is absent or empty`);
  }
}

// FR-2, T-3, T-4: type-checked source and shared typedefs
for (const file of modules) {
  assert(read(file).split(/\r?\n/)[0] === '// @ts-check', `T-3: ${file} starts with // @ts-check`);
}
const types = read('src/types.mjs');
for (const name of ['Course', 'Topic', 'Slot', 'IfThenPlan', 'WorkItem', 'Session', 'StudoraEvent', 'PlanInput', 'PlanResult']) {
  assert(new RegExp(`@typedef\\s+(?:\\{[^@]*\\}\\s*)?${name}\\b`).test(types), `T-4: types.mjs defines ${name}`);
}

// FR-3, T-5: no HTML-injection APIs
scan('T-5 HTML injection API', srcFiles, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/);

// FR-4, T-6: imports point downward
const forbidden = { core: ['ui', 'services', 'data', 'platform'], data: ['ui', 'services'] };
for (const [layer, banned] of Object.entries(forbidden)) {
  for (const file of modules.filter((f) => f.startsWith(`src/${layer}/`))) {
    const wrong = specifiers(file)
      .map((s) => posix.join(posix.dirname(file), s))
      .filter((target) => banned.some((folder) => target.startsWith(`src/${folder}/`)));
    assert(wrong.length === 0, `T-6: ${file} does not import ${wrong.join(', ')}`);
  }
}

// FR-35, T-53: system font stack only, so no font files and no web fonts
const served = [...rootFiles, ...srcFiles, ...iconFiles];
const fonts = served.filter((file) => /\.(woff2?|ttf|otf|eot)$/i.test(file));
assert(fonts.length === 0, `T-53: no font files, found ${fonts.join(', ')}`);
scan('T-53 web font', [...srcFiles, 'index.html'], /@font-face|fonts\.(googleapis|gstatic)\.com|@fontsource/);

// FR-37, T-55: the precache list equals the files on disk
const block = sw.split('/* precache:start */')[1]?.split('/* precache:end */')[0] ?? '[]';
const precache = JSON.parse(block);
const onDisk = ['./', 'index.html', 'manifest.webmanifest', ...srcFiles, ...iconFiles];
const missing = onDisk.filter((file) => !precache.includes(file));
const extra = precache.filter((file) => !onDisk.includes(file));
assert(missing.length === 0, `T-55: precache lacks ${missing.join(', ')}`);
assert(extra.length === 0, `T-55: precache lists files not expected: ${extra.join(', ')}`);
assert(new Set(precache).size === precache.length, 'T-55: no precache entry is repeated');
for (const file of ['index.html', 'manifest.webmanifest']) {
  assert(existsSync(new URL(file, root)), `T-55: ${file} exists`);
}

// FR-37, T-56, §14: version and isolation from student data
assert(/^\d+\.\d+\.\d+$/.test(APP_VERSION), '§14: APP_VERSION is semantic versioning');
assert(sw.match(/const VERSION = '([^']+)';/)?.[1] === APP_VERSION, 'T-56: sw.js VERSION equals APP_VERSION');
scan('T-56 indexedDB', ['sw.js'], /indexedDB/);
scan('§9 classic script', ['sw.js'], /^\s*(import|export)\b/m);

// FR-50, T-72: Content Security Policy and no inline script or style
const csp = html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]*)"/)?.[1] ?? '';
const directives = csp.split(';').map((d) => d.trim());
for (const directive of [
  "default-src 'self'", "script-src 'self'", "style-src 'self'", "img-src 'self' data:", "connect-src 'self'",
  "manifest-src 'self'", "worker-src 'self'", "object-src 'none'", "base-uri 'none'", "form-action 'none'",
]) {
  assert(directives.includes(directive), `T-72: CSP has ${directive}`);
}
const scripts = html.match(/<script\b[^>]*>/gi) ?? [];
assert(scripts.every((tag) => /\ssrc\s*=/i.test(tag)), 'T-72: every script element has a src');
scan('T-72 style attribute', ['index.html'], /<[^>]*\sstyle\s*=/i);
scan('T-72 style via setAttribute', srcFiles, /setAttribute\(\s*['"`]style['"`]/);
scan('T-72 eval', srcFiles, /\beval\s*\(|new\s+Function\s*\(/);

// FR-51, T-73: no network APIs under src/
scan('T-73 network API', srcFiles, /fetch\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon/);

// FR-52, T-74, §12: size budget
const bytes = [...srcFiles, 'index.html', 'sw.js'].reduce((sum, file) => sum + statSync(new URL(file, root)).size, 0);
assert(bytes <= 250 * 1024, `T-74: ${bytes} bytes is within 250 KB`);

// FR-53, T-75: no root-relative URLs (a whole quoted value, a CSS url() or an unquoted HTML attribute)
const shipped = [...srcFiles, 'index.html', 'manifest.webmanifest', 'sw.js'];
scan('T-75 root-relative string', shipped, /(["'`])\/[A-Za-z#][^"'`\s,()]*\1/);
scan('T-75 root-relative url()', shipped, /url\(\s*["']?\/[A-Za-z#]/);
scan('T-75 root-relative attribute', ['index.html'], /<[^>]*=\s*\/[A-Za-z#]/);

// FR-37, §9: run sw.js against fake service-worker globals
const origin = 'https://example.test';
const handlers = {};
const opened = [];
const deleted = [];
let added = [];
let claimed = 0;
let skipped = 0;
const stored = new Map([['index.html', 'shell'], [`${origin}/app/hit`, 'cached']]);
const cache = {
  addAll: async (requests) => { added = requests.map((r) => r.url); },
  match: async (request) => stored.get(typeof request === 'string' ? request : request.url),
};
runInNewContext(sw, {
  URL,
  Request: class { constructor(url) { this.url = url; } },
  caches: {
    open: async (name) => { opened.push(name); return cache; },
    keys: async () => ['studora-0.9.0', `studora-${APP_VERSION}`, 'other-cache'],
    delete: async (key) => deleted.push(key),
  },
  fetch: async () => 'network',
  self: {
    location: { origin },
    addEventListener: (type, fn) => { handlers[type] = fn; },
    skipWaiting: () => { skipped += 1; },
    clients: { claim: async () => { claimed += 1; } },
  },
});
const dispatch = async (type, extra = {}) => {
  let result;
  const keep = (promise) => { result = promise; };
  handlers[type]?.({ ...extra, waitUntil: keep, respondWith: keep });
  return result;
};
const request = (url, method = 'GET', mode = 'cors') => dispatch('fetch', { request: { url, method, mode } });

await dispatch('install');
assert(opened[0] === `studora-${APP_VERSION}`, '§9: the cache is named studora-<VERSION>');
assert(added.join() === precache.join(), '§9: install caches every listed file');
await dispatch('activate');
assert(deleted.join() === 'studora-0.9.0', '§9: activate deletes only other studora- caches');
assert(claimed === 1, '§9: activate claims clients');
assert((await request(`${origin}/app/hit`)) === 'cached', '§9: same-origin GET is cache-first');
assert((await request(`${origin}/app/miss`)) === 'network', '§9: a cache miss uses the network');
assert((await request(`${origin}/app/page`, 'GET', 'navigate')) === 'shell', '§9: navigation falls back to index.html');
assert((await request(`${origin}/app/hit`, 'POST')) === undefined, '§9: non-GET requests are left alone');
assert((await request('https://other.test/hit')) === undefined, '§9: other origins are left alone');
await dispatch('message', { data: 'OTHER' });
assert(skipped === 0, '§9: other messages are ignored');
await dispatch('message', { data: 'SKIP_WAITING' });
assert(skipped === 1, '§9: SKIP_WAITING activates the waiting worker');
