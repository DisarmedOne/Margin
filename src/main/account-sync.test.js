const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const load = () => import(`data:text/javascript,${encodeURIComponent(fs.readFileSync(path.join(__dirname, '../renderer/account-sync.js'), 'utf8'))}`);

async function world() {
  const { makeAccountSync } = await load();
  const w = { email: 'a@example.com', calls: 0, time: 0, ended: 0, seen: [] };
  w.answer = async () => ({ state: 'ok', email: w.email, plans: [] });
  w.sync = makeAccountSync({
    who: () => w.email,
    fetch: () => (w.calls++, w.answer()),
    onChange: (s) => w.seen.push(s.status),
    onEnded: () => (w.ended++, (w.email = '')),
    now: () => w.time,
  });
  return w;
}

test('looking at the window again asks again, but not in a burst', async () => {
  const w = await world();
  await w.sync.run();
  await w.sync.run();
  assert.equal(w.calls, 1);
  w.time = 20000;
  await w.sync.run();
  assert.equal(w.calls, 2);
  await w.sync.run({ force: true });
  assert.equal(w.calls, 3);
});

test('a failed check keeps the last good answer, and a first failure shows an error', async () => {
  const w = await world();
  const offline = async () => {
    throw new Error('offline');
  };
  w.answer = offline;
  await w.sync.run();
  assert.equal(w.seen.at(-1), 'error');
  w.answer = async () => ({ state: 'ok', email: w.email, plans: [] });
  await w.sync.run({ force: true });
  w.answer = offline;
  await w.sync.run({ force: true });
  assert.equal(w.seen.at(-1), 'ok');
});

test('an ended sign-in is announced once', async () => {
  const w = await world();
  w.answer = async () => ({ state: 'ended' });
  await w.sync.run();
  await w.sync.run({ force: true });
  assert.deepEqual([w.ended, w.calls, w.seen.at(-1)], [1, 1, 'none']);
});
