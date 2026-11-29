// Regression tests for the plan screens (src/ui/screens/planScreens.mjs).
// Spec anchors:
//   §8  screens, routing and layout: setup step 4 (plan preview) and "Make it lighter".
//   §13 testing strategy: plain Node test with a fake document, no browser.
// The fake DOM here is strict like a real one: appendChild throws on anything that is not a node.
// The pilot crashed at step 4 because show() passed `false` (from `lighter && el(...)`) to
// appendChild; permissive fakes elsewhere accepted it, so no test caught it.
import { assert } from './_assert.mjs';
import { createMemoryAdapter } from '../src/data/memory.mjs';
import { SCHEMA } from '../src/data/schema.mjs';
import { confirmConsent } from '../src/services/consentService.mjs';
import * as setup from '../src/services/setupService.mjs';
import { addDays, todayLocal } from '../src/core/dates.mjs';
import { renderPlanPreview } from '../src/ui/screens/planScreens.mjs';

function strictDocument() {
  const isNode = (n) => n !== null && typeof n === 'object' && typeof n.nodeType === 'number';
  const base = (props) => ({
    childNodes: [],
    appendChild(child) {
      if (!isNode(child)) throw new TypeError("Failed to execute 'appendChild' on 'Node': parameter 1 is not of type 'Node'.");
      this.childNodes.push(child);
      return child;
    },
    get textContent() { return this.childNodes.map((c) => c.textContent).join(''); },
    set textContent(v) { this.childNodes = v ? [{ nodeType: 3, textContent: String(v) }] : []; },
    ...props,
  });
  const doc = {
    createElement(tag) {
      return base({
        nodeType: 1, tagName: tag, className: '', attributes: {}, listeners: {},
        style: { setProperty() {} },
        setAttribute(name, value) { this.attributes[name] = value; },
        addEventListener(type, fn) { this.listeners[type] = fn; },
      });
    },
    createTextNode(text) { return { nodeType: 3, textContent: String(text) }; },
  };
  return doc;
}

const find = (node, pred) => {
  if (pred(node)) return node;
  for (const c of node.childNodes ?? []) { const hit = find(c, pred); if (hit) return hit; }
  return null;
};
const buttonNamed = (root, label) => find(root, (n) => n.tagName === 'button' && n.textContent === label);
const settle = () => new Promise((r) => setTimeout(r, 20));

const now = Date.now();
const today = todayLocal(new Date(now));
const adapter = createMemoryAdapter(SCHEMA);
await confirmConsent(adapter, { agreed: true, participantCode: 'P01' }, now);
await setup.startOnboarding(adapter, now);
const courseId = crypto.randomUUID();
await setup.saveFinals(adapter, {
  courses: [{ id: courseId, name: 'Biology', color: 'orange', examDate: addDays(today, 21), confidence: 3, createdAt: now }],
  topics: ['Cells', 'Genetics', 'Evolution'].map((name, order) => ({ id: crypto.randomUUID(), name, courseId, order })),
}, now);
await setup.saveAvailability(adapter, {
  slots: [1, 2, 3, 4, 5].map((weekday) => ({ id: crypto.randomUUID(), weekday, start: 960, end: 1020 })),
  maxSessionsPerDay: 2,
}, now);

const document = strictDocument();
const root = document.createElement('main');
let error = null;
try {
  await renderPlanPreview(root, { adapter, document, now: () => now, navigate() {} });
} catch (e) { error = e; }
assert(error === null, `§8 step 4 plan preview renders in a strict DOM (got: ${error?.message})`);
assert(root.textContent.includes('Your plan'), '§8 the plan preview shows its heading');
const lighter = buttonNamed(root, 'Make it lighter');
assert(lighter, '§8 the plan preview offers "Make it lighter"');
assert(buttonNamed(root, 'Commit'), '§8 the plan preview offers "Commit"');

if (lighter) {
  lighter.listeners.click?.({ preventDefault() {} });
  await settle();
  assert(root.textContent.includes('Lighter plan'), '§8 "Make it lighter" renders the lighter preview in a strict DOM');
  assert(!buttonNamed(root, 'Make it lighter'), '§8 the lighter preview no longer offers "Make it lighter"');
}
