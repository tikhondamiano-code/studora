// @ts-check
import { h } from '../h.mjs';
import { addDays, diffDays, todayLocal } from '../../core/dates.mjs';
import { sessionTitle } from '../../core/plan.mjs';
import { startSession, skipSession } from '../../services/sessionService.mjs';
import { cantToday, getCatchUpDates } from '../../services/recoveryService.mjs';
import { renderInstallCard } from '../components/installCard.mjs';

const WIDE_QUERY = '(min-width: 1024px)';
const DAY_NAMES = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
const STATUS_LABELS = { scheduled: 'Planned', in_progress: 'In progress', done: 'Done', missed: 'Moved', skipped: 'Skipped' };

const clockTime = (minutes) => `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
const dayName = (date) => DAY_NAMES.format(Date.parse(`${date}T12:00:00Z`));
const countdown = (days) => (days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`);

/**
 * Renders Today: sessions with Start, Skip and Can't today, the if-then card, the finals countdown,
 * the install UI and, at 1024px and wider, the week beside today's sessions.
 * deps: { adapter, now: () => number, navigate: (hash) => void, document?, window?, plus renderInstallCard deps }
 * @param {any} root
 * @param {any} deps
 * @returns {Promise<() => void>} stop function that removes the width listener
 */
export async function renderToday(root, deps) {
  const { adapter, now, navigate } = deps;
  const document = deps.document ?? globalThis.document;
  const win = deps.window ?? globalThis.window;
  const media = win?.matchMedia ? win.matchMedia(WIDE_QUERY) : null;
  const el = (tag, props, ...children) => h(tag, { document, ...props }, ...children);
  let applyWidth = () => {};
  let busy = false;

  async function draw() {
    const today = todayLocal(new Date(now()));
    const [sessions, courses, topics, items, ifThenPlans] = await Promise.all(
      ['sessions', 'courses', 'topics', 'workItems', 'ifThenPlans'].map((store) => adapter.getAll(store)),
    );
    const catchUp = new Set(await getCatchUpDates(adapter, now()));
    const ordered = [...sessions].sort((a, b) => a.date.localeCompare(b.date) || a.start - b.start);
    const courseOf = (session) => courses.find((c) => c.id === session.courseId);
    const titleOf = (session) => {
      const own = items.filter((i) => i.sessionId === session.id);
      return own.length ? sessionTitle(own, topics, courses) : courseOf(session)?.name ?? 'Study session';
    };
    const message = el('p', { class: 'today-message', 'aria-live': 'polite' });

    // One action at a time, so a double tap cannot run a use case twice.
    const run = async (work) => {
      if (busy) return;
      busy = true;
      try {
        await work();
      } catch {
        message.textContent = "That didn't work. Please try again.";
      } finally {
        busy = false;
      }
    };
    const button = (action, label, session, work) => el('button', {
      type: 'button', 'data-action': action, 'data-session': session.id, onClick: () => run(work),
    }, label);
    const open = (session) => navigate(`#/session/${encodeURIComponent(session.id)}`);
    const skip = (session, reason) => async () => {
      await skipSession(adapter, session.id, reason, now());
      await draw();
    };

    const actions = (session) => {
      if (session.status !== 'scheduled' && session.status !== 'in_progress') return null;
      const scheduled = session.status === 'scheduled';
      return el('div', { class: 'session-actions' },
        button('start', scheduled ? 'Start' : 'Continue', session, async () => {
          if (scheduled) await startSession(adapter, session.id, now());
          open(session);
        }),
        button('skip-already_know', 'Skip: I know this', session, skip(session, 'already_know')),
        button('skip-other_way', 'Skip: studying another way', session, skip(session, 'other_way')),
        scheduled ? button('cant-today', "Can't today", session, async () => {
          await cantToday(adapter, session.id, now());
          navigate('#/recovery');
        }) : null);
    };

    const todays = ordered.filter((s) => s.date === today && s.status !== 'missed');
    const todaySection = el('section', { class: 'today-sessions' },
      el('h2', {}, "Today's sessions"),
      todays.length
        ? el('ul', {}, todays.map((s) => el('li', { class: `card session course-${courseOf(s)?.color ?? 'grey'}` },
          el('div', { class: 'session-head' },
            el('span', { class: `chip course-${courseOf(s)?.color ?? 'grey'}` }, courseOf(s)?.name ?? ''),
            el('span', {}, `${clockTime(s.start)} \u00b7 ${s.minutes} min \u00b7 ${STATUS_LABELS[s.status]}`)),
          el('h3', {}, titleOf(s)),
          actions(s))))
        : el('p', {}, 'No sessions today. Enjoy the break.'));

    const plan = ifThenPlans.find((p) => p.active);
    const ifThenCard = plan ? el('section', { class: 'card if-then' },
      el('h2', {}, 'Your if-then plan'),
      el('dl', {},
        el('dt', {}, 'If'), el('dd', {}, plan.ifText),
        el('dt', {}, 'Then'), el('dd', {}, plan.thenText))) : null;

    const finals = courses.filter((c) => c.examDate >= today).sort((a, b) => a.examDate.localeCompare(b.examDate));
    const finalsSection = finals.length ? el('section', { class: 'card finals' },
      el('h2', {}, 'Finals countdown'),
      el('ul', {}, finals.map((c) => el('li', {}, `${c.name}: ${countdown(diffDays(today, c.examDate))}`)))) : null;

    const week = el('aside', { class: 'today-week' },
      el('h2', {}, 'This week'),
      Array.from({ length: 7 }, (_, i) => addDays(today, i)).map((date) => {
        const found = ordered.filter((s) => s.date === date && s.status !== 'missed');
        return el('section', { class: 'week-day', 'data-date': date },
          el('h3', {}, dayName(date)),
          found.length
            ? el('ul', {}, found.map((s) => el('li', {}, `${clockTime(s.start)} ${titleOf(s)}`)))
            : catchUp.has(date)
              ? el('p', { class: 'catch-up' }, 'Catch-up day (empty unless you miss one)')
              : el('p', {}, 'Free'));
      }));

    const install = el('div', { class: 'today-install' });
    const main = el('div', { class: 'today-main' }, message, todaySection, ifThenCard, finalsSection, install);
    const layout = el('div', { class: 'today-layout' }, main, week);
    applyWidth = () => {
      const wide = Boolean(media?.matches);
      week.hidden = !wide;
      layout.style.display = wide ? 'grid' : '';
      layout.style.gridTemplateColumns = wide ? 'minmax(0, 2fr) minmax(0, 1fr)' : '';
      layout.style.gap = wide ? '24px' : '';
    };
    applyWidth();
    await renderInstallCard(install, deps);
    root.replaceChildren(el('h1', {}, 'Today'), layout);
  }

  const onWidth = () => applyWidth();
  await draw();
  media?.addEventListener?.('change', onWidth);
  return () => media?.removeEventListener?.('change', onWidth);
}
