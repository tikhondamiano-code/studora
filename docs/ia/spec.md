# Studora MVP Technical Specification

Nov 26, 2026 · @TIkhon

## 1. Overview and scope

Studora v1 is an installable Progressive Web App (PWA) made of plain browser JavaScript modules. It keeps all data on the student's device in IndexedDB, needs no account, server, packages or build step, and works offline after the first load.

The MVP tests one hypothesis: **if a student gets a realistic, spread-out plan that recovers automatically when he misses a day, he will keep studying until his exams instead of abandoning the plan.**

### How to read this spec

- **FR-\<n>** is a functional requirement. **T-\<n>** is an acceptance criterion that a Node test can check with no browser. **M-\<n>** is a check done by hand in a browser or on a device; M items never go in a module's covers list.
- IDs are short, stable and unique. New IDs continue after the highest existing number; existing IDs are never renumbered or reused.
- Every FR has at least one T. Section 17 maps every ID to the section that defines it.
- Sections are referred to by name and number in words ("Section 6"), never with a section sign.
- Revision 2 (Nov 26, 2026) rewrote the stack for the Integrated Agent build loop and fixed seven contradictions found in review.
- Revision 2.1 (Nov 26, 2026) moved T-17 from FR-7 to FR-13, limited T-18 to `plan.mjs` and `risk.mjs`, added T-76 under FR-23 for `repair.mjs`, and named service and screen files with `Service` and `Screen` suffixes.

### In scope (the five MVP user stories)

| # | Story | Screens |
| --- | --- | --- |
| 1 | Enter finals: class, exam date, topics, confidence 1–5 | Add your finals |
| 2 | Mark weekly availability and a daily session cap | When you're free |
| 3 | Get a day-by-day spaced plan with catch-up days | Your if-then plan, Your plan |
| 4 | Know exactly what to do today; run a timed session with pause; self-rate or skip | Today, Study session, Session done |
| 5 | Missed sessions move automatically, without guilt | Missed day recovery |

Before setup, a consent screen asks the student to confirm the signed form and enter a participant code. Supporting features: calendar export (.ics) for reminders, JSON backup and restore, light and dark themes, and an on-device pilot event log with a stats screen.

### Out of scope for v1

- Accounts, cloud sync, or any backend or API
- Third-party packages, bundlers and build steps
- Everything on the long-term roadmap: school system sync, study-guide scanning, AI features, push notifications, focus mode, sharing, dashboards, weekly review, exam mode and post-exam reflection
- Custom web fonts: v1 uses the system font stack; Inter and Space Grotesk are a later swap

### Target user

A 15-year-old high school student who wants 90%+ on every final, uses a phone as his main device, and sometimes a school Chromebook or home PC.

## 2. Architecture principles

The device is the single source of truth, and the repository is the app: its files are served to the browser exactly as written.

1. **Edge-canonical.** IndexedDB on the device holds the only authoritative copy of the student's data. There is no server copy to reconcile with.
2. **Client-side only.** All logic, including the plan engine and recovery, runs in the browser. Hosting is static files over HTTPS.
3. **No packages, no build.** The app is plain `.mjs` files with no third-party code. The platform supplies the rest: DOM, IndexedDB, `crypto.randomUUID`, `Intl`, Blob downloads and Web Share.
4. **Offline-first.** Every feature works with no connection. A hand-written service worker precaches every app file.
5. **Pure core, thin shell.** Plan, recovery, dates, export, backup and stats logic take plain data and an injected clock, so Node tests run them without a browser.
6. **Local events, never sent.** Pilot measurements go to an on-device event log and leave the device only when the student exports them.
7. **Mobile-first, responsive to PC.** Design for a 360–430 px phone first; scale up to tablet and desktop with CSS only.
8. **Data portability.** With no cloud copy, backup and restore are core features.

## 3. Technology stack

Studora uses no third-party code: plain ES modules with JSDoc types, a hand-written IndexedDB wrapper, and a Node test runner with no framework. GitHub Pages serves the files exactly as they are in the repository.

| Concern | Choice |
| --- | --- |
| Language | JavaScript ES modules (`.mjs`) under `src/`; every file starts with `// @ts-check` and uses JSDoc type comments, checked by the editor |
| Shared types | `src/types.mjs` holds `@typedef`s only; other files import them with `@typedef {import('./types.mjs').Course} Course` |
| UI | Plain DOM rendering through a small `h()` element helper; text only through `textContent` |
| State | Plain objects plus a small subscribe/notify store (`src/ui/store.mjs`) |
| Routing | Hash router (`src/ui/router.mjs`) |
| Storage | Storage adapter with an IndexedDB backend (`src/data/idb.mjs`) and an in-memory backend for tests (`src/data/memory.mjs`) |
| Dates | `src/core/dates.mjs` (Section 5) |
| Validation | Hand-written backup validator (`src/core/validate.mjs`) |
| IDs | `crypto.randomUUID()` where a random ID is needed (browser and Node) |
| Service worker | Hand-written `sw.js` with an explicit precache list |
| Styling | Plain CSS with custom properties; system font stack |
| Tests | `test/<module>.test.mjs` using `assert()` from `test/_assert.mjs`, run by `node test/run.mjs` |
| Node | 20 LTS or newer, for tests only; nothing runs on a server |

### Replaced from revision 1

| Revision 1 | Revision 2 |
| --- | --- |
| TypeScript | JSDoc types with `// @ts-check` |
| Preact, @preact/signals, wouter-preact | DOM helper, small store, hash router |
| Dexie.js, fake-indexeddb | Own storage adapter with IndexedDB and in-memory backends |
| date-fns | `src/core/dates.mjs` |
| zod | `src/core/validate.mjs` |
| @fontsource fonts | System font stack (real fonts are a later swap) |
| Vite, vite-plugin-pwa (Workbox) | No build; hand-written `sw.js` |
| Vitest, fast-check, Testing Library | Node test files with a seeded random generator for property tests |
| Playwright, axe, Lighthouse CI | Manual checklist (Section 13) |

### Requirements

**FR-1 No packages, no build step.** All app code is plain ES modules under `src/`, plus `sw.js` at the root, served as-is.

- T-1: Every `import` specifier in `src/**/*.mjs` and `sw.js` starts with `./` or `../`. None is a bare package name or a URL.
- T-2: If a `package.json` exists, its `dependencies` and `devDependencies` are absent or empty.

**FR-2 Type-checked source.** Every source file starts with `// @ts-check`, and shared types are JSDoc `@typedef`s in `src/types.mjs`.

- T-3: The first line of every `.mjs` file under `src/` is `// @ts-check`.
- T-4: `src/types.mjs` defines `@typedef`s named Course, Topic, Slot, IfThenPlan, WorkItem, Session, StudoraEvent, PlanInput and PlanResult.

**FR-3 Safe text rendering.** Student-entered text reaches the page only through `textContent` or text nodes.

- T-5: No file under `src/` contains `innerHTML`, `outerHTML`, `insertAdjacentHTML` or `document.write`.

## 4. Application architecture

The code lives in five folders under `src/`, and imports only point downward: UI calls services, services call core, data and platform, and core depends on nothing but itself.

&#91;embedded content: Studora architecture · 4 layers on the device, static host outside\]

The host delivers files once and for updates; after that, data moves only from the UI down to IndexedDB and out through files the student chooses to save.

| Folder | Responsibility | Rules |
| --- | --- | --- |
| `src/ui` | Screens, components, hash router, small store | Builds DOM with `h()`; text only via `textContent`; writes only through services |
| `src/services` | Use cases: consent, commit plan, start/pause/finish/skip session, recovery, export, backup, event logging | One storage transaction per use case; logs the pilot event for it |
| `src/core` | Plan engine, repair, risk, rollover, dates, timer maths, .ics, backup format and validation, stats, user-facing copy | Pure functions: no DOM, no storage, no clock reads; `today` and `now` are passed in |
| `src/data` | Storage adapter interface, IndexedDB and in-memory backends, schema, migrations, repositories | The only code that touches IndexedDB |
| `src/platform` | Clock, file download, Web Share, storage persistence, wake lock, service-worker registration | Thin wrappers over browser APIs; tests pass fakes |

**FR-4 Layering.** Imports follow the table above.

- T-6: No file in `src/core` imports from `src/ui`, `src/services`, `src/data` or `src/platform`, and no file in `src/data` imports from `src/ui` or `src/services`.

### Folder structure

