import { h, iconEl, api, sound, toast } from '../ui.js';
import { t, tn, getLang } from '../i18n.js';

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
const NAMES = () => ({ exams: t('Exams'), general: t('General knowledge'), languages: t('Languages'), netherlands: t('Netherlands'), belgium: t('Belgium'), germany: t('Germany'), 'high-school': t('High school'), university: t('University'), vmbo: 'VMBO' });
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

export default function bank(root, S, ctx) {
  const page = h('div.page');
  root.append(page);
  let alive = true;
  let index = null; // { groups, values, exams }
  const path = []; // the choices made so far, as [group, value]
  let query = '';
  let open = null; // the exam being looked at
  let run = null; // the practice in progress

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
  const card = (title, lines, onclick, extra) => h('button.bank-card', { type: 'button', onclick, disabled: !onclick }, h('span.mtitle', {}, title), ...lines, extra ?? null);
  const examCard = (e) =>
    h('div.bank-item', {}, card(L(e.title), [h('span.small', {}, L(e.description)), h('span.label', {}, [tn(e.sets.length, '{n} part|{n} parts'), count([e])].join(' · '))], () => showExam(e)), bookmarkBtn({ exam: e.id }));
  const go = (at) => {
    path.length = 0;
    path.push(...at);
    query = '';
    browse();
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
      page.append(h('header.pagehead', {}, h('div.stack', {}, h('p.label', {}, t('Search · practice questions')), h('h1.display', {}, t('Find an exam to practise.')))));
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
        h('div.stack', {}, h('p.label', {}, first ? t('Search · practice questions') : path.map(([, v]) => label(v)).join(' · ')), h('h1.display', {}, title)),
        first
          ? null
          : h('div.row', {}, h('button.btn.secondary.sm', { type: 'button', onclick: () => go(path.slice(0, -1)) }, iconEl('back'), t('Back'))),
      ),
    );
    const options = h(group ? 'div.bank-options' : 'div.bank-results', {}, cards);
    if (!first) {
      page.append(options);
      return;
    }
    // The first page also has the shortcuts, and a search box that finds any exam at once.
    const input = h('input.input', { type: 'search', placeholder: t('Search, for example HAVO Dutch'), value: query, 'aria-label': t('Search'), style: 'font-family: var(--sans)' });
    const body = h('div.bank-results.bank-home');
    const draw = () => {
      const found = index.exams.filter(matches).map(examCard);
      body.replaceChildren(...(query.trim() ? (found.length ? found : [h('p.small', {}, t('No exam matches. Clear a filter or change the words.'))]) : [options, ...shortcuts()]));
    };
    input.addEventListener('input', () => {
      query = input.value;
      draw();
    });
    page.append(body, h('div.field', { style: 'max-width: 640px; margin-top: var(--s6)' }, input));
    draw();
  }

  // ---------- one exam: its chapters ----------
  function showExam(exam) {
    open = exam;
    run = null;
    page.replaceChildren(
      h(
        'header.pagehead',
        {},
        h('div.stack', {}, h('p.label', {}, t('Search · practice questions')), h('h1.display', {}, L(exam.title)), h('p.small', {}, L(exam.description))),
        h('div.row', {}, h('button.btn.secondary.sm', { onclick: browse }, iconEl('back'), t('Back')), bookmarkBtn({ exam: exam.id })),
      ),
      h('div.row', { style: 'margin-bottom: var(--s5)' }, h('button.btn.lg', { onclick: () => start(exam, exam) }, t('Practise everything'), iconEl('arrow'))),
      h('p.label', { style: 'margin-bottom: var(--s3)' }, t('Parts')),
      h(
        'div.bank-results',
        {},
        exam.sets.map((c) =>
          h('button.bank-card', { onclick: () => start(exam, c) }, h('span.mtitle', {}, L(c.title)), h('span.small', {}, L(c.description)), h('span.label', {}, tn(c.count, '{n} question|{n} questions'))),
        ),
      ),
    );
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
      const next = await api(window.margin.bankNext(run.unit.id, null));
      if (!alive) return;
      run.queue = next.questions;
      run.index = 0;
      run.picked = null;
      run.summary = next.summary;
      run.lessons = next.lessons ?? [];
    } catch (e) {
      toast(e.message);
      return open ? showExam(open) : browse();
    }
    question();
  }

  // ---------- course pages ----------
  // A topic's page comes once, before its first question; after a wrong answer it can be opened again.
  const lessonFor = (topic) => run.lessons.find((l) => l.topic === topic);
  const unread = (topic) => run.lessons.find((l) => l.topic === topic && !(store('read') ?? []).includes(l.id));
  const figure = (img) => h('figure.bank-figure', { role: 'img', 'aria-label': img.alt, html: img.svg });
  function lesson(l) {
    store('read', [...new Set([...(store('read') ?? []), l.id])]);
    page.replaceChildren(
      h('header.pagehead', {}, h('div.stack', {}, h('p.label', {}, `${L(run.exam.title)} · ${l.topic}`), h('h1.h2', {}, l.title)), h('button.btn.secondary.sm', { onclick: () => showExam(run.exam) }, iconEl('back'), t('Parts'))),
      h('article.stage.bank-lesson', {}, h('div.stack', {}, ...l.body.map((para) => h('p.body', {}, para)), l.image ? figure(l.image) : null, h('div.row', {}, h('button.btn.lg', { onclick: question }, t('Continue'), iconEl('arrow'))))),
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
          locked ? h('p.small.bank-why', {}, q.explanation) : null,
          locked && q.source ? h('p.label', {}, q.source) : null,
          locked ? h('div.row', {}, h('button.btn.lg', { onclick: advance }, t('Next'), iconEl('arrow')), run.picked !== q.answer && lessonFor(q.topic) ? h('button.btn.secondary', { onclick: () => lesson(lessonFor(q.topic)) }, t('Learn this')) : null, reportBtn(q)) : null,
        ),
      ),
    );
  }

  // Tells us a question is wrong. Needs an account; one report per question.
  const reported = new Set();
  function reportBtn(q) {
    if (window.margin.noReport) return null; // the web version has no accounts to report from
    const done = reported.has(q.id);
    return h('button.btn.secondary', { disabled: done, onclick: async () => {
      try {
        await api(window.margin.bankReport(q.set ?? run.unit.id, q.id, ''));
        reported.add(q.id);
        toast(t('Thanks. We will check this question.'));
        question();
      } catch (e) {
        toast(e.message);
      }
    } }, done ? t('Reported') : t('Report a mistake'));
  }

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
