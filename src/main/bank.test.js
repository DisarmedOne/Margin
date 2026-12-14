const test = require('node:test');
const assert = require('node:assert');
const { clean, cleanSet, record, pick, summary, REST } = require('./bank');

const q = (id, over = {}) => ({ id, topic: 'a', difficulty: 2, prompt: 'P?', options: ['x', 'y'], answer: 0, explanation: 'E.', ...over });

test('clean keeps good questions and drops broken ones', () => {
  assert.equal(clean(q('abc')).id, 'abc');
  for (const bad of [q('A B'), q('abc', { answer: 2 }), q('abc', { options: ['x'] }), q('abc', { options: ['x', ''] }), q('abc', { difficulty: 9 }), q('abc', { explanation: '' }), q('abc', { passage: 5 }), null])
    assert.equal(clean(bad), null);
  assert.equal(cleanSet({ questions: [q('abc'), q('abc'), q('abd'), { id: 'x' }] }).length, 2);
  assert.deepEqual(cleanSet(null), []);
});

test('record moves boxes up on right and resets on wrong', () => {
  let e = record(null, true, 1);
  assert.deepEqual(e, { box: 1, seen: 1, right: 1, last: 1 });
  for (let i = 0; i < 9; i++) e = record(e, true, 2);
  assert.equal(e.box, REST.length - 1);
  assert.equal(record(e, false, 3).box, 0);
});

test('pick asks new questions, rests answered ones, and favours the weaker topic', () => {
  const qs = [q('a1'), q('a2'), q('b1', { topic: 'b' }), q('b2', { topic: 'b' })];
  const now = 1e12;
  const progress = { a1: { box: 5, seen: 5, right: 5, last: now }, a2: { box: 5, seen: 5, right: 5, last: now - 1 } };
  const first = pick(qs, progress, { n: 10, now, rand: () => 0.5 }).map((x) => x.id);
  assert.ok(!first.includes('a1') && !first.includes('a2'), 'mastered, resting');
  assert.deepEqual(first.sort(), ['b1', 'b2']);
  // overdue comes back
  const later = pick(qs, progress, { n: 10, now: now + REST[5] + 1 }).length;
  assert.equal(later, 4);
  // the weak topic is picked first far more often
  let weak = 0;
  const prog2 = { a1: { box: 4, seen: 4, right: 4, last: 0 } };
  for (let i = 0; i < 200; i++) if (pick(qs, prog2, { n: 1, now }).map((x) => x.topic)[0] === 'b') weak++;
  assert.ok(weak > 110, String(weak));
  assert.equal(pick(qs, {}, { n: 10, topic: 'b', exclude: ['b1'] }).length, 1);
});

test('summary counts tried and mastered', () => {
  const qs = [q('a1'), q('a2'), q('a3')];
  assert.deepEqual(summary(qs, { a1: { box: 4 }, a2: { box: 1 } }), { total: 3, tried: 2, mastered: 1 });
});

test('cleanIndex keeps exams with chapters and drops anything odd', () => {
  const { cleanIndex, name } = require('./bank');
  assert.deepEqual(name({ en: 'A', nl: 'B', xx1: 'bad' }), { en: 'A', nl: 'B' });
  assert.equal(name({ nl: 'only dutch' }), null);
  const ok = { id: 'havo-nl', title: { en: 'HAVO Dutch', nl: 'HAVO Nederlands' }, filters: { level: ['havo', 'Bad Value'] }, sets: [{ id: 'c1', file: 'c1.json', title: { en: 'One' }, count: 5 }, { id: 'c2', file: '../x.json', title: { en: 'Two' } }] };
  const out = cleanIndex({ groups: { level: { en: 'Level', nl: 'Niveau' } }, values: { havo: 'HAVO' }, exams: [ok, { id: 'no-sets', title: { en: 'X' }, sets: [] }, null] });
  assert.equal(out.exams.length, 1);
  assert.deepEqual(out.exams[0].sets.map((s) => s.id), ['c1']);
  assert.deepEqual(out.exams[0].filters.level, ['havo']);
  assert.equal(out.exams[0].count, 5);
  assert.deepEqual(out.values.havo, { en: 'HAVO' });
  assert.deepEqual(cleanIndex(null), { groups: {}, values: {}, exams: [] });
});

