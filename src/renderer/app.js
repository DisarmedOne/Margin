import { proName } from './plan.js';
import { makeAccountSync } from './account-sync.js';
import { proWall } from './pro-wall.js';
import { askName } from './name-step.js';
import { copyInviteLink } from './invite.js';
import { KEY as SCHOOL_KEY } from './school-step.js';
import { makeTopbar } from './topbar.js';
import { h, iconEl, api, toast, setSound, plain, sound } from './ui.js';
import { t, tn, setLang } from './i18n.js';
import today from './views/today.js';
import library from './views/library.js';
import bank from './views/bank.js';
import paper from './views/paper.js';
import level from './views/level.js';
import review from './views/review.js';
import progress from './views/progress.js';
import settings from './views/settings.js';
import exams from './views/exams.js';
import me from './views/me.js';
import signin from './views/signin.js';
import add from './views/add.js';
import practice from './views/practice.js';
import { timer } from './focus.js';
import groups from './views/groups.js';
import cards from './views/cards.js';

const views = { today, me, bank, add, practice, library, paper, level, review, progress, settings, exams, signin, groups, cards };
const FOCUS = new Set(['signin', 'level']);

const S = { settings: null, profile: null, papers: [], languages: {}, route: { name: 'today' } };
let cleanup = null;

const todayXp = (p) => p?.daily?.[p.today] || 0;

// Screens that may be part of Pro.
const PRO_SCREENS = ['exams'];

const ctx = {
  go(route) {
    const show = () => {
      S.route = route;
      render();
    };
    if (!PRO_SCREENS.includes(route.name)) return show();
    // if the check itself fails, the screen opens; the main process still guards what matters
    window.margin
      .proCheck(route)
      .then((r) => (r.ok && r.data ? proWall(() => window.margin.openPricing()) : show()))
      .catch(show);
  },
  // The first screen once signed in.
  enter() {
    // The website's links open a screen directly, e.g. /app/#review.
    const wanted = location.hash.slice(1);
    ctx.go({ name: ['today', 'library', 'review', 'bank', 'progress', 'me'].includes(wanted) ? wanted : 'today' });
  },
  refreshNav: () => renderSidebar(),
  async refreshProfile() {
    S.profile = await api(window.margin.profile());
    renderSidebar();
  },
  setProfile(p) {
    const goal = S.settings.dailyGoal;
    const before = todayXp(S.profile);
    S.profile = p;
    renderSidebar();
    if (before < goal && todayXp(p) >= goal) {
      sound.bonus();
      toast(t('Daily goal reached: {goal} XP. See you tomorrow, or keep going.', { goal }));
    }
  },
  applySettings(s) {
    S.settings = s;
    if (S.profile) renderSidebar();
    const root = document.documentElement;
    if (s.theme === 'system') root.removeAttribute('data-theme');
    else root.dataset.theme = s.theme;
    const reduce = s.motion === 'reduced' || (s.motion === 'system' && matchMedia('(prefers-reduced-motion: reduce)').matches);
    root.classList.toggle('reduce-motion', reduce);
    root.dataset.size = s.readingSize || 'm';
    setSound(s.sound);
  },
  // Switching language reloads the strings, then redraws the whole window in place.
  async setLanguage(code) {
    await setLang(code);
    translateStatic();
    render();
  },
  upsertPaper(p) {
    const i = S.papers.findIndex((x) => x.id === p.id);
    if (i >= 0) S.papers[i] = p;
    else S.papers.unshift(p);
  },
  // Dropped files go to the upload walkthrough.
  addFiles(paths) {
    ctx.go({ name: 'add', paths });
  },
  async removePaper(id) {
    ctx.setProfile(await api(window.margin.removePaper(id)));
    S.papers = S.papers.filter((p) => p.id !== id);
    ctx.go({ name: 'library' });
  },
  addPaper() {
    ctx.go({ name: 'add' });
  },
};

