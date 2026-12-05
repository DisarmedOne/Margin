const test = require('node:test');
const assert = require('node:assert/strict');
const { merge } = require('./syncmerge');

const base = () => ({ profile: { xp: 0, daily: {}, streak: { count: 0, last: null } }, papers: [], cards: [], removedCards: [], exams: [], gone: {} });

test('papers from both devices are kept, and lessons and progress are joined', () => {
  const a = { ...base(), papers: [{ id: 'p', status: 'ready', addedAt: 1, touchedAt: 5, outline: { title: 'T' }, levels: { 0: { x: 1 } }, progress: { 0: { plays: 1 } } }] };
  const b = { ...base(), papers: [{ id: 'p', status: 'ready', addedAt: 1, touchedAt: 9, outline: { title: 'T' }, levels: { 1: { x: 2 } }, progress: { 0: { plays: 3 }, 1: { plays: 1 } } }, { id: 'q', status: 'ready', addedAt: 2, levels: {}, progress: {} }] };
  const m = merge(a, b);
  assert.deepEqual(m.papers.map((p) => p.id), ['q', 'p']);
  const p = m.papers.find((x) => x.id === 'p');
  assert.deepEqual(Object.keys(p.levels).sort(), ['0', '1']);
  assert.equal(p.progress[0].plays, 3);
  assert.equal(p.touchedAt, 9);
});

test('something deleted on one device stays deleted', () => {
  const a = { ...base(), gone: { p: 7 }, cards: [] };
  const b = { ...base(), papers: [{ id: 'p', levels: {}, progress: {} }], cards: [{ id: 'own:1', reps: 2, due: 1 }] };
  const m = merge(a, b);
  assert.equal(m.papers.length, 0);
  assert.equal(merge({ ...a, gone: { 'own:1': 1 } }, b).cards.length, 0);
});

test('the card studied more wins, and removed cards do not return', () => {
  const m = merge({ ...base(), cards: [{ id: 'c', reps: 1, due: 5 }] }, { ...base(), cards: [{ id: 'c', reps: 4, due: 9 }, { id: 'd', reps: 0, due: 1 }], removedCards: ['d'] });
  assert.deepEqual(m.cards, [{ id: 'c', reps: 4, due: 9 }]);
});

test('progress adds nothing twice: the bigger profile wins and each day keeps its higher XP', () => {
  const m = merge(
    { ...base(), profile: { xp: 100, daily: { '2026-12-01': 30, '2026-12-02': 5 }, streak: { count: 2, last: '2026-12-02' } } },
    { ...base(), profile: { xp: 80, daily: { '2026-12-01': 40 }, streak: { count: 1, last: '2026-12-01' } } },
  );
  assert.equal(m.profile.xp, 100);
  assert.deepEqual(m.profile.daily, { '2026-12-01': 40, '2026-12-02': 5 });
  assert.equal(m.profile.streak.last, '2026-12-02');
});

test('exam results from both sides are joined', () => {
  const m = merge({ ...base(), exams: [{ id: 'e', name: 'A', results: [{ at: 1 }] }] }, { ...base(), exams: [{ id: 'e', name: 'A', results: [{ at: 2 }] }] });
  assert.deepEqual(m.exams[0].results.map((r) => r.at), [1, 2]);
});
