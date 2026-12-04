import { h, iconEl, api, sound, toast } from '../ui.js';
import { t, tn } from '../i18n.js';

// Search: ready-made practice questions (no AI), found by searching or by filters.
export default function bank(root, S, ctx) {
  const page = h('div.page');
  root.append(page);
  let alive = true;
  let sets = null;
  const chosen = {}; // filter group -> picked value
  let query = '';
  let run = null; // the practice in progress

  const load = async () => {
    try {
      sets = await api(window.margin.bankIndex());
    } catch (e) {
      sets = [];
      toast(e.message);
    }
    if (alive) browse();
  };

  // ---------- browse ----------
  function groups() {
    const out = new Map();
    for (const s of sets) for (const [group, values] of Object.entries(s.filters)) for (const v of [].concat(values)) if (typeof v === 'string') (out.get(group) ?? out.set(group, new Set()).get(group)).add(v);
    return out;
  }
  const matches = (s) =>
    Object.entries(chosen).every(([g, v]) => !v || [].concat(s.filters[g] ?? []).includes(v)) &&
    `${s.title} ${s.description} ${Object.values(s.filters).flat().join(' ')}`.toLowerCase().includes(query.trim().toLowerCase());

  function browse() {
    run = null;
    page.replaceChildren();
    page.append(h('header.pagehead', {}, h('div.stack', {}, h('p.label', {}, t('Search · practice questions')), h('h1.display', {}, t('Find an exam to practise.')))));
    if (!sets) {
      page.append(h('p.lede', {}, t('Loading…')));
      return;
    }
    if (!sets.length) {
      page.append(h('div.empty', {}, h('div.stack', {}, h('h2.h2', {}, t('Nothing here yet.')), h('p.lede', {}, t('Practice questions could not be loaded. Check your internet connection and open Search again.')))));
      return;
    }
    const input = h('input.input', { type: 'search', placeholder: t('Search, for example HAVO Dutch'), value: query, 'aria-label': t('Search'), style: 'font-family: var(--sans)' });
    const results = h('div.bank-results');
    const filters = h('div.bank-filters');
    const draw = () => {
      filters.replaceChildren(
        ...[...groups()].map(([group, values]) =>
          h(
            'div.bank-group',
            {},
            h('p.label', {}, group),
            h(
              'div.bank-chips',
              {},
              [...values].sort().map((v) => h('button.chip', { 'aria-pressed': chosen[group] === v ? 'true' : 'false', onclick: () => { chosen[group] = chosen[group] === v ? null : v; draw(); } }, v)),
            ),
          ),
        ),
      );
      const found = sets.filter(matches);
      results.replaceChildren(
        ...(found.length
          ? found.map((s) =>
              h(
                'button.bank-card',
                { onclick: () => start(s) },
                h('span.mtitle', {}, s.title),
                h('span.small', {}, s.description),
                h('span.label', {}, [tn(s.count, '{n} question|{n} questions'), s.tried ? t("{n} tried", { n: s.tried }) : null].filter(Boolean).join(' · ')),
              ),
            )
          : [h('p.small', {}, t('No exam matches. Clear a filter or change the words.'))]),
      );
    };
    input.addEventListener('input', () => {
      query = input.value;
      draw();
    });
    page.append(h('div.field', { style: 'max-width: none' }, input), filters, results);
    draw();
  }

  // ---------- practice ----------
  async function start(set, topic = null) {
    run = { set, topic, queue: [], index: 0, right: 0, done: 0, picked: null, topics: [], summary: null };
    await more();
  }

  async function more() {
    try {
      const next = await api(window.margin.bankNext(run.set.id, run.topic));
      if (!alive) return;
      run.queue = next.questions;
      run.index = 0;
      run.picked = null;
      run.topics = next.topics;
      run.summary = next.summary;
    } catch (e) {
      toast(e.message);
      return browse();
    }
    question();
  }

  function question() {
    const q = run.queue[run.index];
    page.replaceChildren();
    const head = h(
      'header.pagehead',
      {},
      h('div.stack', {}, h('p.label', {}, run.set.title), h('h1.h2', {}, run.topic ?? t('Mixed topics'))),
      h('button.btn.secondary.sm', { onclick: browse }, iconEl('back'), t('All exams')),
    );
    page.append(head);
    if (!q) {
      page.append(
        h(
          'div.empty',
          {},
          h(
            'div.stack',
            {},
            h('h2.h2', {}, run.done ? t('Nothing due right now.') : t('You have done everything here for now.')),
            h('p.lede', {}, t('Questions come back when it is time to see them again. Try another topic, or come back tomorrow.')),
            run.done ? h('p.small', {}, t('This round: {right} of {n} right.', { right: run.right, n: run.done })) : null,
            h('div.row', {}, h('button.btn', { onclick: () => start(run.set) }, t('Check again')), h('button.btn.secondary', { onclick: browse }, t('All exams'))),
          ),
        ),
      );
      return;
    }
    const tally = `${run.summary.mastered} / ${run.summary.total}`;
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
          h('div.meta', {}, h('p.label', {}, q.topic), h('p.label', {}, t('Mastered {n}', { n: tally }))),
          q.passage ? h('blockquote.bank-passage', {}, q.passage) : null,
          h('p.h3', {}, q.prompt),
          opts,
          locked ? h('p.small.bank-why', {}, q.explanation) : null,
          locked && q.source ? h('p.label', {}, q.source) : null,
          locked ? h('div.row', {}, h('button.btn.lg', { onclick: advance }, t('Next'), iconEl('arrow'))) : null,
        ),
      ),
    );
  }

  async function answer(q, i) {
    run.picked = i;
    const correct = i === q.answer;
    run.done++;
    if (correct) run.right++;
    sound?.[correct ? 'right' : 'wrong']?.();
    api(window.margin.bankAnswer(run.set.id, q.id, correct)).catch(() => {});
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
