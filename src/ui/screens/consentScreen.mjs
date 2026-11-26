// @ts-check
// Consent confirmation screen (spec Section 8, FR-28).
import { h } from '../h.mjs';
import { confirmConsent } from '../../services/consentService.mjs';
import { isValidParticipantCode } from '../router.mjs';

/**
 * @param {HTMLElement} root
 * @param {{
 *   adapter: import('../../data/adapter.mjs').StorageAdapter,
 *   now: () => number,
 *   onConfirmed?: () => void,
 *   document?: Document
 * }} deps
 * @returns {void}
 */
export function renderConsent(root, deps) {
  const document = deps.document ?? root.ownerDocument;
  const agreed = /** @type {HTMLInputElement} */ (h('input', { document, type: 'checkbox', id: 'consent-agreed' }));
  const code = /** @type {HTMLInputElement} */ (h('input', {
    document, type: 'text', id: 'consent-code', autocomplete: 'off', autocapitalize: 'characters', placeholder: 'P07',
  }));
  const error = h('p', { document, class: 'error', role: 'alert' });
  const button = /** @type {HTMLButtonElement} */ (h('button', { document, type: 'submit', class: 'primary' }, 'Continue'));
  let saving = false;

  /** @param {Event} event */
  const submit = async (event) => {
    event.preventDefault();
    if (saving) return;
    const participantCode = code.value.trim();
    if (!agreed.checked) {
      error.textContent = 'Tick the box to confirm the signed consent form.';
      return;
    }
    if (!isValidParticipantCode(participantCode)) {
      error.textContent = 'Enter the participant code from the research team, for example P07.';
      return;
    }
    error.textContent = '';
    saving = true;
    button.disabled = true;
    try {
      await confirmConsent(deps.adapter, { agreed: true, participantCode }, deps.now());
    } catch {
      error.textContent = 'Could not save. Please try again.';
      saving = false;
      button.disabled = false;
      return;
    }
    deps.onConfirmed?.();
  };

  root.textContent = '';
  root.appendChild(h('section', { document, class: 'screen consent' },
    h('h1', { document }, 'Consent confirmation'),
    h('form', { document, onSubmit: submit, novalidate: true },
      h('label', { document, for: 'consent-agreed' },
        agreed,
        'My parent or guardian and I signed the Studora consent form'),
      h('label', { document, for: 'consent-code' }, 'Participant code'),
      code,
      error,
      button)));
}