```
studora/
  index.html            CSP meta tag, manifest link, loads ./src/main.mjs
  manifest.webmanifest
  sw.js                 hand-written service worker with precache list
  icons/                icon-192.png, icon-512.png, maskable-512.png,
                        apple-touch-180.png
  src/
    main.mjs            boot
    version.mjs         APP_VERSION
    types.mjs           JSDoc typedefs only
    core/               dates, config, plan, repair, risk, rollover,
                        timer, ics, backup, validate, stats, copy (.mjs)
    data/               adapter, idb, memory, schema, migrations, repos
    services/           consentService, planService, sessionService,
                        recoveryService, exportService, backupService,
                        eventLog (.mjs)
    platform/           clock, files, share, storage, wakelock, swRegister
    ui/                 h, store, router, theme, components/
      screens/          consentScreen, setupScreens, planScreens,
                        todayScreen, sessionScreens, recoveryScreen,
                        dataScreen (.mjs)
    styles/             tokens.css, base.css, layout.css
  test/
    _assert.mjs         harness-provided assert()
    run.mjs             harness-provided runner
    _rand.mjs           seeded random generator for property tests
    fixtures/           JSON inputs with expected outputs
    <module>.test.mjs   one per module
```

### Boot sequence

1. Open the IndexedDB backend and run pending migrations.
2. If consent is not confirmed, route to the consent screen (Section 8).
3. If onboarding is not done, route to Welcome.
4. Run the day-rollover check (Section 7). If recovery moved anything, route to Recovery; otherwise Today.
5. Re-run step 4 on `visibilitychange` and at local midnight while the app is open.

## 5. Data model and storage

One IndexedDB database, `studora`, holds eight object stores behind a storage adapter we write ourselves. Dates are local `YYYY-MM-DD` strings and times of day are minutes after midnight, which avoids time-zone drift.

### Storage adapter

Both backends implement one interface, so services and tests never know which one they use.

```js
// src/data/adapter.mjs
/**
 * @typedef {'meta'|'courses'|'topics'|'slots'|'ifThenPlans'|'workItems'|'sessions'|'events'} StoreName
 * @typedef {Object} StorageAdapter
 * @property {(store: StoreName, key: string|number) => Promise<any>} get
 * @property {(store: StoreName, index?: string, value?: any) => Promise<any[]>} getAll
 * @property {(store: StoreName, record: any) => Promise<void>} put
 * @property {(store: StoreName, records: any[]) => Promise<void>} bulkPut
 * @property {(store: StoreName, key: string|number) => Promise<void>} delete
 * @property {(store: StoreName) => Promise<void>} clear
 * @property {(stores: StoreName[], mode: 'readonly'|'readwrite', fn: (tx: StorageAdapter) => Promise<any>) => Promise<any>} transaction
 * @property {() => Promise<boolean>} persist   memory backend returns true
 */
```

- `idb.mjs` wraps `indexedDB.open`, creates stores and indexes from `schema.mjs`, and turns IndexedDB requests into promises.
- `memory.mjs` keeps each store as a `Map`. Inside `transaction` it works on copies and commits them only if the callback resolves, matching IndexedDB's all-or-nothing behaviour.
- An IndexedDB transaction closes if the code awaits anything other than an IndexedDB request, so transaction callbacks only await adapter calls.

### Stores

| Store | Key | Indexes | Purpose |
| --- | --- | --- | --- |
| `meta` | `key` | — | Settings and app state |
| `courses` | `id` | `examDate` | One row per final |
| `topics` | `id` | `courseId` | Topics within a course |
| `slots` | `id` | `weekday` | Weekly availability template |
| `ifThenPlans` | `id` | `active` | WOOP goal and if-then plans |
| `workItems` | `id` | `courseId`, `topicId`, `sessionId`, `status` | Individual study tasks |
| `sessions` | `id` | `date`, `status` | Time-boxed sessions holding work items |
| `events` | `seq` (auto-increment) | `type`, `at` | Append-only pilot event log |

### Record types (`src/types.mjs`)

```js
// @ts-check
/** @typedef {string} ISODate  local calendar date 'YYYY-MM-DD' */
/** @typedef {number} Minutes  minutes after local midnight */
/** @typedef {1|2|3|4|5} Confidence */
/**
 * @typedef {Object} Course
 * @property {string} id
 * @property {string} name
 * @property {'orange'|'blue'|'teal'|'grey'} color
 * @property {ISODate} examDate
 * @property {Confidence} confidence      at setup
 * @property {number} targetPercent       default 90
 * @property {number} createdAt
 * @property {number} updatedAt
 */
/**
 * @typedef {Object} Topic
 * @property {string} id
 * @property {string} courseId
 * @property {string} name
 * @property {number} order
 * @property {Confidence} [confidence]    latest self-rating; starts as the course's
 */
/**
 * @typedef {Object} Slot                 weekly template
 * @property {string} id
 * @property {0|1|2|3|4|5|6} weekday      0 = Sunday
 * @property {Minutes} start
 * @property {Minutes} end
 */
/**
 * @typedef {Object} IfThenPlan
 * @property {string} id
 * @property {string} wish
 * @property {string} obstacle            obstacle key
 * @property {string} ifText
 * @property {string} thenText
 * @property {boolean} active
 * @property {number} createdAt
 */
/**
 * @typedef {'learn'|'review1'|'review2'|'review3'|'final'} ItemKind
 * @typedef {Object} WorkItem
 * @property {string} id                  '<topicId>:<kind>' or '<courseId>:final'
 * @property {string} courseId
 * @property {string|null} topicId        null for 'final'
 * @property {ItemKind} kind
 * @property {number} minutes
 * @property {ISODate} earliest
 * @property {ISODate} deadline
 * @property {string|null} sessionId      null = unplaced
 * @property {'planned'|'done'|'dropped'} status
 */
/**
 * @typedef {Object} Session
 * @property {string} id                  '<date>:<slotId>:<n>'
 * @property {ISODate} date
 * @property {string} slotId
 * @property {Minutes} start
 * @property {number} minutes             default 25
 * @property {string} courseId            sessions are single-course
 * @property {'scheduled'|'in_progress'|'done'|'missed'|'skipped'} status
 * @property {ISODate} originalDate
 * @property {number} movedCount
 * @property {number} [startedAt]
 * @property {number} [pausedAt]          set while paused
 * @property {number} [pausedMs]          total paused time
 * @property {number} [completedAt]
 * @property {number} [actualMinutes]
 * @property {number} [selfScore]         0-100
 * @property {Confidence} [confidenceAfter]
 * @property {'already_know'|'other_way'} [skipReason]
 */
/**
 * @typedef {Object} StudoraEvent
 * @property {number} [seq]
 * @property {string} type
 * @property {number} at
 * @property {Object<string, number|boolean|string>} [data]  IDs and enum keys only
 */
```

`PlanInput` and `PlanResult` are defined in Section 6 and also live in `src/types.mjs`.

### Meta keys

| Key | Type | Default |
| --- | --- | --- |
| `schemaVersion` | number | 1 |
| `installId` | string (UUID) | created on first boot |
| `installedAt` | number | first boot time |
| `consentConfirmedAt` | number \| null | null |
| `participantCode` | string \| null | null |
| `onboardingDone` | boolean | false |
| `sessionMinutes` | number | 25 |
| `maxSessionsPerDay` | 1 \| 2 \| 3 | 2 |
| `theme` | 'light' \| 'dark' \| 'system' | 'system' |
| `planCommittedAt` | number \| null | null |
| `planChangedSinceExport` | boolean | false |
| `icsExportCount` | number | 0 |
| `lastRolloverDate` | ISODate | first boot date |
| `lastBackupAt` | number \| null | null |
| `persistGranted` | boolean | false |
| `iosCardDismissed` | boolean | false |

### Migrations

- `schema.mjs` holds `SCHEMA_VERSION` and the store list. `migrations.mjs` holds an ordered list of `{ version, up(tx) }` steps.
- On open, the runner applies every step above the stored version, in order, in one transaction, then saves the new version.
- A stored or backup version newer than the app's is refused with error `schema_too_new`; the app shows "Please update Studora" and writes nothing.

### Date handling (`src/core/dates.mjs`)

All calendar maths works on ISO date strings. Internally each date becomes a UTC timestamp at noon, so adding days can never slip across a daylight-saving change. Only `todayLocal` and `toUtcStamp` use the local time zone.

| Function | Returns |
| --- | --- |
| `addDays(date, n)` | ISO date *n* days later (or earlier) |
| `diffDays(a, b)` | Whole days from *a* to *b* |
| `weekday(date)` | 0 (Sunday) to 6 |
| `todayLocal(now)` | Local ISO date for a `Date` |
| `minutesOfDay(now)` | Local minutes after midnight |
| `toUtcStamp(date, minutes)` | `YYYYMMDDTHHMMSSZ` for the local date and time, for .ics |

### Storage safety

- Browsers keep site data as best-effort unless persistence is granted, so the app requests it after onboarding (Section 9). Installed home-screen apps also avoid Safari's 7-day deletion of storage for sites not used in Safari.
- The Data screen reminds the student to save a backup (Section 10). Expected size is under 1 MB for a full season.

