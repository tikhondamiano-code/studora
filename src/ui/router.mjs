// @ts-check
// Hash router (spec Section 8; FR-28, FR-29). Pure apart from startRouter, which only touches the window it is given.

/** @typedef {{ name: string, path: string }} Route */
/** @typedef {{ name: string|null, params: { id?: string } }} ParsedRoute */

/** The 12 routes of the app. `:id` stands for a session id. */
export const ROUTES = Object.freeze([
  ['consent', '#/consent'],
  ['welcome', '#/welcome'],
  ['setupFinals', '#/setup/finals'],
  ['setupAvailability', '#/setup/availability'],
  ['setupIfThen', '#/setup/if-then'],
  ['setupPlan', '#/setup/plan'],
  ['today', '#/today'],
  ['session', '#/session/:id'],
  ['sessionDone', '#/session/:id/done'],
  ['recovery', '#/recovery'],
  ['plan', '#/plan'],
  ['data', '#/data'],
].map(([name, path]) => Object.freeze({ name, path })));

/**
 * @param {string} text
 * @returns {string|null} null when the text is not valid percent-encoding
 */
function decode(text) {
  try {
    return decodeURIComponent(text);
  } catch {
    return null;
  }
}

/**
 * Match a location hash against the route table.
 * @param {string} hash
 * @returns {ParsedRoute} name is null for an unknown hash
 */
export function parseHash(hash) {
  const parts = String(hash ?? '').split('/');
  for (const route of ROUTES) {
    const pattern = route.path.split('/');
    if (pattern.length !== parts.length) continue;
    /** @type {{ id?: string }} */
    const params = {};
    const matches = pattern.every((segment, i) => {
      if (segment !== ':id') return segment === parts[i];
      const id = decode(parts[i]);
      if (!id) return false;
      params.id = id;
      return true;
    });
    if (matches) return { name: route.name, params };
  }
  return { name: null, params: {} };
}

/**
 * A participant code is a capital P followed by two or more digits, for example P07.
 * @param {unknown} code
 * @returns {boolean}
 */
export function isValidParticipantCode(code) {
  return typeof code === 'string' && /^P\d{2,}$/.test(code);
}

/**
 * The name of the screen to show for a hash, given the app state.
 * @param {string} hash
 * @param {{ consentConfirmedAt?: number|null, onboardingDone?: boolean }} [meta]
 * @returns {string} a route name from ROUTES
 */
export function resolveRoute(hash, meta) {
  if (meta?.consentConfirmedAt == null) return 'consent';
  const { name } = parseHash(hash);
  const isSetup = name !== null && name.startsWith('setup');
  if (!meta.onboardingDone) {
    return name !== null && (isSetup || name === 'welcome') ? name : 'welcome';
  }
  if (name === null || isSetup || name === 'welcome' || name === 'consent') return 'today';
  return name;
}

/**
 * Report the current hash now and after every change. The caller applies resolveRoute with fresh meta.
 * @param {Window} win
 * @param {(route: ParsedRoute & { hash: string }) => void} onRoute
 * @returns {() => void} stops listening
 */
export function startRouter(win, onRoute) {
  const notify = () => {
    const hash = win.location.hash;
    onRoute({ hash, ...parseHash(hash) });
  };
  win.addEventListener('hashchange', notify);
  notify();
  return () => win.removeEventListener('hashchange', notify);
}
