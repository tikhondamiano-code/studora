// @ts-check
import { h } from '../h.mjs';
import { classifyRecovery } from '../../core/rollover.mjs';
import { OBSTACLE_KEYS, OBSTACLES, RECOVERY_COPY } from '../../core/copy.mjs';
import { computeRisk } from '../../core/risk.mjs';
import { todayLocal } from '../../core/dates.mjs';
import { getMeta } from '../../data/repos.mjs';
import { reportObstacle, acceptSuggestedPlan } from '../../services/recoveryService.mjs';

/** Control labels that the copy module does not provide. */
const LABELS = { ifText: 'If', thenText: 'Then', accept: 'Use this plan', saved: 'Plan saved.', retry: 'Fill in both parts.', today: 'Go to Today' };

/**
 * @param {any} root
 * @param {{ adapter: any, now: () => number, navigate: (hash: string) => void, document?: any }} deps
 */
export async function renderRecovery(root, deps) {
  const { adapter, now, navigate } = deps;
  const document = deps.document ?? globalThis.document;
  const el = (tag, props, ...children) => h(tag, { document, ...props }, ...children);

  const sessions = await adapter.getAll('sessions');
  const items = await adapter.getAll('workItems');
  const courses = await adapter.getAll('courses');
  const topics = await adapter.getAll('topics');
  const recovery = await getMeta(adapter, 'lastRecovery');
  const today = todayLocal(new Date(now()));
  const riskAfter = computeRisk(items, courses);
  const state = classifyRecovery({ sessions, riskAfter, today });

  const courseName = (id) => courses.find((c) => c.id === id)?.name ?? '';
  const itemName = (itemId) => {
    const item = items.find((i) => i.id === itemId);
    if (!item) return '';
    const topic = topics.find((t) => t.id === item.topicId);
    return topic ? `${courseName(item.courseId)}: ${topic.name}` : courseName(item.courseId);
  };
  const moves = () => el('ul', { class: 'recovery-moves' },
    (recovery?.moves ?? []).map((m) => el('li', null, `${itemName(m.itemId)} ${m.from ?? '—'} → ${m.to ?? '—'}`)));
  const button = (action, label, onClick) => el('button', { type: 'button', 'data-action': action, onClick }, label);

  let summary;
  if (state === 'welcome_back') {
    const upcoming = sessions
      .filter((s) => s.status === 'scheduled' && s.date >= today)
      .sort((a, b) => a.date.localeCompare(b.date) || a.start - b.start)
      .slice(0, 7);
    summary = [
      el('h1', null, RECOVERY_COPY.welcomeBack.title),
      el('p', null, RECOVERY_COPY.welcomeBack.body),
      el('ul', { class: 'recovery-fresh' }, upcoming.map((s) => el('li', null, `${s.date} ${courseName(s.courseId)}`))),
    ];
  } else if (state === 'moved_at_risk') {
    summary = [
      el('h1', null, RECOVERY_COPY.movedAtRisk.title),
      moves(),
      courses.filter((c) => riskAfter[c.id] === 'at_risk')
        .map((c) => el('p', { class: 'recovery-heads-up' }, RECOVERY_COPY.movedAtRisk.headsUp.split('{course}').join(c.name))),
      el('h2', null, RECOVERY_COPY.movedAtRisk.optionsHeading),
      button('add-slot', RECOVERY_COPY.movedAtRisk.addSlotOption, () => navigate('#/plan')),
      button('raise-cap', RECOVERY_COPY.movedAtRisk.raiseCapOption, () => navigate('#/plan')),
    ];
  } else {
    summary = [
      el('h1', null, RECOVERY_COPY.movedOnTrack.title),
      moves(),
      el('p', { class: 'recovery-status' }, RECOVERY_COPY.movedOnTrack.status),
    ];
  }

  const suggestion = el('div', { class: 'recovery-suggestion' });
  const live = el('p', { 'aria-live': 'polite' });

  const choose = async (key) => {
    await reportObstacle(adapter, key, now());
    const draft = { obstacle: key, ifText: OBSTACLES[key].ifText, thenText: OBSTACLES[key].thenText };
    const field = (name) => el('label', null, LABELS[name], el('input', {
      type: 'text',
      'data-field': name,
      value: draft[name],
      onInput: (event) => { draft[name] = event.target.value; },
    }));
    live.textContent = '';
    suggestion.replaceChildren(field('ifText'), field('thenText'), button('accept', LABELS.accept, async () => {
      if (!draft.ifText.trim() || !draft.thenText.trim()) {
        live.textContent = LABELS.retry;
        return;
      }
      await acceptSuggestedPlan(adapter, draft, now());
      live.textContent = LABELS.saved;
    }));
  };

  root.replaceChildren(el('section', { class: 'screen recovery', 'data-state': state },
    summary,
    el('h2', null, RECOVERY_COPY.obstacleQuestion),
    el('div', { class: 'recovery-obstacles' },
      OBSTACLE_KEYS.map((key) => button(`obstacle-${key}`, RECOVERY_COPY.obstacleLabels[key], () => choose(key)))),
    suggestion,
    live,
    button('today', LABELS.today, () => navigate('#/today')),
  ));
}
