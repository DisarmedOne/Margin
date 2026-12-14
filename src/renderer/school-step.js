// Asked once after sign-in, in steps: country, school type, level and year, then subjects or course.
// The answers fill the Me page (margin.me). Nothing leaves this device.
import { h } from './ui.js';
import { t, getLang } from './i18n.js';

export const KEY = 'margin.me';
export const YEARS = { 'vmbo-bb': 4, 'vmbo-kb': 4, 'vmbo-gt': 4, havo: 5, vwo: 6 };
const LEVELS = [['vmbo-bb', 'VMBO BB'], ['vmbo-kb', 'VMBO KB'], ['vmbo-gt', 'VMBO GL/TL'], ['havo', 'HAVO'], ['vwo', 'VWO']];
// Subjects with a final mark. No central exam: the school exam mark is the final mark.
const NO_CE = new Set(['Maatschappijleer', 'Combinatiecijfer', 'Informatica', 'NLT']);
const VMBO = ['Nederlands', 'Engels', 'Duits', 'Frans', 'Wiskunde', 'Economie', 'Biologie', 'Nask 1', 'Nask 2', 'Aardrijkskunde', 'Geschiedenis', 'Maatschappijkunde', 'Maatschappijleer', 'Profielvak'];
const HAVO = ['Nederlands', 'Engels', 'Duits', 'Frans', 'Spaans', 'Wiskunde A', 'Wiskunde B', 'Wiskunde D', 'Economie', 'Bedrijfseconomie', 'Biologie', 'Natuurkunde', 'Scheikunde', 'Aardrijkskunde', 'Geschiedenis', 'Maatschappijwetenschappen', 'Filosofie', 'Kunst', 'Informatica', 'NLT', 'Combinatiecijfer'];
const VWO = [...HAVO.slice(0, 7), 'Wiskunde C', ...HAVO.slice(7), 'Latijn', 'Grieks'];
const subjectsFor = (level) => (level === 'havo' ? HAVO : level === 'vwo' ? VWO : VMBO);
const CORE = (level) => (level === 'havo' || level === 'vwo' ? ['Nederlands', 'Engels', 'Combinatiecijfer'] : ['Nederlands']);

// Every country, named in the learner's language. The likely one first, from the clock's time zone and the
// browser language: no address lookup.
const CODES = 'AD AE AF AG AL AM AO AR AT AU AZ BA BB BD BE BF BG BH BI BJ BN BO BR BS BT BW BY BZ CA CD CF CG CH CI CL CM CN CO CR CU CV CY CZ DE DJ DK DM DO DZ EC EE EG ER ES ET FI FJ FM FR GA GB GD GE GH GM GN GQ GR GT GW GY HN HR HT HU ID IE IL IN IQ IR IS IT JM JO JP KE KG KH KI KM KN KP KR KW KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MG MH MK ML MM MN MR MT MU MV MW MX MY MZ NA NE NG NI NL NO NP NR NZ OM PA PE PG PH PK PL PT PW PY QA RO RS RU RW SA SB SC SD SE SG SI SK SL SM SN SO SR SS ST SV SY SZ TD TG TH TJ TL TM TN TO TR TT TV TZ UA UG US UY UZ VA VC VE VN VU WS YE ZA ZM ZW AW CW SX'.split(' ');
function guessCountry() {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? '';
  const byZone = { 'Europe/Amsterdam': 'NL', 'Europe/Brussels': 'BE', 'Europe/Berlin': 'DE', 'America/Paramaribo': 'SR', 'America/Curacao': 'CW', 'America/Aruba': 'AW' }[zone];
  if (byZone) return byZone;
  const region = (navigator.languages ?? []).map((l) => l.split('-')[1]?.toUpperCase()).find((r) => CODES.includes(r));
  return region ?? null;
}

