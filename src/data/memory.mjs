// @ts-check
// In-memory StorageAdapter (FR-5): one Map per store, all-or-nothing transactions.

/** @typedef {import('./adapter.mjs').StorageAdapter} StorageAdapter */
/** @typedef {import('./adapter.mjs').StoreName} StoreName */
/** @typedef {import('./adapter.mjs').AdapterSchema} AdapterSchema */
/** @typedef {{ keyPath: string, indexes: string[], autoIncrement: boolean }} StoreDef */
/** @typedef {{ rows: Map<string|number, any>, nextKey: number }} StoreState */

/** @param {any} key @returns {boolean} */
function isKey(key) {
  return typeof key === 'string' || (typeof key === 'number' && !Number.isNaN(key));
}

/** IndexedDB key order: numbers before strings. @param {any} a @param {any} b */
function compareKeys(a, b) {
  if (typeof a !== typeof b) return typeof a === 'number' ? -1 : 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * @param {AdapterSchema} schema
 * @returns {StorageAdapter}
 */
export function createMemoryAdapter(schema) {
  /** @type {Map<string, StoreDef>} */
  const defs = new Map();
  /** @type {Map<string, StoreState>} */
  const committed = new Map();
  for (const store of schema.stores) {
    const isEvents = store.name === 'events';
    defs.set(store.name, {
      keyPath: isEvents ? 'seq' : store.keyPath || (store.name === 'meta' ? 'key' : 'id'),
      indexes: store.indexes || [],
      autoIncrement: isEvents || Boolean(store.autoIncrement),
    });
    committed.set(store.name, { rows: new Map(), nextKey: 1 });
  }

  /** Settles when the last queued transaction has finished. @type {Promise<any>} */
  let tail = Promise.resolve();

  /**
   * @param {StoreName[]} stores
   * @param {'readonly'|'readwrite'} mode
   * @param {(tx: StorageAdapter) => Promise<any>} fn
   */
  async function run(stores, mode, fn) {
    /** @type {Map<string, StoreState>} */
    const working = new Map();
    for (const name of stores) {
      const state = committed.get(name);
      if (!state) throw new Error(`unknown store: ${name}`);
      working.set(name, { rows: new Map(state.rows), nextKey: state.nextKey });
    }
    let active = true;

    /** @param {string} name @param {boolean} [writing] */
    function open(name, writing) {
      if (!active) throw new Error('transaction is no longer active');
      const state = working.get(name);
      const def = defs.get(name);
      if (!state || !def) throw new Error(`store not in transaction: ${name}`);
      if (writing && mode !== 'readwrite') throw new Error('transaction is readonly');
      return { state, def };
    }

    /** @param {string} name @param {any} record */
    function write(name, record) {
      const { state, def } = open(name, true);
      const copy = structuredClone(record);
      if (def.autoIncrement && copy[def.keyPath] === undefined) copy[def.keyPath] = state.nextKey;
      const key = copy[def.keyPath];
      if (!isKey(key)) throw new Error(`invalid key for store ${name}`);
      if (def.autoIncrement && typeof key === 'number' && key >= state.nextKey) {
        state.nextKey = Math.floor(key) + 1;
      }
      state.rows.set(key, copy);
    }

    /** @type {StorageAdapter} */
    const tx = {
      async get(name, key) {
        const { state } = open(name);
        if (!isKey(key)) throw new Error(`invalid key for store ${name}`);
        return structuredClone(state.rows.get(key));
      },
      async getAll(name, index, value) {
        const { state, def } = open(name);
        let entries = [...state.rows].sort((a, b) => compareKeys(a[0], b[0]));
        if (index !== undefined) {
          if (!def.indexes.includes(index)) throw new Error(`unknown index: ${name}.${index}`);
          if (value === undefined) {
            entries = entries
              .filter(([, record]) => isKey(record[index]))
              .sort((a, b) => compareKeys(a[1][index], b[1][index]));
          } else {
            entries = entries.filter(([, record]) => record[index] === value);
          }
        }
        return entries.map(([, record]) => structuredClone(record));
      },
      async put(name, record) {
        write(name, record);
      },
      async bulkPut(name, records) {
        // Through tx.transaction's caller, a failing record discards the whole batch.
        for (const record of records) write(name, record);
      },
      async delete(name, key) {
        const { state } = open(name, true);
        if (!isKey(key)) throw new Error(`invalid key for store ${name}`);
        state.rows.delete(key);
      },
      async clear(name) {
        open(name, true).state.rows.clear();
      },
      async transaction() {
        throw new Error('nested transactions are not supported');
      },
      async persist() {
        return true;
      },
    };

    try {
      const result = await fn(tx);
      if (mode === 'readwrite') {
        for (const [name, state] of working) committed.set(name, state);
      }
      return result;
    } finally {
      active = false;
    }
  }

  /** @type {StorageAdapter['transaction']} */
  function transaction(stores, mode, fn) {
    // One at a time, so a commit can never overwrite another transaction's writes.
    const result = tail.then(() => run(stores, mode, fn));
    tail = result.catch(() => {});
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
    persist: async () => true,
  };
}
