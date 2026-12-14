import { h, toast } from '../ui.js';
import { t } from '../i18n.js';
import { finalMark, needed, outcome } from '../pass-rules.js';
import { askSchool, KEY, YEARS } from '../school-step.js';

// Me: school level, year, subjects and marks, and what the learner needs on the central exam.
// Kept on this device only: marks of school pupils are nobody else's business.
const LEVELS = [['vmbo-bb', 'VMBO BB'], ['vmbo-kb', 'VMBO KB'], ['vmbo-gt', 'VMBO GL/TL'], ['havo', 'HAVO'], ['vwo', 'VWO']];
const SUBJECTS = ['Nederlands', 'Engels', 'Duits', 'Frans', 'Wiskunde', 'Wiskunde A', 'Wiskunde B', 'Wiskunde C', 'Economie', 'Bedrijfseconomie', 'Biologie', 'Natuurkunde', 'Scheikunde', 'Nask 1', 'Nask 2', 'Aardrijkskunde', 'Geschiedenis', 'Maatschappijkunde', 'Maatschappijleer', 'Combinatiecijfer', 'Profielvak'];

const load = () => {
  try {
    return JSON.parse(localStorage.getItem(KEY)) ?? null;
  } catch {
    return null;
  }
};
const fresh = () => ({ level: 'havo', year: 5, subjects: ['Nederlands', 'Engels', 'Wiskunde A'].map((name) => ({ name, se: null, ce: null, exam: true })) });
// Accepts 6,4 and 6.4; anything outside 1 to 10 is empty.
const mark = (v) => {
  const n = Number(String(v).replace(',', '.'));
  return String(v).trim() && n >= 1 && n <= 10 ? Math.round(n * 10) / 10 : null;
};
const show = (n) => (n == null ? '' : n.toFixed(1).replace('.', ','));

export const saveMe = (value) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
};

export default function me(root) {
  let S = load() ?? fresh();
  const page = h('div.page');
  root.append(page);
  const save = () => saveMe(S) || toast(t('Your marks could not be saved on this device.'));
  const change = () => askSchool((value) => ((S = { ...S, ...value }), save(), draw()), S);
  const verdict = h('section.me-verdict');
  const finalExam = () => S.year >= YEARS[S.level];

  function drawVerdict() {
    const r = outcome(S.level, S.subjects);
    const why = { low: t('A final mark of 3 or lower always fails.'), 'ce-average': t('Your central exam marks average below 5.5.'), core: t('Dutch, English and maths: at most one 5, and nothing lower.'), dutch: t('Dutch needs a final mark of at least 5.'), marks: t('Too many marks below 6 for the rules.') };
    verdict.replaceChildren(
      h('p.label', {}, t('With these marks')),
      r.done
        ? h('p.h2', {}, r.passed ? t('You would pass.') : t('You would not pass yet.'))
        : h('p.lede', {}, t('Fill in a school exam mark and an expected central exam mark for every subject to see if you would pass.')),
      r.done && r.average ? h('p.small', {}, t('Average final mark: {n}', { n: show(r.average) })) : null,
      ...r.reasons.map((k) => h('p.small', {}, why[k])),
      h('p.small', {}, t('An estimate from the main rules. Physical education, the arts subject and the parts of the combination mark also count. Your school decides.')),
    );
  }

  function row(s, i) {
    const input = (value, label, on) => {
      const el = h('input.input.me-mark', { type: 'text', inputmode: 'decimal', value: show(value), 'aria-label': label, placeholder: '–' });
      el.onchange = () => {
        on(mark(el.value));
        el.value = show(mark(el.value));
        save();
        draw();
      };
      return el;
    };
    const name = h('input.input', { type: 'text', value: s.name, list: 'me-subjects', 'aria-label': t('Subject'), maxlength: '40' });
    name.onchange = () => ((s.name = name.value.trim()), save(), draw());
    const exam = h('input', { type: 'checkbox', checked: s.exam !== false, 'aria-label': t('Has a central exam') });
    exam.onchange = () => ((s.exam = exam.checked), save(), draw());
    const final = finalMark(s.se, s.exam === false ? null : s.ce);
    const need = (target) => {
      const n = needed(s.se, target);
      return n == null ? t('not possible') : show(n);
    };
    return h(
      'tr',
      {},
      h('td', {}, name),
      h('td', {}, input(s.se, t('School exam mark'), (v) => (s.se = v))),
      h('td', {}, exam),
      h('td', {}, s.exam === false ? '' : input(s.ce, t('Expected central exam mark'), (v) => (s.ce = v))),
      h('td.me-need', {}, s.exam === false || s.se == null ? '' : `${need(6)}  ·  ${need(7)}`),
      h('td', {}, final == null ? '' : String(final)),
      h('td', {}, h('button.btn.secondary.sm', { type: 'button', 'aria-label': t('Remove {name}', { name: s.name }), onclick: () => (S.subjects.splice(i, 1), save(), draw()) }, '×')),
    );
  }

  function draw() {
    const head = h('header.pagehead', {}, h('div.stack', {}, h('p.label', {}, t('Me')), h('h1.display', {}, t('Your school and marks')), h('p.small', {}, t('Saved on this device only.'))), h('button.btn.secondary.sm', { type: 'button', onclick: change }, t('Change your school')));
    // The marks calculator follows Dutch secondary school rules; everyone else sees what they told us.
    if (!S.level) {
      page.replaceChildren(
        head,
        h('p.lede', {}, S.course ? (S.year ? t('{course}, year {n}', { course: S.course, n: S.year }) : S.course) : t('Tell Margin about your school, so practice fits what you study.')),
        h('p.small', {}, t('The marks calculator works for Dutch secondary schools (VMBO, HAVO and VWO).')),
      );
      return;
    }
    const level = h('select.select', { 'aria-label': t('School type') }, LEVELS.map(([v, l]) => h('option', { value: v, selected: S.level === v }, l)));
    level.onchange = () => ((S.level = level.value), (S.year = Math.min(S.year ?? 1, YEARS[S.level])), save(), draw());
    const year = h('select.select', { 'aria-label': t('Year') }, Array.from({ length: YEARS[S.level] }, (_, k) => h('option', { value: k + 1, selected: S.year === k + 1 }, t('Year {n}', { n: k + 1 }))));
    year.onchange = () => ((S.year = Number(year.value)), save(), draw());
    drawVerdict();
    page.replaceChildren(
      head,
      h('div.row', { style: 'margin-bottom: var(--s6)' }, level, year),
      h('datalist', { id: 'me-subjects' }, SUBJECTS.map((s) => h('option', { value: s }))),
      h('h2.h2', {}, finalExam() ? t('What do you need on the central exam?') : t('Your subjects')),
      h('p.small', {}, t('School exam mark: your average so far. Needed: the central exam mark for a final 6 · 7.')),
      h(
        'div.me-scroll',
        {},
        h(
          'table.me-table',
          {},
          h('thead', {}, h('tr', {}, [t('Subject'), t('School exam'), t('Central exam'), t('Expected'), t('Needed for 6 · 7'), t('Final'), ''].map((c) => h('th', {}, c)))),
          h('tbody', {}, S.subjects.map(row)),
        ),
      ),
      h('div.row', { style: 'margin: var(--s4) 0 var(--s7)' }, h('button.btn.secondary', { type: 'button', onclick: () => (S.subjects.push({ name: '', se: null, ce: null, exam: true }), save(), draw()) }, t('Add a subject'))),
      verdict,
    );
  }
  draw();
  return () => {};
}
