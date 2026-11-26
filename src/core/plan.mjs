// @ts-check
// Plan engine (spec Section 6). Pure and deterministic: the date and time are passed in.
// Inside the engine every date is a day index counted from `today` (day 0).
import { addDays, diffDays, weekday } from './dates.mjs';
import { DEFAULT_CONFIG } from './config.mjs';
import { computeRisk } from './risk.mjs';

/** @typedef {import('../types.mjs').Course} Course */
/** @typedef {import('../types.mjs').Topic} Topic */
/** @typedef {import('../types.mjs').Slot} Slot */
/** @typedef {import('../types.mjs').Session} Session */
/** @typedef {import('../types.mjs').WorkItem} WorkItem */
/** @typedef {import('../types.mjs').PlanInput} PlanInput */
/** @typedef {import('../types.mjs').PlanResult} PlanResult */

const KINDS = /** @type {const} */ (['learn', 'review1', 'review2', 'review3', 'final']);

/** Step 11 trim categories, in order. */
const TRIM_ORDER = [
  { kind: 'review3', confident: true },
  { kind: 'review3', confident: false },
  { kind: 'review2', confident: true },
];

/** @param {string|number} a @param {string|number} b */
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Step 13: a session is named from its first item.
 * @param {WorkItem[]} sessionItems
 * @param {Topic[]} topics
 * @param {Course[]} courses
 * @returns {string}
 */
export function sessionTitle(sessionItems, topics, courses) {
  const first = sessionItems[0];
  if (!first) return '';
  if (first.kind === 'final') {
    const course = courses.find((c) => c.id === first.courseId);
    return `Mixed review: ${course ? course.name : ''}`;
  }
  const topic = topics.find((t) => t.id === first.topicId);
  const prefix = first.kind === 'learn' ? 'Learn' : 'Quiz yourself';
  return `${prefix}: ${topic ? topic.name : ''}`;
}

/**
 * @param {PlanInput} input
 * @returns {PlanResult}
 */
