// @ts-check
// Missed-session repair (spec Section 7, FR-23). Pure: today and nowMinutes are injected.
import { buildPlan } from './plan.mjs';
import { computeRisk } from './risk.mjs';
import { addDays, weekday } from './dates.mjs';

/** @typedef {import('../types.mjs').Session} Session */
/** @typedef {import('../types.mjs').WorkItem} WorkItem */

const KIND_ORDER = ['learn', 'review1', 'review2', 'review3', 'final'];
const DAY_END = 1440;

const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const rank = (item) => KIND_ORDER.indexOf(item.kind);
const isLocked = (session) => session.status === 'done' || session.status === 'skipped';

/**
 * Move the work of missed sessions with as little change as possible; rebuild only when it does not fit.
 * A diff move with `to: null` is an item the rebuild could no longer place.
 * @param {Object} input
 * @param {{sessions: Session[], items: WorkItem[], bufferDates?: string[], risk?: Object<string, string>}} input.plan
 * @param {string[]} input.missedSessionIds
 * @param {string} input.today
 * @param {number} input.nowMinutes
 * @param {any[]} input.courses
 * @param {any[]} input.topics
 * @param {any[]} input.slots
 * @param {{sessionMinutes: number, maxSessionsPerDay: number}} input.settings
 */
export function repairPlan({ plan, missedSessionIds, today, nowMinutes, courses, topics, slots, settings }) {
  const missed = new Set(missedSessionIds);
  /** @type {Session[]} */
  const marked = plan.sessions.map((s) => (missed.has(s.id) && !isLocked(s) ? { ...s, status: 'missed' } : { ...s }));
  let sessions = marked.slice();
  let items = plan.items.map((i) => ({ ...i }));

  // A missed session dated today means no more work today.
  const cantToday = marked.some((s) => s.status === 'missed' && s.date === today);
  const firstDay = cantToday ? addDays(today, 1) : today;

  const lockedSessions = plan.sessions.filter(isLocked);
  const lockedIds = new Set(lockedSessions.map((s) => s.id));
  const lockedItems = plan.items.filter((i) => i.status === 'done' || (i.sessionId !== null && lockedIds.has(i.sessionId)));
  const buildInput = () => ({
    today,
    nowMinutes: cantToday ? DAY_END : nowMinutes,
    courses,
    topics,
    slots,
    settings,
    locked: { sessions: lockedSessions.map((s) => ({ ...s })), items: lockedItems.map((i) => ({ ...i })) },
  });

  const sessionById = (id) => sessions.find((s) => s.id === id);
  const examDate = new Map(courses.map((c) => [c.id, c.examDate]));
  const topicOrder = new Map(topics.map((t) => [t.id, t.order]));
  /** @type {Map<string, Session>} the session each queued item came from */
  const origin = new Map();

  // Step 1: the missed sessions' items return to unplaced.
  const missedNow = new Set(marked.filter((s) => missed.has(s.id) && s.status === 'missed').map((s) => s.id));
  const queue = [];
  for (const item of items) {
    if (item.status !== 'planned' || item.sessionId === null || !missedNow.has(item.sessionId)) continue;
    origin.set(item.id, /** @type {Session} */ (sessionById(item.sessionId)));
    item.sessionId = null;
    queue.push(item);
  }

  const bufferDates = queue.length ? [...(plan.bufferDates ?? buildPlan(buildInput()).bufferDates)].sort() : [];

  const usedMinutes = (sessionId) => items
    .filter((i) => i.sessionId === sessionId && i.status !== 'dropped')
    .reduce((sum, i) => sum + i.minutes, 0);

  /** Earliest scheduled session of the item's course, dated from..to, with room for it. */
  const findRoom = (item, from, to) => sessions
    .filter((s) => s.status === 'scheduled' && s.courseId === item.courseId && s.date >= from && s.date <= to
      && (s.date !== today || s.start >= nowMinutes) && usedMinutes(s.id) + item.minutes <= s.minutes)
    .sort((a, b) => compare(a.date, b.date) || a.start - b.start)[0] ?? null;

  /** Open a new session in the earliest free slot dated from..to. */
  const openSession = (item, from, to) => {
    const length = settings.sessionMinutes;
    if (item.minutes > length) return null;
    for (let date = from; date <= to && date < examDate.get(item.courseId); date = addDays(date, 1)) {
      const onDay = sessions.filter((s) => s.date === date);
      if (onDay.length >= settings.maxSessionsPerDay) continue;
      const daySlots = slots
        .filter((slot) => slot.weekday === weekday(date))
        .sort((a, b) => a.start - b.start || compare(a.id, b.id));
      for (const slot of daySlots) {
        let start = date === today ? Math.max(slot.start, nowMinutes) : slot.start;
        while (start + length <= slot.end) {
          const clash = onDay.find((s) => s.start < start + length && start < s.start + s.minutes);
          if (clash) {
            start = clash.start + clash.minutes;
            continue;
          }
          let n = 0;
          while (sessionById(`${date}:${slot.id}:${n}`)) n += 1;
          const source = /** @type {Session} */ (origin.get(item.id));
          /** @type {Session} */
          const session = {
            id: `${date}:${slot.id}:${n}`, date, slotId: slot.id, start, minutes: length, courseId: item.courseId,
            status: 'scheduled', originalDate: source.originalDate, movedCount: source.movedCount + 1,
          };
          sessions.push(session);
          return session;
        }
      }
    }
    return null;
  };

  /** Step 3: (a) catch-up day, then (b) room in a same-course session, then (c) any free slot. */
  const place = (item, from) => {
    for (const date of bufferDates) {
      if (date < from || date > item.deadline) continue;
      const onCatchUp = findRoom(item, date, date) ?? openSession(item, date, date);
      if (onCatchUp) return onCatchUp;
    }
    return findRoom(item, from, item.deadline) ?? openSession(item, from, item.deadline);
  };

  let rebuilt = false;
  while (queue.length) {
    // Deadline first; kind order keeps a topic's chain in sequence.
    queue.sort((a, b) => compare(a.deadline, b.deadline) || rank(a) - rank(b)
      || (topicOrder.get(a.topicId) ?? 0) - (topicOrder.get(b.topicId) ?? 0) || compare(a.id, b.id));
    const item = /** @type {WorkItem} */ (queue.shift());

    // Step 2: strict spacing - strictly after every earlier item of the same topic.
    if (item.topicId !== null) {
      for (const other of items) {
        if (other.topicId !== item.topicId || rank(other) >= rank(item) || other.sessionId === null) continue;
        const held = sessionById(other.sessionId);
        if (!held || held.status === 'missed') continue;
        const next = addDays(held.date, 1);
        if (next > item.earliest) item.earliest = next;
      }
    }

    const target = place(item, item.earliest > firstDay ? item.earliest : firstDay);
    if (!target) {
      rebuilt = true;
      break;
    }
    item.sessionId = target.id;

    // Later items of the topic that are no longer strictly after this one must move too.
    if (item.topicId === null) continue;
    for (const later of items) {
      if (later.topicId !== item.topicId || rank(later) <= rank(item)) continue;
      if (later.status !== 'planned' || later.sessionId === null) continue;
      const held = sessionById(later.sessionId);
      if (!held || held.status !== 'scheduled' || held.date > target.date) continue;
      origin.set(later.id, held);
      later.sessionId = null;
      if (!items.some((i) => i.sessionId === held.id)) sessions = sessions.filter((s) => s.id !== held.id);
      queue.push(later);
    }
  }

  // Step 4: rebuild with all done and skipped work locked. Missed sessions stay as history.
  if (rebuilt) {
    const result = buildPlan(buildInput());
    const resultIds = new Set(result.sessions.map((s) => s.id));
    sessions = [...result.sessions, ...marked.filter((s) => s.status === 'missed' && !resultIds.has(s.id))];
    const droppedIds = new Set(result.dropped.map((i) => i.id));
    items = [
      ...result.items.filter((i) => !droppedIds.has(i.id)),
      ...result.dropped.map((i) => ({ ...i, sessionId: null, status: /** @type {'dropped'} */ ('dropped') })),
    ];
  }

  // Step 5: recompute risk.
  const risk = computeRisk(items, courses);

  // Step 6: diff of moved items and changed course status.
  const datesOf = (sessionList, itemList) => {
    const byId = new Map(sessionList.map((s) => [s.id, s.date]));
    return new Map(itemList.map((i) => [i.id, byId.get(i.sessionId) ?? null]));
  };
  const before = datesOf(plan.sessions, plan.items);
  const after = datesOf(sessions, items);
  const moves = [];
  for (const [itemId, from] of before) {
    const to = after.get(itemId) ?? null;
    if (from !== null && from !== to) moves.push({ itemId, from, to });
  }
  const oldRisk = plan.risk ?? computeRisk(plan.items, courses);
  const riskChanges = courses
    .filter((c) => oldRisk[c.id] !== risk[c.id])
    .map((c) => ({ courseId: c.id, from: oldRisk[c.id], to: risk[c.id] }));

  return { sessions, items, risk, diff: { moves, riskChanges }, rebuilt };
}
