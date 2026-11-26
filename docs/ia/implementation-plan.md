# Studora MVP: Implementation Plan for the Integrated Agent build loop

Source spec: `docs/ia/spec.md`, a byte-for-byte copy of *Studora MVP Technical Specification* revision 2.1 (Nov 26, 2026).
This plan breaks that spec into 25 small modules for IA's `--build` loop. It adds no scope. Where the spec leaves a choice open (a file name or the home of a helper function), the choice is recorded here.

## 1. Architecture in brief

Studora is a static PWA, and the repository is the site. `index.html` loads `./src/main.mjs` as an ES module. `sw.js` (a classic script at the root) precaches every app file. GitHub Pages serves the files as they are: no packages, no bundler, no build step.

Code is in five layers under `src/`, and imports point downward only:

- **core** (`src/core`): pure functions. These are date maths, the plan engine, repair, risk, rollover, timer maths, .ics, the backup format and validator, stats and user-facing copy. No DOM, storage, clock reads or randomness; `today` and `now` are passed in.
- **data** (`src/data`): the storage adapter interface with an IndexedDB backend and an in-memory backend, the schema, migrations and small repository helpers. This is the only layer that touches IndexedDB.
- **services** (`src/services`): use cases. Each runs in one adapter transaction and logs its pilot event. Services take the adapter and platform objects as parameters, so Node tests pass the memory backend and fakes.
- **platform** (`src/platform`): thin wrappers over browser APIs (clock, files, share, storage persistence, wake lock, service-worker registration). Pure decision helpers sit next to them.
- **ui** (`src/ui`): the `h()` element helper, the small store, the hash router, the theme, components and screens. Text reaches the page only through `textContent`.

`src/types.mjs` holds the JSDoc typedefs and is built with `dates`, the first module. `src/version.mjs` holds `APP_VERSION` and is built last, with `sw.js`, in `release-checks`. No module imports `version.mjs` at its top level. Services and screens receive `appVersion` as a parameter, and `main.mjs` loads it with a dynamic `import()` inside `boot()`.

### Conventions every module follows

1. **Importable in Node.** No file reads `document`, `window`, `navigator`, `indexedDB`, `location` or `localStorage` at import time; they may be used only inside functions. `node test/run.mjs` imports every test file in one process, so a top-level DOM access would crash the whole suite. Screens export a `render…(root, deps)` function and pure helpers; nothing renders on import.
2. **Every `.mjs` under `src/` starts with `// @ts-check`.** Imports are relative (`./` or `../`). No `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval`, `new Function`, `setAttribute('style'`, `fetch(`, `XMLHttpRequest`, `WebSocket`, `EventSource` or `sendBeacon` anywhere under `src/`. No root-relative URLs. The last module checks all of these across the repo, so every earlier module must follow them from the start.
3. **Tests.** One file per module, `test/<module-id>.test.mjs`, using `assert()` from `test/_assert.mjs`. The harness's `test/run.mjs` runs every test file. Shared helpers are pre-seeded and must not be edited: `test/_rand.mjs` (mulberry32 seeded generator, `rand(seed)`) and `test/_eq.mjs` (`deepEqual(a, b)`). Tests for service and screen modules must NOT import `src/data/memory.mjs` or `src/data/idb.mjs` (the architecture forbids them in those modules, test files included); they get a memory database from the pre-seeded `test/_db.mjs`: `freshDb({ now, today })` (memory adapter with SCHEMA, opened like a first boot), `blankDb()` and `readAll(db, store)` (a fresh readonly read). Property tests run 500 cases and put the seed in the failure message.
4. **Time zones.** Any test that depends on local time sets `process.env.TZ = 'America/New_York'` as its first statement, before any `Date` is created. No test relies on the machine's own zone or on a TZ set by another test file. Time is always injected; no test reads the real clock.
5. **Fixtures** live in `test/fixtures/<name>.json` with an `input` and an `expected` part. They are listed in the `files` of the module that tests them.
6. **Naming.** A module's id is its main file's base name, and its test file is `test/<id>.test.mjs`. Service files carry a `Service` suffix and screen files a `Screen`/`Screens` suffix (for example `src/services/planService.mjs`, `src/ui/screens/sessionScreens.mjs`). The reason is that IA treats an existing `test/<stem>.test.mjs` whose stem matches any of a module's file names as a pinned, read-only test. Without the suffixes, a service named `plan.mjs` would collide with the core `plan` module's test.

### Where the spec leaves the home of a function open

