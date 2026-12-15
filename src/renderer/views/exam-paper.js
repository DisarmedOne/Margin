import { h, api, toast, iconEl, sound } from '../ui.js';
import { t, tn, getLang } from '../i18n.js';
import { reportBtn } from '../report.js';
import { calculator } from '../calculator.js';
import { proWall } from '../pro-wall.js';

// A full practice exam, one question per page, with a clock. Multiple choice is marked by the app, open questions by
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
  // A pause stops the clock: the paused time is added back, and while paused "now" stands still.
  const left = () => state.started + paper.minutes * 60e3 + (state.pausedMs ?? 0) - (state.paused ?? Date.now());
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

  const questionHead = (q, n) => [
    q.text ? h('p.body', {}, q.text) : null,
    h('p.label', {}, `${t('Question {n}', { n })} · ${tn(q.points, '{n} point|{n} points')}`),
    h('p.paper-prompt', {}, q.prompt),
  ];

  // Every question with its task, numbered through the whole exam.
  const items = paper.contexts.flatMap((c) => c.questions.map((q) => ({ q, c })));
  const answered = (q) => String(state?.answers[q.id] ?? '') !== '';
  const square = (i, cls, onclick) => h(`button.paper-sq${cls}`, { type: 'button', 'aria-label': t('Question {n}', { n: i + 1 }), onclick }, String(i + 1));
  const report = (q) => reportBtn((note) => window.margin.bankReport(paper.id, q.id, [note, q.prompt].filter(Boolean).join(' | ').slice(0, 300)), q.id);

  // One question per page, with the numbered squares to jump between them.
  function sheet() {
    if (left() <= 0) return handIn();
    const clock = h('span.paper-clock', { role: 'timer' }, time(left()));
    const count = h('span.small');
    const grid = h('nav.paper-grid', { 'aria-label': t('Questions') });
    const body = h('div');
    const paint = () => {
      count.textContent = t('{done} of {n} answered', { done: questions.filter(answered).length, n: questions.length });
      grid.replaceChildren(...items.map(({ q }, i) => square(i, `${answered(q) ? '.done' : ''}${i === state.at ? '.here' : ''}`, () => show(i))));
    };
    const set = (q, value) => {
      state.answers[q.id] = value;
      save();
      paint();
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
    const show = (i) => {
      state.at = Math.max(0, Math.min(items.length - 1, i));
      save();
      const { q, c } = items[state.at];
      const last = state.at === items.length - 1;
      body.replaceChildren(
        h('section.paper-task', {}, h('h2.h2', {}, c.title), ...blocks(c), draw(q, state.at + 1)),
        h(
          'div.row.paper-steps',
          {},
          h('button.btn.secondary', { type: 'button', disabled: state.at === 0, onclick: () => show(state.at - 1) }, iconEl('back'), t('Previous')),
          last ? twice('', t('Hand in'), t('Press again to hand in'), handIn) : h('button.btn', { type: 'button', onclick: () => show(state.at + 1) }, t('Next'), iconEl('arrow')),
        ),
      );
      paint();
      window.scrollTo?.(0, 0);
    };
    // Paused, the questions are hidden, so the pause cannot be used as extra time.
    const cover = h('div.paper-paused', {}, h('p.h2', {}, t('Exam paused')), h('p.small', {}, t('The clock has stopped. The questions come back when you continue.')));
    const pause = h('button.btn.secondary.sm.paper-pause', { type: 'button' });
    const paintPause = () => {
      const on = Boolean(state.paused);
      pause.replaceChildren(iconEl(on ? 'play' : 'pause'));
      pause.setAttribute('aria-label', on ? t('Continue the exam') : t('Pause the exam'));
      pause.title = pause.getAttribute('aria-label');
      grid.hidden = body.hidden = on;
      cover.hidden = !on;
      clock.textContent = time(left());
    };
    pause.onclick = () => {
      if (state.paused) ((state.pausedMs = (state.pausedMs ?? 0) + Date.now() - state.paused), (state.paused = null));
      else state.paused = Date.now();
      save();
      paintPause();
    };
    const bar = h('div.paper-bar', {}, clock, count, h('div.row.paper-actions', {}, pause, twice('.sm', t('Hand in'), t('Press again to hand in'), handIn)));
    page.replaceChildren(head(), bar, grid, body, cover, ...(sums ? [calculator()] : []));
    paintPause();
    show(state.at ?? 0);
    const tick = setInterval(() => {
      if (!bar.isConnected || state.handed) return clearInterval(tick);
      if (state.paused) return;
      clock.textContent = time(left());
      if (left() <= 0) {
        clearInterval(tick);
        toast(t('Time is up. Your exam has been handed in.'));
        handIn();
      }
    }, 1000);
  }

  function handIn() {
    if (state.paused) ((state.pausedMs = (state.pausedMs ?? 0) + Date.now() - state.paused), (state.paused = null));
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

  // After handing in: a square per question (right, wrong, partly right, empty or still to mark), one question
  // at a time to look back at, and the mark behind a button once everything is marked.
  function results() {
    const points = (q) => (q.options ? (state.answers[q.id] === q.answer ? q.points : 0) : answered(q) ? state.marks[q.id] : 0);
    const status = (q) => {
      const p = points(q);
      if (!answered(q)) return 'empty';
      if (p === undefined) return 'open';
      return p === q.points ? 'right' : p === 0 ? 'wrong' : 'part';
    };
    const total = h('div.paper-score');
    const grid = h('nav.paper-grid', { 'aria-label': t('Questions') });
    const body = h('div');
    let at = 0;
    // The grade rattles through numbers, slower and slower, then lands.
    const scramble = () => {
      const el = total.querySelector('.paper-grade');
      const done = () => total.classList.add('revealed');
      if (!el || document.documentElement.classList.contains('reduce-motion')) return done();
      const grade = el.textContent;
      el.classList.add('rolling');
      let wait = 40;
      const tick = () => {
        if (!el.isConnected) return;
        if (wait > 190) {
          el.textContent = grade;
          el.classList.remove('rolling');
          sound.done();
          return done();
        }
        el.textContent = grade.replace(/\d/g, () => Math.floor(Math.random() * 10));
        sound.flip();
        wait *= 1.08;
        setTimeout(tick, wait);
      };
      tick();
    };
    const tally = () => {
      const by = (s) => questions.filter((q) => status(q) === s).length;
      const open = by('open');
      const score = questions.reduce((n, q) => n + (points(q) ?? 0), 0);
      grid.replaceChildren(...items.map(({ q }, i) => square(i, `.${status(q)}${i === at ? '.here' : ''}`, () => show(i))));
      const legend = h(
        'p.small.paper-legend',
        {},
        [[t('Right'), 'right'], [t('Partly right'), 'part'], [t('Wrong'), 'wrong'], [t('Not answered'), 'empty'], [t('To mark'), 'open']]
          .filter(([, s]) => by(s))
          .map(([name, s]) => h('span', {}, h(`i.paper-dot.${s}`), `${name} ${by(s)}`)),
      );
      if (open) {
        const ai = h('button.btn.sm', { type: 'button', onclick: () => markAll(ai) }, t('Mark all with AI'));
        total.replaceChildren(h('p.h2', {}, tn(open, '{n} answer left to mark|{n} answers left to mark')), h('p.small', {}, t('Open questions are marked against the model answer. Let Margin mark them, or give the points yourself.')), h('div.row', {}, ai), legend);
      } else if (!state.revealed) {
        total.replaceChildren(
          h('p.h2', {}, t('Everything is marked.')),
          legend,
          h('div.row', {}, h('button.btn.lg', { type: 'button', onclick: () => ((state.revealed = true), save(), tally(), scramble()) }, t('Reveal your grade'))),
        );
      } else {
        const g = grade(score, max, paper.marks);
        total.replaceChildren(
          h('p.label', {}, t('Your grade')),
          h(`p.paper-grade${Number(g.replace(',', '.')) >= 5.5 ? '.pass' : '.fail'}`, {}, g),
          h('p.small', {}, `${score} / ${max} · ${paper.marks ? t('Mark from the official conversion table of this exam.') : t('The mark is an estimate: the real conversion table differs each year.')}`),
          legend,
        );
      }
    };
    // Marks every answered open question that has no points yet, one after the other.
    async function markAll(btn) {
      btn.disabled = true;
      for (const { q } of items) {
        if (q.options || !answered(q) || state.marks[q.id] !== undefined) continue;
        btn.textContent = t('Marking…');
        try {
          const r = await api(window.margin.markAnswer({ prompt: [q.text, q.prompt].filter(Boolean).join('\n'), model: q.model, points: q.points, answer: state.answers[q.id] }));
          state.marks[q.id] = Math.max(0, Math.min(q.points, r.points));
          (state.ai ??= {})[q.id] = `${t('AI: {n} of {max}', { n: r.points, max: q.points })}. ${r.feedback}`;
          save();
          tally();
        } catch (e) {
          if (e.code === 'PRO') proWall(() => window.margin.openPricing());
          else toast(e.message);
          break;
        }
      }
      show(at);
    }
    const verdict = (q) => {
      const s = status(q);
      const text = { right: t('Right'), part: t('Partly right'), wrong: t('Wrong'), empty: t('Not answered'), open: t('To mark') }[s];
      return h(`p.paper-verdict.${s}`, {}, s === 'open' ? text : `${text} · ${t('{n} of {max} points', { n: points(q), max: q.points })}`);
    };
    const draw = (q, n) => {
      if (q.options) {
        const picked = state.answers[q.id];
        // With no answer, the right option is outlined, not filled green: nothing was earned.
        const key = picked === undefined ? '.key' : '.right';
        return h(
          'div.paper-q',
          {},
          verdict(q),
          ...questionHead(q, n),
          h('div.options.locked', {}, q.options.map((o, i) => h(`button.option${i === q.answer ? key : i === picked ? '.wrong' : '.dim'}`, { type: 'button', disabled: true }, h('span.k', {}, String.fromCharCode(65 + i)), h('span', {}, o), i === q.answer || i === picked ? h('span.mark', {}, i === q.answer ? t('Correct answer') : t('Yours')) : null))),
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
              tally();
              show(at);
            },
          },
          String(p),
        ),
      );
      return h(
        'div.paper-q',
        {},
        verdict(q),
        ...questionHead(q, n),
        h('p.label', {}, t('Your answer')),
        h('p.bank-passage', {}, state.answers[q.id] || t('No answer')),
        h('p.label', {}, t('Model answer')),
        // A line ending in a colon is the answer key's own lead line, such as "Voorbeeld van een juiste berekening:".
        h('ul.paper-model', {}, q.model.map((line) => h(line.endsWith(':') ? 'li.lead' : 'li', {}, line))),
        answered(q) ? h('div.row', {}, h('span.small', {}, t('How many points do you give yourself?')), marks) : null,
        answered(q) ? aiMark(q, marks) : null,
        report(q),
      );
    };
    const show = (i) => {
      at = Math.max(0, Math.min(items.length - 1, i));
      const { q, c } = items[at];
      body.replaceChildren(
        h('section.paper-task', {}, h('h2.h2', {}, c.title), ...blocks(c), draw(q, at + 1)),
        h(
          'div.row.paper-steps',
          {},
          h('button.btn.secondary', { type: 'button', disabled: at === 0, onclick: () => show(at - 1) }, iconEl('back'), t('Previous')),
          at < items.length - 1 ? h('button.btn', { type: 'button', onclick: () => show(at + 1) }, t('Next'), iconEl('arrow')) : null,
        ),
      );
      tally();
    };
    page.replaceChildren(head(twice('.secondary.sm', t('Start again'), t('Press again to clear your answers'), () => ((state = null), localStorage.removeItem(key(paper.id)), intro()))), total, grid, source(), body);
    show(0);
    window.scrollTo?.(0, 0);
  }

  if (!state) intro();
  else if (state.handed) results();
  else sheet();
  window.scrollTo?.(0, 0);
}