export function buildPlan(input) {
  const { today, nowMinutes, courses, topics, slots, settings, lighter = false } = input;
  const config = { ...DEFAULT_CONFIG, ...(input.config || {}) };
  const length = settings.sessionMinutes ?? config.sessionMinutes;
  const cap = settings.maxSessionsPerDay ?? config.maxSessionsPerDay;
  const locked = input.locked || { sessions: [], items: [] };

  // Step 1: window. Day indices 0 .. days-1 run to the day before the last exam.
  const exams = new Map(courses.map((c) => [c.id, diffDays(today, c.examDate)]));
  const days = Math.max(0, ...exams.values());
  const dates = Array.from({ length: days }, (_, i) => addDays(today, i));

  const lockedSessions = new Map(locked.sessions.map((s) => [s.id, s]));
  const lockedItems = new Map(locked.items.map((i) => [i.id, i]));
  const { positions, hasCapacity, lockedCount } = expandSlots(dates, slots, nowMinutes, length, cap, locked.sessions);

  // Step 3: catch-up days.
  const eves = new Set([...exams.values()].map((e) => e - 1));
  const buffer = new Set();
  for (let start = 0; start < days; start += config.bufferBlockDays) {
    for (let i = Math.min(start + config.bufferBlockDays, days) - 1; i >= start; i--) {
      if (hasCapacity[i] && !eves.has(i)) {
        buffer.add(i);
        break;
      }
    }
  }

  // Steps 4 and 5: work items, with topics in priority order.
  const courseIndex = new Map(courses.map((c, i) => [c.id, i]));
  const ordered = topics
    .filter((t) => exams.has(t.courseId))
    .map((t) => {
      const course = courses[/** @type {number} */ (courseIndex.get(t.courseId))];
      return { topic: t, exam: /** @type {number} */ (exams.get(t.courseId)), confidence: t.confidence ?? course.confidence };
    })
    .sort((a, b) => a.exam - b.exam || a.confidence - b.confidence || a.topic.order - b.topic.order ||
      compare(a.topic.courseId, b.topic.courseId) || compare(a.topic.id, b.topic.id));

  /** @param {string} id */
  const lockedDay = (id) => {
    const item = lockedItems.get(id);
    const session = item && item.sessionId ? lockedSessions.get(item.sessionId) : undefined;
    return session ? diffDays(today, session.date) : null;
  };

  /**
   * @param {string} id @param {string} courseId @param {string|null} topicId @param {number} kind
   * @param {number} minutes @param {number} deadline @param {number} rank @param {number} confidence
   */
  const record = (id, courseId, topicId, kind, minutes, deadline, rank, confidence) => ({
    id, courseId, topicId, kind, minutes, deadline, rank, confidence,
    course: /** @type {number} */ (courseIndex.get(courseId)),
    locked: lockedItems.get(id) || null,
    lockedDay: lockedDay(id),
    // Per-pass state, reset by runPass().
    day: /** @type {number|null} */ (null),
    sessionId: /** @type {string|null} */ (null),
    dropped: false,
    earliest: 0,
    target: 0,
  });
  /** @typedef {ReturnType<typeof record>} Rec */

  const chains = ordered.map(({ topic, exam, confidence }, rank) => {
    /** @param {number} kind @param {number} minutes @param {number} deadline */
    const make = (kind, minutes, deadline) =>
      record(`${topic.id}:${KINDS[kind]}`, topic.courseId, topic.id, kind, minutes, deadline, rank, confidence);
    const hasLearn = confidence < config.skipLearnConfidence || lockedItems.has(`${topic.id}:learn`);
    return {
      learn: hasLearn ? make(0, config.learnMinutes, exam - config.learnDeadlineDays) : null,
      reviews: [1, 2, 3].map((k) => make(k, config.reviewMinutes[k - 1], exam - 1)),
    };
  });
  const finals = courses.map((c) => {
    const exam = /** @type {number} */ (exams.get(c.id));
    return record(`${c.id}:final`, c.id, null, 4, config.finalMinutes, exam - 1, ordered.length + /** @type {number} */ (courseIndex.get(c.id)), c.confidence);
  });
  const records = [
    ...chains.flatMap((c) => (c.learn ? [c.learn, ...c.reviews] : c.reviews)),
    ...finals,
  ];

  // Make it lighter: these never enter steps 6-10.
  const removed = new Set(
    lighter
      ? records.filter((r) => !r.locked && r.kind === 3 && r.confidence >= config.skipLearnConfidence).map((r) => r.id)
      : [],
  );

  /** One run of steps 6-10 without the removed items. */
  function runPass() {
    const opened = new Array(days).fill(0);
    /** @type {{id: string, day: number, slotId: string, start: number, courseId: string, used: number}[][]} */
    const byCourse = courses.map(() => []);
    const busy = courses.map(() => new Uint8Array(days));
    for (const s of locked.sessions) {
      const c = courseIndex.get(s.courseId);
      const i = diffDays(today, s.date);
      if (c !== undefined && i >= 0 && i < days) busy[c][i] = 1;
    }
    for (const r of records) {
      r.day = r.locked ? r.lockedDay : null;
      r.sessionId = null;
      r.dropped = !r.locked && removed.has(r.id);
      r.earliest = 0;
    }

    /**
     * Put an item in the first session of its course with room in [from, to],
     * else open a session, preferring a day without one for this course (step 10).
     * @param {Rec} r @param {number} from @param {number} to @param {Set<number>} [taken]
     */
    function place(r, from, to, taken) {
      const last = Math.min(to, days - 1, /** @type {number} */ (exams.get(r.courseId)) - 1);
      if (r.minutes > length) return;
      const list = byCourse[r.course];
      let session = list.find((s) => s.day >= from && s.day <= last && s.used + r.minutes <= length && !(taken && taken.has(s.day)));
      if (!session) {
        let chosen = -1;
        for (let i = from; i <= last; i++) {
          if (buffer.has(i) || (taken && taken.has(i))) continue;
          if (opened[i] >= Math.min(positions[i].length, cap - lockedCount[i])) continue;
          if (!busy[r.course][i]) {
            chosen = i;
            break;
          }
          if (chosen < 0) chosen = i;
        }
        if (chosen < 0) return;
        const position = positions[chosen][opened[chosen]++];
        session = { id: position.id, day: chosen, slotId: position.slotId, start: position.start, courseId: r.courseId, used: 0 };
        const at = list.findIndex((s) => s.day > chosen);
        list.splice(at < 0 ? list.length : at, 0, session);
        busy[r.course][chosen] = 1;
      }
      session.used += r.minutes;
      r.day = session.day;
      r.sessionId = session.id;
    }

    /** Days already holding locked items of the same topic. @param {Rec[]} chain */
    const lockedDays = (chain) => new Set(chain.flatMap((r) => (r.locked && r.lockedDay !== null ? [r.lockedDay] : [])));

    // Step 6: learn items.
    for (const chain of chains) {
      const learn = chain.learn;
      if (!learn || learn.locked) continue;
      const later = chain.reviews.flatMap((r) => (r.locked && r.lockedDay !== null && r.lockedDay >= 0 ? [r.lockedDay] : []));
      place(learn, 0, Math.min(learn.deadline, ...later.map((d) => d - 1)), lockedDays(chain.reviews));
    }

    // Step 7: review targets, and the initial earliest day of every review and final.
    /** @type {{r: Rec, initial: number, chain: (typeof chains)[number]|null, waiting: boolean}[]} */
    const queue = [];
    for (const chain of chains) {
      const learn = chain.learn;
      // A planned learn item with no session holds its reviews back.
      const waiting = !!learn && !learn.locked && learn.day === null;
      const d = learn && learn.day !== null ? learn.day : -1;
      for (const r of chain.reviews) {
        if (r.locked || r.dropped) continue;
        const span = r.deadline - d;
        const full = config.reviewOffsets[config.reviewOffsets.length - 1];
        const offset = config.reviewOffsets[r.kind - 1];
        r.target = d + (d + full > r.deadline ? Math.round((offset * span) / full) : offset);
        const initial = waiting ? 0 : Math.max(r.target, d + 1, 0);
        r.earliest = initial;
        queue.push({ r, initial, chain, waiting });
      }
    }
    for (const r of finals) {
      if (r.locked) continue;
      const initial = Math.max(r.deadline + 1 - config.finalWindowDays, 0);
      r.earliest = initial;
      queue.push({ r, initial, chain: null, waiting: false });
    }

    // Step 9: sort once, then place in that order, applying step 8 as we go.
    queue.sort((a, b) => a.initial - b.initial || a.r.deadline - b.r.deadline || a.r.rank - b.r.rank || a.r.kind - b.r.kind);
    for (const { r, initial, chain, waiting } of queue) {
      if (!chain) {
        place(r, initial, r.deadline);
        continue;
      }
      if (waiting) continue;
      const all = chain.learn ? [chain.learn, ...chain.reviews] : chain.reviews;
      const before = all.filter((p) => p.kind < r.kind);
      const previous = before.filter((p) => !p.dropped && !(p.locked && p.locked.status === 'dropped'));
      const prevDay = Math.max(-1, ...previous.map((p) => p.day ?? -1));
      r.earliest = Math.max(r.target, prevDay + 1, 0);
      if (r.kind > 1 && r.earliest > r.deadline) {
        r.dropped = true;
        continue;
      }
      if (previous.some((p) => !p.locked && p.day === null)) continue;
      const later = all.flatMap((p) => (p.kind > r.kind && p.locked && p.lockedDay !== null && p.lockedDay >= 0 ? [p.lockedDay] : []));
      place(r, r.earliest, Math.min(r.deadline, ...later.map((d) => d - 1)), lockedDays(all));
    }
    return byCourse;
  }

  // Step 11: drop one item at a time until nothing that could still be studied is unplaced.
  let placed = runPass();
  for (;;) {
    const open = (/** @type {Rec} */ r) => !r.locked && !r.dropped && /** @type {number} */ (exams.get(r.courseId)) > 0;
    const short = new Set(records.filter((r) => open(r) && r.sessionId === null).map((r) => r.courseId));
    if (!short.size) break;
    /** @type {Rec|undefined} */
    let victim;
    for (const { kind, confident } of TRIM_ORDER) {
      // An item that step 8 dropped in this pass is still trimmed in its turn,
      // so that a later pass cannot bring it back.
      const candidates = records.filter((r) => !r.locked && !removed.has(r.id) && /** @type {number} */ (exams.get(r.courseId)) > 0 &&
        KINDS[r.kind] === kind && (r.confidence >= config.skipLearnConfidence) === confident);
      // Prefer a course that is short of room, then the lowest-priority topic.
      candidates.sort((a, b) => Number(short.has(b.courseId)) - Number(short.has(a.courseId)) || b.rank - a.rank);
      victim = candidates[0];
      if (victim) break;
    }
    if (!victim) break;
    removed.add(victim.id);
    // Removing an item this pass had already dropped leaves the placement as it is.
    if (!victim.dropped) placed = runPass();
  }

  /** @type {Session[]} */
  const fresh = placed.flat().map((s) => ({
    id: s.id,
    date: dates[s.day],
    slotId: s.slotId,
    start: s.start,
    minutes: length,
    courseId: s.courseId,
    status: 'scheduled',
    originalDate: dates[s.day],
    movedCount: 0,
  }));
  const sessions = [...locked.sessions.map((s) => ({ ...s })), ...fresh]
    .sort((a, b) => compare(a.date, b.date) || a.start - b.start || compare(a.id, b.id));

  /** @type {WorkItem[]} */
  const items = [];
  /** @type {WorkItem[]} */
  const dropped = [];
  for (const item of locked.items) (item.status === 'dropped' ? dropped : items).push({ ...item });
  let newMinutes = 0;
  for (const r of records) {
    if (r.locked) continue;
    (r.dropped ? dropped : items).push({
      id: r.id,
      courseId: r.courseId,
      topicId: r.topicId,
      kind: KINDS[r.kind],
      minutes: r.minutes,
      earliest: addDays(today, r.earliest),
      deadline: addDays(today, r.deadline),
      sessionId: r.sessionId,
      status: r.dropped ? 'dropped' : 'planned',
    });
    if (r.sessionId !== null) newMinutes += r.minutes;
  }

  return {
    sessions,
    items,
    dropped,
    risk: computeRisk([...items, ...dropped], courses),
    bufferDates: [...buffer].sort((a, b) => a - b).map((i) => dates[i]),
    // Stats describe the newly built work only, not locked history.
    stats: { avgMinutesPerDay: days ? Math.round(newMinutes / days) : 0, totalSessions: fresh.length },
  };
}

