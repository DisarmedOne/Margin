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
  const lines = together ? [[plans[0].renews ? t('Renews') : t('Ends'), plans[0]]] : plans.map((p) => [p.unlimited ? NAMES[p.product] : `${NAMES[p.product]} Pro`, p]);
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
          p.expiresAt && !p.renews ? h('span', {}, p.daysLeft ? tn(p.daysLeft, '{n} day left|{n} days left') : t('Last day')) : null,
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

// sync is null when nobody is signed in. A plan that cannot be read is never shown as free.
// Call stop() on the card when its screen closes.
export function planCard({ title, sync, gives, free, upgrade }) {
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
      h('button.btn.sm.buy', { type: 'button', onclick: upgrade }, t('Upgrade')),
    );

  let shown = '';
  function draw(state) {
    // Only redrawn when something differs, so a quiet check never makes the card flicker.
    const key = JSON.stringify([state.status, state.data, state.error?.message]);
    if (state.status === 'none' || key === shown) return;
    shown = key;
    if (state.status === 'loading') return show('pro-card', h('p.small', { role: 'status' }, t('Checking your plan…')));
    if (state.status === 'error') {
      return show(
        'pro-card',
        h('p.error-text', { role: 'alert' }, `${t('Could not check your plan.')} ${state.error.message}`),
        h('button.btn.sm.secondary', { type: 'button', onclick: () => sync.run({ force: true }) }, t('Try again')),
      );
    }
    const { plans, unlimited } = state.data;
    const pro = proName(plans);
    // Margin can lift the paper limit for an account without a plan, as the website shows too.
    const noLimit = APP === 'margin' && unlimited && !pro;
    if (!pro && !noLimit) return showFree(plans);
    show(
      'pro-card pro',
      h('p.plan-name', {}, pro ?? t('Unlimited papers')),
      h('p.small', {}, pro === 'Max' ? t('Pro in Margin, Indent and Fluent.') : gives),
      dates(noLimit ? [{ product: 'margin', expiresAt: null, unlimited: true }, ...plans] : plans),
    );
  }

  box.stop = () => {};
  if (sync) {
    box.stop = sync.subscribe(draw);
    sync.run({ force: true });
  } else showFree([]);
  return box;
}
