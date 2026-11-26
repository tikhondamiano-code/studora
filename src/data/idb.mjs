// @ts-check
// IndexedDB StorageAdapter (FR-5). indexedDB is touched only inside openIdbAdapter.

/** @typedef {import('./adapter.mjs').StorageAdapter} StorageAdapter */
/** @typedef {import('./adapter.mjs').StoreName} StoreName */
/** @typedef {import('./adapter.mjs').AdapterSchema} AdapterSchema */
/** @typedef {{ version: number, up: (tx: StorageAdapter) => any }} Migration */

/** @param {IDBRequest} request @returns {Promise<any>} */
function toPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/**
 * Creates any missing stores and indexes during an upgrade.
 * @param {IDBDatabase} db
 * @param {IDBTransaction} upgrade
 * @param {AdapterSchema} schema
 */
function createStores(db, upgrade, schema) {
  for (const def of schema.stores) {
    const isEvents = def.name === 'events';
    const store = db.objectStoreNames.contains(def.name)
      ? upgrade.objectStore(def.name)
      : db.createObjectStore(def.name, {
          keyPath: isEvents ? 'seq' : def.keyPath || (def.name === 'meta' ? 'key' : 'id'),
          autoIncrement: isEvents || Boolean(def.autoIncrement),
        });
    for (const index of def.indexes || []) {
      if (!store.indexNames.contains(index)) store.createIndex(index, index);
    }
  }
}

/** @param {IDBTransaction} idbTx @returns {StorageAdapter} */
function wrapTransaction(idbTx) {
  /** @param {StoreName} name @param {any} record */
  async function put(name, record) {
    const store = idbTx.objectStore(name);
    let value = record;
    const keyPath = /** @type {string} */ (store.keyPath);
    // An auto-increment key that is present but undefined would be rejected.
    if (store.autoIncrement && record[keyPath] === undefined) {
      value = { ...record };
      delete value[keyPath];
    }
    await toPromise(store.put(value));
  }

  return {
    get: async (name, key) => toPromise(idbTx.objectStore(name).get(key)),
    async getAll(name, index, value) {
      const store = idbTx.objectStore(name);
      if (index === undefined) return toPromise(store.getAll());
      const source = store.index(index);
      if (value === undefined || typeof value === 'string' || typeof value === 'number') {
        return toPromise(source.getAll(value));
      }
      // Booleans and null are not IndexedDB keys, so match them by scanning the store.
      const records = await toPromise(store.getAll());
      return records.filter((/** @type {any} */ record) => record[index] === value);
    },
    put,
    async bulkPut(name, records) {
      for (const record of records) await put(name, record);
    },
    async delete(name, key) {
      await toPromise(idbTx.objectStore(name).delete(key));
    },
    async clear(name) {
      await toPromise(idbTx.objectStore(name).clear());
    },
    async transaction() {
      throw new Error('nested transactions are not supported');
    },
    persist,
  };
}

/** @returns {Promise<boolean>} */
async function persist() {
  const storage = globalThis.navigator?.storage;
  return storage?.persist ? storage.persist() : false;
}

/** @param {IDBDatabase} db @returns {StorageAdapter} */
function wrapDatabase(db) {
  /** @type {StorageAdapter['transaction']} */
  async function transaction(stores, mode, fn) {
    const idbTx = db.transaction(stores, mode);
    const done = new Promise((resolve, reject) => {
      idbTx.oncomplete = () => resolve(undefined);
      idbTx.onabort = () => reject(idbTx.error || new Error('transaction aborted'));
    });
    done.catch(() => {});
    let result;
    try {
      result = await fn(wrapTransaction(idbTx));
    } catch (error) {
      try {
        idbTx.abort();
      } catch {
        // Already finished or aborted; the original error is what matters.
      }
      await done.catch(() => {});
      throw error;
    }
    await done;
    return result;
  }

  return {
    get: (store, key) => transaction([store], 'readonly', (tx) => tx.get(store, key)),
    getAll: (store, index, value) => transaction([store], 'readonly', (tx) => tx.getAll(store, index, value)),
    put: (store, record) => transaction([store], 'readwrite', (tx) => tx.put(store, record)),
    bulkPut: (store, records) => transaction([store], 'readwrite', (tx) => tx.bulkPut(store, records)),
    delete: (store, key) => transaction([store], 'readwrite', (tx) => tx.delete(store, key)),
    clear: (store) => transaction([store], 'readwrite', (tx) => tx.clear(store)),
    transaction,
    persist,
  };
}

/**
 * Opens the database, creates stores and indexes, then applies every migration above the
 * stored `meta.schemaVersion` in one transaction and saves the new version.
 * A newer stored version is refused with `schema_too_new`.
 * @param {string} name
 * @param {AdapterSchema} schema
 * @param {Migration[]} [migrations]
 * @returns {Promise<StorageAdapter>}
 */
export async function openIdbAdapter(name, schema, migrations = []) {
  const steps = [...migrations].sort((a, b) => a.version - b.version);
  const target = Math.max(1, schema.version || 1, ...steps.map((step) => step.version));

  /** @type {IDBDatabase} */
  const db = await new Promise((resolve, reject) => {
    const request = globalThis.indexedDB.open(name, target);
    request.onupgradeneeded = () => {
      createStores(request.result, /** @type {IDBTransaction} */ (request.transaction), schema);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      reject(request.error?.name === 'VersionError' ? new Error('schema_too_new') : request.error);
    };
  });
  // Let a newer version of the app upgrade the database from another tab.
  db.onversionchange = () => db.close();

  const adapter = wrapDatabase(db);
  try {
    const names = schema.stores.map((store) => store.name);
    await adapter.transaction(names, 'readwrite', async (tx) => {
      const row = await tx.get('meta', 'schemaVersion');
      const stored = row ? row.value : 0;
      if (stored > target) throw new Error('schema_too_new');
      if (stored === target) return;
      for (const step of steps) {
        if (step.version > stored) await step.up(tx);
      }
      await tx.put('meta', { key: 'schemaVersion', value: target });
    });
  } catch (error) {
    db.close();
    throw error;
  }
  return adapter;
}
