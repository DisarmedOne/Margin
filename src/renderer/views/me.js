import { h, toast } from '../ui.js';
import { t } from '../i18n.js';
import { finalMark, needed, outcome } from '../pass-rules.js';
import { schoolSteps, savedMark, subjectsFor, KEY, YEARS, NO_CE } from '../school-step.js';

// Me: who the learner is (school, level, year) and, for Dutch secondary school, their marks and
// what they need on the central exam. Kept on this device only: pupils' marks are nobody else's business.
const LEVEL_NAMES = { 'vmbo-bb': 'VMBO BB', 'vmbo-kb': 'VMBO KB', 'vmbo-gt': 'VMBO GL/TL', havo: 'HAVO', vwo: 'VWO' };

const load = () => {
  try {
    return JSON.parse(localStorage.getItem(KEY)) ?? null;
  } catch {
    return null;
  }
};
// Accepts 6,4 and 6.4; anything outside 1 to 10 is empty.
const mark = (v) => {
  const n = Number(String(v).replace(',', '.'));
  return String(v).trim() && n >= 1 && n <= 10 ? Math.round(n * 10) / 10 : null;
};
const show = (n) => (n == null ? '' : n.toFixed(1).replace('.', ','));
const hasCe = (s) => s.exam !== false;

export default function me(root, _state, ctx) {
  let S = load();
  const page = h('div.page.me');
  root.append(page);
  const save = () => {
    try {
      localStorage.setItem(KEY, JSON.stringify(S));
    } catch {
      toast(t('Your marks could not be saved on this device.'));
    }
  };
  let timer = null;

  // Steps in place of the page; on save a short check, then the page.
  function edit() {
    page.replaceChildren(
      head(),
      h(
        'section.me-card',
        {},
        schoolSteps({
          start: S ?? {},
          cancel: () => draw(),
          done(value) {
            S = { ...S, ...value };
            save();
            ctx?.refreshNav?.();
            page.replaceChildren(head(), h('section.me-card', {}, savedMark()));
            timer = setTimeout(draw, 1400);
          },
        }),
      ),
    );
  }

  const head = () => {
    const who = S && (S.level ? `${LEVEL_NAMES[S.level]} · ${t('Year {n}', { n: S.year })}` : S.course ? (S.year ? t('{course}, year {n}', { course: S.course, n: S.year }) : S.course) : null);
    return h(
      'header.pagehead',
      {},
      h('div.stack', {}, h('p.label', {}, t('Profile')), h('h1.display', {}, S?.level ? t('Your school and marks') : t('About you')), who ? h('p.small', {}, who) : null),
      S ? h('button.btn.secondary.sm', { type: 'button', onclick: edit }, t('Change your school')) : null,
    );
  };

  // Not filled in yet: an invitation, not a form.
  function intro() {
    page.replaceChildren(
      head(),
      h(
        'section.me-card.me-intro',
        {},
        h('h2.h2', {}, t('Make Margin yours')),
        h('p.lede', {}, t('Tell us a little about yourself. Margin then fits practice and exams to your school and level, and shows what you need to pass.')),
        h('p.small', {}, t('Four short questions. Saved on this device only.')),
        h('div.row', {}, h('button.btn', { type: 'button', onclick: edit }, t('Start'))),
      ),
    );
  }

  function verdict() {
    const r = outcome(S.level, S.subjects);
    const why = { low: t('A final mark of 3 or lower always fails.'), 'ce-average': t('Your central exam marks average below 5.5.'), core: t('Dutch, English and maths: at most one 5, and nothing lower.'), dutch: t('Dutch needs a final mark of at least 5.'), marks: t('Too many marks below 6 for the rules.') };
    return h(
      'section.me-verdict',
      {},
      h('p.label', {}, t('With these marks')),
      r.done
        ? h('p.h2', {}, r.passed ? t('You would pass.') : t('You would not pass yet.'))
        : h('p.small', {}, t('Fill in a school exam mark and an expected central exam mark for every subject to see if you would pass.')),
      r.done && r.average ? h('p.small', {}, t('Average final mark: {n}', { n: show(r.average) })) : null,
      ...r.reasons.map((k) => h('p.small', {}, why[k])),
      h('p.small.muted', {}, t('An estimate from the main rules. Physical education, the arts subject and the parts of the combination mark also count. Your school decides.')),
    );
  }

  function row(s, i) {
    const input = (value, label, on) => {
      const el = h('input.me-mark', { type: 'text', inputmode: 'decimal', value: show(value), 'aria-label': `${label}: ${s.name}`, placeholder: '–' });
      el.onchange = () => {
        on(mark(el.value));
        save();
        draw();
      };
      return el;
    };
    // No final mark until the expected central exam mark is in.
    const final = hasCe(s) && s.ce == null ? null : finalMark(s.se, hasCe(s) ? s.ce : null);
    const need = (target) => {
      const n = needed(s.se, target);
      return n == null ? '–' : show(n);
    };
    return h(
      'tr',
      {},
      h('th', { scope: 'row' }, s.name, s.name === 'Combinatiecijfer' ? h('span.me-note', {}, t('Average of maatschappijleer, CKV and your profielwerkstuk')) : null),
      h('td', {}, input(s.se, t('School exam'), (v) => (s.se = v))),
      h('td', {}, hasCe(s) ? input(s.ce, t('Expected'), (v) => (s.ce = v)) : h('span.me-none', {}, t('No central exam'))),
      h('td.me-need', {}, hasCe(s) && s.se != null ? `${need(6)} · ${need(7)}` : ''),
      h('td.me-final', {}, final == null ? '' : String(final)),
      h('td', {}, h('button.me-remove', { type: 'button', 'aria-label': t('Remove {name}', { name: s.name }), onclick: () => (S.subjects.splice(i, 1), save(), draw()) }, '×')),
    );
  }

  function addRow() {
    const have = new Set(S.subjects.map((s) => s.name));
    const name = h('input.input.me-add', { type: 'text', list: 'me-subjects', maxlength: '40', placeholder: t('Add a subject'), 'aria-label': t('Add a subject') });
    const add = (e) => {
      e.preventDefault();
      const n = name.value.trim();
      if (!n || have.has(n)) return;
      S.subjects.push({ name: n, se: null, ce: null, exam: !NO_CE.has(n) });
      save();
      draw();
    };
    return h(
      'form.row.me-addrow',
      { onsubmit: add },
      h('datalist', { id: 'me-subjects' }, subjectsFor(S.level).filter((n) => !have.has(n)).map((n) => h('option', { value: n }))),
      name,
      h('button.btn.secondary.sm', { type: 'submit' }, t('Add')),
    );
  }

  function draw() {
    clearTimeout(timer);
    S = load();
    if (!S) return intro();
    // The marks table follows Dutch secondary school rules; everyone else sees what they told us.
    if (!S.level) {
      page.replaceChildren(head(), h('section.me-card', {}, h('p.small', {}, t('The marks calculator works for Dutch secondary schools (VMBO, HAVO and VWO).'))));
      return;
    }
    const finalYear = S.year >= YEARS[S.level];
    page.replaceChildren(
      head(),
      h('h2.h2', {}, finalYear ? t('What do you need on the central exam?') : t('Your subjects')),
      h('p.small.me-help', {}, t('School exam: your average so far. Needed: the central exam mark for a final 6 · 7.')),
      h(
        'div.me-scroll',
        {},
        h(
          'table.me-table',
          {},
          h('thead', {}, h('tr', {}, [t('Subject'), t('School exam'), t('Expected'), t('Needed for 6 · 7'), t('Final'), ''].map((c) => h('th', { scope: 'col' }, c)))),
          h('tbody', {}, S.subjects.map(row)),
        ),
      ),
      addRow(),
      verdict(),
    );
  }
  draw();
  return () => clearTimeout(timer);
}