const PAGES = { today: 'Today', me: 'Profile', bank: 'Exams', library: 'My material', add: 'My material', review: 'Review', cards: 'Review', exams: 'Planner', practice: 'Study tools', groups: 'Groups', progress: 'Progress', settings: 'Settings' };
const pageTitle = (route) => {
  if (route.name === 'paper') {
    const paper = S.papers.find((p) => p.id === route.id);
    return paper?.outline?.title ? plain(paper.outline.title) : t('My material');
  }
  return PAGES[route.name] ? t(PAGES[route.name]) : '';
};
const updateTopbar = makeTopbar({
  el: document.getElementById('topbar'),
  go: (route) => ctx.go(route),
  title: pageTitle,
  focus: FOCUS,
  skip: new Set(['add']),
  // A deleted paper is not somewhere to go back to.
  alive: (route) => route.name !== 'paper' || S.papers.some((p) => p.id === route.id),
});

// The signed-in account, kept in step with the website and the other apps.
// S.planName is for the sidebar: undefined while unknown (it then says nothing), null on the free plan.
// The first-name question, put once per run, and never over a lesson.
const nameAsked = new Set();
let nameDialog = null;
function maybeAskName(state) {
  if (state.status === 'none') nameDialog?.close();
  if (state.status !== 'ok' || !state.data.needsName || nameAsked.has(state.who) || ['level'].includes(S.route.name)) return;
  nameAsked.add(state.who);
  nameDialog = askName(async (value) => {
    await api(window.margin.saveName(value));
    accountSync.run({ force: true });
  });
}
const accountSync = makeAccountSync({
  who: () => S.account?.email ?? '',
  fetch: () => api(window.margin.sync()),
  onChange(state) {
    if (state.status === 'ok') {
      S.account = { email: state.who, name: state.data.name };
      S.planName = proName(state.data.plans) ?? (state.data.unlimited ? t('Unlimited papers') : null);
    } else S.planName = state.status === 'none' ? null : undefined;
    if (S.profile) renderSidebar();
    maybeAskName(state);
  },
  // Signed out elsewhere, suspended or deleted. A lesson in progress is left alone until it ends.
  onEnded() {
    S.account = null;
    toast(t('You have been signed out. Sign in again.'));
    if (!FOCUS.has(S.route.name)) ctx.go({ name: 'signin' });
  },
});
ctx.account = accountSync;
accountSync.watch();

function render() {
  // Checked here, in one place: nothing opens until someone has signed in.
  if (!S.account) S.route = { name: 'signin' };
  const swap = () => {
    cleanup?.();
    cleanup = null;
    const view = document.getElementById('view');
    view.replaceChildren();
    view.scrollTop = 0;
    document.getElementById('shell').classList.toggle('focus', FOCUS.has(S.route.name));
    renderSidebar();
    accountSync.run();
    updateTopbar(S.route);
    cleanup = views[S.route.name](view, S, ctx) || null;
  };
  // Cross-fade between pages instead of snapping; the sidebar stays put (see ::view-transition in styles.css).
  const animate = document.startViewTransition && !document.documentElement.classList.contains('reduce-motion');
  if (animate) document.startViewTransition(swap);
  else swap();
}

