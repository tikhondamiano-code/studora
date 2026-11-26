// @ts-check
// StorageAdapter interface shared by the IndexedDB and in-memory backends (FR-5).

/**
 * @typedef {'meta'|'courses'|'topics'|'slots'|'ifThenPlans'|'workItems'|'sessions'|'events'} StoreName
 */

/**
 * Both backends run every call outside `transaction` as its own transaction. Inside a
 * `transaction` callback, use only the `tx` argument and await only its calls: calling
 * the outer adapter there is not supported (the memory backend would wait forever).
 * Nested transactions are rejected.
 *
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

/**
 * @typedef {Object} StoreSchema
 * @property {StoreName} name
 * @property {string} [keyPath]          default 'key' for meta, otherwise 'id'; events always use 'seq'
 * @property {string[]} [indexes]        each index name is also the record field it indexes
 * @property {boolean} [autoIncrement]   events are always auto-increment
 */

/**
 * Schema argument of both backends.
 * @typedef {Object} AdapterSchema
 * @property {number} [version]
 * @property {StoreSchema[]} stores
 */

/** @type {ReadonlyArray<StoreName>} */
export const STORE_NAMES = Object.freeze(/** @type {StoreName[]} */ ([
  'meta',
  'courses',
  'topics',
  'slots',
  'ifThenPlans',
  'workItems',
  'sessions',
  'events',
]));
