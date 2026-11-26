// @ts-check
import { META_DEFAULTS, SCHEMA_VERSION } from './schema.mjs';
import { MIGRATIONS, runMigrations } from './migrations.mjs';

/** @typedef {import('./adapter.mjs').StorageAdapter} StorageAdapter */

/**
 * Reads one meta value.
 * @param {StorageAdapter} tx adapter or transaction
 * @param {string} key
 * @returns {Promise<any>} undefined when the key is not stored
 */
export async function getMeta(tx, key) {
  const record = await tx.get('meta', key);
  return record ? record.value : undefined;
}

/**
 * Writes one meta value.
 * @param {StorageAdapter} tx adapter or transaction
 * @param {string} key
 * @param {any} value
 * @returns {Promise<void>}
 */
export async function setMeta(tx, key, value) {
  await tx.put('meta', { key, value });
}

/**
 * Prepares a database for use. The adapter creates the stores from SCHEMA; this
 * runs pending migrations and adds any missing meta keys. Existing values are
 * never overwritten.
 * @param {StorageAdapter} adapter an adapter built with SCHEMA
 * @param {{ now: number, today: string }} opts first boot time (ms) and local ISO date
 * @returns {Promise<StorageAdapter>} the same adapter
 */
export async function openDatabase(adapter, opts) {
  await runMigrations(adapter, MIGRATIONS, SCHEMA_VERSION);
  await adapter.transaction(['meta'], 'readwrite', async (tx) => {
    const defaults = {
      ...META_DEFAULTS,
      installId: crypto.randomUUID(),
      installedAt: opts?.now,
      lastRolloverDate: opts?.today,
    };
    for (const [key, value] of Object.entries(defaults)) {
      if ((await tx.get('meta', key)) !== undefined) continue;
      if (value === undefined) throw new Error(`openDatabase: first boot needs a value for ${key}`);
      await setMeta(tx, key, value);
    }
  });
  return adapter;
}
