// @ts-check
import { h } from '../h.mjs';
import { sessionTitle } from '../../core/plan.mjs';
import { computeRisk } from '../../core/risk.mjs';
import { addDays, weekday, todayLocal } from '../../core/dates.mjs';
import { validateFinals, validateAvailability } from '../../services/setupService.mjs';
import { previewPlan, commitPlan, editAfterCommit } from '../../services/planService.mjs';
import { getCatchUpDates } from '../../services/recoveryService.mjs';
import { getMeta } from '../../data/repos.mjs';

/**
 * @typedef {Object} PlanScreenDeps
 * @property {any} adapter
 * @property {() => number} [now]
 * @property {(hash: string) => void} [navigate]
 * @property {() => Promise<boolean>} [persist]
 * @property {Document} [document]
 */

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const COLORS = ['orange', 'blue', 'teal', 'grey'];
const KINDS = ['learn', 'review1', 'review2', 'review3', 'final'];

/** @param {any} root @param {PlanScreenDeps} deps */
function tools(root, deps) {
  const document = deps.document ?? root.ownerDocument;
  return {
    el: (/** @type {string} */ tag, /** @type {any} */ props, /** @type {any[]} */ ...children) =>
      h(tag, document ? { ...props, document } : props, ...children),
    now: () => (deps.now ? deps.now() : Date.now()),
    // Like h(): conditional children (`flag && el(...)`) yield false/null, which a real DOM rejects.
    show: (/** @type {any[]} */ ...nodes) => {
      root.textContent = '';
      for (const node of nodes.flat(Infinity)) {
        if (node && typeof node === 'object') root.appendChild(node);
      }
    },
  };
}

/** @param {number} minutes */
const clockText = (minutes) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/** @param {string} text */
function parseClock(text) {
  const match = /^(\d{1,2}):(\d{2})/.exec(text);
  return match ? Number(match[1]) * 60 + Number(match[2]) : NaN;
}

const CATCH_UP = 'Catch-up day (empty unless you miss one)';

/**
 * Week-by-week list of sessions; weeks start on Monday. Empty catch-up days are listed too,
 * so a free day with no sessions is explained rather than looking like a gap.
 * @param {any} el @param {any} plan @param {string[]} [catchUp]
 */
function weekList(el, { sessions, items, courses, topics }, catchUp = []) {
  /** @type {Map<string, any[]>} */
  const weeks = new Map();
  const busy = new Set(sessions.map((/** @type {any} */ s) => s.date));
  const lastSession = sessions.reduce((/** @type {string} */ m, /** @type {any} */ s) => (s.date > m ? s.date : m), '');
  const empties = catchUp.filter((d) => !busy.has(d) && d <= lastSession)
    .map((date) => ({ date, start: -1, catchUp: true }));
  const ordered = [...sessions, ...empties].sort((a, b) => a.date.localeCompare(b.date) || a.start - b.start);
  for (const session of ordered) {
    const monday = addDays(session.date, -((weekday(session.date) + 6) % 7));
    const list = weeks.get(monday) ?? [];
    list.push(session);
    weeks.set(monday, list);
  }
  const row = (/** @type {any} */ session) => {
    if (session.catchUp) {
      return el('li', { class: 'catch-up' },
        el('span', null, `${DAYS[weekday(session.date)]} ${session.date}`), CATCH_UP);
    }
    const own = items.filter((/** @type {any} */ i) => i.sessionId === session.id)
      .sort((/** @type {any} */ a, /** @type {any} */ b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind));
    const course = courses.find((/** @type {any} */ c) => c.id === session.courseId);
    const title = own.length && course ? sessionTitle(own, topics, courses) : 'Study session';
    const others = own.slice(1).map((/** @type {any} */ item) => el('li', null, sessionTitle([item], topics, courses)));
    return el('li', { class: ['session', course && `course-${course.color}`] },
      el('span', null, `${DAYS[weekday(session.date)]} ${session.date}, ${clockText(session.start)}`),
      el('strong', null, course && el('span', { class: `chip course-${course.color}` }, course.name), ' ', title),
      session.status !== 'scheduled' && el('span', { class: 'status' }, session.status.replace('_', ' ')),
      course && others.length > 0 && el('ul', null, others));
  };
  if (!weeks.size) return el('p', null, 'No sessions planned yet.');
  return el('div', { class: 'weeks' }, [...weeks].map(([monday, list]) =>
    el('section', { class: 'week' }, el('h2', null, `Week of ${monday}`), el('ul', null, list.map(row)))));
}