### Requirements

**FR-5 Storage adapter.** Two backends share one interface; transactions are all-or-nothing.

- T-7: Memory backend: `put` then `get` returns an equal record; `getAll` by index returns only matching records; `delete` removes the record.
- T-8: Memory backend: when a `transaction` callback throws, none of its writes are visible afterwards and earlier data is unchanged.

**FR-6 Schema and migrations.**

- T-9: Opening an empty memory database creates all eight stores and sets `meta.schemaVersion` to `SCHEMA_VERSION`.
- T-10: The migration runner applies only steps above the stored version, in ascending order, and refuses a stored version newer than the app's with `schema_too_new`.

**FR-7 Date maths.** Calendar maths is correct across month, year, leap-day and daylight-saving boundaries. Tests that use local time set `process.env.TZ = 'America/New_York'` at the top of the test file, before any `Date` is created.

- T-11: Month and year rollover: `addDays('2026-12-31', 1)` is `'2027-01-01'`; `addDays('2027-03-01', -1)` is `'2027-02-28'`; `diffDays('2026-12-25', '2027-01-08')` is 14.
- T-12: Leap days: `addDays('2028-02-28', 1)` is `'2028-02-29'`; `addDays('2028-02-29', 1)` is `'2028-03-01'`; `addDays('2027-02-28', 1)` is `'2027-03-01'`; `weekday('2028-02-29')` is 2 (Tuesday).
- T-13: Daylight saving, both directions: `diffDays('2027-03-13', '2027-03-15')` is 2 (spring forward on Mar 14) and `diffDays('2027-11-06', '2027-11-08')` is 2 (fall back on Nov 7); `addDays` across each change returns the next calendar date, never the same day or a skipped one.
- T-14: Midnight boundary: `todayLocal` returns `'2027-01-04'` for 23:59:59.999 local on Jan 4 and `'2027-01-05'` for 00:00:00.000 local on Jan 5; `minutesOfDay` returns 1439 and 0 for those times.
- T-15: UTC conversion across daylight saving: `toUtcStamp('2027-03-13', 540)` is `'20270313T140000Z'`; `toUtcStamp('2027-03-14', 540)` is `'20270314T130000Z'`; `toUtcStamp('2027-11-06', 540)` is `'20271106T130000Z'`; `toUtcStamp('2027-11-07', 540)` is `'20271107T140000Z'`.
- T-16: Times that don't exist or happen twice: `toUtcStamp('2027-03-14', 150)` (2:30 a.m., skipped) and `toUtcStamp('2027-11-07', 90)` (1:30 a.m., repeated) each return a valid stamp, the same on every run, and never throw.

## 6. Plan engine

`buildPlan()` in `src/core/plan.mjs` turns courses, topics and availability into dated, single-course study sessions. It works backward from each exam, puts each topic's reviews on strictly later days, and holds back catch-up days for recovery.

### Interface

```js
/**
 * @typedef {Object} PlanInput
 * @property {ISODate} today
 * @property {Minutes} nowMinutes           injected clock
 * @property {Course[]} courses
 * @property {Topic[]} topics
 * @property {Slot[]} slots
 * @property {{sessionMinutes: number, maxSessionsPerDay: number}} settings
 * @property {{sessions: Session[], items: WorkItem[]}} locked   done and skipped work, never moved
 * @property {boolean} [lighter]            Make it lighter mode
 * @property {Partial<EngineConfig>} [config]
 *
 * @typedef {Object} PlanResult
 * @property {Session[]} sessions
 * @property {WorkItem[]} items
 * @property {WorkItem[]} dropped
 * @property {Object<string, 'on_track'|'at_risk'>} risk   by course id
 * @property {ISODate[]} bufferDates
 * @property {{avgMinutesPerDay: number, totalSessions: number}} stats
 */

/** @param {PlanInput} input @returns {PlanResult} */
export function buildPlan(input) { /* ... */ }
```

### Default configuration (`src/core/config.mjs`)

| Setting | Default | Notes |
| --- | --- | --- |
| Learn item | 20 min | Pilot starts here and tunes down from real session data |
| Review 1 / 2 / 3 | 15 / 10 / 5 min | Quiz-yourself reviews |
| Final mixed review | 20 min per course | Placed in the 3 days before the exam |
| Review offsets | +1, +3, +7 days after learn | Squeezed when the exam is close (step 7) |
| Skip learn when confidence is | 4 or 5 | Topic starts at review 1 |
| Last day for new learning | Exam − 2 days |  |
| Catch-up days | 1 per 6-day block | Never the day before an exam |
| Session length | 25 min | `meta.sessionMinutes` |
| Sessions per day | 2 (1–3) | `meta.maxSessionsPerDay` |

### Algorithm

