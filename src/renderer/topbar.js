// The slim bar across the top: show or hide the sidebar, Back, Forward, and the name of the page.
import { h } from './ui.js';
import { t } from './i18n.js';
import { makeHistory } from './history.js';

const icon = (path) => `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">${path}</svg>`;
const SIDEBAR = icon('<rect x="3.5" y="5" width="17" height="14" rx="2"/><path d="M9.5 5v14"/>');
const BACK = icon('<path d="M14.5 5.5 8 12l6.5 6.5"/>');
const FORWARD = icon('<path d="M9.5 5.5 16 12l-6.5 6.5"/>');

const read = () => {
  try {
    return localStorage.getItem('sidebar') === 'hidden';
  } catch {
    return false;
  }
};

// focus: full-window screens with their own way out. skip: pages Back must not reopen.
export function makeTopbar({ el, go, title, focus, skip = new Set(), alive = () => true }) {
  const history = makeHistory();
  let current = null;
  const step = (n) => {
    const route = history.move(n, alive);
    if (route) go(route);
  };
  const control = (html, onclick) => h('button.topbar-btn', { type: 'button', html, onclick });
  const toggle = control(SIDEBAR, () => {
    const hidden = document.body.classList.toggle('no-sidebar');
    toggle.setAttribute('aria-pressed', String(!hidden));
    try {
      localStorage.setItem('sidebar', hidden ? 'hidden' : 'shown');
    } catch {
      /* it is only a preference */
    }
  });
  const back = control(BACK, () => step(-1));
  const forward = control(FORWARD, () => step(1));
  const group = h('div.topbar-controls', {}, toggle, back, forward);
  const name = h('p.topbar-title', { 'aria-live': 'polite' });
  el.replaceChildren(group, name);
  document.body.classList.toggle('no-sidebar', read());
  toggle.setAttribute('aria-pressed', String(!read()));

  addEventListener('keydown', (e) => {
    if (!e.altKey || e.ctrlKey || e.defaultPrevented || focus.has(current)) return;
    if (e.key === 'ArrowLeft') step(-1);
    else if (e.key === 'ArrowRight') step(1);
  });

  return (route) => {
    current = route.name;
    const inFocus = focus.has(route.name);
    if (!inFocus && !skip.has(route.name)) history.visit(route);
    group.hidden = inFocus;
    el.classList.toggle('bare', inFocus);
    name.textContent = inFocus ? '' : title(route);
    // Set on every page, so a change of language reaches them.
    for (const [button, label] of [[toggle, t('Show or hide the sidebar')], [back, t('Back')], [forward, t('Forward')]]) {
      button.title = label;
      button.setAttribute('aria-label', label);
    }
    back.disabled = !history.can(-1, alive);
    forward.disabled = !history.can(1, alive);
  };
}
