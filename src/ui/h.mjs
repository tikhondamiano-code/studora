// @ts-check
// Small DOM element helper (spec §8 screens build with it; §12 security: text stays text,
// styles go through element.style only).

/**
 * Builds one element. Nothing touches a document until this is called.
 *
 * Props:
 * - `document`: the document to build with (defaults to the global one)
 * - `class` / `className`: a string, or an array whose falsy entries are ignored
 * - `style`: an object of style properties; names starting with `--` are custom properties
 * - `on<Event>`: a function added as an event listener (`onClick` listens for `click`)
 * - `value`, `checked`, `selected`: assigned as element properties
 * - anything else: set as an attribute (`true` gives an empty attribute; `false` omits it,
 *   except on `aria-*` and `data-*`, where booleans are written as words)
 *
 * Children: strings and numbers become text nodes, nodes are appended as they are, arrays are
 * flattened, and `null`, `undefined` and booleans are skipped.
 *
 * @param {string} tag
 * @param {Object<string, any>|null} [props]
 * @param {...any} children
 * @returns {any}
 */
export function h(tag, props, ...children) {
  const options = props || {};
  const doc = options.document || globalThis.document;
  if (!doc) throw new Error('h: no document available');
  const element = doc.createElement(tag);
  appendChildren(doc, element, children);
  // Props go on after children so that a select can take its value from its options.
  for (const [name, value] of Object.entries(options)) {
    if (name !== 'document') applyProp(element, name, value);
  }
  return element;
}

/**
 * @param {any} doc
 * @param {any} parent
 * @param {any[]} children
 */
function appendChildren(doc, parent, children) {
  for (const child of children) {
    if (child === null || child === undefined || typeof child === 'boolean') continue;
    if (Array.isArray(child)) {
      appendChildren(doc, parent, child);
    } else if (typeof child === 'string' || typeof child === 'number') {
      parent.appendChild(doc.createTextNode(String(child)));
    } else if (typeof child === 'object' && typeof child.nodeType === 'number') {
      parent.appendChild(child);
    } else {
      throw new TypeError('h: a child must be a string, number, node or array');
    }
  }
}

/**
 * @param {any} element
 * @param {string} name
 * @param {any} value
 */
function applyProp(element, name, value) {
  if (value === null || value === undefined) return;
  const lower = name.toLowerCase();
  if (lower === 'class' || lower === 'classname') {
    if (value === false) return;
    element.className = Array.isArray(value) ? value.filter(Boolean).join(' ') : String(value);
  } else if (lower === 'style') {
    applyStyle(element, value);
  } else if (lower.startsWith('on')) {
    if (value === false) return;
    if (typeof value !== 'function') throw new TypeError(`h: ${name} must be a function`);
    element.addEventListener(lower.slice(2), value);
  } else if (lower === 'srcdoc') {
    throw new TypeError('h: markup strings are not supported');
  } else if (name === 'value' || name === 'checked' || name === 'selected') {
    element[name] = value;
  } else if (lower.startsWith('aria-') || lower.startsWith('data-')) {
    element.setAttribute(name, String(value));
  } else if (value !== false) {
    element.setAttribute(name, value === true ? '' : String(value));
  }
}

/**
 * @param {any} element
 * @param {any} styles
 */
function applyStyle(element, styles) {
  if (styles === false) return;
  if (typeof styles !== 'object') throw new TypeError('h: style must be an object');
  for (const [property, value] of Object.entries(styles)) {
    if (value === null || value === undefined || value === false) continue;
    if (property.startsWith('--')) element.style.setProperty(property, String(value));
    else element.style[property] = String(value);
  }
}
