const test = require('node:test');
const assert = require('node:assert/strict');
const { run } = require('./syncrun');

const blank = () => ({ profile: { xp: 0, daily: {}, streak: { count: 0, last: null } }, papers: [], cards: [], removedCards: [], exams: [], gone: {} });

// A tiny stand-in for the two database functions.
function database(row) {
  return async (name, args) => {
    if (name === 'sync_get') return row.data ? { version: row.version, data: row.data } : null;
    if (row.data && args.p_base !== row.version) return { error: 'newer', version: row.version, data: row.data };
    row.data = args.p_data;
    row.version = (row.version ?? 0) + 1;
    return { version: row.version };
  };
}

test('a new device receives what the account holds, and sends what it has', async () => {
  const row = { data: { ...blank(), cards: [{ id: 'a', reps: 1, due: 1 }] }, version: 1 };
  let mine = { ...blank(), cards: [{ id: 'b', reps: 0, due: 2 }] };
  const r = await run({ rpc: database(row), local: () => mine, apply: async (m) => (mine = { ...mine, ...m }) });
  assert.equal(r.saved, true);
  assert.deepEqual(mine.cards.map((c) => c.id).sort(), ['a', 'b']);
  assert.deepEqual(row.data.cards.map((c) => c.id).sort(), ['a', 'b']);
});

test('nothing is saved when both sides already agree', async () => {
  const row = { data: blank(), version: 4 };
  const r = await run({ rpc: database(row), local: blank, apply: async () => {} });
  assert.equal(r.saved, false);
  assert.equal(row.version, 4);
});

test('a save that loses a race merges the newer copy and tries again', async () => {
  const row = { data: blank(), version: 1 };
  const base = database(row);
  let raced = false;
  const rpc = async (name, args) => {
    if (name === 'sync_put' && !raced) {
      raced = true;
      row.data = { ...blank(), cards: [{ id: 'x', reps: 0, due: 1 }] };
      row.version = 2;
    }
    return base(name, args);
  };
  let mine = { ...blank(), cards: [{ id: 'y', reps: 0, due: 1 }] };
  const r = await run({ rpc, local: () => mine, apply: async (m) => (mine = { ...mine, ...m }) });
  assert.equal(r.saved, true);
  assert.deepEqual(row.data.cards.map((c) => c.id).sort(), ['x', 'y']);
});

test('papers still being read are not shared', async () => {
  const row = { data: null, version: 0 };
  const mine = { ...blank(), papers: [{ id: 'r', status: 'reading', levels: {}, progress: {} }, { id: 'k', status: 'ready', levels: {}, progress: {} }] };
  await run({ rpc: database(row), local: () => mine, apply: async () => {} });
  assert.deepEqual(row.data.papers.map((p) => p.id), ['k']);
});
