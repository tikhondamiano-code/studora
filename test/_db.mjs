// Memory-backed test database (Section 13). Harness helper: do not edit.
// Service and screen tests import this instead of src/data/memory.mjs, so app code
// can keep memory.mjs (and idb.mjs) out of its imports.
import { createMemoryAdapter } from '../src/data/memory.mjs';
import { SCHEMA } from '../src/data/schema.mjs';
import { openDatabase } from '../src/data/repos.mjs';

/** An unopened memory adapter built with the real SCHEMA (no migrations, no meta defaults). */
export function blankDb() {
  return createMemoryAdapter(SCHEMA);
}

/**
 * A memory adapter opened like a first boot: migrations run and meta defaults written.
 * @param {{ now?: number, today?: string }} [opts] defaults: now 1799161200000, today '2027-01-05'
 */
export async function freshDb(opts = {}) {
  const now = opts.now ?? 1799161200000;
  const today = opts.today ?? '2027-01-05';
  return openDatabase(createMemoryAdapter(SCHEMA), { now, today });
}

/** Reads every record of one store in a new readonly transaction (a "fresh read"). */
export async function readAll(db, store) {
  return db.transaction([store], 'readonly', (tx) => tx.getAll(store));
}
