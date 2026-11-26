// Tests for module `h` (src/ui/h.mjs and src/ui/store.mjs).
// Spec anchors:
//   §8  screens, routing and layout: the element helper and store that screens build on.
//   §12 non-functional requirements: text only as text, styles only through element.style.
//   §13 testing strategy: plain Node test using assert() and a fake document, no browser.
import { assert } from './_assert.mjs';
import { readFileSync } from 'node:fs';
import { h } from '../src/ui/h.mjs';
import { createStore } from '../src/ui/store.mjs';

function fakeDocument() {
  return {
    createElement(tag) {
      const node = {
        nodeType: 1,
        tagName: tag,
        className: '',
        childNodes: [],
        attributes: {},
        listeners: {},
        style: {
          custom: {},
          setProperty(name, value) { this.custom[name] = value; },
        },
        appendChild(child) { this.childNodes.push(child); return child; },
        setAttribute(name, value) { this.attributes[name] = value; },
        addEventListener(type, fn) { this.listeners[type] = fn; },
      };
      return node;
    },
    createTextNode(text) {
      return { nodeType: 3, textContent: text };
    },
  };
}

function throws(fn) {
  try { fn(); } catch { return true; }
  return false;
}

const document = fakeDocument();

// §12: strings become text nodes, never markup
const hostile = '<img src=x onerror=alert(1)>';
const p = h('p', { document }, hostile, 7);
assert(p.tagName === 'p', '§8 h creates the requested element');
assert(p.childNodes.length === 2, '§12 h appends one node per text child');
assert(p.childNodes[0].nodeType === 3 && p.childNodes[0].textContent === hostile, '§12 a string child is a text node holding the exact string');
assert(p.childNodes[1].nodeType === 3 && p.childNodes[1].textContent === '7', '§12 a number child is a text node');

// §8: nested, array and empty children
const item = h('li', { document }, 'one');
const list = h('ul', { document }, [item, [null, undefined, false, true]], 0);
assert(list.childNodes.length === 2 && list.childNodes[0] === item, '§8 h flattens arrays, keeps nodes and skips empty children');
assert(list.childNodes[1].textContent === '0', '§8 h renders zero as text');
assert(throws(() => h('p', { document }, { text: 'x' })), '§12 h rejects a child that is not text or a node');

// §8: class, event and attribute props
let clicks = 0;
const button = h('button', {
  document,
  class: ['primary', false, 'wide'],
  onClick: () => { clicks += 1; },
  type: 'button',
  disabled: false,
  hidden: true,
  'aria-pressed': false,
});
assert(button.className === 'primary wide', '§8 h joins class names');
assert(h('div', { document, className: 'card' }).className === 'card', '§8 h accepts className');
assert(typeof button.listeners.click === 'function', '§8 h adds onClick as a click listener');
button.listeners.click();
assert(clicks === 1, '§8 the listener is the function passed in');
assert(button.attributes.type === 'button', '§8 h sets plain attributes');
assert(!('disabled' in button.attributes) && button.attributes.hidden === '', '§8 h handles boolean attributes');
assert(button.attributes['aria-pressed'] === 'false', '§12 h writes a false aria state as a word');
assert(!('document' in button.attributes) && !('onClick' in button.attributes), '§8 document and event props are not attributes');
assert(throws(() => h('button', { document, onclick: 'alert(1)' })), '§12 h rejects a string event handler');
assert(throws(() => h('iframe', { document, srcdoc: '<p></p>' })), '§12 h rejects a markup string prop');
const input = h('input', { document, value: 'P07', checked: false });
assert(input.value === 'P07' && input.checked === false, '§8 h assigns value and checked as properties');

// §12: styles only through element.style
const styled = h('div', { document, style: { width: '50%', '--progress': 0.5, color: null } });
assert(styled.style.width === '50%', '§12 h assigns element.style properties');
assert(styled.style.custom['--progress'] === '0.5', '§12 h sets custom properties on element.style');
assert(!('color' in styled.style) && !('style' in styled.attributes), '§12 h sets no style attribute and skips empty styles');
assert(throws(() => h('div', { document, style: 'color: red' })), '§12 h rejects a style string');

// §13: the global document is read only when h is called
const hadDocument = Object.prototype.hasOwnProperty.call(globalThis, 'document');
const savedDocument = globalThis.document;
try {
  globalThis.document = undefined;
  assert(throws(() => h('div', null)), '§13 h reports a missing document');
  globalThis.document = fakeDocument();
  const fromGlobal = h('span', null, 'hi');
  assert(fromGlobal.tagName === 'span' && fromGlobal.childNodes[0].textContent === 'hi', '§13 h falls back to the global document at call time');
} finally {
  if (hadDocument) globalThis.document = savedDocument;
  else delete globalThis.document;
}

// §8: store get, set and subscribe/notify
const first = { count: 0 };
const store = createStore(first);
assert(store.get() === first, '§8 store.get returns the initial value');
const seen = [];
const unsubscribe = store.subscribe((value, previous) => seen.push([value.count, previous.count]));
assert(seen.length === 0, '§8 subscribing does not notify by itself');
store.set({ count: 1 });
assert(store.get().count === 1, '§8 store.set replaces the value');
assert(seen.length === 1 && seen[0][0] === 1 && seen[0][1] === 0, '§8 subscribers get the new and previous values');
store.set((current) => ({ count: current.count + 1 }));
assert(store.get().count === 2 && seen.length === 2, '§8 store.set accepts an updater function');
store.set(store.get());
assert(seen.length === 2, '§8 setting the same value does not notify');
unsubscribe();
unsubscribe();
store.set({ count: 3 });
assert(seen.length === 2, '§8 an unsubscribed listener is not called');

const counter = createStore(0);
const a = [];
const b = [];
counter.subscribe((value) => { a.push(value); if (value === 1) counter.set(2); });
counter.subscribe((value) => b.push(value));
counter.set(1);
assert(a.join() === '1,2' && b.join() === '2', '§8 a set inside a listener never delivers a stale value afterwards');

const removal = createStore(0);
let removedCalls = 0;
let stop = () => {};
removal.subscribe(() => stop());
stop = removal.subscribe(() => { removedCalls += 1; });
removal.set(1);
assert(removedCalls === 0, '§8 a listener removed during notify is not called');

// §12: static safety checks on the files this module owns
for (const file of ['../src/ui/h.mjs', '../src/ui/store.mjs']) {
  const source = readFileSync(new URL(file, import.meta.url), 'utf8');
  assert(source.startsWith('// @ts-check'), `§12 ${file} starts with // @ts-check`);
  for (const banned of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', "setAttribute('style'", 'eval(', 'new Function(', 'fetch(']) {
    assert(!source.includes(banned), `§12 ${file} does not contain ${banned}`);
  }
}
