// @ts-check
// Calendar export use case (Section 10, FR-42, FR-43).
import { buildIcs } from '../core/ics.mjs';
import { sessionTitle } from '../core/plan.mjs';
import { todayLocal } from '../core/dates.mjs';
import { getMeta, setMeta } from '../data/repos.mjs';
import { icsFileName } from '../platform/files.mjs';
import { logEvent } from './eventLog.mjs';

/** @typedef {import('../types.mjs').WorkItem} WorkItem */

const STORES = /** @type {const} */ (['meta', 'courses', 'topics', 'ifThenPlans', 'workItems', 'sessions', 'events']);
// The first item of a session names it, so the main task goes first.
const KIND_ORDER = ['learn', 'final', 'review1', 'review2', 'review3'];

/**
 * @param {any[]} sessions
 * @param {WorkItem[]} items
 * @param {any[]} topics
 * @param {any[]} courses
 */
function describeSessions(sessions, items, topics, courses) {
  /** @type {Object<string, string>} */
  const titles = {};
  /** @type {Object<string, string[]>} */
  const details = {};
  for (const session of sessions) {
    const own = items
      .filter((item) => item.sessionId === session.id && item.status !== 'dropped')
      .sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || a.id.localeCompare(b.id));
    titles[session.id] = own.length ? sessionTitle(own, topics, courses) : 'Study session';
    details[session.id] = own.map((item) => `${sessionTitle([item], topics, courses)} (${item.minutes} min)`);
  }
  return { titles, details };
}

/**
 * Builds the .ics file, records the export and hands the file to the platform.
 * If delivery fails, a pending "plan changed" prompt is restored.
 * @param {import('../data/adapter.mjs').StorageAdapter} adapter
 * @param {Object} options
 * @param {number} options.now  export time in epoch ms
 * @param {(file: { fileName: string, type: string, text: string }) => any} options.deliver  shares or downloads the file
 * @param {string} [options.appVersion]  written into PRODID
 * @returns {Promise<{ fileName: string, type: string, text: string }>}
 */
export async function exportCalendar(adapter, { now, deliver, appVersion = 'unknown' }) {
  const today = todayLocal(new Date(now));
  let text = '';
  let wasChanged = false;
  await adapter.transaction([...STORES], 'readwrite', async (tx) => {
    const exportCount = (await getMeta(tx, 'icsExportCount')) ?? 0;
    const installId = await getMeta(tx, 'installId');
    wasChanged = (await getMeta(tx, 'planChangedSinceExport')) === true;
    const sessions = await tx.getAll('sessions');
    const items = await tx.getAll('workItems');
    const topics = await tx.getAll('topics');
    const courses = await tx.getAll('courses');
    const plan = (await tx.getAll('ifThenPlans')).find((p) => p.active);
    const upcoming = sessions
      .filter((s) => s.status === 'scheduled' && s.date >= today)
      .sort((a, b) => a.date.localeCompare(b.date) || a.start - b.start);
    const { titles, details } = describeSessions(upcoming, items, topics, courses);
    text = buildIcs({
      sessions: upcoming,
      titles,
      details,
      ifThenText: plan ? `If ${plan.ifText}, then ${plan.thenText}` : '',
      installId,
      exportCount,
      now,
      today,
      appVersion,
    });
    await setMeta(tx, 'icsExportCount', exportCount + 1);
    await setMeta(tx, 'planChangedSinceExport', false);
    await logEvent(tx, 'ics_exported', undefined, now);
  });
  const file = { fileName: icsFileName(now), type: 'text/calendar', text };
  try {
    // Delivery runs after the commit: a transaction cannot wait on the share sheet.
    await deliver(file);
  } catch (error) {
    if (wasChanged) {
      await adapter.transaction(['meta'], 'readwrite', (tx) => setMeta(tx, 'planChangedSinceExport', true));
    }
    throw error;
  }
  return file;
}
