// The plan card in Settings: what the signed-in account has, and when it ends.
import { h } from './ui.js';
import { t, tn, getLang } from './i18n.js';

const APP = 'margin';
const NAMES = { margin: 'Margin', indent: 'Indent', fluent: 'Fluent' };

const longDate = (iso) => new Date(iso).toLocaleDateString(getLang() === 'en' ? 'en-GB' : getLang(), { day: 'numeric', month: 'long', year: 'numeric' });
const dateOf = (p) => (p.expiresAt ? longDate(p.expiresAt) : '');

// One "Ends" line when every plan ends the same day, otherwise one line for each app.
function dates(plans) {
  const together = plans.every((p) => dateOf(p) === dateOf(plans[0]));
  const lines = together ? [[t('Ends'), plans[0]]] : plans.map((p) => [`${NAMES[p.product]} Pro`, p]);
  return h(
    'dl.plan-dates',
    {},
    lines.map(([label, p]) =>
      h(
        'div',
        {},
        h('dt', {}, label),
        h(
          'dd',
          {},
          h('b', {}, p.expiresAt ? longDate(p.expiresAt) : together ? t('Never') : t('No end date')),
          p.expiresAt ? h('span', {}, p.daysLeft ? tn(p.daysLeft, '{n} day left|{n} days left') : t('Last day')) : null,
        ),
      ),
    ),
  );
}

// What the account holds in this app, in a word or two. null means the free plan.
export function proName(plans) {
  if (!plans.some((p) => p.product === APP)) return null;
  return plans.length === Object.keys(NAMES).length ? 'Max' : `${NAMES[APP]} Pro`;
}

// load is null when nobody is signed in. A plan that cannot be read is never shown as free.
export function planCard({ title, load, gives, free, upgrade }) {
  const box = h('div.pro-card');
  const show = (kind, ...parts) => {
    box.className = kind;
    box.replaceChildren(...[title ? h('p.label', {}, title) : null, ...parts].filter(Boolean));
  };
  const showFree = (others) =>
    show(
      'pro-card',
      h('p.plan-name', {}, t('Free plan')),
      h('p.small', {}, free),
      others.length ? dates(others) : null,
      h('button.btn.sm', { type: 'button', onclick: upgrade }, t('Upgrade')),
    );

  async function fill() {
    show('pro-card', h('p.small', { role: 'status' }, t('Checking your plan…')));
    try {
      const plans = await load();
      const name = proName(plans);
      if (!name) return showFree(plans);
      show(
        'pro-card pro',
        h('p.plan-name', {}, name),
        h('p.small', {}, name === 'Max' ? t('Pro in Margin, Indent and Fluent.') : gives),
        dates(plans),
      );
    } catch (e) {
      show(
        'pro-card',
        h('p.error-text', { role: 'alert' }, `${t('Could not check your plan.')} ${e.message}`),
        h('button.btn.sm.secondary', { type: 'button', onclick: fill }, t('Try again')),
      );
    }
  }

  if (load) fill();
  else showFree([]);
  return box;
}