function renderSidebar() {
  const side = document.getElementById('sidebar');
  if (!S.profile) return;
  const p = S.profile;
  // A dot on Me until the learner has told Margin about their school.
  let meNew = false;
  try {
    meNew = !localStorage.getItem(SCHOOL_KEY);
  } catch {}
  const navItem = (name, label, ic, count) =>
    h(
      'button',
      {
        'aria-current': S.route.name === name || (name === 'library' && (S.route.name === 'paper' || S.route.name === 'add')) || (name === 'review' && S.route.name === 'cards') ? 'page' : null,
        onclick: () => ctx.go({ name }),
      },
      iconEl(ic),
      label,
      count ? h('span.count', {}, count > 99 ? '99+' : count) : null,
      PRO_SCREENS.includes(name) && S.planName === null ? h('span.navlock', { title: 'Steelfable Pro', 'aria-label': 'Steelfable Pro' }, iconEl('lock')) : null,
      name === 'me' && meNew ? h('span.navdot', { 'aria-label': t('New') }) : null,
    );

  const span = p.rank.next ? p.rank.next.xp - p.rank.floor : 1;
  const into = p.rank.next ? (p.xp - p.rank.floor) / span : 1;
  const goal = S.settings.dailyGoal || 60;
  const today = todayXp(p);
  const met = today >= goal;

  side.replaceChildren(
    h('div.wordmark', {}, h('b', {}, 'Margin'), h('i'), h('span.ver', {}, 'v' + S.version)),
    h(
      'nav.nav',
      { 'aria-label': t('Main') },
      navItem('today', t('Today'), 'sun'),
      navItem('bank', t('Exams'), 'exams'),
      navItem('library', t('My material'), 'library'),
      navItem('review', t('Review'), 'review', p.due),
      navItem('exams', t('Planner'), 'calendar'),
      navItem('practice', t('Study tools'), 'timer'),
      navItem('groups', t('Groups'), 'groups'),
      navItem('progress', t('Progress'), 'progress'),
      navItem('me', t('Profile'), 'person'),
      navItem('settings', t('Settings'), 'settings'),
    ),
    h(
      'div.sidecard',
      {},
      // Shown while the focus timer runs; leads back to it.
      timer.state.phase === 'idle'
        ? null
        : h(
            'button.focuschip',
            { type: 'button', onclick: () => ctx.go({ name: 'practice' }) },
            h('span', {}, timer.state.left !== null ? t('Paused') : timer.state.phase === 'break' ? t('Break') : t('Focusing')),
            h('b', { 'data-focus-time': '' }, timer.left()),
          ),
      // What the account holds, by name, or the free plan.
      S.planName
        ? h('div.plan', {}, h('span.label', {}, S.planName))
        : S.planName === undefined
          ? null
          : h(
              'div.plan',
              {},
              h('span.label', {}, t('Free plan')),
              h('button.btn.sm.buy', { type: 'button', onclick: () => window.margin.openPricing() }, t('Upgrade')),
            ),
      // The free way to more papers, one click from anywhere.
      S.planName === null ? h('button.link.sideinvite', { type: 'button', onclick: copyInviteLink }, iconEl('plus'), t('Invite a friend, get a free paper')) : null,
      h(
        `div.goal${met ? '.met' : ''}`,
        { title: met ? t('Daily goal reached') : t("{n} XP to today's goal", { n: goal - today }) },
        h('div.row', {}, h('span.label', {}, t('Today')), h('span.num.small', {}, met ? t('{n} XP · goal met', { n: today }) : `${today} / ${goal} XP`)),
        h('div.track', {}, h('i', { style: `width:${Math.min(100, Math.round((today / goal) * 100))}%` })),
      ),
      h('p.label', { style: 'margin-top: var(--s3)' }, t('Rank')),
      h('p.rank', {}, t(p.rank.name)),
      h(
        'div.track',
        { title: p.rank.next ? t('{n} XP to {rank}', { n: p.rank.next.xp - p.xp, rank: t(p.rank.next.name) }) : t('Top rank') },
        h('i', { style: `width:${Math.round(into * 100)}%` }),
      ),
      h(
        'div.row',
        {},
        h('span.num.small', {}, `${p.xp.toLocaleString()} XP`),
        h(
          `span.streak${p.streak ? '' : '.cold'}`,
          { title: p.streak ? tn(p.streak, '{n}-day streak|{n}-day streak') : t('Finish a level or a review today to start a streak') },
          iconEl('flame'),
          p.streak ? tn(p.streak, '{n} day|{n} days') : t('No streak'),
        ),
      ),
    ),
  );
}

function wireDragDrop() {
  let depth = 0;
  const allowed = () => !FOCUS.has(S.route.name);
  window.addEventListener('dragenter', (e) => {
    e.preventDefault();
    if (!allowed()) return;
    depth++;
    document.body.classList.add('dropping');
  });
  window.addEventListener('dragleave', () => {
    depth = Math.max(0, depth - 1);
    if (!depth) document.body.classList.remove('dropping');
  });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    depth = 0;
    document.body.classList.remove('dropping');
    if (!allowed()) return;
    const paths = [...e.dataTransfer.files].map((f) => window.margin.pathForFile(f)).filter(Boolean);
    if (paths.length) ctx.addFiles(paths);
  });
}

