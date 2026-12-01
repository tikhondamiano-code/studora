// @ts-check
/** Data screen: calendar export, backup and restore, theme choice and pilot stats (spec Sections 10 and 11). */
import { h } from '../h.mjs';
import { resolveTheme, applyTheme } from '../theme.mjs';
import { exportCalendar } from '../../services/exportService.mjs';
import { saveBackup, restoreBackup } from '../../services/backupService.mjs';
import { chooseDelivery, statsFileName, downloadBlob } from '../../platform/files.mjs';
import { canShareFiles, shareFiles } from '../../platform/share.mjs';
import { computeStats, statsCsv } from '../../core/stats.mjs';
import { todayLocal } from '../../core/dates.mjs';

const DAY_MS = 24 * 60 * 60 * 1000;
const THEMES = [['light', 'Light'], ['dark', 'Dark'], ['system', 'System']];
const RESTORE_ERRORS = {
  bad_json: 'That file could not be read as a backup.',
  not_studora: 'That file is not a Studora backup.',
  schema_too_new: 'Please update Studora, then restore this backup.',
  invalid_record: 'That backup is damaged or incomplete.',
};

/**
 * True when there is no backup and the plan was committed more than 2 days ago,
 * or the last backup is more than 7 days old.
 * @param {number} now
 * @param {number|null|undefined} planCommittedAt
 * @param {number|null|undefined} lastBackupAt
 * @returns {boolean}
 */
export function needsBackupReminder(now, planCommittedAt, lastBackupAt) {
  if (lastBackupAt === null || lastBackupAt === undefined) {
    if (planCommittedAt === null || planCommittedAt === undefined) return false;
    return now - planCommittedAt > 2 * DAY_MS;
  }
  return now - lastBackupAt > 7 * DAY_MS;
}

const percent = (ratio) => (ratio === null ? 'No data yet' : `${Math.round(ratio * 100)}%`);

function statRows(stats) {
  const { setupSeconds, sessionsDone, backWithin48h, startedDaysBeforeFirstFinal, activeDays, skips } = stats;
  return [
    ['Setup time', setupSeconds === null ? 'No data yet' : `${Math.round(setupSeconds / 60)} min`],
    ['Sessions done', percent(sessionsDone.ratio)],
    ['Back within 48 hrs', percent(backWithin48h.ratio)],
    ['Started before 1st final', startedDaysBeforeFirstFinal === null ? 'No data yet' : `${startedDaysBeforeFirstFinal} days`],
    ['Active days', String(activeDays)],
    ['Skips', `${skips.total} (already know: ${skips.byReason.already_know}, other way: ${skips.byReason.other_way})`],
  ];
}

/**
 * Renders the Data screen into root.
 * deps: { adapter, appVersion, now?, document?, window?, saveTheme?, onRestored? }.
 * `now` is epoch milliseconds or a function returning them.
 * @param {any} root
 * @param {any} deps
 * @returns {Promise<void>} resolves after the stored data is shown
 */