test('images: plain drawings pass, anything that could run code or load something does not', () => {
  const { image } = require('./bank');
  const svg = '<svg viewBox="0 0 10 10"><rect x="1" y="1" width="4" height="4" fill="currentColor"/><text x="1" y="9">Kern</text></svg>';
  assert.deepEqual(image({ svg, alt: 'Een cel' }), { svg, alt: 'Een cel' });
  assert.equal(image(undefined), undefined);
  const line = '<svg viewBox="0 0 10 10"><line x1="0" y1="0" x2="9" y2="9" stroke="var(--ink)"/></svg>';
  assert.deepEqual(image({ svg: line, alt: 'x' }), { svg: line, alt: 'x' });
  assert.equal(image({ svg }), null); // a description is required
  for (const bad of ['<svg><script>x</script></svg>', '<svg onload="x"></svg>', '<svg><image href="x"/></svg>', '<svg><rect fill="url(#a)"/></svg>', '<svg><rect fill=red/></svg>', '<svg><style>*{}</style></svg>', '<svg>&lt;</svg>'])
    assert.equal(image({ svg: bad, alt: 'x' }), null, bad);
  const { clean } = require('./bank');
  const q = { id: 'abc', topic: 'T', difficulty: 2, prompt: 'P?', options: ['a', 'b'], answer: 0, explanation: 'E' };
  assert.deepEqual(clean({ ...q, image: { svg, alt: 'x' } }).image, { svg, alt: 'x' });
  assert.equal(clean({ ...q, image: { svg: '<svg onload="x"></svg>', alt: 'x' } }), null);
});

test('lessons: kept when complete, dropped when not, ids unique', () => {
  const { cleanLessons } = require('./bank');
  const l = { id: 'les-1', topic: 'Cellen', title: 'De cel', body: ['Een cel heeft een kern.'] };
  assert.deepEqual(cleanLessons({ lessons: [l, l, { ...l, id: 'les-2', body: [] }, { ...l, id: 'les-3', image: { svg: '<svg onload="x"></svg>', alt: 'x' } }] }), [l]);
  assert.deepEqual(cleanLessons({}), []);
});

test('lessons: headings, notes, tables and drawings as blocks', () => {
  const { cleanLessons } = require('./bank');
  const svg = '<svg viewBox="0 0 10 10"><rect x="1" y="1" width="4" height="4" fill="currentColor"/></svg>';
  const table = { caption: 'Groei', head: ['Jaar', 'Aantal'], rows: [['2020', 10], ['2021', '12']] };
  const l = { id: 'les-b', topic: 'T', title: 'B', body: ['Tekst.', { h: 'Kop' }, { note: 'Let op.' }, { table }, { image: { svg, alt: 'x' } }] };
  const [out] = cleanLessons({ lessons: [l] });
  assert.deepEqual(out.body[3], { table: { caption: 'Groei', head: ['Jaar', 'Aantal'], rows: [['2020', '10'], ['2021', '12']] } });
  assert.equal(out.body.length, 5);
  assert.deepEqual(cleanLessons({ lessons: [{ ...l, body: [{ table: { head: ['a', 'b'], rows: [['1']] } }] }] }), []); // ragged row
  assert.deepEqual(cleanLessons({ lessons: [{ ...l, body: [{ html: '<b>x</b>' }] }] }), []);
});

test('a practice exam is shown only when every question can be marked', () => {
  const { cleanPaper, cleanIndex } = require('./bank');
  const q = { id: 'p-1', points: 1, prompt: 'Wat?', options: ['a', 'b'], answer: 1 };
  const paper = (questions) => ({ id: 'p-1', title: { en: 'One' }, minutes: 120, contexts: [{ id: 'p-taak', title: 'Taak', body: ['Tekst'], questions }] });
  assert.equal(cleanPaper(paper([q, { id: 'p-2', points: 2, prompt: 'Leg uit', model: ['Omdat'] }])).contexts[0].questions.length, 2);
  for (const bad of [{ ...q, answer: 2 }, { ...q, points: 0 }, { id: 'p-3', points: 1, prompt: 'Leg uit' }]) assert.equal(cleanPaper(paper([bad])), null);
  assert.equal(cleanPaper(paper([q, q])), null);
  const exam = { id: 'e', title: 'E', sets: [{ id: 's', file: 's.json', title: 'S' }], papers: [{ id: 'p-1', file: 'p-1.json', title: 'One', pro: true }, { id: 'x', file: '../x.json', title: 'X' }] };
  assert.deepEqual(cleanIndex({ exams: [exam] }).exams[0].papers.map((p) => [p.id, p.pro]), [['p-1', true]]);
});