| Function or file | Lives in | Module |
| --- | --- | --- |
| `classifyRecovery()` | `src/core/rollover.mjs` | rollover |
| Participant-code check, `resolveRoute()` | `src/ui/router.mjs` | router |
| Consent save (`meta.consentConfirmedAt`, `participantCode`, event) | `src/services/consentService.mjs` | router |
| Setup step validators and autosave | `src/services/setupService.mjs` | setupService |
| `resolveTheme()`, applying `data-theme` | `src/ui/theme.mjs` | theme |
| `shouldShowUpdateBanner()` | `src/platform/swRegister.mjs` | swRegister |
| `decideInstallUi()` | `src/ui/components/installCard.mjs` | installCard |
| `chooseDelivery()` and the three file-name builders | `src/platform/files.mjs` | exportService |
| `needsBackupReminder()` | `src/ui/screens/dataScreen.mjs` | dataScreen |
| Persistence request on onboarding | `src/platform/storage.mjs`, called by `planService` | planService |
| `PRODID` version in .ics | passed in as a parameter (`appVersion`) so core stays pure | ics |
| `APP_VERSION` for export, backup and the Data screen | passed in as `appVersion`; only `main.mjs` loads `version.mjs`, by dynamic import | main |

### Spec-context selectors in `covers`

IA gives each module only Sections 1–5 of the spec, plus any section named by a section-sign id in its `covers`. The spec itself uses no section signs, so these selectors never collide with the spec's requirement ids. Each module therefore also lists the section numbers it needs to read (for example the plan module lists Sections 6 and 13). They are **context selectors, not requirements**: they may repeat across modules. The FR and T ids are partitioned exactly once each, and each T is in the same module as its FR. IA requires every covered id to be mentioned in the module's tests, so each test file names its section selectors in a comment, alongside its FR and T ids.

## 2. Build order

The order is a topological sort of `depends_on`. Core comes first (dates right after types). Data and services follow the core modules they use. Each screen is built together with the service whose pure functions it relies on. The shell (`index.html`, the manifest, `main.mjs`) comes next, and `release-checks` is last. `release-checks` depends on every other module and owns `sw.js`. Its precache list must name every file under `src/`, so building it any earlier would break with each later file.

No test reads a file from a module built after its own, and no test skips because a file is missing.

### Pinned tests

The tests for `dates`, `ics` and `plan` (and their fixtures) are written by hand before the build and seeded into the workspace. IA treats them as read-only and builds only the source to pass them. Every other module writes its own tests.

## 3. Fixtures and how their expected values are derived

The engine fixtures are small enough to work out by hand from the Section 6 rules. The expected values must be derived as the scopes below describe, never captured from the code's own output. The fixture JSON states each expected value next to a short `why` field naming the rule that produced it.

## 4. Module plan

