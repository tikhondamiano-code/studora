// @ts-check
import { h } from '../h.mjs';
import { todayLocal } from '../../core/dates.mjs';
import { getMeta } from '../../data/repos.mjs';
import {
  validateFinals, validateAvailability, validateIfThen,
  saveFinals, saveAvailability, saveIfThen, startOnboarding,
} from '../../services/setupService.mjs';

/**
 * @typedef {Object} SetupDeps
 * @property {any} adapter
 * @property {() => number|Date} [now]
 * @property {(hash: string) => void} [navigate]
 * @property {Document} [document]
 */

const COLORS = ['orange', 'blue', 'teal', 'grey'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const OBSTACLES = [
  ['phone', 'My phone distracts me'],
  ['tired', 'I feel too tired'],
  ['forgot', 'I forget'],
  ['busy', 'Other things come up'],
  ['other', 'Something else'],
];

/** @param {SetupDeps} deps */
function tools(deps) {
  const el = (/** @type {string} */ tag, /** @type {any} */ props, /** @type {any[]} */ ...children) =>
    h(tag, deps.document ? { ...props, document: deps.document } : props, ...children);
  const now = () => Number(deps.now ? deps.now() : Date.now());
  const go = (/** @type {string} */ hash) => {
    if (deps.navigate) deps.navigate(hash);
    else globalThis.location.hash = hash;
  };
  const alert = el('p', { role: 'alert', class: 'form-error' });
  const show = (/** @type {string} */ text) => { alert.textContent = text; };
  const failed = () => show('Could not save. Please try again.');
  /** @type {Promise<any>} */
  let queue = Promise.resolve();
  // Saves run one after another, so an older save never lands on top of a newer one.
  const enqueue = (/** @type {() => Promise<any>} */ task) => {
    const next = queue.then(task);
    queue = next.catch(failed);
    return queue;
  };
  const button = (/** @type {string} */ label, /** @type {() => any} */ onClick, /** @type {string} */ kind = '') =>
    el('button', kind ? { type: 'button', class: kind, onClick } : { type: 'button', onClick }, label);
  // "Step n of 4" with a progress bar, as in the mockups.
  const stepHead = (/** @type {number} */ n) => el('div', { class: 'step-head' },
    el('p', { class: 'eyebrow' }, `Step ${n} of 4`),
    el('div', { class: `progress progress-${n}`, 'aria-hidden': 'true' }, el('span', null)));
  const field = (/** @type {string} */ label, /** @type {any} */ control) =>
    el('label', { class: 'field' }, el('span', null, label), control);
  const select = (/** @type {[any, string][]} */ options, /** @type {any} */ value, /** @type {(v: string) => void} */ onValue) =>
    el('select', { onChange: (/** @type {any} */ e) => onValue(e.target.value) },
      options.map(([key, text]) => el('option', { value: String(key), selected: key === value }, text)));
  const input = (/** @type {string} */ type, /** @type {string} */ value, /** @type {(v: string) => void} */ onValue) =>
    el('input', { type, value, onInput: (/** @type {any} */ e) => onValue(e.target.value) });
  // Continue: check the step, save it, then move on only if the save worked.
  const proceed = (/** @type {string[]} */ errors, /** @type {() => Promise<any>} */ task, /** @type {string} */ hash) => {
    show(errors.join(' '));
    if (errors.length > 0) return Promise.resolve();
    return enqueue(async () => {
      await task();
      go(hash);
    });
  };
  return { el, now, go, alert, show, failed, enqueue, button, field, select, input, proceed, stepHead };
}

/** @param {any} root @param {any} node */
function mount(root, node) {
  root.textContent = '';
  root.appendChild(node);
}

/** @param {number} minutes */
function toTime(minutes) {
  if (!Number.isInteger(minutes)) return '';
  const pad = (/** @type {number} */ n) => String(n).padStart(2, '0');
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}

/** @param {string} text @returns {number|null} */
function fromTime(text) {
  const [hours, minutes] = text.split(':').map(Number);
  return Number.isInteger(hours) && Number.isInteger(minutes) ? hours * 60 + minutes : null;
}

/** @param {any} root @param {SetupDeps} deps */
export function renderWelcome(root, deps) {
  const t = tools(deps);
  let busy = false;
  const start = async () => {
    if (busy) return;
    busy = true;
    try {
      await startOnboarding(deps.adapter, t.now());
      t.go('#/setup/finals');
    } catch {
      busy = false;
      t.failed();
    }
  };
  mount(root, t.el('section', { class: 'screen' },
    t.el('h1', null, 'Welcome to Studora'),
    t.el('p', null, 'Tell us about your finals and when you are free. You get a day-by-day study plan.'),
    t.button('Get started', start, 'primary'),
    t.alert));
}

/** @param {any} root @param {SetupDeps} deps */
export async function renderFinals(root, deps) {
  const t = tools(deps);
  const [savedCourses, savedTopics] = await Promise.all([
    deps.adapter.getAll('courses'), deps.adapter.getAll('topics'),
  ]);
  const blankTopic = () => ({ id: crypto.randomUUID(), name: '' });
  const blankCourse = (/** @type {number} */ index) => ({
    id: crypto.randomUUID(), name: '', color: COLORS[index % COLORS.length],
    examDate: '', confidence: 3, createdAt: t.now(), topics: [blankTopic()],
  });
  /** @type {any[]} */
  const draft = [...savedCourses]
    .sort((a, b) => a.createdAt - b.createdAt)
    .map((course) => ({
      ...course,
      topics: savedTopics
        .filter((/** @type {any} */ topic) => topic.courseId === course.id)
        .sort((/** @type {any} */ a, /** @type {any} */ b) => a.order - b.order)
        .map((/** @type {any} */ topic) => ({ id: topic.id, name: topic.name })),
    }));
  if (draft.length === 0) draft.push(blankCourse(0));

  const snapshot = (/** @type {boolean} */ namedOnly) => ({
    courses: draft.map(({ topics, ...course }) => ({ ...course })),
    topics: draft.flatMap((course) => course.topics
      .filter((/** @type {any} */ topic) => !namedOnly || topic.name.trim() !== '')
      .map((/** @type {any} */ topic, /** @type {number} */ order) => ({ ...topic, courseId: course.id, order }))),
  });
  const save = () => {
    const data = snapshot(false);
    return t.enqueue(() => saveFinals(deps.adapter, data, t.now()));
  };
  const changed = () => { save(); draw(); };
  const next = () => {
    const data = snapshot(true);
    const errors = validateFinals(data.courses, data.topics, todayLocal(new Date(t.now()))).errors;
    if (data.courses.some((course) => course.name.trim() === '')) errors.push('Give each class a name.');
    return t.proceed(errors, () => saveFinals(deps.adapter, data, t.now()), '#/setup/availability');
  };

  const courseCard = (/** @type {any} */ course) => t.el('fieldset', { class: 'card' },
    t.field('Class', t.input('text', course.name, (v) => { course.name = v; save(); })),
    t.field('Exam date', t.input('date', course.examDate, (v) => { course.examDate = v; save(); })),
    t.field('Confidence (1 low, 5 high)', t.select(
      [1, 2, 3, 4, 5].map((n) => [n, String(n)]), course.confidence,
      (v) => { course.confidence = Number(v); save(); })),
    course.topics.map((/** @type {any} */ topic) => t.el('div', { class: 'row' },
      t.field('Topic', t.input('text', topic.name, (v) => { topic.name = v; save(); })),
      t.button('Remove topic', () => { course.topics.splice(course.topics.indexOf(topic), 1); changed(); }, 'quiet'))),
    t.button('Add topic', () => { course.topics.push(blankTopic()); changed(); }),
    t.button('Remove class', () => { draft.splice(draft.indexOf(course), 1); changed(); }, 'quiet'));

  function draw() {
    mount(root, t.el('section', { class: 'screen' },
      t.stepHead(1),
      t.el('h1', null, 'Add your finals'),
      draft.map(courseCard),
      t.button('Add class', () => { draft.push(blankCourse(draft.length)); changed(); }),
      t.alert,
      t.button('Continue', next, 'primary')));
  }
  draw();
}

/** @param {any} root @param {SetupDeps} deps */
export async function renderAvailability(root, deps) {
  const t = tools(deps);
  /** @type {any[]} */
  const slots = (await deps.adapter.getAll('slots'))
    .sort((/** @type {any} */ a, /** @type {any} */ b) => a.weekday - b.weekday || a.start - b.start);
  let maxSessionsPerDay = (await getMeta(deps.adapter, 'maxSessionsPerDay')) ?? 2;

  const snapshot = () => ({ slots: slots.map((slot) => ({ ...slot })), maxSessionsPerDay });
  const save = () => {
    const data = snapshot();
    return t.enqueue(() => saveAvailability(deps.adapter, data, t.now()));
  };
  const changed = () => { save(); draw(); };
  const next = () => {
    const data = snapshot();
    return t.proceed(validateAvailability(data.slots).errors,
      () => saveAvailability(deps.adapter, data, t.now()), '#/setup/if-then');
  };
  const add = () => {
    slots.push({ id: crypto.randomUUID(), weekday: 1, start: 16 * 60, end: 17 * 60 });
    changed();
  };

  const row = (/** @type {any} */ slot) => t.el('div', { class: 'row slot-row' },
    t.field('Day', t.select(DAYS.map((name, i) => [i, name]), slot.weekday,
      (v) => { slot.weekday = Number(v); save(); })),
    t.field('From', t.input('time', toTime(slot.start), (v) => { slot.start = fromTime(v); save(); })),
    t.field('To', t.input('time', toTime(slot.end), (v) => { slot.end = fromTime(v); save(); })),
    t.button('Remove time', () => { slots.splice(slots.indexOf(slot), 1); changed(); }, 'quiet'));

  function draw() {
    mount(root, t.el('section', { class: 'screen' },
      t.stepHead(2),
      t.el('h1', null, 'When you’re free'),
      slots.map(row),
      t.button('Add time', add),
      t.field('Most sessions in one day', t.select(
        [1, 2, 3].map((n) => [n, String(n)]), maxSessionsPerDay,
        (v) => { maxSessionsPerDay = Number(v); save(); })),
      t.alert,
      t.button('Continue', next, 'primary')));
  }
  draw();
}

/** @param {any} root @param {SetupDeps} deps */
export async function renderIfThen(root, deps) {
  const t = tools(deps);
  const saved = (await deps.adapter.getAll('ifThenPlans')).find((/** @type {any} */ p) => p.active);
  const plan = {
    id: crypto.randomUUID(), wish: '', obstacle: OBSTACLES[0][0], ifText: '', thenText: '', ...saved,
  };
  const save = () => {
    const data = { ...plan };
    return t.enqueue(() => saveIfThen(deps.adapter, data, t.now()));
  };
  const text = (/** @type {'wish'|'ifText'|'thenText'} */ key) =>
    t.input('text', plan[key], (v) => { plan[key] = v; save(); });
  const next = () => {
    const data = { ...plan };
    return t.proceed(validateIfThen(data).errors,
      () => saveIfThen(deps.adapter, data, t.now()), '#/setup/plan');
  };
  mount(root, t.el('section', { class: 'screen' },
    t.stepHead(3),
    t.el('h1', null, 'Your if-then plan'),
    t.field('My goal', text('wish')),
    t.field('What might get in the way', t.select(
      OBSTACLES.map(([key, label]) => [key, label]), plan.obstacle,
      (v) => { plan.obstacle = v; save(); })),
    t.field('If', text('ifText')),
    t.field('Then I will', text('thenText')),
    t.alert,
    t.button('Continue', next, 'primary')));
}
