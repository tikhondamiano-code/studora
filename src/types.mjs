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
/**
 * Provisional: open placeholder until the Section 6 definition is applied.
 * @typedef {Object<string, any>} EngineConfig
 */
/**
 * Provisional: fields taken from the pinned plan fixtures, to be checked against Section 6.
 * @typedef {Object} PlanInput
 * @property {ISODate} today
 * @property {Minutes} nowMinutes
 * @property {Course[]} courses
 * @property {Topic[]} topics
 * @property {Slot[]} slots
 * @property {{sessionMinutes: number, maxSessionsPerDay: 1|2|3}} settings
 * @property {{sessions: Session[], items: WorkItem[]}} locked
 */
/**
 * Provisional: open placeholder until the Section 6 definition is applied.
 * @typedef {Object<string, any>} PlanResult
 */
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

export {};