// Shown once a new version has downloaded. A native <dialog> gives focus trapping and Esc (= Later).
function showUpdate({ version, current }) {
  if (document.querySelector('.update')) return;
  const dialog = h(
    'dialog.update',
    {
      'aria-labelledby': 'update-title',
      // Keeps level and review shortcuts from reacting to keys meant for this prompt.
      onkeydown: (e) => e.stopPropagation(),
      onclose: () => dialog.remove(),
    },
    h('p.label', {}, t('Update ready')),
    h('h2.h2', { id: 'update-title' }, t('Margin {version} is ready', { version })),
    h('p.body', {}, t('Restart now to update, or choose Later and it installs when you close Margin. Your papers and progress stay as they are.')),
    h('p.update-ver', {}, h('span', {}, 'v' + current), h('i'), h('b', {}, 'v' + version)),
    h(
      'div.update-actions',
      {},
      h('button.btn', { onclick: () => api(window.margin.installUpdate()).catch((e) => toast(e.message)) }, t('Restart now')),
      // Focus starts here, so a stray Enter cannot restart the app in the middle of a level.
      h('button.btn.ghost', { autofocus: true, onclick: () => dialog.close() }, t('Later')),
    ),
  );
  document.body.append(dialog);
  dialog.showModal();
}

function translateStatic() {
  document.getElementById('exit-full').textContent = `${t('Exit full screen')} · F11`;
  document.querySelector('.drop-overlay .label').textContent = t('Drop to add');
  document.querySelector('.drop-overlay .h2').textContent = t('Let go of the file anywhere');
}

// Registered before the app starts, so a reload in full screen still shows the way out.
document.getElementById('exit-full').onclick = () => window.margin.toggleFullScreen();
window.margin.onFullScreen((on) => document.body.classList.toggle('fullscreen', on));

async function boot() {
  const data = await api(window.margin.boot());
  Object.assign(S, data);
  await setLang(data.settings.language);
  ctx.applySettings(data.settings);
  matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', () => ctx.applySettings(S.settings));

  window.margin.onPaper((p) => {
    const before = S.papers.find((x) => x.id === p.id);
    ctx.upsertPaper(p);
    const r = S.route;
    if (r.name === 'library' || (r.name === 'paper' && r.id === p.id)) render();
    else if (before?.status === 'reading' && p.status === 'ready') toast(t('"{title}" is ready to study.', { title: plain(p.outline.title) }));
    else if (before?.status === 'reading' && p.status === 'error') toast(t('Could not read {file}.', { file: p.fileName }));
  });

  // Papers or progress arrived from another device: redraw only pages that just show things. Any other page
  // (Me, Search, an exam, a lesson, ...) may be mid-step, and a redraw would send the learner back to its start;
  // it shows the new data the next time it opens.
  window.margin.onSynced?.(async () => {
    if (['level', 'exams', 'add', 'signin', 'bank'].includes(S.route.name)) return;
    const route = S.route;
    const fresh = await api(window.margin.boot());
    const changed = JSON.stringify([fresh.papers, fresh.profile]) !== JSON.stringify([S.papers, S.profile]);
    S.papers = fresh.papers;
    S.profile = fresh.profile;
    // Redraw only the page that was open when the sync came in, and only if something on it changed:
    // a redraw resets what someone was clicking through (Search's steps, Library's scroll).
    if (changed && S.route === route && ['today', 'library', 'progress'].includes(route.name)) render();
  });

  // The language was changed on the account page (web only).
  addEventListener('margin-language', async () => {
    S.settings = (await api(window.margin.boot())).settings;
    ctx.setLanguage(S.settings.language);
  });

  wireDragDrop();
  window.addEventListener('focus-change', renderSidebar);
  setInterval(() => {
    const event = timer.tick();
    if (event) {
      sound.done();
      toast(event === 'break' ? t('25 minutes done. Take a 5 minute break.') : t('Break over. Start the next round when you are ready.'));
      window.dispatchEvent(new Event('focus-change'));
    } else if (timer.state.phase !== 'idle') {
      for (const el of document.querySelectorAll('[data-focus-time]')) el.textContent = timer.left();
    }
  }, 500);
  translateStatic();
  ctx.enter();
  window.margin.onUpdate(showUpdate);
  // A clicked reminder opens Review, but never pulls someone out of a level or a practice test.
  window.margin.onOpenReview(() => !['level', 'exams'].includes(S.route.name) && ctx.go({ name: 'review' }));
}

boot().catch((e) => {
  document.getElementById('view').replaceChildren(
    h('div.page', {}, h('p.label', {}, t('Startup error')), h('h1.h1', {}, t('Margin could not start.')), h('p.body', {}, e.message)),
  );
});