/**
 * Step 2: expand the weekly template into the session positions of each day.
 * Positions never overlap each other or a locked session, and never reuse a locked id.
 * @param {string[]} dates @param {Slot[]} slots @param {number} nowMinutes
 * @param {number} length @param {number} cap @param {Session[]} lockedSessions
 */
function expandSlots(dates, slots, nowMinutes, length, cap, lockedSessions) {
  const usedIds = new Set(lockedSessions.map((s) => s.id));
  /** @type {{id: string, slotId: string, start: number}[][]} */
  const positions = [];
  /** @type {boolean[]} */
  const hasCapacity = [];
  /** @type {number[]} */
  const lockedCount = [];
  dates.forEach((date, i) => {
    const day = weekday(date);
    const raw = [];
    for (const slot of slots) {
      if (slot.weekday !== day) continue;
      const from = i === 0 ? Math.max(slot.start, nowMinutes) : slot.start;
      const count = Math.floor((slot.end - from) / length);
      for (let n = 0; n < count; n++) raw.push({ slotId: slot.id, n, start: from + n * length });
    }
    raw.sort((a, b) => a.start - b.start || compare(a.slotId, b.slotId));
    const held = lockedSessions.filter((s) => s.date === date);
    const taken = held.map((s) => ({ start: s.start, end: s.start + s.minutes }));
    const free = [];
    for (const p of raw) {
      const end = p.start + length;
      if (taken.some((t) => p.start < t.end && end > t.start)) continue;
      let n = p.n;
      while (usedIds.has(`${date}:${p.slotId}:${n}`)) n++;
      const id = `${date}:${p.slotId}:${n}`;
      usedIds.add(id);
      taken.push({ start: p.start, end });
      free.push({ id, slotId: p.slotId, start: p.start });
    }
    positions.push(free);
    hasCapacity.push(cap >= 1 && raw.length > 0);
    lockedCount.push(held.length);
  });
  return { positions, hasCapacity, lockedCount };
}
