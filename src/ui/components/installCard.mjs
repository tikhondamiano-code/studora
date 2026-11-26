// @ts-check
import { h } from '../h.mjs';

/**
 * Which install UI to show (Section 9).
 * @param {{ committed?: boolean, installed?: boolean, promptAvailable?: boolean, isIosSafari?: boolean, iosCardDismissed?: boolean }} state
 * @returns {'none'|'button'|'ios_card'}
 */
export function decideInstallUi({ committed, installed, promptAvailable, isIosSafari, iosCardDismissed }) {
  if (!committed || installed) return 'none';
  if (promptAvailable) return 'button';
  if (isIosSafari && !iosCardDismissed) return 'ios_card';
  return 'none';
}

/**
 * Renders the install button or the one-time iOS card into root.
 * deps: { adapter, document?, installed?, isIosSafari?, installPrompt?, onInstallPromptUsed?, dismissIosCard? }
 * installPrompt is the saved beforeinstallprompt event.
 * @param {any} root
 * @param {any} deps
 * @returns {Promise<'none'|'button'|'ios_card'>}
 */
export async function renderInstallCard(root, deps) {
  const { adapter } = deps;
  const document = deps.document ?? globalThis.document;
  const committedAt = (await adapter.get('meta', 'planCommittedAt'))?.value;
  const dismissed = (await adapter.get('meta', 'iosCardDismissed'))?.value;
  const prompt = deps.installPrompt;
  const choice = decideInstallUi({
    committed: committedAt !== undefined && committedAt !== null,
    installed: Boolean(deps.installed),
    promptAvailable: Boolean(prompt),
    isIosSafari: Boolean(deps.isIosSafari),
    iosCardDismissed: Boolean(dismissed),
  });

  if (choice === 'button') {
    let used = false;
    const install = async () => {
      // A saved install prompt can be shown only once.
      if (used) return;
      used = true;
      try {
        await prompt.prompt();
        await prompt.userChoice;
      } catch {
        // The browser refused the prompt; the button is removed either way.
      }
      if (deps.onInstallPromptUsed) deps.onInstallPromptUsed();
      root.replaceChildren();
    };
    root.replaceChildren(h('button', { document, type: 'button', class: 'install-button', 'data-action': 'install', onClick: install }, 'Install Studora'));
  } else if (choice === 'ios_card') {
    const dismiss = async () => {
      if (deps.dismissIosCard) await deps.dismissIosCard();
      else await adapter.put('meta', { key: 'iosCardDismissed', value: true });
      root.replaceChildren();
    };
    root.replaceChildren(h('section', { document, class: 'card install-card' },
      h('h2', { document }, 'Add Studora to your Home Screen'),
      h('ol', { document },
        h('li', { document }, 'Tap the Share button in Safari.'),
        h('li', { document }, 'Choose Add to Home Screen.'),
        h('li', { document }, 'Tap Add.')),
      h('button', { document, type: 'button', 'data-action': 'dismiss-install', onClick: dismiss }, 'Got it')));
  } else {
    root.replaceChildren();
  }
  return choice;
}
