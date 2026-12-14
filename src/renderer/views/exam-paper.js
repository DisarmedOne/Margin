import { h, api, toast } from '../ui.js';
import { t, tn, getLang } from '../i18n.js';
import { reportBtn } from '../report.js';
import { calculator } from '../calculator.js';
import { proWall } from '../pro-wall.js';

// A full practice exam on one page, with a clock. Multiple choice is marked by the app, open questions by
// the learner against the model answer, like a marking scheme. Answers are kept on this device until the
// learner starts the exam again, so a closed window loses nothing.
const key = (id) => `margin.bank.paper.${id}`;
const read = (id) => {
  try {
    return JSON.parse(localStorage.getItem(key(id)));
  } catch {
    return null;
  }
};

// The Dutch mark: a real exam's own conversion table, otherwise the main rule with N-term 1.0.
const grade = (score, max, marks) => marks?.[Math.min(score, max)]?.toFixed(1).replace('.', ',') ??  (Math.round((9 * Math.min(score, max) / max + 1) * 10) / 10).toFixed(1).replace('.', ',');

const time = (ms) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};

// A button that does its thing on the second press: handing in and starting again cannot be undone.
function twice(cls, label, confirm, run) {
  let armed = false;
  const btn = h(`button.btn${cls}`, { type: 'button' }, label);
  btn.onclick = () => {
    if (armed) return run();
    armed = true;
    btn.textContent = confirm;
    setTimeout(() => ((armed = false), (btn.textContent = label)), 4000);
  };
  return btn;
}

