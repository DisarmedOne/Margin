import { h, iconEl, api, sound, toast } from '../ui.js';
import { t, tn, getLang } from '../i18n.js';
import { proWall } from '../pro-wall.js';
import examPaper from './exam-paper.js';
import { reportBtn } from '../report.js';
import { calculator } from '../calculator.js';

// Subjects where a calculator helps.
const SUMS = /math|econom|physics|chemistry|biology|geography/;
const needsSums = (exam) => (exam.filters?.subject ?? []).some((s) => SUMS.test(s));

// Search: ready-made practice questions (no AI). One page per choice (section, country, stage, ...), with the
// last practice and the bookmarks on the first page.
// An exam (for example HAVO Dutch) holds chapters; the learner practises one chapter or the whole exam.
// Remembered on this device: the last practice, and the bookmarked groups or exams.
const store = (key, value) => {
  try {
    if (value === undefined) return JSON.parse(localStorage.getItem(`margin.bank.${key}`));
    localStorage.setItem(`margin.bank.${key}`, JSON.stringify(value));
  } catch {}
  return null;
};

// Drawn here because Windows shows no flag emoji.
const stripes = (colours, upright) =>
  `<svg viewBox="0 0 3 3" preserveAspectRatio="none" aria-hidden="true">${colours.map((c, i) => `<rect fill="${c}" ${upright ? `x="${i}" width="1" height="3"` : `y="${i}" width="3" height="1"`}/>`).join('')}</svg>`;
const FLAGS = {
  netherlands: stripes(['#ae1c28', '#fff', '#21468b']),
  belgium: stripes(['#111', '#fdda24', '#ef3340'], true),
  germany: stripes(['#111', '#d00', '#ffce00']),
};

// Names come in several languages; the learner's language first, English otherwise.
const L = (names) => names?.[getLang()] ?? names?.en ?? '';
const NAMES = () => ({ exams: t('School exams'), general: t('General knowledge'), languages: t('Languages'), netherlands: t('Netherlands'), belgium: t('Belgium'), germany: t('Germany'), 'high-school': t('High school'), university: t('University'), vmbo: 'VMBO' });
const labelIn = (index, v) => L(index.values[v]) || NAMES()[v] || v;
const valuesOf = (e, g) => e.filters[g] ?? (g === 'section' ? ['exams'] : []);
const withinIn = (index, at) => index.exams.filter((e) => at.every(([g, v]) => valuesOf(e, g).includes(v)));
// Only exams (subjects) are bookmarked; older bookmarks of a country or level are left out.
const savedMarks = () => (store('saved') ?? []).filter((m) => m.exam);

// The bookmarks that still match something in the bank, for the Today page: a title, a note, and the route that opens it.
export function savedShortcuts(index) {
  return savedMarks()
    .map((m) => index.exams.find((x) => x.id === m.exam))
    .filter(Boolean)
    .map((e) => ({ title: L(e.title), note: tn(e.count, '{n} question|{n} questions'), route: { name: 'bank', exam: e.id } }))
}

const LEVEL = /^(VMBO (BB|KB|GL\/TL)|HAVO|VWO) /;

