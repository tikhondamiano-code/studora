// @ts-check
// Backup use cases (spec Section 10): save every store to a file, and restore it all-or-nothing.
import { SCHEMA, SCHEMA_VERSION } from '../data/schema.mjs';
import { MIGRATIONS, runMigrations } from '../data/migrations.mjs';
import { getMeta, setMeta } from '../data/repos.mjs';
import { logEvent } from './eventLog.mjs';
import { backupFileName } from '../platform/files.mjs';
import { toBackup, summarizeBackup } from '../core/backup.mjs';
import { validateBackup } from '../core/validate.mjs';

/** @typedef {import('../data/adapter.mjs').StorageAdapter} StorageAdapter */

const storeNames = () => SCHEMA.stores.map((/** @type {{ name: any }} */ store) => store.name);

/**
 * Saves a backup. One transaction updates lastBackupAt, logs backup_saved and reads every store,
 * so the file matches the database. The file is delivered after the commit (a storage transaction
 * cannot wait for sharing). If delivery fails, the save record is undone and the error is rethrown.
 * @param {StorageAdapter} adapter
 * @param {{ now: number, deliver: (file: { fileName: string, type: string, text: string }) => any, appVersion?: string }} options
 */
export async function saveBackup(adapter, { now, deliver, appVersion = 'unknown' }) {
  const names = storeNames();
  /** @type {Record<string, any[]>} */
  const data = {};
  let previous = null;
  await adapter.transaction(names, 'readwrite', async (tx) => {
    previous = (await getMeta(tx, 'lastBackupAt')) ?? null;
    await setMeta(tx, 'lastBackupAt', now);
    await logEvent(tx, 'backup_saved', undefined, now);
    for (const name of names) data[name] = await tx.getAll(name);
  });
  const backup = toBackup(data, { schemaVersion: SCHEMA_VERSION, appVersion, exportedAt: now });
  const file = { fileName: backupFileName(now), type: 'application/json', text: JSON.stringify(backup) };
  try {
    await deliver(file);
  } catch (error) {
    const seq = Math.max(...data.events.filter((e) => e.type === 'backup_saved' && e.at === now).map((e) => e.seq));
    await adapter.transaction(['meta', 'events'], 'readwrite', async (tx) => {
      await tx.delete('events', seq);
      if ((await getMeta(tx, 'lastBackupAt')) === now) await setMeta(tx, 'lastBackupAt', previous);
    });
    throw error;
  }
  return file;
}

/**
 * Lets the migration runner work inside an already open transaction, so that migrating and
 * refilling commit or roll back together.
 * @param {StorageAdapter} tx
 * @returns {StorageAdapter}
 */
function joined(tx) {
  /** @type {StorageAdapter} */
  const inner = {
    get: (store, key) => tx.get(store, key),
    getAll: (store, index, value) => tx.getAll(store, index, value),
    put: (store, record) => tx.put(store, record),
    bulkPut: (store, records) => tx.bulkPut(store, records),
    delete: (store, key) => tx.delete(store, key),
    clear: (store) => tx.clear(store),
    transaction: (stores, mode, fn) => fn(inner),
    persist: async () => false,
  };
  return inner;
}

/**
 * Restores a backup file's text. Nothing is written unless the file is valid and `confirm`
 * resolves to true for its summary. Every store is then cleared and refilled, older schemas are
 * migrated and backup_restored is logged, all in one transaction. A storage or migration error
 * rejects and leaves the existing data untouched.
 * @param {StorageAdapter} adapter
 * @param {string} text
 * @param {{ confirm: (summary: string) => boolean|Promise<boolean>, now: number }} options
 * @returns {Promise<{ ok: true, summary: string } | { ok: false, error: string, store?: string, index?: number|null }>}
 */
export async function restoreBackup(adapter, text, { confirm, now }) {
  const check = validateBackup(text);
  if (check.ok === false) return check;
  const backup = JSON.parse(text);
  // The data layer's version is authoritative.
  if (backup.schemaVersion > SCHEMA_VERSION) return { ok: false, error: 'schema_too_new' };
  const summary = summarizeBackup(backup);
  if ((await confirm(summary)) !== true) return { ok: false, error: 'cancelled' };
  const names = storeNames();
  await adapter.transaction(names, 'readwrite', async (tx) => {
    for (const name of names) {
      await tx.clear(name);
      await tx.bulkPut(name, backup.data[name]);
    }
    await setMeta(tx, 'schemaVersion', backup.schemaVersion);
    if (backup.schemaVersion < SCHEMA_VERSION) await runMigrations(joined(tx), MIGRATIONS, SCHEMA_VERSION);
    await logEvent(tx, 'backup_restored', undefined, now);
  });
  return { ok: true, summary };
}