export default async function examPaper({ page, meta, title, examTitle, sums, back, blocks, isCurrent }) {
  let paper;
  try {
    paper = await api(window.margin.bankPaper(meta.file));
  } catch (e) {
    return toast(e.message);
  }
  if (!isCurrent()) return;
  const questions = paper.contexts.flatMap((c) => c.questions);
  const max = questions.reduce((n, q) => n + q.points, 0);
  let state = read(paper.id); // { started, answers, handed, marks } or null before the first start
  const save = () => {
    try {
      localStorage.setItem(key(paper.id), JSON.stringify(state));
    } catch {
      toast(t('Your answers could not be saved on this device.'));
    }
  };
  const L = (n) => n?.[getLang()] ?? n?.en ?? '';
  const source = () =>
    paper.official
      ? h('div.paper-source', {}, h('p.small', {}, paper.official.source), h('div.row', {}, paper.official.links.map((l) => h('a.btn.secondary.sm', { href: l.url, target: '_blank', rel: 'noopener' }, L(l.label)))))
      : null;
  const left = () => state.started + paper.minutes * 60e3 - Date.now();
  const head = (extra) =>
    h('header.pagehead', {}, h('div.stack', {}, h('p.label', {}, examTitle), h('h1.h2', {}, title)), h('div.row', {}, h('button.btn.secondary.sm', { type: 'button', onclick: back }, t('Back')), extra ?? null));

  function intro() {
    page.replaceChildren(
      head(),
      h(
        'div.stack',
        { style: 'max-width: 640px' },
        h('p.lede', {}, [tn(questions.length, '{n} question|{n} questions'), tn(max, '{n} point|{n} points'), tn(paper.minutes, '{n} minute|{n} minutes')].join(' · ')),
        h('p.body', {}, t('Have a calculator and paper ready. The clock keeps running if you leave. Your answers are saved on this device.')),
        paper.official ? source() : h('p.small', {}, t('A practice exam in the style of the central exam, not an official one.')),
        h('div.row', {}, h('button.btn.lg', { type: 'button', onclick: () => ((state = { started: Date.now(), answers: {}, marks: {}, handed: false }), save(), sheet()) }, t('Start the exam'))),
      ),
    );
  }

  const tasks = (draw) => {
    let n = 0;
    return paper.contexts.map((c) =>
      h('section.paper-task', {}, h('h2.h2', {}, c.title), ...blocks(c), ...c.questions.map((q) => draw(q, ++n))),
    );
  };
  const questionHead = (q, n) => [
    q.text ? h('p.body', {}, q.text) : null,
    h('p.label', {}, `${t('Question {n}', { n })} · ${tn(q.points, '{n} point|{n} points')}`),
    h('p.paper-prompt', {}, q.prompt),
  ];

  const report = (q) => reportBtn((note) => window.margin.bankReport(paper.id, q.id, [note, q.prompt].filter(Boolean).join(' | ').slice(0, 300)), q.id);

  function sheet() {
    if (left() <= 0) return handIn();
    const clock = h('span.paper-clock', { role: 'timer' }, time(left()));
    const count = h('span.small');
    const tally = () => (count.textContent = t('{done} of {n} answered', { done: questions.filter((q) => String(state.answers[q.id] ?? '') !== '').length, n: questions.length }));
    const set = (q, value) => {
      state.answers[q.id] = value;
      save();
      tally();
    };
    const draw = (q, n) => {
      if (q.options) {
        const buttons = q.options.map((o, i) =>
          h(
            `button.option${state.answers[q.id] === i ? '.picked' : ''}`,
            {
              type: 'button',
              'aria-pressed': String(state.answers[q.id] === i),
              onclick: () => {
                set(q, i);
                buttons.forEach((b, j) => (b.classList.toggle('picked', i === j), b.setAttribute('aria-pressed', String(i === j))));
              },
            },
            h('span.k', {}, String.fromCharCode(65 + i)),
            h('span', {}, o),
          ),
        );
        return h('div.paper-q', {}, ...questionHead(q, n), h('div.options', {}, buttons), report(q));
      }
      const box = h('textarea.textarea.paper-answer', { 'aria-label': q.prompt, maxlength: '2000' });
      box.value = state.answers[q.id] ?? '';
      box.oninput = () => set(q, box.value);
      return h('div.paper-q', {}, ...questionHead(q, n), box, report(q));
    };
    const bar = h('div.paper-bar', {}, clock, count, twice('.sm', t('Hand in'), t('Press again to hand in'), handIn));
    page.replaceChildren(head(), bar, source(), ...tasks(draw), h('div.row', {}, twice('.lg', t('Hand in'), t('Press again to hand in'), handIn)), ...(sums ? [calculator()] : []));
    tally();
    const tick = setInterval(() => {
      if (!bar.isConnected || state.handed) return clearInterval(tick);
      clock.textContent = time(left());
      if (left() <= 0) {
        clearInterval(tick);
        toast(t('Time is up. Your exam has been handed in.'));
        handIn();
      }
    }, 1000);
    window.scrollTo?.(0, 0);
  }

  function handIn() {
    state.handed = true;
    save();
    results();
  }

  // Pro: Margin marks the answer against the model; the points it gives can still be changed by hand.
  function aiMark(q, marks) {
    const out = h('p.small.paper-ai', {}, state.ai?.[q.id] ?? '');
    const btn = h('button.btn.secondary.sm', { type: 'button' }, t('Mark with AI'));
    btn.onclick = async () => {
      btn.disabled = true;
      btn.textContent = t('Marking…');
      try {
        const r = await api(window.margin.markAnswer({ prompt: [q.text, q.prompt].filter(Boolean).join('\n'), model: q.model, points: q.points, answer: state.answers[q.id] }));
        (state.ai ??= {})[q.id] = `${t('AI: {n} of {max}', { n: r.points, max: q.points })}. ${r.feedback}`;
        out.textContent = state.ai[q.id];
        marks[r.points]?.click();
        btn.remove();
      } catch (e) {
        if (e.code === 'PRO') return proWall(() => window.margin.openPricing());
        btn.disabled = false;
        btn.textContent = t('Mark with AI');
        toast(e.message);
      }
    };
    return h('div.stack', { style: '--gap: var(--s2)' }, state.ai?.[q.id] ? null : h('div.row', {}, btn), out);
  }

  function results() {
    const points = (q) => (q.options ? (state.answers[q.id] === q.answer ? q.points : 0) : state.marks[q.id]);
    const total = h('div.paper-score');
    const tally = () => {
      const open = questions.filter((q) => points(q) === undefined).length;
      const score = questions.reduce((n, q) => n + (points(q) ?? 0), 0);
      total.replaceChildren(
        h('p.h2', {}, open ? tn(open, '{n} answer left to mark|{n} answers left to mark') : t('Your mark: {grade}', { grade: grade(score, max, paper.marks) })),
        h('p.small', {}, `${score} / ${max} · ${paper.marks ? t('Mark from the official conversion table of this exam.') : t('The mark is an estimate: the real conversion table differs each year.')}`),
      );
    };
    const draw = (q, n) => {
      if (q.options) {
        const picked = state.answers[q.id];
        return h(
          'div.paper-q',
          {},
          ...questionHead(q, n),
          h('div.options.locked', {}, q.options.map((o, i) => h(`button.option${i === q.answer ? '.right' : i === picked ? '.wrong' : '.dim'}`, { type: 'button', disabled: true }, h('span.k', {}, String.fromCharCode(65 + i)), h('span', {}, o), i === q.answer || i === picked ? h('span.mark', {}, i === q.answer ? t('Right') : t('Yours')) : null))),
          report(q),
        );
      }
      const marks = Array.from({ length: q.points + 1 }, (_, p) =>
        h(
          `button.btn.sm${state.marks[q.id] === p ? '' : '.secondary'}`,
          {
            type: 'button',
            'aria-pressed': String(state.marks[q.id] === p),
            onclick: () => {
              state.marks[q.id] = p;
              save();
              marks.forEach((b, j) => (b.classList.toggle('secondary', j !== p), b.setAttribute('aria-pressed', String(j === p))));
              tally();
            },
          },
          String(p),
        ),
      );
      return h(
        'div.paper-q',
        {},
        ...questionHead(q, n),
        h('p.label', {}, t('Your answer')),
        h('p.bank-passage', {}, state.answers[q.id] || t('No answer')),
        h('p.label', {}, t('Model answer')),
        // A line ending in a colon is the answer key's own lead line, such as "Voorbeeld van een juiste berekening:".
        h('ul.paper-model', {}, q.model.map((line) => h(line.endsWith(':') ? 'li.lead' : 'li', {}, line))),
        h('div.row', {}, h('span.small', {}, t('How many points do you give yourself?')), marks),
        state.answers[q.id] ? aiMark(q, marks) : null,
        report(q),
      );
    };
    tally();
    page.replaceChildren(head(twice('.secondary.sm', t('Start again'), t('Press again to clear your answers'), () => ((state = null), localStorage.removeItem(key(paper.id)), intro()))), total, source(), ...tasks(draw));
    window.scrollTo?.(0, 0);
  }

  if (!state) intro();
  else if (state.handed) results();
  else sheet();
  window.scrollTo?.(0, 0);
}