```modules
[
  {
    "id": "dates",
    "files": [
      "src/types.mjs",
      "src/core/dates.mjs",
      "test/dates.test.mjs"
    ],
    "depends_on": [],
    "covers": [
      "FR-7",
      "T-11",
      "T-12",
      "T-13",
      "T-14",
      "T-15",
      "T-16"
    ],
    "scope": "Owns src/types.mjs, src/core/dates.mjs. Exports (dates.mjs): addDays(date, n), diffDays(a, b), weekday(date), todayLocal(now), minutesOfDay(now), toUtcStamp(date, minutes). types.mjs has typedefs only, no exports. src/types.mjs: the JSDoc typedef module (typedefs only, exactly as in Section 5, plus PlanInput, PlanResult, EngineConfig, StoreName and StorageAdapter from Sections 5 and 6). src/core/dates.mjs: pure ISO-date maths addDays, diffDays, weekday, todayLocal, minutesOfDay, toUtcStamp, each working on UTC-noon timestamps so daylight saving never shifts a date. Only todayLocal, minutesOfDay and toUtcStamp read the local zone. toUtcStamp maps a skipped local time (spring forward) and a repeated one (fall back) to a deterministic valid stamp without throwing. PINNED test: sets TZ America/New_York first and checks the exact values in T-11 to T-16."
  },
  {
    "id": "copy",
    "files": [
      "src/core/copy.mjs",
      "test/copy.test.mjs"
    ],
    "depends_on": [
      "dates"
    ],
    "covers": [
      "FR-26",
      "FR-27",
      "T-41",
      "T-42",
      "§7",
      "§13"
    ],
    "scope": "Owns src/core/copy.mjs. Exports: OBSTACLE_KEYS, OBSTACLES (obstacle key -> { ifText, thenText }), RECOVERY_COPY (object holding every recovery-screen string). All user-facing recovery wording, as exported string constants and an OBSTACLES map from the five obstacle keys (tired, practice_late, phone, forgot, no_start) to a suggested { ifText, thenText }. Supportive tone only. The test checks every key maps to non-empty if and then text, and that no exported string contains streak, failed, lazy, behind, you missed or !! (case-insensitive)."
  },
  {
    "id": "timer",
    "files": [
      "src/core/timer.mjs",
      "src/platform/clock.mjs",
      "test/timer.test.mjs"
    ],
    "depends_on": [
      "dates"
    ],
    "covers": [
      "FR-31",
      "T-48",
      "§8",
      "§13"
    ],
    "scope": "Owns src/core/timer.mjs, src/platform/clock.mjs only (NOT storage.mjs or wakelock.mjs). Exports: timeLeftMs(session, now), pause(session, now), resume(session, now) (timer.mjs); clock = { now() } (clock.mjs). Pure timer maths: timeLeftMs(session, now) = minutes*60000 - (now - startedAt - pausedMs - (pausedAt ? now - pausedAt : 0)), never below 0, plus pause(session, now) and resume(session, now) returning updated copies. clock.mjs exports a real clock { now() } used only inside functions. The test checks the T-48 scenario (25 min, pause at +5, resume at +8, 18 min left at +10), the same value recomputed from stored fields, and no change while paused."
  },
  {
    "id": "plan",
    "files": [
      "src/core/plan.mjs",
      "src/core/config.mjs",
      "src/core/risk.mjs",
      "test/plan.test.mjs",
      "test/fixtures/two-courses.json",
      "test/fixtures/ample-capacity.json",
      "test/fixtures/overloaded.json"
    ],
    "depends_on": [
      "dates"
    ],
    "covers": [
      "FR-8",
      "FR-9",
      "FR-10",
      "FR-11",
      "FR-12",
      "FR-13",
      "FR-14",
      "FR-15",
      "FR-16",
      "FR-17",
      "FR-18",
      "FR-19",
      "FR-20",
      "T-17",
      "T-18",
      "T-19",
      "T-20",
      "T-21",
      "T-22",
      "T-23",
      "T-24",
      "T-25",
      "T-26",
      "T-27",
      "T-28",
      "T-29",
      "T-30",
      "T-31",
      "T-32",
      "T-33",
      "§6",
      "§13"
    ],
    "scope": "Owns src/core/plan.mjs, config.mjs, risk.mjs. Exports: buildPlan(input), sessionTitle(sessionItems, topics, courses) (plan.mjs); DEFAULT_CONFIG (config.mjs); computeRisk(items, courses) (risk.mjs). PINNED test and fixtures (test/plan.test.mjs; test/fixtures/two-courses.json, ample-capacity.json, overloaded.json, each with hand-derived expected values and a why note): write src/core/plan.mjs, src/core/config.mjs and src/core/risk.mjs only. Exports: buildPlan(input) -> PlanResult and sessionTitle(sessionItems, topics, courses) (titled from sessionItems[0]) from plan.mjs; DEFAULT_CONFIG from config.mjs; computeRisk(items, courses) from risk.mjs (step 12: at_risk when any learn, review 1, review 2 or final is dropped or planned with sessionId null). Implement all 13 Section 6 steps exactly; deterministic session ids '<date>:<slotId>:<n>' and item ids '<topicId>:<kind>' / '<courseId>:final'; no clock reads or randomness. PlanResult.items holds the planned items (placed or not), PlanResult.dropped the dropped ones; locked sessions and items come back deep-equal and count toward capacity. Two readings of Section 6 the pinned tests rely on: (1) step 9 sorts the remaining items ONCE by initial earliest day, then deadline, then topic order (finals, which have no topic, come after topic items on ties; then review 1, 2, 3), and walks that list in order, recomputing each item's earliest day from step 8 as earlier items are placed; (2) step 10 applies when opening a new session: among the free days in range, take the earliest one on which that course has no session yet, otherwise the earliest free day. Items of one topic never share a date, and catch-up days are never used by a fresh build. Step 11 drops one item at a time in category order (review 3 of confidence-4+ topics, review 3 of others, review 2 of confidence-4+ topics) and re-runs steps 6-10 until nothing is unplaced; keep it fast, since the 8-course, 80-topic speed case must build in under 100 ms."
  },
  {
    "id": "repair",
    "files": [
      "src/core/repair.mjs",
      "test/repair.test.mjs",
      "test/fixtures/one-miss.json",
      "test/fixtures/no-room.json"
    ],
    "depends_on": [
      "plan"
    ],
    "covers": [
      "FR-23",
      "T-36",
      "T-37",
      "T-38",
      "T-76",
      "§6",
      "§7",
      "§13"
    ],
    "scope": "Owns src/core/repair.mjs. Exports: repairPlan({ plan, missedSessionIds, today, nowMinutes, courses, topics, slots, settings }) -> { sessions, items, risk, diff, rebuilt }. repairPlan({ plan, missedSessionIds, today, nowMinutes, courses, topics, slots, settings }) implementing the six Section 7 repair steps, reusing buildPlan and computeRisk from the plan module (import, never reimplement). Returns { sessions, items, risk, diff: { moves: [{ itemId, from, to }], riskChanges: [{ courseId, from, to }] }, rebuilt }. Fixtures derived by hand from the Section 7 rules: one-miss = a committed plan with one missed session whose items fit on the earliest catch-up day before their deadline (expected: those items move there, every other session keeps id and date, diff lists each move); no-room = a plan with no catch-up day or free slot before the deadline (expected: rebuilt is true, done and skipped work unchanged, risk recomputed). T-37 checks that a missed learn's remaining reviews still obey the strict spacing rule. T-76: repair.mjs contains no Date.now, new Date(, Math.random or crypto.randomUUID."
  },
  {
    "id": "rollover",
    "files": [
      "src/core/rollover.mjs",
      "test/rollover.test.mjs"
    ],
    "depends_on": [
      "dates"
    ],
    "covers": [
      "FR-21",
      "FR-24",
      "T-34",
      "T-39",
      "§7",
      "§13"
    ],
    "scope": "Owns src/core/rollover.mjs. Exports: checkRollover({ sessions, today, lastRolloverDate }), classifyRecovery({ sessions, riskBefore, riskAfter, today }). checkRollover({ sessions, today, lastRolloverDate }) returns { changed: Session[], events: [{ type: 'session_missed', data: { sessionId, reason: 'rollover' } }], lastRolloverDate }: marks exactly the sessions dated before today with status scheduled or in_progress as missed; a second call on the same day returns no changes. classifyRecovery({ sessions, riskBefore, riskAfter, today }) returns moved_on_track, moved_at_risk or welcome_back, where welcome_back means a long absence: more than 3 consecutive calendar days each with at least one missed session and no done or skipped session (4 such days give welcome_back, 3 do not)."
  },
  {
    "id": "ics",
    "files": [
      "src/core/ics.mjs",
      "test/ics.test.mjs",
      "test/fixtures/ics-week.json"
    ],
    "depends_on": [
      "dates"
    ],
    "covers": [
      "FR-41",
      "T-60",
      "T-61",
      "T-62",
      "§10",
      "§13"
    ],
    "scope": "Owns src/core/ics.mjs. Exports: buildIcs({ sessions, titles, details, ifThenText, installId, exportCount, now, today, appVersion }) -> string; unfold(text) -> string. PINNED test and fixture (test/ics.test.mjs, test/fixtures/ics-week.json): write src/core/ics.mjs only. Exports buildIcs({ sessions, titles, details, ifThenText, installId, exportCount, now, today, appVersion }) -> string, where titles maps session id to its title (SUMMARY), details maps session id to its item lines (DESCRIPTION = those lines plus the if-then text), now is the export time in epoch ms (DTSTAMP); and unfold(text). Output exactly as Section 10 lists: header lines (VERSION, PRODID -//Studora//Studora <appVersion>//EN, CALSCALE, METHOD), one VEVENT per session with status scheduled dated today or later, UID <installId>-<session id>, SEQUENCE = exportCount, DTSTART/DTEND via toUtcStamp from the dates module, one VALARM (ACTION:DISPLAY, TRIGGER:-PT10M, DESCRIPTION), CRLF after every line including the last, folding so no line exceeds 75 UTF-8 bytes (never splitting a character), and escaping of backslash, semicolon, comma and newline."
  },
  {
    "id": "stats",
    "files": [
      "src/core/stats.mjs",
      "test/stats.test.mjs",
      "test/fixtures/pilot-log.json"
    ],
    "depends_on": [
      "dates"
    ],
    "covers": [
      "FR-48",
      "FR-49",
      "T-70",
      "T-71",
      "§11",
      "§13"
    ],
    "scope": "Owns src/core/stats.mjs. Exports: computeStats({ events, sessions, courses, today }), statsCsv({ participant, events, stats }). computeStats({ events, sessions, courses, today }) returning every stat in the Section 11 table (setup time, sessions done excluding skipped, back within 48 hrs, started before 1st final, active days, skips by reason), and statsCsv({ participant, events, stats }) producing the CSV with header participant,seq,at,type,data, RFC 4180 quoting, one row per event plus a final summary row. Fixture pilot-log is a small hand-built event log and session list whose expected stats are computed by hand from the table formulas (it includes skipped sessions to prove they count on neither side of Sessions done). The test also checks no course or topic name from the fixture appears in the CSV."
  },
  {
    "id": "adapter",
    "files": [
      "src/data/adapter.mjs",
      "src/data/memory.mjs",
      "src/data/idb.mjs",
      "test/adapter.test.mjs"
    ],
    "depends_on": [
      "dates"
    ],
    "covers": [
      "FR-5",
      "T-7",
      "T-8",
      "§13"
    ],
    "scope": "Owns src/data/adapter.mjs, memory.mjs, idb.mjs only (NOT repos.mjs). Exports: STORE_NAMES (adapter.mjs); createMemoryAdapter(schema) (memory.mjs); openIdbAdapter(name, schema, migrations) (idb.mjs). The StorageAdapter interface (adapter.mjs: STORE_NAMES and the typedef), createMemoryAdapter(schema) keeping each store as a Map with index lookups and all-or-nothing transaction (works on copies, commits only if the callback resolves), and openIdbAdapter(name, schema, migrations) wrapping indexedDB, which touches indexedDB only inside the function. Events use an auto-increment seq key in both backends. The test exercises the memory backend only: put/get/getAll-by-index/delete, and a throwing transaction leaves no writes visible."
  },
  {
    "id": "schema",
    "files": [
      "src/data/schema.mjs",
      "src/data/migrations.mjs",
      "src/data/repos.mjs",
      "test/schema.test.mjs"
    ],
    "depends_on": [
      "adapter"
    ],
    "covers": [
      "FR-6",
      "T-9",
      "T-10",
      "§13"
    ],
    "scope": "Owns src/data/schema.mjs, migrations.mjs, repos.mjs. Exports: SCHEMA_VERSION, SCHEMA, META_DEFAULTS; MIGRATIONS, runMigrations(adapter, migrations, target); openDatabase(adapter, opts), getMeta(tx, key), setMeta(tx, key, value). schema.mjs exports SCHEMA_VERSION = 1 and the eight stores with keys and indexes from Section 5. migrations.mjs exports MIGRATIONS (ordered { version, up(tx) }) and runMigrations(adapter, migrations, targetVersion), which applies only steps above the stored version, in ascending order, in one transaction, and throws an Error with code schema_too_new when the stored version is newer. repos.mjs exports openDatabase(adapter), which creates stores and default meta keys (installId via crypto.randomUUID, installedAt, lastRolloverDate passed in), plus getMeta/setMeta helpers."
  },
  {
    "id": "eventLog",
    "files": [
      "src/services/eventLog.mjs",
      "test/eventLog.test.mjs"
    ],
    "depends_on": [
      "schema"
    ],
    "covers": [
      "FR-47",
      "T-68",
      "T-69",
      "§11",
      "§13"
    ],
    "scope": "Owns src/services/eventLog.mjs. Exports: EVENT_TYPES, logEvent(tx, type, data, now), logAppOpened(tx, now). logEvent(tx, type, data, now) appends to the events store. It rejects any type not in the Section 11 table and any data value that is not a number, a boolean, or a 1-64 character string of [A-Za-z0-9_:-]. logAppOpened(tx, now) logs app_opened at most once per 30 minutes (reads the last app_opened event). Exports EVENT_TYPES. Tested against the memory backend."
  },
  {
    "id": "h",
    "files": [
      "src/ui/h.mjs",
      "src/ui/store.mjs",
      "test/h.test.mjs"
    ],
    "depends_on": [
      "dates"
    ],
    "covers": [
      "§8",
      "§12",
      "§13"
    ],
    "scope": "Owns src/ui/h.mjs, src/ui/store.mjs. Exports: h(tag, props, ...children) (h.mjs); createStore(initial) returning { get, set, subscribe } (store.mjs). h(tag, props, ...children) builds DOM elements using a document passed in or the global one only when called; strings become text nodes, never HTML; class and event props supported; styles only through element.style properties. store.mjs exports createStore(initial) with get, set and subscribe/notify. The test runs in Node with a tiny fake document object to show h creates text nodes, and checks store subscribe/notify behaviour."
  },
  {
    "id": "theme",
    "files": [
      "src/ui/theme.mjs",
      "src/styles/tokens.css",
      "src/styles/base.css",
      "src/styles/layout.css",
      "test/theme.test.mjs"
    ],
    "depends_on": [
      "h"
    ],
    "covers": [
      "FR-34",
      "T-51",
      "T-52",
      "§8",
      "§13"
    ],
    "scope": "Owns src/ui/theme.mjs and src/styles/tokens.css, base.css, layout.css. Exports: resolveTheme(setting, prefersDark), applyTheme(doc, theme) (theme.mjs). resolveTheme(setting, prefersDark) per Section 8, and applyTheme(doc, theme), which sets data-theme on the html element when called. tokens.css defines every token from the Section 8 table under both [data-theme=\"light\"] and [data-theme=\"dark\"], using the system font stack. base.css has resets, focus styles, 44px targets and reduced-motion rules. layout.css has the mobile-first breakpoints (single column, centred 560px from 600px, side rail from 1024px) and safe-area padding. No @font-face. The test checks resolveTheme and parses tokens.css for every token under both selectors."
  },
  {
    "id": "router",
    "files": [
      "src/ui/router.mjs",
      "src/services/consentService.mjs",
      "src/ui/screens/consentScreen.mjs",
      "test/router.test.mjs"
    ],
    "depends_on": [
      "h",
      "eventLog"
    ],
    "covers": [
      "FR-28",
      "FR-29",
      "T-43",
      "T-44",
      "T-45",
      "§8",
      "§13"
    ],
    "scope": "Owns src/ui/router.mjs, services/consentService.mjs, ui/screens/consentScreen.mjs. Exports: ROUTES, parseHash, isValidParticipantCode, resolveRoute(hash, meta), startRouter(win, onRoute); confirmConsent; renderConsent. router.mjs exports ROUTES, parseHash(hash), isValidParticipantCode(code) (P followed by two or more digits; rejects empty, lowercase, P1, names) and resolveRoute(hash, meta) applying the consent gate, onboarding redirects and the unknown-route fallback from Section 8; plus startRouter(win, onRoute), which uses window only when called. consentService.confirmConsent(adapter, code, now) saves consentConfirmedAt and participantCode and logs consent_confirmed. consentScreen.mjs exports renderConsent(root, deps). Tests cover T-43 to T-45 on the pure functions and confirmConsent on the memory backend."
  },
  {
    "id": "setupService",
    "files": [
      "src/services/setupService.mjs",
      "src/ui/screens/setupScreens.mjs",
      "test/setupService.test.mjs"
    ],
    "depends_on": [
      "router",
      "dates"
    ],
    "covers": [
      "FR-30",
      "T-46",
      "T-47",
      "§8",
      "§11",
      "§13"
    ],
    "scope": "Owns src/services/setupService.mjs, src/ui/screens/setupScreens.mjs. Exports: validateFinals, validateAvailability, validateIfThen, saveFinals, saveAvailability, saveIfThen, startOnboarding; renderWelcome, renderFinals. setupService.mjs exports the step validators (validateFinals(courses, topics, today), validateAvailability(slots), validateIfThen(plan)) enforcing the Section 8 continue rules, including rejecting an exam date of today or earlier, and the autosave functions saveFinals, saveAvailability (slots and maxSessionsPerDay) and saveIfThen, each writing in one transaction, plus startOnboarding logging onboarding_started. setupScreens.mjs exports renderWelcome, renderFinals, renderAvailability and renderIfThen (root, deps). Tests run the validators and show saved records survive a fresh read from the memory backend. The memory backend comes from test/_db.mjs (freshDb, readAll); never import src/data/memory.mjs."
  },
  {
    "id": "planService",
    "files": [
      "src/services/planService.mjs",
      "src/platform/storage.mjs",
      "src/ui/screens/planScreens.mjs",
      "test/planService.test.mjs"
    ],
    "depends_on": [
      "plan",
      "setupService"
    ],
    "covers": [
      "FR-33",
      "FR-40",
      "T-50",
      "T-59",
      "§6",
      "§8",
      "§9",
      "§11",
      "§13"
    ],
    "scope": "Owns services/planService.mjs, platform/storage.mjs, ui/screens/planScreens.mjs. Exports: previewPlan, commitPlan, editAfterCommit, retryPersistOnBoot; requestPersist, isInstalled; renderPlanPreview, renderFullPlan. planService.mjs: previewPlan (normal and lighter), commitPlan (writes sessions and items, sets onboardingDone and planCommittedAt, logs plan_committed and onboarding_completed with duration, then calls platform persist() exactly once and saves meta.persistGranted), editAfterCommit (rebuilds with done and skipped work locked, sets planChangedSinceExport, logs plan_edited), and retryPersistOnBoot (asks again only while persistGranted is false and the app runs installed). storage.mjs wraps navigator.storage.persist inside a function. planScreens.mjs exports renderPlanPreview and renderFullPlan. Tests use the memory backend and a fake persist. The memory backend comes from test/_db.mjs (freshDb, readAll); never import src/data/memory.mjs."
  },
  {
    "id": "sessionService",
    "files": [
      "src/services/sessionService.mjs",
      "src/platform/wakelock.mjs",
      "src/ui/screens/sessionScreens.mjs",
      "test/sessionService.test.mjs"
    ],
    "depends_on": [
      "timer",
      "planService"
    ],
    "covers": [
      "FR-25",
      "FR-32",
      "T-40",
      "T-49",
      "§7",
      "§8",
      "§11",
      "§13"
    ],
    "scope": "Owns services/sessionService.mjs, platform/wakelock.mjs, ui/screens/sessionScreens.mjs. Exports: startSession, pauseSession, resumeSession, finishSession, skipSession; createWakeLock; renderSession, renderSessionDone. sessionService.mjs: startSession, pauseSession, resumeSession (logging session_started, session_paused, session_resumed), finishSession (stores selfScore 0-100, confidenceAfter 1-5, actualMinutes; marks items done; updates the topic's confidence; logs session_completed) and skipSession (status skipped with skipReason, items done, logs session_skipped, does not run repair; already_know also sets the topic confidence to 5). wakelock.mjs wraps the Screen Wake Lock inside functions. sessionScreens.mjs exports renderSession (timer, Pause/Resume, 3 retrieval steps, Skip, aria-live) and renderSessionDone. Tests use the memory backend. The memory backend comes from test/_db.mjs (freshDb, readAll); never import src/data/memory.mjs."
  },
  {
    "id": "recoveryService",
    "files": [
      "src/services/recoveryService.mjs",
      "src/ui/screens/recoveryScreen.mjs",
      "test/recoveryService.test.mjs"
    ],
    "depends_on": [
      "repair",
      "rollover",
      "copy",
      "sessionService"
    ],
    "covers": [
      "FR-22",
      "T-35",
      "§7",
      "§8",
      "§11",
      "§13"
    ],
    "scope": "Owns src/services/recoveryService.mjs, src/ui/screens/recoveryScreen.mjs. Exports: runRollover, cantToday, reportObstacle, acceptSuggestedPlan; renderRecovery(root, deps). recoveryService.mjs: runRollover (checkRollover then repairPlan if anything was missed, writes the result in one transaction, logs session_missed per change and plan_recovered, sets planChangedSinceExport when sessions moved), cantToday(sessionId) (marks it missed, logs session_missed with reason manual, runs repair), reportObstacle and acceptSuggestedPlan (log obstacle_reported and ifthen_updated). recoveryScreen.mjs exports renderRecovery, which uses classifyRecovery and the copy module. Tests use the memory backend. The memory backend comes from test/_db.mjs (freshDb, readAll); never import src/data/memory.mjs."
  },
  {
    "id": "exportService",
    "files": [
      "src/services/exportService.mjs",
      "src/platform/files.mjs",
      "src/platform/share.mjs",
      "test/exportService.test.mjs"
    ],
    "depends_on": [
      "ics",
      "planService"
    ],
    "covers": [
      "FR-42",
      "FR-43",
      "T-63",
      "T-64",
      "§10",
      "§11",
      "§13"
    ],
    "scope": "Owns services/exportService.mjs, platform/files.mjs, platform/share.mjs. Exports: exportCalendar; chooseDelivery, icsFileName, backupFileName, statsFileName, downloadBlob; canShareFiles, shareFiles. files.mjs: chooseDelivery(canShareFiles) returning share or download, icsFileName(today), backupFileName(today), statsFileName(code, today) using the local date, and downloadBlob (DOM only inside the function). share.mjs: canShareFiles and shareFiles wrapping navigator inside functions. exportService.mjs: exportCalendar(adapter, platform, now, today) builds the .ics with the appVersion passed in (never imports version.mjs), increments icsExportCount, clears planChangedSinceExport, logs ics_exported, and delivers through the platform. Tests use the memory backend and a fake platform, and show a later repair or rebuild that moves a session sets the flag again. The memory backend comes from test/_db.mjs (freshDb, readAll); never import src/data/memory.mjs."
  },
  {
    "id": "backupService",
    "files": [
      "src/services/backupService.mjs",
      "src/core/backup.mjs",
      "src/core/validate.mjs",
      "test/backupService.test.mjs"
    ],
    "depends_on": [
      "schema",
      "eventLog",
      "exportService"
    ],
    "covers": [
      "FR-44",
      "FR-45",
      "T-65",
      "T-66",
      "§10",
      "§13"
    ],
    "scope": "Owns services/backupService.mjs, core/backup.mjs, core/validate.mjs. Exports: saveBackup, restoreBackup; toBackup, summarizeBackup; validateBackup(json). backup.mjs: toBackup(data, meta) and summarizeBackup in the Section 10 JSON format. validate.mjs: validateBackup(json) returning { ok } or { ok: false, error: bad_json | not_studora | schema_too_new | invalid_record, store, index }, checking app, schemaVersion, every store present as an array, and each record's required fields and types. backupService.mjs: saveBackup (reads all stores in one transaction, updates lastBackupAt, logs backup_saved) and restoreBackup (validate, migrate older schemas, clear and refill every store in one transaction, log backup_restored; on any error existing data is untouched). Tests run the round trip between two memory databases and each rejection case. The backup's appVersion is passed in as a parameter (never imports version.mjs). The memory backend comes from test/_db.mjs (freshDb, readAll); never import src/data/memory.mjs."
  },
  {
    "id": "swRegister",
    "files": [
      "src/platform/swRegister.mjs",
      "test/swRegister.test.mjs"
    ],
    "depends_on": [
      "dates"
    ],
    "covers": [
      "FR-38",
      "T-57",
      "§9",
      "§13"
    ],
    "scope": "Owns src/platform/swRegister.mjs. Exports: shouldShowUpdateBanner(hasWaitingWorker, sessions), registerServiceWorker(nav, onUpdateReady). shouldShowUpdateBanner(hasWaitingWorker, sessions), true only when a worker is waiting and no session is in_progress, and registerServiceWorker(nav, onUpdateReady), which registers ./sw.js with updateViaCache none, posts SKIP_WAITING on request and reloads on controllerchange, using navigator only when called."
  },
  {
    "id": "installCard",
    "files": [
      "src/ui/components/installCard.mjs",
      "src/ui/screens/todayScreen.mjs",
      "test/installCard.test.mjs"
    ],
    "depends_on": [
      "sessionService",
      "recoveryService"
    ],
    "covers": [
      "FR-39",
      "T-58",
      "§8",
      "§9",
      "§13"
    ],
    "scope": "Owns src/ui/components/installCard.mjs, src/ui/screens/todayScreen.mjs. Exports: decideInstallUi(state), renderInstallCard(root, deps); renderToday(root, deps). decideInstallUi({ committed, installed, promptAvailable, isIosSafari, iosCardDismissed }) returning none, button or ios_card per Section 9, plus renderInstallCard. todayScreen.mjs exports renderToday: today's sessions with Start, Skip and Can't today, the if-then card, finals countdown and the install UI; at 1024px and wider the week shows beside today's sessions."
  },
  {
    "id": "dataScreen",
    "files": [
      "src/ui/screens/dataScreen.mjs",
      "test/dataScreen.test.mjs"
    ],
    "depends_on": [
      "exportService",
      "backupService",
      "stats",
      "theme"
    ],
    "covers": [
      "FR-46",
      "T-67",
      "§10",
      "§11",
      "§13"
    ],
    "scope": "Owns src/ui/screens/dataScreen.mjs. Exports: needsBackupReminder(now, planCommittedAt, lastBackupAt), renderData(root, deps). needsBackupReminder(now, planCommittedAt, lastBackupAt): true when there is no backup and the plan was committed more than 2 days ago, or the last backup is more than 7 days old. renderData(root, deps): calendar export with the plan-changed prompt, save and restore backup (with privacy note and confirmation summary), Light/Dark/System theme choice, pilot stats, stats CSV export and the appVersion passed in through deps (never imports version.mjs)."
  },
  {
    "id": "main",
    "files": [
      "index.html",
      "manifest.webmanifest",
      "src/main.mjs",
      "test/main.test.mjs"
    ],
    "depends_on": [
      "installCard",
      "dataScreen",
      "swRegister"
    ],
    "covers": [
      "FR-36",
      "T-54",
      "§9",
      "§12",
      "§13",
      "§14"
    ],
    "scope": "Owns index.html, manifest.webmanifest, src/main.mjs. Exports: boot(win) (main.mjs). index.html: the Section 12 CSP meta tag, manifest link, apple-touch icon, two theme-color meta tags, the three stylesheets, a single <script type=module src=./src/main.mjs>, no inline script or style attribute, relative paths only. manifest.webmanifest exactly as the Section 9 table (relative start_url ./#/today and scope ./, the three seeded icons). src/main.mjs exports boot(win), which loads ./version.mjs with a dynamic import() inside boot (never at module top level, because release-checks creates that file last) passes appVersion to the services and screens, and follows the Section 4 boot sequence (open IndexedDB, migrations, consent and onboarding routing, rollover, visibilitychange and midnight re-checks, app_opened, service-worker registration), and calls boot only when a window global exists. The test checks the manifest values and that every listed icon exists, and reads index.html and main.mjs as text (it does not import main.mjs). Keep the output small (the judge reviews it whole): src/main.mjs under about 250 lines, wiring the existing services and screens through one route-to-renderer table instead of repeating per-screen logic; index.html under 40 lines; test/main.test.mjs under 80 lines."
  },
  {
    "id": "release-checks",
    "files": [
      "sw.js",
      "src/version.mjs",
      "test/release-checks.test.mjs"
    ],
    "depends_on": [
      "main"
    ],
    "covers": [
      "FR-1",
      "FR-2",
      "FR-3",
      "FR-4",
      "FR-35",
      "FR-37",
      "FR-50",
      "FR-51",
      "FR-52",
      "FR-53",
      "T-1",
      "T-2",
      "T-3",
      "T-4",
      "T-5",
      "T-6",
      "T-53",
      "T-55",
      "T-56",
      "T-72",
      "T-73",
      "T-74",
      "T-75",
      "§9",
      "§12",
      "§13",
      "§14"
    ],
    "scope": "Owns sw.js, src/version.mjs. Exports: APP_VERSION (version.mjs). sw.js is a classic script with no exports (globals VERSION and PRECACHE). src/version.mjs exports APP_VERSION = '1.0.0' (semver); it is the single source of the app version. sw.js: a classic script (no exports) with const VERSION equal to APP_VERSION, a cache named studora-<VERSION>, and the precache JSON array between /* precache:start */ and /* precache:end */ listing exactly ./, index.html, manifest.webmanifest, every file under src/ and every file under icons/. It handles install, activate (delete other studora- caches, claim), fetch (same-origin GET cache-first, navigation falls back to index.html) and the SKIP_WAITING message, and never touches indexedDB. The test does the whole-repo static checks with node:fs: relative imports only, no package dependencies, // @ts-check first lines, the typedef names in types.mjs, no HTML-injection APIs, layering, no font files, precache list equals disk, sw VERSION, CSP directives and no inline script or style attribute, no network APIs under src/, the 250 KB size budget, and no root-relative URLs. Keep the output small (the judge reviews it whole): sw.js under about 120 lines; test/release-checks.test.mjs under about 250 lines, using small shared helpers (one recursive file walker, one regex scan per rule) rather than repeating code per check."
  }
]
```
