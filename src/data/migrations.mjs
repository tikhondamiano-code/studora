// @ts-check
import { STORE_NAMES } from './adapter.mjs';
import { SCHEMA_VERSION } from './schema.mjs';

/** @typedef {import('./adapter.mjs').StorageAdapter} StorageAdapter */
/** @typedef {{ version: number, up: (tx: StorageAdapter) => (void | Promise<void>) }} Migration */

/**
 * Ordered migration steps. Version 1 is the first layout: its stores come from
 * schema.mjs, so there is no data to change.
 * @type {ReadonlyArray<Migration>}
 */
export const MIGRATIONS = Object.freeze([
  Object.freeze({ version: 1, up: async () => {} }),
]);

/**
 * Applies every step above the stored version and up to the target, in ascending
 * order, in one transaction, then saves the new version.
 * @param {StorageAdapter} adapter
 * @param {ReadonlyArray<Migration>} migrations
 * @param {number} [target]
 * @returns {Promise<number>} the stored version afterwards
 */
export function runMigrations(adapter, migrations, target = SCHEMA_VERSION) {
  return adapter.transaction([...STORE_NAMES], 'readwrite', async (tx) => {
    const record = await tx.get('meta', 'schemaVersion');
    const stored = record ? record.value : 0;
    if (stored > target) {
      const error = new Error(`schema_too_new: stored version ${stored} is newer than ${target}`);
      throw Object.assign(error, { code: 'schema_too_new' });
    }
    const pending = migrations
      .filter((step) => step.version > stored && step.version <= target)
      .sort((a, b) => a.version - b.version);
    let version = stored;
    for (const step of pending) {
      await step.up(tx);
      version = step.version;
    }
    if (version !== stored) await tx.put('meta', { key: 'schemaVersion', value: version });
    return version;
  });
}
