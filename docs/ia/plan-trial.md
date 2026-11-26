# Studora MVP: trial build plan (dates only)

A trimmed copy of `docs/ia/implementation-plan.md` for the first trial build. It holds only the `dates` module (which also owns `src/types.mjs`). Interfaces come from the full-plan ArchitecturePlan in `docs/ia/architecture.json`. The rest of the plan is built later from the full plan with `--resume`.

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
    "scope": "src/types.mjs: the JSDoc typedef module (typedefs only, exactly as in Section 5, plus PlanInput, PlanResult, EngineConfig, StoreName and StorageAdapter from Sections 5 and 6). src/core/dates.mjs: pure ISO-date maths addDays, diffDays, weekday, todayLocal, minutesOfDay, toUtcStamp, each working on UTC-noon timestamps so daylight saving never shifts a date. Only todayLocal, minutesOfDay and toUtcStamp read the local zone. toUtcStamp maps a skipped local time (spring forward) and a repeated one (fall back) to a deterministic valid stamp without throwing. PINNED test: sets TZ America/New_York first and checks the exact values in T-11 to T-16."
  }
]
```
