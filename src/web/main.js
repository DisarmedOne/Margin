// Margin on the web: the Search and practice screen of the desktop app, without papers or accounts.
import './shim.js';
import bank from './views/bank.js';
import { h, iconEl } from './ui.js';
import { t, setLang } from './i18n.js';

const LANGS = { en: 'English', nl: 'Nederlands', de: 'Deutsch', fr: 'Français', es: 'Español', pt: 'Português', it: 'Italiano', pl: 'Polski', tr: 'Türkçe', ru: 'Русский', ar: 'العربية', hi: 'हिन्दी', zh: '中文', ja: '日本語', ko: '한국어' };
const saved = localStorage.getItem('margin.lang');
const guess = (navigator.language || 'en').slice(0, 2);
let lang = LANGS[saved] ? saved : LANGS[guess] ? guess : 'en';

let cleanup = null;
function draw() {
  document.title = 'Margin · ' + t('Search');
  const select = h('select.select', { 'aria-label': 'Language', onchange: async (e) => { lang = e.target.value; localStorage.setItem('margin.lang', lang); await setLang(lang); draw(); } },
    Object.entries(LANGS).map(([code, name]) => h('option', { value: code, selected: code === lang }, name)));
  document.getElementById('sidebar').replaceChildren(
    h('div.wordmark', {}, h('b', {}, 'Margin'), h('i')),
    h('nav.nav', { 'aria-label': t('Main') }, h('button', { 'aria-current': 'page' }, iconEl('search'), t('Search'))),
    h('div.sidecard', {}, h('div.field', {}, select), h('a.btn.sm', { href: '/margin/' }, 'Get the Margin app')),
  );
  cleanup?.();
  const view = document.getElementById('view');
  view.replaceChildren();
  cleanup = bank(view, {}, { go() {} }) || null;
}

await setLang(lang);
draw();
