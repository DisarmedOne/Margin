const test = require('node:test');
const assert = require('node:assert');

const fs = require('node:fs');
const path = require('node:path');

// The window's files are ES modules and this project isn't, so the file is loaded from its text.
const load = () => import(`data:text/javascript,${encodeURIComponent(fs.readFileSync(path.join(__dirname, '../renderer/history.js'), 'utf8'))}`);

test('back and forward walk the pages, and a new page drops what was ahead', async () => {
  const { makeHistory } = await load();
  const h = makeHistory();
  for (const name of ['home', 'courses', 'courses', 'settings']) h.visit({ name });
  assert.equal(h.move(-1).name, 'courses');
  assert.equal(h.move(-1).name, 'home');
  assert.equal(h.move(-1), null);
  assert.equal(h.move(1).name, 'courses');
  h.visit({ name: 'progress' });
  assert.equal(h.can(1), false);
  assert.equal(h.move(-1).name, 'courses');
});

test('pages that no longer exist are skipped', async () => {
  const { makeHistory } = await load();
  const h = makeHistory();
  for (const route of [{ name: 'library' }, { name: 'paper', id: 'gone' }, { name: 'library' }, { name: 'review' }]) h.visit(route);
  const alive = (r) => r.id !== 'gone';
  assert.equal(h.move(-1, alive).name, 'library');
  // The only thing further back is the deleted paper and the same library again.
  assert.equal(h.can(-1, alive), false);
});

test('old pages are forgotten after the limit', async () => {
  const { makeHistory } = await load();
  const h = makeHistory(3);
  for (let n = 0; n < 6; n++) h.visit({ name: 'p', n });
  assert.equal(h.move(-1).n, 4);
  assert.equal(h.move(-1).n, 3);
  assert.equal(h.move(-1), null);
});
