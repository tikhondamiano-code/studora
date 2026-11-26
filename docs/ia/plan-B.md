# Studora MVP: prefix build plan (run B: the run A modules (resumed if green), then ics with its pinned test)

A prefix of `docs/ia/implementation-plan.md`, in IA's build order, used so each pinned test is seeded in `test/` only right before its module is built. Interfaces come from `docs/ia/architecture.json` (authored once from the full plan).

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
  }
]
```