export default function bank(root, S, ctx) {
  const page = h('div.page');
  root.append(page);
  let alive = true;
  let index = null; // { groups, values, exams }
  const path = []; // the choices made so far, as [group, value]
  let query = '';
  let open = null; // the exam being looked at
  let run = null; // the practice in progress
  let landing = true; // the first page shown after opening Search also gets the shortcuts

  const load = async () => {
    try {
      index = await api(window.margin.bankIndex());
    } catch (e) {
      index = { groups: {}, values: {}, exams: [] };
      toast(e.message);
    }
    if (!alive) return;
    // Opened from a bookmark on Today: go straight to that exam or that set of choices.
    const exam = S.route.exam && index.exams.find((e) => e.id === S.route.exam);
    if (exam) return showExam(exam);
    // Search opens where the learner last was (their country, level, ...), as long as that still has exams.
    const last = store('path');
    if (Array.isArray(last) && last.length && within(last).length) path.push(...last);
    browse();
  };

  // ---------- browse ----------
  // The steps, in order. A step appears only when there is something to choose at it, so new countries,
  // universities and degrees need only new data in the bank's index.json.
  const STEPS = ['section', 'country', 'stage', 'university', 'degree', 'level', 'track'];
  // Shown as "Coming soon" until the bank has questions for them.
  const PLANNED = {
    section: () => ['exams', 'general', 'languages'],
    country: (at) => (at.section === 'exams' ? ['netherlands', 'belgium', 'germany'] : []),
    stage: (at) => (at.country === 'netherlands' ? ['high-school', 'university'] : []),
    level: (at) => (at.country === 'netherlands' && at.stage === 'high-school' ? ['vmbo', 'havo', 'vwo'] : []),
    track: (at) => (at.level === 'vmbo' ? ['basis', 'kader', 'gl-tl'] : []),
  };
  const label = (v) => labelIn(index, v);
  const within = (at) => withinIn(index, at);
  const count = (exams) => tn(exams.reduce((n, e) => n + e.count, 0), '{n} question|{n} questions');
  const matches = (e) => `${L(e.title)} ${L(e.description)} ${Object.values(e.filters).flat().map(label).join(' ')}`.toLowerCase().includes(query.trim().toLowerCase());
  const card = (title, lines, onclick, extra, cls = '', over) => h('button.bank-card' + cls, { type: 'button', onclick, disabled: !onclick }, over ? h('span.label', {}, over) : null, h('span.mtitle', {}, title), ...lines, extra ?? null);
  const examCard = (e) =>
    h('div.bank-item', {}, card(L(e.title).replace(LEVEL, ''), [h('span.small', {}, L(e.description)), h('span.label', {}, [tn(e.sets.length, '{n} part|{n} parts'), count([e])].join(' · '))], () => { showExam(e); whoosh(1); }, null, '.exam', L(e.title).match(LEVEL)?.[0]), bookmarkBtn({ exam: e.id }));
  // A short slide when moving inside Search: in from the right going deeper, from the left going back.
  const whoosh = (dir) => {
    if (!document.documentElement.classList.contains('reduce-motion')) page.animate([{ opacity: 0, transform: `translateX(${dir * 32}px)` }, { opacity: 1, transform: 'none' }], { duration: 300, easing: 'cubic-bezier(.2,.8,.2,1)' });
  };
  const go = (at) => {
    const dir = at.length < path.length ? -1 : 1;
    path.length = 0;
    path.push(...at);
    query = '';
    landing = false;
    store('path', at);
    browse();
    whoosh(dir);
  };

  // ---------- bookmarks ----------
  const saved = savedMarks;
  const keyOf = (mark) => `exam:${mark.exam}`;
  function bookmarkBtn(mark) {
    const btn = h('button.btn.secondary.sm.bank-mark', { type: 'button' });
    const paint = () => {
      const on = saved().some((m) => keyOf(m) === keyOf(mark));
      btn.setAttribute('aria-pressed', String(on));
      btn.replaceChildren(iconEl('bookmark'), on ? t('Saved') : t('Save'));
    };
    btn.onclick = () => {
      const others = saved().filter((m) => keyOf(m) !== keyOf(mark));
      store('saved', others.length === saved().length ? [...others, mark] : others);
      paint();
    };
    paint();
    return btn;
  }

  // Real past exams, one click from the start of Search instead of at the end of the subject choices.
  function realExams() {
    const found = index.exams.flatMap((e) => (e.papers ?? []).filter((p) => p.official).map((p) => [e, p]));
    if (!found.length) return [];
    return [
      h('p.label', {}, t('Real exams')),
      ...found.map(([e, p]) =>
        card(`${L(e.title)} · ${L(p.title)}`, [h('span.label', {}, [t('Official exam'), tn(p.questions, '{n} question|{n} questions'), tn(p.minutes, '{n} minute|{n} minutes')].join(' · '))], () => openPaper(e, p)),
      ),
    ];
  }

  // The last practice and the bookmarks, above the first choice.
  function shortcuts() {
    const out = [];
    const last = store('last');
    const exam = last && index.exams.find((e) => e.id === last.exam);
    if (exam) {
      const part = exam.sets.find((c) => c.id === last.set);
      out.push(h('p.label', {}, t('Continue where you left off')), card(L(exam.title), [h('span.small', {}, part ? L(part.title) : t('All parts'))], () => start(exam, part ?? exam)));
    }
    const marks = saved()
      .map((m) => index.exams.find((x) => x.id === m.exam))
      .filter(Boolean)
      .map(examCard);
    if (marks.length) out.push(h('p.label', {}, t('Saved')), ...marks);
    return out;
  }

  // The options of the next step after the choices so far, or else the exams themselves.
  function step() {
    const left = within(path);
    const at = Object.fromEntries(path);
    const from = path.length ? STEPS.indexOf(path.at(-1)[0]) + 1 : 0;
    for (const group of STEPS.slice(from)) {
      const values = [...new Set([...(PLANNED[group]?.(at) ?? []), ...left.flatMap((e) => valuesOf(e, group))])];
      if (!values.length) continue;
      const cards = values.map((v) => {
        const found = left.filter((e) => valuesOf(e, group).includes(v));
        const flag = group === 'country' && FLAGS[v] ? h('span.bank-flag', { html: FLAGS[v] }) : null;
        return card(label(v), [h('span.label', {}, found.length ? count(found) : t('Coming soon'))], found.length ? () => go([...path, [group, v]]) : null, flag);
      });
      return { group, cards: [...cards, ...left.filter((e) => !valuesOf(e, group).length).map(examCard)] };
    }
    return { group: null, cards: left.map(examCard) };
  }

  function browse() {
    run = null;
    open = null;
    page.replaceChildren();
    const first = !path.length;
    if (!index?.exams.length) {
      page.append(h('header.pagehead', {}, h('div.stack', {}, h('p.label', {}, t('Exams · practice questions')), h('h1.display', {}, t('Find an exam to practise.')))));
      page.append(
        index
          ? h('div.empty', {}, h('div.stack', {}, h('h2.h2', {}, t('Nothing here yet.')), h('p.lede', {}, t('Practice questions could not be loaded. Check your internet connection and open Search again.'))))
          : h('p.lede', {}, t('Loading…')),
      );
      return;
    }
    const { group, cards } = step();
    const title = first ? t('What do you want to practise?') : group ? L(index.groups[group]) || group : label(path.at(-1)[1]);
    page.append(
      h(
        'header.pagehead',
        {},
        h('div.stack', {}, h('p.label', {}, first ? t('Exams · practice questions') : path.map(([, v]) => label(v)).join(' · ')), h('h1.display', {}, title)),
        first
          ? null
          : h('div.row', {}, h('button.btn.secondary.sm', { type: 'button', onclick: () => go(path.slice(0, -1)) }, iconEl('back'), t('Back'))),
      ),
    );
    const options = h(group ? 'div.bank-options' : 'div.bank-results', {}, cards);
    if (!first) {
      const more = landing ? shortcuts() : [];
      page.append(options, ...(more.length ? [h('div.bank-results.bank-home', { style: 'margin-top: var(--s6)' }, more)] : []));
      return;
    }
    // The first page also has the shortcuts, and a search box that finds any exam at once.
    const input = h('input.input', { type: 'search', placeholder: t('Search, for example HAVO Dutch'), value: query, 'aria-label': t('Search'), style: 'font-family: var(--sans)' });
    const body = h('div.bank-results.bank-home');
    const draw = () => {
      const found = index.exams.filter(matches).map(examCard);
      body.replaceChildren(...(query.trim() ? (found.length ? found : [h('p.small', {}, t('No exam matches. Clear a filter or change the words.'))]) : [options, ...realExams(), ...shortcuts()]));
    };
    input.addEventListener('input', () => {
      query = input.value;
      draw();
    });
    page.append(body, h('div.field', { style: 'max-width: 640px; margin-top: var(--s6)' }, input));
    draw();
  }

  // ---------- one exam: its chapters ----------
  // The subject page: each part as a learning path (lesson, then its questions), plus every lesson and every
  // question to look back at. The lessons and questions load a moment after the page is drawn.
  const steps = () => store('steps') ?? {};
  async function wholeSet(exam) {
    if (exam.whole) return exam.whole;
    exam.whole = await api(window.margin.bankSet(exam.id));
    return exam.whole;
  }
  const head = (label, title, back, extra) => h('header.pagehead', {}, h('div.stack', {}, h('p.label', {}, label), h('h1.h2', {}, title)), h('div.row', {}, h('button.btn.secondary.sm', { onclick: () => { back(); whoosh(-1); } }, iconEl('back'), t('Back')), extra ?? null));
  // A part's learning path: its lessons in order, then any topic that has questions but no lesson.
  const pathOf = (whole, part) => {
    const qs = whole.questions.filter((q) => q.set === part.id);
    const lessons = whole.lessons.filter((l) => qs.some((q) => q.topic === l.topic));
    const topics = [...new Set([...lessons.map((l) => l.topic), ...qs.map((q) => q.topic)])];
    return topics.map((topic) => ({ topic, lesson: lessons.find((l) => l.topic === topic) ?? null, count: qs.filter((q) => q.topic === topic).length }));
  };

  function showExam(exam) {
    open = exam;
    run = null;
    const parts = h('div.bank-parts', {}, exam.sets.map((c) => partCard(exam, c, null)));
    page.replaceChildren(
      h(
        'header.pagehead',
        {},
        h('div.stack', {}, h('p.label', {}, t('Exams · practice questions')), h('h1.display', {}, L(exam.title)), h('p.small', {}, L(exam.description))),
        h('div.row', {}, h('button.btn.secondary.sm', { onclick: () => { browse(); whoosh(-1); } }, iconEl('back'), t('Back')), bookmarkBtn({ exam: exam.id })),
      ),
      h('div.row', { style: 'margin-bottom: var(--s6)' }, h('button.btn.lg', { onclick: () => start(exam, exam) }, t('Practise everything'), iconEl('arrow')), h('button.btn.secondary', { onclick: () => allLessons(exam) }, t('All explanations'))),
      h('p.label', { style: 'margin-bottom: var(--s3)' }, t('Parts')),
      parts,
      ...(exam.papers ? [h('p.label', { style: 'margin: var(--s6) 0 var(--s3)' }, t('Practice exams'))] : []),
      ...(exam.papers ? [h('div.bank-parts', {}, exam.papers.map((p) => card(L(p.title), [h('span.label', {}, [p.official ? t('Official exam') : p.pro ? null : t('Free'), tn(p.questions, '{n} question|{n} questions'), tn(p.minutes, '{n} minute|{n} minutes')].filter(Boolean).join(' · ')), p.pro ? h('span.label.probadge', {}, iconEl('lock'), 'Pro') : null], () => openPaper(exam, p), null, p.pro && S.planName === null ? '.locked' : '')))] : []),
    );
    wholeSet(exam)
      .then((whole) => alive && open === exam && !run && parts.replaceChildren(...exam.sets.map((c) => partCard(exam, c, whole))))
      .catch(() => {});
  }

  async function openPaper(exam, meta) {
    if (meta.pro) {
      // The same Pro check as exam mode. If the check itself fails, the exam opens.
      const r = await window.margin.proCheck({ name: 'exams' }).catch(() => null);
      if (r?.ok && r.data) return proWall(() => window.margin.openPricing());
    }
    open = null; // leaving the subject page: its late redraw must not land here
    const mine = (run = {});
    await examPaper({ page, meta, sums: needsSums(exam), title: L(meta.title), examTitle: L(exam.title), back: () => showExam(exam), blocks, isCurrent: () => alive && run === mine });
  }

  function partCard(exam, part, whole) {
    const path = whole ? pathOf(whole, part) : [];
    const at = Math.min(steps()[part.id] ?? 0, Math.max(0, path.length - 1));
    const lessons = path.filter((x) => x.lesson);
    return h(
      'section.bank-part',
      {},
      h('div.stack', { style: '--gap: var(--s2)' }, h('h2.h3', {}, L(part.title)), h('p.small', {}, L(part.description)), h('p.label', {}, [tn(part.count, '{n} question|{n} questions'), lessons.length ? tn(lessons.length, '{n} lesson|{n} lessons') : null].filter(Boolean).join(' · '))),
      lessons.length
        ? h('ol.bank-path', {}, path.map((x, i) => h('li' + (i < at ? '.done' : i === at ? '.now' : ''), {}, x.lesson ? h('button.link', { type: 'button', onclick: () => readLesson(exam, x.lesson) }, x.lesson.title) : h('span', {}, x.topic))))
        : null,
      h(
        'div.row',
        {},
        path.length ? h('button.btn', { onclick: () => learn(exam, part, at) }, at ? t('Continue learning') : t('Start learning'), iconEl('arrow')) : null,
        h('button.btn.secondary', { onclick: () => start(exam, part) }, t('Practise')),
        whole ? h('button.btn.secondary', { onclick: () => allQuestions(exam, part) }, t('All questions')) : null,
      ),
    );
  }

  // ---------- lessons ----------
  const figure = (img) => h('figure.bank-figure', { role: 'img', 'aria-label': img.alt, html: img.svg });
  const tableEl = (tb) =>
    h('figure.bank-table', {}, h('table', {}, h('thead', {}, h('tr', {}, tb.head.map((c) => h('th', {}, c)))), h('tbody', {}, tb.rows.map((r) => h('tr', {}, r.map((c) => h('td', {}, c)))))), tb.caption ? h('figcaption.small', {}, tb.caption) : null);
  const blocks = (l) => [
    ...l.body.map((b) => (typeof b === 'string' ? h('p.body', {}, b) : b.h ? h('h3.h3', {}, b.h) : b.note ? h('p.bank-note', {}, b.note) : b.image ? figure(b.image) : b.table ? tableEl(b.table) : null)),
    l.image ? figure(l.image) : null,
  ];
  const markRead = (l) => store('read', [...new Set([...(store('read') ?? []), l.id])]);

  function readLesson(exam, l) {
    markRead(l);
    page.replaceChildren(head(`${L(exam.title)} · ${l.topic}`, l.title, () => showExam(exam)), h('article.bank-lesson', {}, blocks(l)));
    window.scrollTo?.(0, 0);
  }

  async function allLessons(exam) {
    let whole;
    try {
      whole = await wholeSet(exam);
    } catch (e) {
      return toast(e.message);
    }
    if (!alive) return;
    const groups = exam.sets.map((c) => ({ part: c, lessons: pathOf(whole, c).filter((x) => x.lesson).map((x) => x.lesson) })).filter((g) => g.lessons.length);
    const anchors = new Map();
    const sections = groups.map((g) =>
      h('section.bank-all', {}, h('h2.h2', {}, L(g.part.title)), ...g.lessons.map((l) => {
        const el = h('article.bank-lesson', {}, h('p.label', {}, l.topic), h('h3.h2', {}, l.title), ...blocks(l), report(g.part.id, l.id, l.title));
        anchors.set(l.id, el);
        return el;
      })),
    );
    page.replaceChildren(
      head(L(exam.title), t('All explanations'), () => showExam(exam)),
      groups.length
        ? h('nav.bank-toc', {}, h('p.label', {}, t('Contents')), h('ol', {}, groups.flatMap((g) => g.lessons.map((l) => h('li', {}, h('button.link', { type: 'button', onclick: () => anchors.get(l.id)?.scrollIntoView({ behavior: 'smooth' }) }, l.title))))))
        : h('div.empty', {}, h('div.stack', {}, h('h2.h2', {}, t('Nothing here yet.')), h('p.lede', {}, t('This subject has no explanations yet. Its questions still explain every answer.')))),
      ...sections,
    );
    window.scrollTo?.(0, 0);
  }

  // Every question of a part with its answer and explanation, grouped by topic; each opens on a click.
  async function allQuestions(exam, part) {
    const whole = await wholeSet(exam).catch((e) => (toast(e.message), null));
    if (!whole || !alive) return;
    const qs = whole.questions.filter((q) => q.set === part.id);
    page.replaceChildren(
      head(L(exam.title), `${L(part.title)}: ${t('All questions')}`, () => showExam(exam)),
      ...pathOf(whole, part).map((x) =>
        h(
          'section.bank-all',
          {},
          h('h2.h3', {}, x.topic),
          ...qs.filter((q) => q.topic === x.topic).map((q) =>
            h(
              'details.bank-q',
              {},
              h('summary', {}, q.prompt),
              h(
                'div.stack',
                {},
                q.passage ? h('blockquote.bank-passage', {}, q.passage) : null,
                q.image ? figure(q.image) : null,
                h('ol.bank-q-options', {}, q.options.map((o, i) => h('li' + (i === q.answer ? '.right' : ''), {}, h('span.k', {}, String.fromCharCode(65 + i)), h('span', {}, o)))),
                h('p.small.bank-why', {}, q.explanation),
                report(part.id, q.id, q.prompt),
              ),
            ),
          ),
        ),
      ),
    );
    window.scrollTo?.(0, 0);
  }

  // ---------- learning path ----------
  // One topic at a time: its lesson, then its questions, then on to the next topic. The step is remembered per part.
  async function learn(exam, part, at) {
    const whole = await wholeSet(exam).catch((e) => (toast(e.message), null));
    if (!whole || !alive) return;
    const path = pathOf(whole, part);
    if (at >= path.length) at = 0;
    store('steps', { ...steps(), [part.id]: at });
    run = { exam, unit: part, queue: [], index: 0, right: 0, done: 0, picked: null, summary: null, lessons: whole.lessons, path, at, topic: path[at].topic };
    store('last', { exam: exam.id, set: part.id });
    const x = path[at];
    if (!x.lesson) return more();
    markRead(x.lesson);
    page.replaceChildren(
      head(`${L(exam.title)} · ${t('Step {n} of {total}', { n: at + 1, total: path.length })}`, x.lesson.title, () => showExam(exam)),
      h('article.bank-lesson', {}, blocks(x.lesson)),
      h('div.row', { style: 'margin-top: var(--s6)' }, h('button.btn.lg', { onclick: more }, t('Start the questions'), iconEl('arrow'))),
    );
    window.scrollTo?.(0, 0);
  }

  // ---------- practice ----------
  // `unit` is the exam (all chapters) or one chapter of it.
  async function start(exam, unit) {
    run = { exam, unit, queue: [], index: 0, right: 0, done: 0, picked: null, summary: null, lessons: [] };
    store('last', { exam: exam.id, set: unit === exam ? null : unit.id });
    await more();
  }

  async function more() {
    try {
      const next = await api(window.margin.bankNext(run.unit.id, run.topic ?? null));
      if (!alive) return;
      run.queue = next.questions;
      run.index = 0;
      run.picked = null;
      run.summary = next.summary;
      if (!run.path) run.lessons = next.lessons ?? [];
    } catch (e) {
      toast(e.message);
      return open ? showExam(open) : browse();
    }
    question();
  }

  // ---------- lessons during practice ----------
  // In mixed practice a topic's lesson comes once, before its first question; after a wrong answer it can be opened again.
  const lessonFor = (topic) => run.lessons.find((l) => l.topic === topic);
  const unread = (topic) => run.lessons.find((l) => l.topic === topic && !(store('read') ?? []).includes(l.id));
  function lesson(l) {
    markRead(l);
    page.replaceChildren(
      head(`${L(run.exam.title)} · ${l.topic}`, l.title, () => showExam(run.exam)),
      h('article.bank-lesson', {}, blocks(l)),
      report(run.unit === run.exam ? run.exam.id : run.unit.id, l.id, l.title),
      h('div.row', { style: 'margin-top: var(--s6)' }, h('button.btn.lg', { onclick: question }, t('Continue'), iconEl('arrow'))),
    );
    window.scrollTo?.(0, 0);
  }

  function question() {
    const q = run.queue[run.index];
    if (q && run.picked == null && unread(q.topic)) return lesson(unread(q.topic));
    page.replaceChildren(
      h(
        'header.pagehead',
        {},
        h('div.stack', {}, h('p.label', {}, L(run.exam.title)), h('h1.h2', {}, run.unit === run.exam ? t('All parts') : L(run.unit.title))),
        h('button.btn.secondary.sm', { onclick: () => showExam(run.exam) }, iconEl('back'), t('Parts')),
      ),
    );
    if (!q && run.path) {
      const next = run.path[run.at + 1];
      if (next) store('steps', { ...steps(), [run.unit.id]: run.at + 1 });
      page.append(
        h(
          'div.empty',
          {},
          h(
            'div.stack',
            {},
            h('p.label', {}, t('Step {n} of {total}', { n: run.at + 1, total: run.path.length })),
            h('h2.h2', {}, next ? t('Topic done: {topic}', { topic: run.topic }) : t('You have finished this part.')),
            run.done ? h('p.small', {}, t('This round: {right} of {n} right.', { right: run.right, n: run.done })) : h('p.lede', {}, t('Nothing in this topic is due right now.')),
            h(
              'div.row',
              {},
              next ? h('button.btn', { onclick: () => learn(run.exam, run.unit, run.at + 1) }, t('Next: {topic}', { topic: next.lesson?.title ?? next.topic }), iconEl('arrow')) : null,
              h('button.btn.secondary', { onclick: () => showExam(run.exam) }, t('Back')),
            ),
          ),
        ),
      );
      return;
    }
    if (!q) {
      page.append(
        h(
          'div.empty',
          {},
          h(
            'div.stack',
            {},
            h('h2.h2', {}, run.done ? t('Nothing due right now.') : t('You have done everything here for now.')),
            h('p.lede', {}, t('Questions come back when it is time to see them again. Try another part, or come back tomorrow.')),
            run.done ? h('p.small', {}, t('This round: {right} of {n} right.', { right: run.right, n: run.done })) : null,
            h('div.row', {}, h('button.btn', { onclick: () => start(run.exam, run.unit) }, t('Check again')), h('button.btn.secondary', { onclick: () => showExam(run.exam) }, t('Parts'))),
          ),
        ),
      );
      return;
    }
    const locked = run.picked != null;
    const opts = h(
      'div.options' + (locked ? '.locked' : ''),
      {},
      q.options.map((text, i) =>
        h(
          'button.option' + (locked ? (i === q.answer ? '.right' : i === run.picked ? '.wrong' : '.dim') : ''),
          { disabled: locked, onclick: () => answer(q, i) },
          h('span.k', {}, String.fromCharCode(65 + i)),
          h('span', {}, text),
          locked && (i === q.answer || i === run.picked) ? h('span.mark', {}, i === q.answer ? t('Right') : t('Yours')) : null,
        ),
      ),
    );
    page.append(
      h(
        'div.stage',
        {},
        h(
          'div.stack',
          {},
          h('div.meta', {}, h('p.label', {}, q.topic), h('p.label', {}, t('Mastered {n}', { n: `${run.summary.mastered} / ${run.summary.total}` }))),
          q.passage ? h('blockquote.bank-passage', {}, q.passage) : null,
          q.image ? figure(q.image) : null,
          h('p.h3', {}, q.prompt),
          opts,
          needsSums(run.exam) ? calculator() : null,
          locked ? h('p.small.bank-why', {}, q.explanation) : null,
          locked && q.source ? h('p.label', {}, q.source) : null,
          locked ? h('div.row', {}, h('button.btn.lg', { onclick: advance }, t('Next'), iconEl('arrow')), run.picked !== q.answer && lessonFor(q.topic) ? h('button.btn.secondary', { onclick: () => lesson(lessonFor(q.topic)) }, t('Learn this')) : null, report(q.set ?? run.unit.id, q.id, q.prompt)) : null,
        ),
      ),
    );
  }

  // Tells us something is wrong. Needs an account; one report per question or lesson for each account.
  const report = (set, id, about) => reportBtn((note) => window.margin.bankReport(set, id, [note, about].filter(Boolean).join(' | ').slice(0, 300)), id);

  function answer(q, i) {
    run.picked = i;
    const correct = i === q.answer;
    run.done++;
    if (correct) run.right++;
    sound?.[correct ? 'right' : 'wrong']?.();
    api(window.margin.bankAnswer(q.set ?? run.unit.id, q.id, correct)).catch(() => {});
    question();
  }

  function advance() {
    run.index++;
    run.picked = null;
    if (run.index >= run.queue.length) return more();
    question();
  }

  load();
  return () => {
    alive = false;
  };
}