export function askSchool(save, start = {}) {
  const me = { country: guessCountry(), stage: null, level: null, year: null, course: '', ...start, subjects: (start.subjects ?? []).map((s) => s.name) };
  const body = h('div');
  const dialog = h('dialog.namestep.schoolstep', { 'aria-label': t('About your school'), onkeydown: (e) => e.stopPropagation(), onclose: () => dialog.remove() }, body);
  const nl = () => me.country === 'NL';
  const steps = ['country', 'stage', 'level', 'more'];
  let at = 0;

  const choice = (label, on, picked) => h(`button.btn${picked ? '' : '.secondary'}.school-choice`, { type: 'button', 'aria-pressed': String(!!picked), onclick: on }, label);
  const next = () => ((at += 1), draw());
  // replaceChildren would print null as text, so the parts go through h().
  const frame = (title, note, ...content) =>
    body.replaceChildren(
      h('div.school-body', {},
      h('p.label', {}, t('Step {n} of {total}', { n: at + 1, total: nl() && [null, 'secondary'].includes(me.stage) ? 4 : 3 })),
      h('h2.h2', {}, title),
      note ? h('p.small', {}, note) : null,
      ...content,
      h('div.row', {}, at ? h('button.btn.secondary.sm', { type: 'button', onclick: () => ((at -= 1), draw()) }, t('Back')) : null, h('button.link.quiet', { type: 'button', onclick: () => dialog.close() }, t('Skip for now'))),
      ),
    );

  function country() {
    const names = new Intl.DisplayNames([getLang(), 'en'], { type: 'region' });
    const all = CODES.map((c) => [c, names.of(c)]).sort((a, b) => a[1].localeCompare(b[1], getLang()));
    // The saved country, then the likely one, then the rest from A to Z.
    const top = [...new Set([me.country, guessCountry()])].map((c) => all.find(([k]) => k === c)).filter(Boolean);
    const find = h('input.input', { type: 'search', placeholder: t('Search for a country'), 'aria-label': t('Search for a country') });
    const list = h('div.school-list');
    const fill = () => {
      const q = find.value.trim().toLowerCase();
      const shown = (q ? all.filter(([, n]) => n.toLowerCase().includes(q)) : [...top, ...all.filter((x) => !top.includes(x))]).slice(0, 60);
      list.replaceChildren(...shown.map(([c, n]) => choice(n, () => ((me.country = c), (me.stage = null), next()), c === me.country)));
    };
    find.oninput = fill;
    fill();
    frame(t('Where do you go to school?'), null, find, list);
    find.focus();
  }

  function stage() {
    const options = nl()
      ? [['secondary', t('Secondary school (middelbare school)')], ['mbo', 'MBO'], ['hbo', 'HBO'], ['university', t('University')], ['other', t('Something else')]]
      : [['secondary', t('Secondary school')], ['university', t('University or college')], ['other', t('Something else')]];
    frame(t('What kind of school?'), null, h('div.school-list', {}, options.map(([v, l]) => choice(l, () => ((me.stage = v), v === 'other' ? finish() : next()), me.stage === v))));
  }

  function level() {
    if (me.stage === 'secondary' && nl()) {
      const year = h('div.school-list.row');
      const drawYears = () =>
        year.replaceChildren(...(me.level ? Array.from({ length: YEARS[me.level] }, (_, k) => choice(t('Year {n}', { n: k + 1 }), () => ((me.year = k + 1), next()), me.year === k + 1)) : []));
      const levels = h('div.school-list.row', {}, LEVELS.map(([v, l]) => choice(l, () => ((me.level = v), (me.year = null), level()), me.level === v)));
      frame(t('Which level and year?'), null, levels, me.level ? h('p.label', {}, t('Year')) : null, year);
      drawYears();
      return;
    }
    // Everyone else: their course (or school type) and year.
    const course = h('input.input', { type: 'text', maxlength: '80', value: me.course, placeholder: me.stage === 'secondary' ? t('For example: year 11') : t('For example: Psychology'), 'aria-label': t('Course') });
    const year = h('input.input', { type: 'number', min: '1', max: '8', value: me.year ?? '', 'aria-label': t('Year') });
    const go = h('button.btn', { type: 'submit' }, t('Done'));
    const submit = (e) => {
      e.preventDefault();
      me.course = course.value.trim();
      me.year = Number(year.value) || null;
      finish();
    };
    const form = h('form.stack', { onsubmit: submit }, h('label.label', {}, t(me.stage === 'secondary' ? 'Class or programme' : 'What do you study?')), course, h('label.label', {}, t('Year')), year, h('div.row', {}, go));
    frame(me.stage === 'secondary' ? t('Your class') : t('Your course'), null, form);
    course.focus();
  }

  function more() {
    const all = subjectsFor(me.level);
    if (!me.subjects.length) me.subjects = CORE(me.level).filter((s) => all.includes(s));
    const chips = h('div.school-list.row', {}, all.map((s) => {
      const b = choice(s, () => {
        me.subjects = me.subjects.includes(s) ? me.subjects.filter((x) => x !== s) : [...me.subjects, s];
        b.classList.toggle('secondary', !me.subjects.includes(s));
        b.setAttribute('aria-pressed', String(me.subjects.includes(s)));
      }, me.subjects.includes(s));
      return b;
    }));
    frame(t('Which subjects do you take?'), t('Pick every subject with a final mark. You can change this later on the Me page.'), chips, h('div.row', {}, h('button.btn', { type: 'button', onclick: finish }, t('Done'))));
  }

  function finish() {
    // Marks already filled in on the Me page stay with their subject.
    const old = Object.fromEntries((start.subjects ?? []).map((s) => [s.name, s]));
    save({
      country: me.country,
      stage: me.stage,
      level: me.stage === 'secondary' && nl() ? me.level : null,
      year: me.year,
      course: me.course,
      subjects: me.subjects.map((name) => old[name] ?? { name, se: null, ce: null, exam: !NO_CE.has(name) }),
    });
    dialog.close();
  }

  const draw = () => ({ country, stage, level, more })[steps[at]]();
  document.body.append(dialog);
  dialog.showModal();
  draw();
  return dialog;
}