export function renderData(root, deps) {
  const { adapter, appVersion = 'unknown' } = deps;
  const document = deps.document ?? root.ownerDocument;
  const win = deps.window ?? document.defaultView;
  const clock = () => (typeof deps.now === 'function' ? deps.now() : deps.now ?? Date.now());
  const state = { data: null, message: '', busy: false, pending: null };
  let screen = null;

  const el = (tag, props, ...children) => h(tag, { ...props, document }, ...children);

  const load = () => adapter.transaction(['meta', 'events', 'sessions', 'courses'], 'readonly', async (tx) => {
    const meta = async (key) => (await tx.get('meta', key))?.value;
    return {
      planCommittedAt: await meta('planCommittedAt'),
      lastBackupAt: await meta('lastBackupAt'),
      planChanged: (await meta('planChangedSinceExport')) === true,
      theme: (await meta('theme')) ?? 'system',
      participant: (await meta('participantCode')) ?? 'unknown',
      events: await tx.getAll('events'),
      sessions: await tx.getAll('sessions'),
      courses: await tx.getAll('courses'),
    };
  });

  const showTheme = (setting) => {
    const prefersDark = Boolean(win?.matchMedia?.('(prefers-color-scheme: dark)')?.matches);
    applyTheme(document, resolveTheme(setting, prefersDark));
  };

  const statsFor = (data) => computeStats({
    events: data.events,
    sessions: data.sessions,
    courses: data.courses,
    today: todayLocal(new Date(clock())),
  });

  const deliver = async ({ fileName, text, type }) => {
    const blob = new Blob([text], { type });
    const files = win?.File ? [new win.File([blob], fileName, { type })] : [];
    const shareable = files.length > 0 && canShareFiles(win.navigator, files);
    if (chooseDelivery(shareable) === 'share') await shareFiles(win.navigator, files);
    else downloadBlob(document, blob, fileName);
  };

  /** Runs one action at a time, then reloads and redraws. */
  const run = async (task) => {
    if (state.busy) return;
    state.busy = true;
    state.message = '';
    draw();
    try {
      state.message = await task();
      state.data = await load();
      showTheme(state.data.theme);
    } catch (error) {
      state.message = error?.name === 'AbortError'
        ? 'Cancelled.'
        : 'Something went wrong. Please try again.';
    } finally {
      state.busy = false;
      state.pending = null;
      draw();
    }
  };

  const addToCalendar = () => run(async () => {
    await exportCalendar(adapter, { now: clock(), deliver, appVersion });
    return 'Calendar file ready.';
  });

  const backUp = () => run(async () => {
    await saveBackup(adapter, { now: clock(), deliver, appVersion });
    return 'Backup saved.';
  });

  const restore = (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return undefined;
    return run(async () => {
      let declined = false;
      const confirm = (summary) => new Promise((resolve) => {
        state.pending = {
          summary,
          answer: (yes) => {
            declined = !yes;
            state.pending = null;
            draw();
            resolve(yes);
          },
        };
        draw();
      });
      const result = await restoreBackup(adapter, await file.text(), { confirm, now: clock() });
      if (result.ok) {
        deps.onRestored?.();
        return 'Backup restored.';
      }
      if (declined) return 'Restore cancelled. Nothing changed.';
      const where = result.store ? ` (${result.store}${typeof result.index === 'number' ? `, item ${result.index + 1}` : ''})` : '';
      return `${RESTORE_ERRORS[result.error] ?? 'The backup could not be restored.'}${where} Your data is unchanged.`;
    });
  };

  const chooseTheme = (theme) => run(async () => {
    showTheme(theme);
    if (deps.saveTheme) await deps.saveTheme(theme);
    else await adapter.transaction(['meta'], 'readwrite', (tx) => tx.put('meta', { key: 'theme', value: theme }));
    return '';
  });

  const exportStats = () => run(async () => {
    const data = await load();
    const now = clock();
    const text = statsCsv({ participant: data.participant, events: data.events, stats: statsFor(data) });
    await deliver({ fileName: statsFileName(data.participant, now), text, type: 'text/csv' });
    return 'Stats file ready.';
  });

  const button = (label, onClick, disabled = state.busy, kind = '') =>
    el('button', kind ? { type: 'button', class: kind, onClick, disabled } : { type: 'button', onClick, disabled }, label);

  const sections = (data) => [
    el('section', null,
      el('h2', null, 'Calendar'),
      data.planChanged && el('p', { role: 'status' }, 'Your plan changed. Add it to your calendar again.'),
      button('Add to calendar', addToCalendar, state.busy, 'primary')),
    el('section', null,
      el('h2', null, 'Backup'),
      needsBackupReminder(clock(), data.planCommittedAt, data.lastBackupAt)
        && el('p', { role: 'status' }, 'Save a backup so you do not lose your plan.'),
      el('p', null, 'Backups are not encrypted. The file holds your study plan, so keep it private.'),
      button('Save backup', backUp),
      el('label', null, 'Restore from a backup file ',
        el('input', { type: 'file', accept: '.json,application/json', onChange: restore, disabled: state.busy })),
      state.pending && el('div', { role: 'alertdialog', 'aria-label': 'Confirm restore' },
        el('p', null, state.pending.summary),
        el('p', null, 'Restoring replaces everything on this device.'),
        button('Restore this backup', () => state.pending?.answer(true), false),
        button('Cancel', () => state.pending?.answer(false), false))),
    el('section', null,
      el('h2', null, 'Theme'),
      el('div', { class: 'theme-options' }, THEMES.map(([value, label]) => el('label', { class: 'choice' },
        el('input', {
          type: 'radio',
          name: 'theme',
          value,
          checked: data.theme === value,
          disabled: state.busy,
          onChange: () => chooseTheme(value),
        }),
        label)))),
    el('section', null,
      el('h2', null, 'Pilot stats'),
      el('dl', null, statRows(statsFor(data)).map(([name, value]) => el('div', null, el('dt', null, name), el('dd', null, value)))),
      button('Export stats', exportStats, state.busy, 'quiet')),
  ];

  function draw() {
    // Another screen may have taken over root while an action was still running.
    if (screen && screen.parentNode !== root) return;
    screen = el('div', { class: 'data-screen' },
      el('h1', null, 'Data'),
      el('p', { 'aria-live': 'polite' }, state.message),
      state.data ? sections(state.data) : null,
      el('p', { class: 'muted' }, `Studora ${appVersion}`));
    root.textContent = '';
    root.appendChild(screen);
  }

  draw();
  return load().then(
    (data) => {
      state.data = data;
      showTheme(data.theme);
      draw();
    },
    () => {
      state.message = 'Your data could not be loaded. Please reload the app.';
      draw();
    },
  );
}