1. **Window.** Day 0 is `today`. Each course's window ends the day before its exam.
2. **Capacity.** Expand the weekly slot template into dated slots. A slot holds floor(usable ÷ session length) sessions, where usable is the slot's length. On day 0, only the part after `nowMinutes` counts: usable = end − max(start, `nowMinutes`). Each day holds at most `maxSessionsPerDay` sessions. A course gets no sessions on or after its exam date.
3. **Catch-up days.** Split the window (day 0 to the day before the last exam) into 6-day blocks starting at day 0. In each block, the catch-up day is the last day that has capacity and is not the day before any exam. A block with no such day has none. A fresh build leaves catch-up days empty.
4. **Work items.** Per topic: learn (unless the topic's confidence is 4 or 5), then review 1, 2 and 3. Per course: one final mixed review. Deadlines: learn = exam − 2; reviews and final = exam − 1. Item IDs are `<topicId>:<kind>`, or `<courseId>:final`.
5. **Order topics.** Exam date (soonest first), then confidence (lowest first), then topic order.
6. **Place learn items.** In that order, put each into the earliest session of its course with room, from day 0 to its deadline. If none has room, open a new session in the earliest free slot. Session IDs are `<date>:<slotId>:<n>`, so they are deterministic.
7. **Review targets.** Let *d* be the day the learn item was placed (or the day before day 0 when learn is skipped). Target offsets are +1, +3 and +7 days. If *d* + 7 is after the deadline, multiply each offset by (deadline − *d*) ÷ 7 and round to the nearest whole day.
8. **Strict spacing rule.** A review's earliest day is the later of its target and one day after the day the previous item of the same topic was placed. Two items of one topic never share a day, and each review is strictly after the one before. If a review's earliest day is after its deadline, it is dropped: review 3 first, then review 2. Review 1 is never dropped; if it can't be placed, it stays unplaced and the course is at risk.
9. **Place reviews and finals.** Sort by earliest day, then deadline, then topic order. Put each into the first session of its course with room between its earliest day and deadline, else a new session in the earliest free slot in that range. A final's earliest day is exam − 3. Placing a review updates the next review's earliest day (step 8).
10. **Interleave (soft rule).** When two days are otherwise equal, prefer the day where that course has no session yet.
11. **Trim if overloaded.** If items stay unplaced, drop them in this order until the rest fit, re-running steps 6–10 each time: review 3 of confidence-4+ topics, review 3 of the others, review 2 of confidence-4+ topics. Learn, review 1 and final items are never dropped.
12. **Risk status.** A course is `at_risk` if any of its learn, review 1, review 2 or final items is unplaced or dropped; otherwise it is `on_track`.
13. **Name sessions.** From the first item: "Learn: *topic*", "Quiz yourself: *topic*" or "Mixed review: *course*". Other items are listed underneath.

**Make it lighter** runs the same build with `lighter: true`, which removes review 3 of confidence-4+ topics before step 6. The preview shows the new minutes per day before the student commits.

### Requirements

**FR-8 Deterministic engine.** Same input, same output; no clock reads or randomness.

- T-18: Calling `buildPlan` twice with the same input gives deep-equal results, and `plan.mjs` and `risk.mjs` contain no `Date.now`, `new Date(`, `Math.random` or `crypto.randomUUID`.

**FR-9 Window and capacity.**

- T-19: With one slot from 17:00 to 18:30 today, 25-minute sessions and a cap of 3: `nowMinutes` 960 (4:00 p.m.) gives room for 3 sessions today, 1060 (5:40 p.m.) gives 2, and 1090 (6:10 p.m.) gives 0.
- T-20: Across 500 seeded random inputs, no day has more than `maxSessionsPerDay` sessions, no session holds more than `sessionMinutes` of items, and no course has a session on or after its exam date.

**FR-10 Catch-up days.**

- T-21: Across 500 seeded random inputs, each 6-day block has at most one catch-up day, and it is the last day in the block that has capacity and is not the day before any exam.
- T-22: After a fresh build, no session is dated on a catch-up day.

**FR-11 Work items.**

- T-23: A course with two confidence-2 topics and one confidence-4 topic produces 2 learn items (20 min), 9 reviews (15, 10 and 5 min) and 1 final (20 min), with learn deadlines at exam − 2 and all others at exam − 1.

**FR-12 Learn placement.**

- T-24: For fixture `two-courses`, learn items are placed in order of exam date, confidence and topic order, matching the expected dates in the fixture.

**FR-13 Strict review spacing.** Squeezing reviews never puts two items of one topic on the same day, and each review is strictly after the one before.

- T-17: No two reviews on one day: across 500 seeded random plans whose windows include a daylight-saving change, a month end and a leap day, no two items of the same topic are dated on the same calendar date.
- T-25: Across 500 seeded random inputs that include exams only a few days away, each topic's placed items have strictly increasing dates: learn < review 1 < review 2 < review 3 < exam date.
- T-26: Learn on exam − 4 gives reviews on exam − 3, exam − 2 and exam − 1. Learn on exam − 2 gives review 1 on exam − 1; reviews 2 and 3 are dropped and the course is `at_risk`.

**FR-14 Review and final placement.**

- T-27: In fixture `ample-capacity` (two courses, plenty of slots), no day holds two sessions of the same course, and each final falls in the 3 days before its exam.

**FR-15 Trimming.**

- T-28: In fixture `overloaded`, `dropped` holds only review 3 and review 2 items, removed in the order in step 11, and no learn, review 1 or final item is dropped.

**FR-16 Risk status.**

- T-29: In fixture `overloaded`, the course with a dropped review 2 is `at_risk` and the other is `on_track`; in fixture `ample-capacity`, every course is `on_track`.

**FR-17 Session names.**

- T-30: Sessions led by a learn, review or final item are titled "Learn: …", "Quiz yourself: …" and "Mixed review: …" with the topic or course name.

**FR-18 Make it lighter.**

- T-31: With `lighter: true`, no review 3 of a confidence-4+ topic is scheduled, and total planned minutes are less than or equal to the normal build's.

**FR-19 Locked work.**

- T-32: Done and skipped sessions and items passed in `locked` come back unchanged: same IDs, dates and fields.

**FR-20 Engine speed.**

- T-33: `buildPlan` for 8 courses, 80 topics and a 30-day window finishes in under 100 ms in Node (median of 5 runs). The on-phone check is M-13.

## 7. Missed-session recovery and skips

Recovery moves missed work with as little change to the plan as possible: catch-up days and free room first, a full rebuild only when they run out. Skipped sessions never count as missed and never trigger recovery.

### Trigger

`checkRollover()` in `src/core/rollover.mjs` runs on boot, on `visibilitychange` and at local midnight. Every session dated before today with status `scheduled` or `in_progress` becomes `missed`, and a `session_missed` event is logged for each. It records `meta.lastRolloverDate`, so a second run on the same day changes nothing. "Can't today" on a session marks it missed at once and runs repair.

### Skip without a miss

Today and the session screen offer Skip with two reasons: "Already know this" or "Did it another way". A skipped session gets status `skipped` and a `skipReason`, its items count as done, and recovery does not run. "Already know this" also sets the topic's confidence to 5. Skips log `session_skipped` and are left out of the Sessions done stat; the skip count is reported separately so the pilot can spot overuse.

### `repairPlan()` steps

1. Return the missed sessions' items to unplaced.
2. Recompute the earliest days of those topics' unplaced reviews with the strict spacing rule (Section 6, step 8).
3. Place each item, deadline first, into (a) the earliest catch-up day before its deadline, then (b) free room in an existing session of the same course, then (c) a new session in any free slot.
4. If anything still can't be placed, run `buildPlan()` with all done and skipped work locked. This may trim reviews.
5. Recompute risk status for each course.
6. Return a diff: each moved item's old and new date, and each course whose status changed.

### What the student sees

| Situation | Recovery screen shows |
| --- | --- |
| All moved, still on track | "Yesterday didn't happen. That's normal." + the moves + "Still on track" |
| Moved, but a course is now at risk | The moves + an honest heads-up naming the course + 2 options: add a study slot, or raise the daily cap |
| Long absence | A gentle welcome back + a fresh plan from today |

A **long absence** is more than 3 consecutive calendar days on which each day has at least one missed session and no completed or skipped session.

The screen also asks an optional "What got in the way?" with five answers (`tired`, `practice_late`, `phone`, `forgot`, `no_start`). Each maps to a suggested if-then plan the student can accept or edit. All recovery wording lives in `src/core/copy.mjs`, with no streaks, red alerts or guilt language.

### Requirements

**FR-21 Day rollover.**

- T-34: For a fixture with past sessions in every status, `checkRollover` marks exactly the past `scheduled` and `in_progress` sessions `missed`, returns one `session_missed` event per change, and a second call on the same day returns no changes.

**FR-22 Can't today.**

- T-35: Marking a session "Can't today" sets it to `missed`, logs `session_missed` with reason `manual`, and runs repair (memory backend).

**FR-23 Repair with minimal change.**

- T-36: In fixture `one-miss`, the missed items land on the earliest catch-up day before their deadline, every session not involved keeps its ID and date, and the diff lists each moved item with its old and new date.
- T-37: When a missed item is a learn, that topic's remaining reviews still follow the strict spacing rule after repair.
- T-38: In fixture `no-room`, repair falls back to a rebuild, done and skipped work is unchanged, and risk is recomputed.
- T-76: `repair.mjs` contains no `Date.now`, `new Date(`, `Math.random` or `crypto.randomUUID`.

**FR-24 Recovery screen state.**

- T-39: `classifyRecovery()` returns `moved_on_track`, `moved_at_risk` or `welcome_back`; 4 consecutive days that each have a miss and no completion or skip give `welcome_back`, and 3 such days do not.

**FR-25 Skip.**

- T-40: Skipping marks the session `skipped` with its reason, sets its items to `done`, logs `session_skipped`, does not run repair, and "Already know this" sets the topic's confidence to 5.

**FR-26 Obstacle suggestions.**

- T-41: Each of the five obstacle keys maps to a non-empty suggested if-text and then-text.

**FR-27 Guilt-free wording.**

- T-42: No string in `src/core/copy.mjs` contains "streak", "failed", "lazy", "behind", "you missed" or "!!" (case-insensitive).

## 8. Screens, routing and layout

The app has 12 hash routes: the 11 from the approved mockups plus the consent screen. Hash routing (`#/today`) needs no server rewrite rules and works under the GitHub Pages sub-path.

### Routes

| Route | Screen | Notes |
| --- | --- | --- |
| `#/consent` | Consent confirmation | Shown first; every other route redirects here until confirmed |
| `#/welcome` | Welcome | Shown until onboarding is complete |
| `#/setup/finals` | Add your finals | Step 1 of 4 |
| `#/setup/availability` | When you're free | Step 2 |
| `#/setup/if-then` | Your if-then plan | Step 3 |
| `#/setup/plan` | Your plan | Step 4; Commit, Make it lighter |
| `#/today` | Today | Home after onboarding; Start, Skip, Can't today |
| `#/session/:id` | Study session | Timer with Pause and Resume, 3 retrieval steps, Skip |
| `#/session/:id/done` | Session done | Self-score slider, confidence 1–5 |
| `#/recovery` | Missed day recovery | Shown when recovery moved anything |
| `#/plan` | Full plan | Week-by-week list; edit courses, topics, slots |
| `#/data` | Calendar, backup, theme, pilot stats |  |

### Consent confirmation

Before onboarding, the student ticks "My parent or guardian and I signed the Studora consent form" and enters the participant code from the research team (for example P07). The app stores `meta.consentConfirmedAt` and `meta.participantCode`.

This is the student's own confirmation, **not proof**: with no server, the app cannot check a signature. The real control is the consent process: the app link goes only to families who have returned a signed form (Section 12).

### Setup and editing

- Setup screens save each step as the student goes, so closing the app mid-setup loses nothing.
- Continue rules: at least 1 course with at least 1 topic and an exam date after today; at least 3 slots per week; non-empty if and then text.
- After commit, any edit to courses, topics or slots on the Plan screen rebuilds the plan with done and skipped work locked, then sets `meta.planChangedSinceExport`, so the Data screen asks the student to add the plan to the calendar again.

### Session timer with Pause

- The session stores `startedAt`, `pausedAt` (while paused) and `pausedMs` (total paused time). Time left = session length − (now − `startedAt` − `pausedMs` − the current pause, if any). It is computed from the clock on every tick, so it survives backgrounding and reloads.
- Pause and Resume buttons, as in the mockup. A paused session stays `in_progress`; if it is still unfinished after midnight, rollover marks it missed like any other.
- The Screen Wake Lock is held while the timer runs, not while paused, where supported. At zero: a short vibration where supported and an on-screen prompt; no sound by default.

### Responsive layout (mobile-first CSS)

| Width | Layout | Navigation |
| --- | --- | --- |
| < 600 px (phone, default styles) | Single column, full width, 20 px side padding | Bottom tab bar: Today, Plan, Data |
| 600–1023 px | Single column, max 560 px, centred | Bottom tab bar |
| ≥ 1024 px | Side rail + main area; Today shows today's sessions and the week side by side | Left side rail |

- Grid and flex with `min()` and `clamp()`; no fixed page widths.
- Touch targets at least 44 × 44 px; keyboard and mouse supported on desktop.
- Safe-area insets (`env(safe-area-inset-*)`) respected when installed.
- `prefers-reduced-motion` turns off the timer ring animation.

### Design tokens and themes (`src/styles/tokens.css`)

Light and dark themes ship in v1. The theme follows the phone's setting by default; a Light / Dark / System choice on the Data screen overrides it and is saved as `meta.theme`. The active theme is set with `data-theme` on `<html>`; components never hard-code colours.

| Token | Light | Dark |
| --- | --- | --- |
| `--bg` | #F6F5F1 | #121318 |
| `--surface` | #FFFFFF | #1C1E25 |
| `--ink` / `--ink-muted` | #16181D / #4F5462 | #ECEDF1 / #A8ADBA |
| `--accent` | #2F4BD8 | #8EA2FF (button text #121318) |
| `--success` | #0F7B6C | #4FC3AE |
| `--course-orange-bg` / `-fg` | #FCEBD7 / #6B3A06 | #3A2A1A / #F5C28F |
| `--course-blue-bg` / `-fg` | #E8ECFC / #1E2A6B | #1F2645 / #B9C3F5 |
| `--course-teal-bg` / `-fg` | #E2F2EE / #0B4F45 | #16332E / #8ED9C8 |
| `--course-grey-bg` / `-fg` | #F0EEE8 / #3E414B | #2A2C33 / #D4D6DC |
| `--font-body`, `--font-heading` | system-ui, -apple-system, "Segoe UI", Roboto, sans-serif | same |
| `--radius-s` / `-m` / `-l` | 8 / 12 / 16 px | same |

v1 uses the system font stack. Inter and Space Grotesk are a later swap: add the woff2 files to the repo and change the two font tokens.

### Requirements

**FR-28 Consent gate.** No other screen is reachable until the student confirms the signed form and enters a participant code.

- T-43: `resolveRoute(hash, meta)` returns `consent` for every route while `consentConfirmedAt` is null, and the requested screen once it is set.
- T-44: The participant-code check accepts `P01` and `P123` and rejects an empty string, `p01`, `P1` and `Alex`.

**FR-29 Routing.**

- T-45: With consent confirmed, every route in the table maps to its screen; before onboarding, any route other than Welcome and setup goes to Welcome; after onboarding, setup routes go to Today; unknown hashes go to Today.

**FR-30 Setup validation and autosave.**

- T-46: Step validators enforce the continue rules above, including rejecting an exam date of today or earlier.
- T-47: Saving each setup step through the services writes its records to the memory backend, so a reload mid-setup keeps them.

**FR-31 Session timer with Pause.**

- T-48: For a 25-minute session started at time t, paused at t + 5 min and resumed at t + 8 min, time left at t + 10 min is 18 minutes; recomputing from the stored fields alone (as after a reload) gives the same value; while paused, time left does not change.

**FR-32 Session done.**

- T-49: Finishing a session stores `selfScore` (0–100), `confidenceAfter` (1–5) and `actualMinutes`, marks its items done, updates the topic's confidence, and logs `session_completed`.

**FR-33 Editing after commit.**

- T-50: Editing a course, topic or slot after commit rebuilds the plan with done and skipped work unchanged and sets `planChangedSinceExport` to true.

**FR-34 Themes.**

- T-51: `resolveTheme(setting, prefersDark)` returns `dark` for setting `dark`, and for `system` when `prefersDark` is true; otherwise `light`.
- T-52: `tokens.css` defines every token in the table above under both `[data-theme="light"]` and `[data-theme="dark"]`.

**FR-35 System fonts.**

- T-53: No CSS file contains `@font-face`, and no file under `src/` or `index.html` references a `.woff`, `.woff2`, `.ttf` or `.otf` file.

## 9. PWA packaging

The final package is the repository itself: `index.html`, `manifest.webmanifest`, a hand-written `sw.js`, icons and `src/`. After the first visit, the app loads and runs with no network.

### Web app manifest

| Field | Value |
| --- | --- |
| `name` / `short_name` | Studora |
| `start_url` | `./#/today` (relative, so it works under `/studora/` and at a domain root) |
| `scope` | `./` |
| `display` | `standalone` |
| `orientation` | `any` |
| `background_color` / `theme_color` | #F6F5F1 / #2F4BD8 |
| `icons` | `icons/icon-192.png`, `icons/icon-512.png`, `icons/maskable-512.png` (purpose `maskable`) |
| `description` | Your finals study plan, built for you and fixed when you miss a day. |

`index.html` also links `icons/apple-touch-180.png` and has two `<meta name="theme-color">` tags, one per `prefers-color-scheme`, so the installed app's title bar matches the theme.

### Service worker (`sw.js`)

- A classic (non-module) script at the repo root, registered as `./sw.js` with `updateViaCache: 'none'`.
- `const VERSION = '<x.y.z>'` must equal `APP_VERSION` in `src/version.mjs`; the cache is named `studora-<VERSION>`.
- The precache list is a JSON array between the comments `/* precache:start */` and `/* precache:end */`, one relative path per entry, so a Node test can read it.
- `install` caches every listed file. `activate` deletes every other `studora-` cache, then claims clients.
- `fetch`: same-origin GET requests are served cache-first with a network fallback; navigation requests fall back to the cached `index.html`. Nothing else is cached at runtime.
- The service worker never touches IndexedDB, so app updates can't change student data. Schema changes run only through migrations on the next boot.
- Updates: when a new worker is waiting, a small "Update available" banner appears. Tapping it posts `SKIP_WAITING`, and the page reloads on `controllerchange`. The banner never appears while a session is in progress.

### Install and persistence

- Chrome, Edge and Android: keep the `beforeinstallprompt` event and show an "Install Studora" button on Today after the plan is committed.
- iPhone and iPad (Safari): show a one-time card with Add to Home Screen steps after commit; dismissing it sets `meta.iosCardDismissed`.
- After onboarding, request persistent storage (`navigator.storage.persist()`) and save the result to `meta.persistGranted`. If it was refused, ask again on boot once the app is running installed.

### Requirements

**FR-36 Manifest.**

- T-54: `manifest.webmanifest` parses as JSON with the values in the table, `start_url` and `scope` are relative (no leading `/`), and every listed icon file exists.

**FR-37 Precaching service worker.**

- T-55: The JSON array between the precache markers in `sw.js` lists exactly `./`, `index.html`, `manifest.webmanifest`, every file under `src/` and every file under `icons/`. No file is missing, and nothing listed is absent from disk.
- T-56: `sw.js` contains no reference to `indexedDB`, and its `VERSION` equals `APP_VERSION` in `src/version.mjs`.

**FR-38 Update banner.**

- T-57: `shouldShowUpdateBanner(hasWaitingWorker, sessions)` is true only when a worker is waiting and no session is `in_progress`.

**FR-39 Install prompts.**

- T-58: `decideInstallUi()` returns `none` before commit or when already installed, `button` when an install prompt is available, `ios_card` on iOS Safari until dismissed, and `none` otherwise.

**FR-40 Persistent storage.**

- T-59: Completing onboarding calls the platform `persist()` exactly once and saves the result to `meta.persistGranted`; later boots call it again only while that is false and the app runs installed.

## 10. Calendar export and backup

The .ics export gives the student reminders without a server, and the JSON backup is the only way to keep data across devices or a wiped browser.

### Calendar export (`src/core/ics.mjs`, RFC 5545)

- Header: `BEGIN:VCALENDAR`, `VERSION:2.0`, `PRODID:-//Studora//Studora <APP_VERSION>//EN`, `CALSCALE:GREGORIAN`, `METHOD:PUBLISH`.
- One `VEVENT` per session dated today or later with status `scheduled`. Done, missed, skipped and in-progress sessions are left out.
- `UID` = `<installId>-<session id>`. `meta.installId` is a UUID created on first boot. No domain is needed; the standard only requires a globally unique ID.
- `SEQUENCE` = `meta.icsExportCount`, which goes up by one on every export, so calendars that support updates replace changed events.
- `DTSTAMP` = export time in UTC; `DTSTART` / `DTEND` come from `toUtcStamp` (Section 5).
- `SUMMARY` = the session title; `DESCRIPTION` = its items plus the if-then plan text.
- One `VALARM` per event: `ACTION:DISPLAY`, `TRIGGER:-PT10M`, and a `DESCRIPTION`.
- Every line ends with CRLF. Lines longer than 75 octets (UTF-8 bytes) are folded with CRLF plus a space. Text escapes backslash, semicolon, comma and newline.
- Delivery: `navigator.share({ files })` when `navigator.canShare({ files })` is true, otherwise a Blob download.
- After export, `planChangedSinceExport` is cleared. Any rebuild or repair that moves a session sets it again, and the Data screen then says "Your plan changed. Add it to your calendar again."

### Backup and restore

```json
{
  "app": "studora",
  "schemaVersion": 1,
  "appVersion": "1.0.0",
  "exportedAt": "2027-01-25T22:15:00Z",
  "data": {
    "meta": [], "courses": [], "topics": [], "slots": [],
    "ifThenPlans": [], "workItems": [], "sessions": [], "events": []
  }
}
```

- **Save backup:** read all stores in one transaction, write the JSON above, and share or download it. Update `meta.lastBackupAt`.
- **Restore:** parse the file and check it with `validateBackup()` in `src/core/validate.mjs`, a hand-written validator that checks `app`, `schemaVersion`, that every store is present as an array, and each record's required fields and types. Run migrations if the backup's schema is older. Show a summary ("5 classes, 64 sessions, saved Jan 25") and require confirmation. Then clear and refill all stores in one transaction.
- Errors: `bad_json`, `not_studora`, `schema_too_new`, `invalid_record` (with store name and index). Each shows a plain-language message, and a failed restore leaves existing data untouched.
- Backups are not encrypted. The Data screen says the file holds the student's study plan and should be kept private.
- **Backup reminder:** shown on the Data screen when there is no backup and the plan was committed more than 2 days ago, or the last backup is more than 7 days old.

### File names

`studora-plan-YYYY-MM-DD.ics`, `studora-backup-YYYY-MM-DD.json` and `studora-stats-<participant code>-YYYY-MM-DD.csv`, using the local date.

### Requirements

**FR-41 Calendar file.**

- T-60: For fixture `ics-week`, the output starts with `BEGIN:VCALENDAR`, ends with `END:VCALENDAR`, ends every line with CRLF, and has one `VEVENT` with a `VALARM` (`TRIGGER:-PT10M`) per scheduled session dated today or later, and none for done, missed, skipped or in-progress sessions.
- T-61: A summary containing a comma, semicolon, backslash and newline is escaped; a 200-character description with accented letters is folded so no line exceeds 75 UTF-8 bytes; unfolding restores the original text.
- T-62: For a 9:00 a.m. session on 2027-03-14 in America/New\_York, `DTSTART` is `20270314T130000Z`; `UID` is `<installId>-<session id>`; `SEQUENCE` equals the export count passed in.

**FR-42 Delivery and file names.**

- T-63: `chooseDelivery(canShareFiles)` returns `share` or `download`, and the three file names follow the patterns above using the local date.

**FR-43 Re-export prompt.**

- T-64: Exporting the calendar increments `icsExportCount` and clears `planChangedSinceExport`; a rebuild or repair that moves a session sets it again.

**FR-44 Backup round trip.**

- T-65: Backing up a populated memory database and restoring it into an empty one gives deep-equal contents in all eight stores.

**FR-45 Restore validation.**

- T-66: Restore rejects invalid JSON (`bad_json`), a file from another app (`not_studora`), a newer schema (`schema_too_new`) and a record missing a required field (`invalid_record`), and in each case the existing data is unchanged.

**FR-46 Backup reminder.**

- T-67: `needsBackupReminder(now, planCommittedAt, lastBackupAt)` is true when there is no backup and the plan was committed more than 2 days ago, or the last backup is more than 7 days old, and false otherwise.

## 11. Pilot event log and stats

Every pilot measure is computed on the device from the `events` store. Nothing is sent anywhere; the student exports stats only when the research team asks.

### Event types

| Event | Logged when | Data |
| --- | --- | --- |
| `consent_confirmed` | Consent screen completed | — |
| `app_opened` | Boot or return to the foreground (at most once per 30 min) | — |
| `onboarding_started` / `onboarding_completed` | Welcome button / plan committed | Duration in seconds on completion |
| `plan_committed` | Commit button | Course, topic and session counts; average minutes per day |
| `plan_lightened` | Make it lighter | Minutes per day before and after |
| `plan_edited` | Edit after commit | Number of sessions moved |
| `session_started` / `session_completed` | Start / I'm done | Session ID, actual minutes, self-score, confidence |
| `session_paused` / `session_resumed` | Pause / Resume | Session ID |
| `session_skipped` | Skip | Session ID, reason key |
| `session_missed` | Rollover or "Can't today" | Session ID, reason (`rollover` or `manual`) |
| `plan_recovered` | After repair | Moves, rebuild yes/no, risk changes |
| `obstacle_reported` / `ifthen_updated` | Recovery screen | Obstacle key |
| `ics_exported` / `backup_saved` / `backup_restored` | Data screen | — |

Event data holds IDs, numbers, booleans and enum keys only: never course names, topic names or typed text.

### Stats on the Data screen

| Stat | Formula | Pilot target |
| --- | --- | --- |
| Setup time | `onboarding_completed` duration | ≤ 10 min |
| Sessions done | completed ÷ (completed + missed), for sessions dated up to yesterday; skipped sessions excluded | ≥ 60% |
| Back within 48 hrs | misses followed by a `session_completed` within 48 h ÷ all misses | ≥ 70% |
| Started before 1st final | days between `plan_committed` and the earliest exam | ≥ 10 days |
| Active days | distinct dates with at least one completed session | Tracked, no target |
| Skips | count of `session_skipped`, by reason | Tracked to spot overuse |

### Export

"Export stats" shares or downloads one CSV. Columns: `participant,seq,at,type,data`, where `at` is ISO time and `data` is the event's data as JSON. Fields are quoted per RFC 4180. One row per event, then a final row of type `summary` whose `data` holds the stats above. The participant code comes from the consent screen; the file contains no names.

### Requirements

**FR-47 Event log.**

- T-68: `logEvent` rejects unknown event types and any data value that is not a number, a boolean, or a string of 1–64 characters from `[A-Za-z0-9_:-]`, so names and typed text can't be logged.
- T-69: `app_opened` is logged at most once per 30 minutes.

**FR-48 Stats.**

- T-70: For fixture `pilot-log`, each stat in the table matches its expected value, and skipped sessions count toward neither side of Sessions done.

**FR-49 Stats export.**

- T-71: The CSV has the header `participant,seq,at,type,data`, one row per event plus a final `summary` row, quotes fields per RFC 4180, has the participant code on every row, and contains none of the fixture's course or topic names.

## 12. Non-functional requirements

The app must load fast on a budget Android phone, meet WCAG 2.2 AA, and send no data off the device.

### Performance

| Measure | Budget | Checked by |
| --- | --- | --- |
| Combined size of `src/`, `index.html` and `sw.js` (unminified) | ≤ 250 KB | Node test |
| First visit, Largest Contentful Paint, mid-range Android on 4G | ≤ 2.5 s | Manual |
| Repeat launch from the home screen, offline | ≤ 1 s to Today | Manual |
| Plan build and repair, 8 courses, 80 topics, 30 days | ≤ 100 ms | Node test and manual on a phone |

With no bundler, the browser loads each module as its own file. Keep the import graph shallow; after the first visit the service worker serves every file from cache.

### Accessibility (WCAG 2.2 AA, checked by hand)

- Text contrast at least 4.5:1 in both themes; touch targets at least 44 × 44 px.
- Real `<button>`, `<a>`, `<input>` and `<label>` elements; full keyboard use on desktop with visible focus.
- Timer and recovery messages announced through an `aria-live` region.
- Colour is never the only signal: course chips carry the course name; status carries an icon and words.
- Works with text zoom up to 200% without horizontal scrolling.

### Privacy and data protection

- No accounts, analytics, ads, trackers or third-party scripts; no network calls after install.
- Data leaves the device only in files the student chooses to save or share.
- No full names, emails or birthdates are collected. Pilot stats carry a participant code only.
- The pilot follows the consent process below.

### Pilot consent (US)

A 15-year-old cannot consent to a study on his own, so each pilot student needs **two signatures on one form: a parent's permission and the student's own agreement (assent)**. This is not legal advice; confirm with your state's rules, and with the school if you recruit through one.

| Law or rule | Does it apply to the Studora pilot? | What to do |
| --- | --- | --- |
| COPPA (FTC) | No. It covers online services directed to children under 13. Pilot students are 14–17, and the app collects nothing online. | Keep the app free of online data collection; recruit high schoolers only |
| FERPA | Only if a school runs or shares records for the pilot. It applies to schools that receive U.S. Department of Education funds and their education records. | Recruit through families, not school records. If a school partners, get its written approval and follow its process |
| PPRA | Only for surveys run by ED-funded schools or programs that ask about 8 protected areas (e.g. mental health, family income). | Keep pilot questions to study habits; do not ask about mental health, family income, religion or similar topics |
| Human-subjects research rules (Common Rule, 45 CFR 46 Subpart D) | Legally required if the pilot is federally funded or run through a university or institution with an ethics board (IRB). Otherwise it is the standard to follow. | Parent permission + student assent; one parent's signature is normally enough for minimal-risk studies |
| State laws | Vary by state | Check your state's student-privacy and minors' research rules before recruiting |

**Simple process that meets these rules:**

1. Give each family a one-page, plain-language info sheet: what Studora is, what data is collected (the exported stats file only), who sees it, and that they can stop at any time.
2. Collect one form with two signatures: the parent or guardian (permission) and the student (assent). E-signatures are fine.
3. Assign each student a participant code (P01, P02…). Store signed forms separately from stats files.
4. If a family withdraws, delete that student's stats files and confirm by email.

Sources: [FTC: COPPA FAQs](https://www.ftc.gov/business-guidance/resources/complying-coppa-frequently-asked-questions) · [HHS: Research with children FAQs](https://www.hhs.gov/ohrp/regulations-and-policy/guidance/faq/children-research/index.html) · [U.S. Dept. of Education: Online educational services (FERPA and PPRA)](https://studentprivacy.ed.gov/resources/protecting-student-privacy-while-using-online-educational-services-requirements-and-best) · [U.S. Dept. of Education: PPRA guidance](https://studentprivacy.ed.gov/sites/default/files/resource_document/file/20-0379.PPRA_508.pdf)

**The in-app consent screen is not proof.** It records only the student's own confirmation that the form was signed (Section 8); with no server, the app can't check a signature. The real control is the process above: send the app link only to families who have returned a signed form, and give each student their participant code at the same time.

### Security

- GitHub Pages can't send custom headers, so the Content Security Policy is a `<meta http-equiv="Content-Security-Policy">` tag in `index.html`: `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; manifest-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'`. `frame-ancestors` is left out because browsers ignore it in a meta tag.
- No inline scripts and no `style` attributes in HTML. Components style elements through classes or `element.style` properties, never `setAttribute('style', …)`.
- No `eval` or `new Function`.
- HTTPS comes from GitHub Pages ("Enforce HTTPS" on). HSTS and other headers can't be set there.
- Student text is rendered only as text (Section 3), and imported backups are validated before any write (Section 10).

### Browser support

| Platform | Minimum |
| --- | --- |
| iOS / iPadOS Safari | 16.4 |
| Android Chrome | Last 2 major versions |
| Desktop Chrome, Edge | Last 2 major versions |
| Desktop Firefox, Safari | Last 2 major versions (install support varies; the app works in a browser tab) |
| ChromeOS (school Chromebooks) | Last 2 major versions; install only where school policy allows |

### Requirements

**FR-50 Content Security Policy.**

- T-72: `index.html` has a CSP meta tag containing every directive listed above, no `<script>` element without a `src`, and no element with a `style` attribute; no file under `src/` contains `setAttribute('style'`, `eval(` or `new Function(`.

**FR-51 No network after install.**

- T-73: No file under `src/` contains `fetch(`, `XMLHttpRequest`, `WebSocket`, `EventSource` or `sendBeacon`. Only `sw.js` may call `fetch`.

**FR-52 Size budget.**

- T-74: The combined size of every file under `src/`, plus `index.html` and `sw.js`, is at most 250 KB.

## 13. Testing strategy

Logic is tested automatically in Node with no browser; browser and UI behaviour is checked by hand with the manual checklist below.

### Automated tests (Node)

- One file per module: `test/<module>.test.mjs`, using `assert()` from `test/_assert.mjs`, run by `node test/run.mjs`. No framework.
- `test/_assert.mjs` and `test/run.mjs` belong to the Integrated Agent harness. Extra helpers (deep equality, the seeded random generator) go in separate `test/_*.mjs` files.
- Services that need storage run against the in-memory backend.
- Property tests use a small seeded generator in `test/_rand.mjs` (for example mulberry32). Each runs 500 cases and prints the seed on failure, so failures reproduce.
- Fixtures live in `test/fixtures/` as JSON with expected outputs.
- Time is always injected (`today`, `now`); tests never read the real clock. Tests that need a local time zone set `process.env.TZ = 'America/New_York'` at the top of the file.
- Static checks (imports, `// @ts-check`, CSP, precache list, relative URLs, size) read files from disk with `node:fs`.

### Where the strong tests are

| Area | Requirements | Node tests |
| --- | --- | --- |
| Plan engine | FR-8 to FR-20 | T-17 to T-33 |
| Recovery and skips | FR-21 to FR-27 | T-34 to T-42, T-76 |
| Date maths | FR-7 | T-11 to T-16 |
| Calendar export | FR-41 to FR-43 | T-60 to T-64 |
| Backup and restore | FR-44 to FR-46 | T-65 to T-67 |
| Stats | FR-47 to FR-49 | T-68 to T-71 |

### Manual checklist (browser and device)

These are checked by hand before the pilot and after changes that touch them. They never go in a module's covers list.

| ID | Check |
| --- | --- |
| M-1 | Installs and opens from the GitHub Pages sub-path on Android Chrome, iPhone Safari (iOS 16.4+) and desktop Chrome and Edge |
| M-2 | With the network off, every route loads and a full session (start, pause, resume, finish) completes |
| M-3 | Data survives reload, app restart and device restart; the IndexedDB backend rolls back a failed transaction |
| M-4 | After a new deploy, the update banner appears (never during a session), and tapping it reloads with no data loss |
| M-5 | Layout at 360, 768 and 1440 px matches Section 8: single column, centred 560 px column, side rail |
| M-6 | Touch targets at least 44 px; full keyboard use with visible focus; screen reader announces timer and recovery messages; 200% text zoom without horizontal scrolling |
| M-7 | Text and chip contrast at least 4.5:1 in light and dark themes |
| M-8 | Installed title bar and splash colours match the active theme |
| M-9 | Wake lock keeps the screen on while the timer runs, where supported; vibration at zero |
| M-10 | The .ics file imports into Apple Calendar and Google Calendar with 10-minute alarms; record how each handles a re-import |
| M-11 | Web Share hands the .ics, backup and stats files to other apps on iPhone and Android; desktop falls back to download |
| M-12 | A backup restores on a second device; `persist()` results recorded per platform, installed and in a browser tab |
| M-13 | First visit within 2.5 s on a mid-range Android over 4G; offline repeat launch within 1 s; plan build within 100 ms on that phone |
| M-14 | Works in a Chromebook browser tab; installs where school policy allows |

## 14. Build, hosting and release

There is no build step: the repository is the site. Development runs on GitHub Pages under `<username>.github.io`; the pilot runs on Studora's own custom domain.

### Development hosting (GitHub Pages)

- Served at `https://<username>.github.io/studora/` straight from the repository, with "Enforce HTTPS" on.
- All paths are relative (`./src/main.mjs`, `./#/today`), so the same files work under `/studora/` and later at a domain root.
- Pages can't set headers, so the CSP is a meta tag (Section 12) and Pages' own short cache lifetimes stand. The versioned service-worker cache controls freshness: bump `APP_VERSION` and the `VERSION` in `sw.js` on every release.
- Local development: any static file server from the repo root on `localhost` (for example `python -m http.server`), so service workers and `crypto.randomUUID` work.

### Pilot hosting: Studora's own domain

- **Browsers keep storage per web address (origin), and every project on `<username>.github.io` shares one origin.** Every Pages project there would share Studora's storage quota and would be cleared along with it. Pilot students therefore use Studora only on its own custom domain.
- This is the domain decision in Section 16: buy the domain and point GitHub Pages at it (custom domain plus Enforce HTTPS) **before pilot students install**. Changing the address later leaves installed students with an empty app until they restore a backup.
- Nothing in the code depends on the domain: paths are relative, the CSP uses `'self'`, and calendar UIDs come from the install ID.

### Release and rollback

- A release is a commit to the Pages branch with `APP_VERSION` bumped (semantic versioning), shown on the Data screen.
- Before a release: `node test/run.mjs` passes, and the manual checks touched by the change are done.
- Rollback: revert the commit and bump the version again so service workers pick it up. Never ship a lower `SCHEMA_VERSION` than one already released.

### Requirements

**FR-53 Relative URLs.**

- T-75: `index.html`, `manifest.webmanifest`, `sw.js` and every file under `src/` contain no root-relative URL (a string or attribute value that starts with `/` followed by a letter or `#`), so the app works under a sub-path.

## 15. Iterative delivery plan

Six one-week sprints take Studora from an empty repo to a pilot-ready PWA. Each sprint ends with something installable and demoable to a test student.

| Sprint | Goal | Requirements |
| --- | --- | --- |
| 0 | Walking skeleton: `index.html`, manifest, `sw.js`, icons, CSP, relative paths; types and layer folders; storage adapter, schema and migrations; date maths; hash router, consent screen, responsive shell, themes and fonts | FR-1 to FR-7, FR-28, FR-29, FR-34 to FR-37, FR-50, FR-53 |
| 1 | Setup flow: Add your finals, When you're free, Your if-then plan; validation and autosave; event log | FR-30, FR-47 |
| 2 | Plan engine; plan preview with Commit and Make it lighter; Plan screen with editing after commit | FR-8 to FR-20, FR-33 |
| 3 | Daily loop: Today, session timer with Pause, session done, skip; install prompts and persistent storage | FR-25, FR-31, FR-32, FR-39, FR-40 |
| 4 | Recovery: rollover, can't today, repair, recovery screen, obstacles, wording; calendar export; backup, restore and reminder; update banner | FR-21 to FR-24, FR-26, FR-27, FR-38, FR-41 to FR-46 |
| 5 | Pilot hardening: stats and CSV export; no-network and size checks; full manual checklist; custom domain live; pilot release tagged | FR-48, FR-49, FR-51, FR-52 |

**Definition of done (every requirement):** its Node tests pass under `node test/run.mjs`; the related manual checks are done; it works offline, at phone and desktop widths, and in both themes; and it logs the events Section 11 lists.

## 16. Risks, decisions and open questions

### Risks

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Browser clears site data: Safari's 7-day rule when the app isn't installed; best-effort eviction when persistence isn't granted and the phone is low on space; the student clearing data or resetting the phone | Student loses the plan | Persistent-storage request; home-screen install prompts; backup reminders |
| Pilot on the shared `<username>.github.io` origin | Storage shared and cleared with other Pages projects | Pilot only on Studora's own domain |
| Domain changes after pilot students install | Installed app starts empty | Buy and switch the domain before pilot installs |
| Bugs in hand-written date maths, especially around daylight saving | Sessions on the wrong day or hour | ISO date strings, UTC-noon arithmetic, explicit date tests |
| No compile step for types | Type errors reach runtime | `// @ts-check` with JSDoc in the editor; strong Node tests on all logic |
| Many small module files with no bundling | Slower first visit | Shallow imports, service-worker cache, size budget |
| No push reminders without a server | Students forget sessions | .ics export with alarms; if-then plan tied to a daily cue |
| Calendar apps handle re-imported .ics differently | Duplicate events | Install-based UIDs and a rising SEQUENCE; record behaviour per app by hand |
| Overloaded plan | Plan feels impossible | Trimming rules, Make it lighter, honest at-risk status |
| School Chromebooks block installs | Can't install at school | App works fully in a browser tab |

### Decisions

| Question | Decision | Where it lands |
| --- | --- | --- |
| Stack | Plain ES modules, no packages, no bundler, no build step, to fit the Integrated Agent build loop (Nov 26, 2026) | Section 3 |
| Types | `// @ts-check` on every file, JSDoc types, shared typedefs in `src/types.mjs` | Section 3 |
| Testing | Node tests for all logic; browser and UI by manual checklist | Section 13 |
| Hosting | Build on GitHub Pages; pilot on Studora's own domain | Section 14 |
| Consent gate | In-app confirmation plus participant code; not proof; the consent process is the real control | Sections 8 and 12 |
| Fonts | System font stack now; Inter and Space Grotesk later | Section 8 |
| Pause | Timer has Pause and Resume | Section 8 |
| Item lengths | Learn 20; reviews 15 / 10 / 5; tune down from pilot data | Section 6 |
| Skipping | Allowed; never counts as a miss | Section 7 |
| Pilot consent | One form: parent permission plus student assent | Section 12 |
| Dark mode | In v1 | Section 8 |

### Review fixes in revision 2

| Issue found | Resolution | Section |
| --- | --- | --- |
| Catch-up day rule contradicted "never the day before an exam" | Last day in the block with capacity that isn't the day before any exam | 6 |
| Squeezed reviews could land on the same day | Strict spacing rule: each review strictly after the previous item of its topic; reviews that don't fit are dropped | 6 |
| "Past today's last slot" was unclear | Today's slots count only the time left after now | 6 |
| "Missed more than 3 days in a row" was undefined | Defined as long absence | 7 |
| `meta.theme` and `session_skipped` missing from tables; Pause missing | Added | 5, 8, 11 |
| Editing after commit was unspecified | Rebuild with done and skipped work locked, then the re-export prompt | 8 |

## 17. Requirement traceability

Every functional requirement, the section that defines it, its Node tests and any related manual checks. Each T and M ID is defined in the same section as its FR, except the manual checks, which are all in Section 13.

| FR | Requirement | Section | Node tests | Manual checks |
| --- | --- | --- | --- | --- |
| FR-1 | No packages, no build step | 3 | T-1, T-2 | — |
| FR-2 | Type-checked source | 3 | T-3, T-4 | — |
| FR-3 | Safe text rendering | 3 | T-5 | — |
| FR-4 | Layering | 4 | T-6 | — |
| FR-5 | Storage adapter | 5 | T-7, T-8 | M-3 |
| FR-6 | Schema and migrations | 5 | T-9, T-10 | — |
| FR-7 | Date maths | 5 | T-11 to T-16 | — |
| FR-8 | Deterministic engine | 6 | T-18 | — |
| FR-9 | Window and capacity | 6 | T-19, T-20 | — |
| FR-10 | Catch-up days | 6 | T-21, T-22 | — |
| FR-11 | Work items | 6 | T-23 | — |
| FR-12 | Learn placement | 6 | T-24 | — |
| FR-13 | Strict review spacing | 6 | T-17, T-25, T-26 | — |
| FR-14 | Review and final placement | 6 | T-27 | — |
| FR-15 | Trimming | 6 | T-28 | — |
| FR-16 | Risk status | 6 | T-29 | — |
| FR-17 | Session names | 6 | T-30 | — |
| FR-18 | Make it lighter | 6 | T-31 | — |
| FR-19 | Locked work | 6 | T-32 | — |
| FR-20 | Engine speed | 6 | T-33 | M-13 |
| FR-21 | Day rollover | 7 | T-34 | — |
| FR-22 | Can't today | 7 | T-35 | — |
| FR-23 | Repair with minimal change | 7 | T-36, T-37, T-38, T-76 | — |
| FR-24 | Recovery screen state | 7 | T-39 | — |
| FR-25 | Skip | 7 | T-40 | — |
| FR-26 | Obstacle suggestions | 7 | T-41 | — |
| FR-27 | Guilt-free wording | 7 | T-42 | — |
| FR-28 | Consent gate | 8 | T-43, T-44 | — |
| FR-29 | Routing | 8 | T-45 | M-5 |
| FR-30 | Setup validation and autosave | 8 | T-46, T-47 | — |
| FR-31 | Session timer with Pause | 8 | T-48 | M-2, M-9 |
| FR-32 | Session done | 8 | T-49 | — |
| FR-33 | Editing after commit | 8 | T-50 | — |
| FR-34 | Themes | 8 | T-51, T-52 | M-7, M-8 |
| FR-35 | System fonts | 8 | T-53 | — |
| FR-36 | Manifest | 9 | T-54 | M-1 |
| FR-37 | Precaching service worker | 9 | T-55, T-56 | M-1, M-2 |
| FR-38 | Update banner | 9 | T-57 | M-4 |
| FR-39 | Install prompts | 9 | T-58 | M-1 |
| FR-40 | Persistent storage | 9 | T-59 | M-12 |
| FR-41 | Calendar file | 10 | T-60, T-61, T-62 | M-10 |
| FR-42 | Delivery and file names | 10 | T-63 | M-11 |
| FR-43 | Re-export prompt | 10 | T-64 | — |
| FR-44 | Backup round trip | 10 | T-65 | M-12 |
| FR-45 | Restore validation | 10 | T-66 | — |
| FR-46 | Backup reminder | 10 | T-67 | — |
| FR-47 | Event log | 11 | T-68, T-69 | — |
| FR-48 | Stats | 11 | T-70 | — |
| FR-49 | Stats export | 11 | T-71 | M-11 |
| FR-50 | Content Security Policy | 12 | T-72 | — |
| FR-51 | No network after install | 12 | T-73 | — |
| FR-52 | Size budget | 12 | T-74 | M-13 |
| FR-53 | Relative URLs | 14 | T-75 | M-1 |

Manual checks with no FR: M-6 (accessibility) and M-14 (Chromebook) back the non-functional requirements in Section 12.
