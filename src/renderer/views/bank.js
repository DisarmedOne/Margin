import { h, iconEl, api, sound, toast } from '../ui.js';
import { t, tn, getLang } from '../i18n.js';

// Search: ready-made practice questions (no AI), found by searching or by filters.
// An exam (for example HAVO Dutch) holds chapters; the learner practises one chapter or the whole exam.
export default function bank(root, S, ctx) {
  const page = h('div.page');
  root.append(page);
  let alive = true;
  let index = null; // { groups, values, exams }
  const chosen = {}; // filter group -> picked value
  let query = '';
  let showFilters = false;
  let open = null; // the exam being looked at
  let run = null; // the practice in progress

  // Names come in several languages; the learner's language first, English otherwise.
  const L = (names) => names?.[getLang()] ?? names?.en ?? '';

  const load = async () => {
    try {
      index = await api(window.margin.bankIndex());
    } catch (e) {
      index = { groups: {}, values: {}, exams: [] };
      toast(e.message);
    }
    if (alive) browse();
  };

  // ---------- browse ----------
  function groups() {
    const out = new Map();
    for (const e of index.exams) for (const [g, vs] of Object.entries(e.filters)) for (const v of vs) (out.get(g) ?? out.set(g, new Set()).get(g)).add(v);
    for (const [g, vs] of out) if (vs.size < 2 || g === 'skill' || g === 'language') out.delete(g);
    return out;
  }
  const label = (v) => L(index.values[v]) || v;
  const matches = (e) => {
    const words = `${L(e.title)} ${L(e.description)} ${Object.values(e.filters).flat().map(label).join(' ')}`.toLowerCase();
    return Object.entries(chosen).every(([g, v]) => !v || e.filters[g]?.includes(v)) && words.includes(query.trim().toLowerCase());
  };

  function browse() {
    run = null;
    open = null;
    page.replaceChildren();
    page.append(h('header.pagehead', {}, h('div.stack', {}, h('p.label', {}, t('Search · practice questions')), h('h1.display', {}, t('Find an exam to practise.')))));
    if (!index) {
      page.append(h('p.lede', {}, t('Loading…')));
      return;
    }
    if (!index.exams.length) {
      page.append(h('div.empty', {}, h('div.stack', {}, h('h2.h2', {}, t('Nothing here yet.')), h('p.lede', {}, t('Practice questions could not be loaded. Check your internet connection and open Search again.')))));
      return;
    }
    const input = h('input.input', { type: 'search', placeholder: t('Search, for example HAVO Dutch'), value: query, 'aria-label': t('Search'), style: 'font-family: var(--sans)' });
    const results = h('div.bank-results');
    const filters = h('div.bank-filters');
    const toggle = h('button.btn.secondary');
    const draw = () => {
      const active = Object.values(chosen).filter(Boolean).length;
      toggle.replaceChildren(t('Filters') + (active ? ` · ${active}` : ''));
      toggle.setAttribute('aria-expanded', showFilters ? 'true' : 'false');
      filters.hidden = !showFilters;
      filters.replaceChildren(
        ...[...groups()].map(([g, values]) =>
          h(
            'div.bank-group',
            {},
            h('p.label', {}, L(index.groups[g]) || g),
            h(
              'div.bank-chips',
              {},
              [...values].map((v) => h('button.chip', { 'aria-pressed': chosen[g] === v ? 'true' : 'false', onclick: () => { chosen[g] = chosen[g] === v ? null : v; draw(); } }, label(v))),
            ),
          ),
        ),
      );
      if (active) filters.append(h('button.btn.secondary.sm', { onclick: () => { for (const g in chosen) chosen[g] = null; draw(); } }, t('Clear filters')));
      const found = index.exams.filter(matches);
      results.replaceChildren(
        ...(found.length
          ? found.map((e) =>
              h(
                'button.bank-card',
                { onclick: () => showExam(e) },
                h('span.mtitle', {}, L(e.title)),
                h('span.small', {}, L(e.description)),
                h('span.label', {}, [tn(e.sets.length, '{n} part|{n} parts'), tn(e.count, '{n} question|{n} questions')].join(' · ')),
              ),
            )
          : [h('p.small', {}, t('No exam matches. Clear a filter or change the words.'))]),
      );
    };
    input.addEventListener('input', () => {
      query = input.value;
      draw();
    });
    toggle.onclick = () => { showFilters = !showFilters; draw(); };
    page.append(h('div.row', { style: 'align-items: stretch' }, h('div.field', { style: 'max-width: none; flex: 1' }, input), toggle), filters, results);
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
        h('button.btn.secondary.sm', { onclick: browse }, iconEl('back'), t('All exams')),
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
    run = { exam, unit, queue: [], index: 0, right: 0, done: 0, picked: null, summary: null };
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
    } catch (e) {
      toast(e.message);
      return open ? showExam(open) : browse();
    }
    question();
  }

  function question() {
    const q = run.queue[run.index];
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
          h('p.h3', {}, q.prompt),
          opts,
          locked ? h('p.small.bank-why', {}, q.explanation) : null,
          locked && q.source ? h('p.label', {}, q.source) : null,
          locked ? h('div.row', {}, h('button.btn.lg', { onclick: advance }, t('Next'), iconEl('arrow')), reportBtn(q)) : null,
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
