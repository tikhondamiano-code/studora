// @ts-check
// File delivery choice, export file names and the Blob download (Section 10, FR-42).
import { todayLocal } from '../core/dates.mjs';

/** @param {number|Date} now @returns {string} the local calendar date */
const localDate = (now) => todayLocal(new Date(now));

/**
 * @param {boolean} canShareFiles
 * @returns {'share'|'download'}
 */
export function chooseDelivery(canShareFiles) {
  return canShareFiles ? 'share' : 'download';
}

/** @param {number|Date} now */
export function icsFileName(now) {
  return `studora-plan-${localDate(now)}.ics`;
}

/** @param {number|Date} now */
export function backupFileName(now) {
  return `studora-backup-${localDate(now)}.json`;
}

/**
 * @param {string} participantCode
 * @param {number|Date} now
 */
export function statsFileName(participantCode, now) {
  return `studora-stats-${participantCode}-${localDate(now)}.csv`;
}

/**
 * Saves a Blob through a temporary download link.
 * @param {any} doc  the page document
 * @param {Blob} blob
 * @param {string} fileName
 */
export function downloadBlob(doc, blob, fileName) {
  const view = doc.defaultView || globalThis;
  const url = view.URL.createObjectURL(blob);
  const link = doc.createElement('a');
  link.href = url;
  link.download = fileName;
  doc.body.appendChild(link);
  link.click();
  link.remove();
  // Revoke later: some browsers read the URL after click() returns.
  view.setTimeout(() => view.URL.revokeObjectURL(url), 10000);
}
