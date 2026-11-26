// @ts-check
// Consent use case (spec Section 8, FR-28).
import { logEvent } from './eventLog.mjs';

/** Same rule as the router's check; services must not import from the UI layer. */
const PARTICIPANT_CODE = /^P\d{2,}$/;

/**
 * Save the student's consent confirmation and participant code, and log consent_confirmed.
 * @param {import('../data/adapter.mjs').StorageAdapter} adapter
 * @param {{ agreed: boolean, participantCode: string }} input
 * @param {number} now
 * @returns {Promise<void>} rejects, writing nothing, when the box is unticked or the code is invalid
 */
export async function confirmConsent(adapter, { agreed, participantCode }, now) {
  if (agreed !== true) throw new Error('consent_not_agreed');
  if (typeof participantCode !== 'string' || !PARTICIPANT_CODE.test(participantCode)) {
    throw new Error('invalid_participant_code');
  }
  await adapter.transaction(['meta', 'events'], 'readwrite', async (tx) => {
    await tx.put('meta', { key: 'consentConfirmedAt', value: now });
    await tx.put('meta', { key: 'participantCode', value: participantCode });
    await logEvent(tx, 'consent_confirmed', undefined, now);
  });
}