/** @param {any} el @param {any[]} courses @param {Object<string, string>} risk */
function riskList(el, courses, risk) {
  return el('ul', { class: 'risk' }, courses.map((c) =>
    el('li', null, `${c.name}: ${risk[c.id] === 'at_risk' ? 'at risk' : 'on track'}`)));
}

/**
 * Step 4 of setup: preview, Make it lighter, Commit.
 * @param {any} root @param {PlanScreenDeps} deps
 */
export async function renderPlanPreview(root, deps) {
  const { el, now, show } = tools(root, deps);
  const message = el('p', { class: 'error', role: 'alert' });
  let busy = false;

  /** @param {() => Promise<void>} action */
  const run = async (action) => {
    if (busy) return;
    busy = true;
    try {
      await action();
    } catch {
      message.textContent = 'Something went wrong. Please try again.';
    }
    busy = false;
  };

  /** @param {boolean} lighter */
  const draw = async (lighter) => {
    const plan = await previewPlan(deps.adapter, { now: now(), lighter });
    const perDay = Math.round(plan.stats.avgMinutesPerDay);
    show(
      el('div', { class: 'step-head' },
        el('p', { class: 'eyebrow' }, 'Step 4 of 4'),
        el('div', { class: 'progress progress-4', 'aria-hidden': 'true' }, el('span', null))),
      el('h1', null, 'Your plan'),
      el('p', null, `About ${perDay} minutes per day, ${plan.stats.totalSessions} sessions.`),
      lighter && el('p', null, `Lighter plan. Before: about ${Math.round(plan.minutesPerDayBefore)} minutes per day.`),
      riskList(el, plan.courses, plan.risk),
      weekList(el, plan, plan.bufferDates ?? []),
      message,
      el('button', {
        type: 'button',
        class: 'primary',
        onClick: () => run(async () => {
          await commitPlan(deps.adapter, { now: now(), lighter, persist: deps.persist });
          deps.navigate?.('#/today');
        }),
      }, 'Commit'),
      !lighter && el('button', { type: 'button', class: 'quiet', onClick: () => run(() => draw(true)) }, 'Make it lighter'),
    );
  };

  await draw(false);
}

/**
 * Full plan: week-by-week list with editing of courses, topics and slots.
 * @param {any} root @param {PlanScreenDeps} deps
 */
