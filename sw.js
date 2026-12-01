// Studora service worker (spec Section 9): precaches every app file and serves it cache-first.
// A classic script with no imports and no exports. It never touches student data.

// Must equal APP_VERSION in src/version.mjs.
const VERSION = '1.1.0';
const CACHE = `studora-${VERSION}`;

// A JSON array between the markers: tests read it and compare it with the files on disk.
const PRECACHE = /* precache:start */ [
  "./",
  "index.html",
  "manifest.webmanifest",
  "src/main.mjs",
  "src/types.mjs",
  "src/version.mjs",
  "src/core/backup.mjs",
  "src/core/config.mjs",
  "src/core/copy.mjs",
  "src/core/dates.mjs",
  "src/core/ics.mjs",
  "src/core/plan.mjs",
  "src/core/repair.mjs",
  "src/core/risk.mjs",
  "src/core/rollover.mjs",
  "src/core/stats.mjs",
  "src/core/timer.mjs",
  "src/core/validate.mjs",
  "src/data/adapter.mjs",
  "src/data/idb.mjs",
  "src/data/memory.mjs",
  "src/data/migrations.mjs",
  "src/data/repos.mjs",
  "src/data/schema.mjs",
  "src/platform/clock.mjs",
  "src/platform/files.mjs",
  "src/platform/share.mjs",
  "src/platform/storage.mjs",
  "src/platform/swRegister.mjs",
  "src/platform/wakelock.mjs",
  "src/services/backupService.mjs",
  "src/services/consentService.mjs",
  "src/services/eventLog.mjs",
  "src/services/exportService.mjs",
  "src/services/planService.mjs",
  "src/services/recoveryService.mjs",
  "src/services/sessionService.mjs",
  "src/services/setupService.mjs",
  "src/styles/base.css",
  "src/styles/components.css",
  "src/styles/layout.css",
  "src/styles/tokens.css",
  "src/ui/h.mjs",
  "src/ui/router.mjs",
  "src/ui/store.mjs",
  "src/ui/theme.mjs",
  "src/ui/components/installCard.mjs",
  "src/ui/screens/consentScreen.mjs",
  "src/ui/screens/dataScreen.mjs",
  "src/ui/screens/planScreens.mjs",
  "src/ui/screens/recoveryScreen.mjs",
  "src/ui/screens/sessionScreens.mjs",
  "src/ui/screens/setupScreens.mjs",
  "src/ui/screens/todayScreen.mjs",
  "icons/apple-touch-180.png",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/maskable-512.png"
] /* precache:end */;

self.addEventListener('install', (event) => {
  // 'reload' skips the HTTP cache, so a new version never stores stale files.
  event.waitUntil(caches.open(CACHE).then((cache) =>
    cache.addAll(PRECACHE.map((path) => new Request(path, { cache: 'reload' })))));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys
      .filter((key) => key.startsWith('studora-') && key !== CACHE)
      .map((key) => caches.delete(key))))
    .then(() => self.clients.claim()));
});

/** Cache first. An uncached navigation gets the app shell; anything else goes to the network. */
async function respond(request) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  if (request.mode === 'navigate') {
    const shell = await cache.match('index.html');
    if (shell) return shell;
  }
  return fetch(request);
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(respond(request));
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});