export async function renderFullPlan(root, deps) {
  const { el, now, show } = tools(root, deps);
  const { adapter } = deps;
  const sessions = await adapter.getAll('sessions');
  const items = await adapter.getAll('workItems');
  const catchUp = await getCatchUpDates(adapter, now());
  const savedLimit = (await getMeta(adapter, 'maxSessionsPerDay')) ?? 2;
  const saved = {
    courses: await adapter.getAll('courses'),
    topics: await adapter.getAll('topics'),
    slots: await adapter.getAll('slots'),
  };
  const draft = {
    courses: saved.courses.map((/** @type {any} */ c) => ({ ...c })),
    topics: saved.topics.map((/** @type {any} */ t) => ({ ...t })).sort((/** @type {any} */ a, /** @type {any} */ b) => a.order - b.order),
    // Storage returns slots in id order (random UUIDs); show them Sunday→Saturday like setup does.
    slots: saved.slots.map((/** @type {any} */ s) => ({ ...s }))
      .sort((/** @type {any} */ a, /** @type {any} */ b) => a.weekday - b.weekday || a.start - b.start),
    maxSessionsPerDay: savedLimit,
  };
  const message = el('p', { class: 'error', role: 'alert' });
  let saving = false;

  /** @param {string} label @param {string} type @param {string} value @param {(value: string) => void} set */
  const field = (label, type, value, set) => el('label', null, label,
    el('input', { type, value, onChange: (/** @type {any} */ e) => set(e.target.value) }));

  /** @param {string} label @param {[number, string][]} options @param {number} value @param {(value: number) => void} set */
  const choice = (label, options, value, set) => el('label', null, label,
    el('select', { onChange: (/** @type {any} */ e) => set(Number(e.target.value)) },
      options.map(([key, text]) => el('option', { value: String(key), selected: key === value }, text))));

  /** @param {string} label @param {() => void} action */
  const button = (label, action, kind = '') => el('button', kind ? { type: 'button', class: kind, onClick: action } : { type: 'button', onClick: action }, label);

  const courseEditor = (/** @type {any} */ course) => el('fieldset', null,
    field('Class', 'text', course.name, (v) => { course.name = v.trim(); }),
    field('Exam date', 'date', course.examDate, (v) => { course.examDate = v; }),
    choice('Confidence', [1, 2, 3, 4, 5].map((n) => [n, String(n)]), course.confidence, (v) => { course.confidence = v; }),
    draft.topics.filter((/** @type {any} */ t) => t.courseId === course.id).map((/** @type {any} */ topic) => el('div', null,
      field('Topic', 'text', topic.name, (v) => { topic.name = v.trim(); }),
      button('Remove topic', () => { draft.topics = draft.topics.filter((/** @type {any} */ t) => t !== topic); draw(); }, 'quiet'))),
    button('Add topic', () => {
      const orders = draft.topics.filter((/** @type {any} */ t) => t.courseId === course.id).map((/** @type {any} */ t) => t.order);
      draft.topics.push({ id: crypto.randomUUID(), courseId: course.id, name: '', order: Math.max(-1, ...orders) + 1 });
      draw();
    }),
    button('Remove class', () => {
      draft.courses = draft.courses.filter((/** @type {any} */ c) => c !== course);
      draft.topics = draft.topics.filter((/** @type {any} */ t) => t.courseId !== course.id);
      draw();
    }, 'quiet'));

  const slotEditor = (/** @type {any} */ slot) => el('fieldset', null,
    choice('Day', DAYS.map((name, n) => [n, name]), slot.weekday, (v) => { slot.weekday = v; }),
    field('From', 'time', clockText(slot.start), (v) => { slot.start = parseClock(v); }),
    field('To', 'time', clockText(slot.end), (v) => { slot.end = parseClock(v); }),
    button('Remove time', () => { draft.slots = draft.slots.filter((/** @type {any} */ s) => s !== slot); draw(); }, 'quiet'));

  /** Continue rules for what changed; finished exams that were not edited stay valid. */
  const problems = () => {
    const today = todayLocal(new Date(now()));
    const changed = draft.courses.filter((/** @type {any} */ c) =>
      saved.courses.find((/** @type {any} */ s) => s.id === c.id)?.examDate !== c.examDate);
    /** @type {string[]} */
    const errors = [];
    if ([...draft.courses, ...draft.topics].some((r) => !r.name)) errors.push('Every class and topic needs a name.');
    if (!draft.courses.length) errors.push('Keep at least one class.');
    if (changed.length) {
      const check = validateFinals(changed, draft.topics, today);
      if (!check.ok) errors.push(...check.errors.map(String));
    }
    const slots = validateAvailability(draft.slots);
    if (!slots.ok) errors.push(...slots.errors.map(String));
    return errors;
  };

  const save = async () => {
    if (saving) return;
    const errors = problems();
    if (errors.length) {
      message.textContent = errors.join(' ');
      return;
    }
    saving = true;
    try {
      await editAfterCommit(adapter, draft, now());
      await renderFullPlan(root, deps);
    } catch {
      saving = false;
      message.textContent = 'Your changes were not saved. Please try again.';
    }
  };

  function draw() {
    show(
      el('h1', null, 'Your plan'),
      riskList(el, saved.courses, computeRisk(items, saved.courses)),
      weekList(el, { sessions, items, courses: saved.courses, topics: saved.topics }, catchUp),
      el('h2', null, 'Classes and topics'),
      el('div', null, draft.courses.map(courseEditor)),
      button('Add class', () => {
        const today = todayLocal(new Date(now()));
        draft.courses.push({
          id: crypto.randomUUID(), name: '', color: COLORS[draft.courses.length % COLORS.length],
          examDate: addDays(today, 14), confidence: 3,
        });
        draw();
      }),
      el('h2', null, 'When you are free'),
      el('div', null, draft.slots.map(slotEditor)),
      button('Add time', () => {
        draft.slots.push({ id: crypto.randomUUID(), weekday: 1, start: 960, end: 1020 });
        draw();
      }),
      // Raising this is one of the recovery screen's at-risk options.
      choice('Most sessions in one day', [1, 2, 3].map((n) => [n, String(n)]), draft.maxSessionsPerDay,
        (v) => { draft.maxSessionsPerDay = v; }),
      message,
      el('button', { type: 'button', class: 'primary', onClick: save }, 'Save changes'),
    );
  }

  draw();
}
