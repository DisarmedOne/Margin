const test = require('node:test');
const assert = require('node:assert');
const { check, cleanName } = require('./sync');

function world(over = {}) {
  const w = { saved: { email: 'a@example.com', session: 's' }, saves: 0 };
  w.deps = {
    current: () => w.saved,
    token: async () => 'token',
    user: async () => ({ email: 'a@example.com', user_metadata: { display_name: '  Sam  ' } }),
    plans: async () => [{ product: 'margin', expiresAt: null }],
    save: async () => w.saves++,
    forget: async () => (w.saved = null),
    ...over,
  };
  return w;
}
const fail = (extra) => async () => {
  throw Object.assign(new Error('no'), extra);
};

test('a good answer gives the plans and keeps the name from the website', async () => {
  const w = world();
  const r = await check(w.deps);
  assert.deepEqual([r.state, r.name, r.plans.map((p) => p.product), r.unlimited], ['ok', 'Sam', ['margin'], false]);
  assert.equal(w.saved.name, 'Sam');
  await check(w.deps);
  assert.equal(w.saves, 1); // saved only when something changed
});

test('a sign-in the server has ended is removed', async () => {
  for (const step of ['token', 'user']) {
    const w = world({ [step]: fail({ ended: true }) });
    assert.equal((await check(w.deps)).state, 'ended');
    assert.equal(w.saved, null);
  }
});

test('being offline or a server problem never signs anyone out', async () => {
  for (const step of ['token', 'user', 'plans']) {
    const w = world({ [step]: fail({ code: 'OFFLINE' }) });
    await assert.rejects(check(w.deps));
    assert.ok(w.saved);
  }
});

test('an answer about an earlier account is ignored', async () => {
  const w = world();
  w.deps.user = async () => {
    w.saved = { email: 'b@example.com' };
    throw Object.assign(new Error('no'), { ended: true });
  };
  assert.equal((await check(w.deps)).state, 'changed');
  assert.equal(w.saved.email, 'b@example.com');
});

test('the name question is asked until it is answered, by name or by skipping', async () => {
  const asked = async (user_metadata) => (await check(world({ user: async () => ({ user_metadata }) }).deps)).needsName;
  assert.deepEqual([await asked({}), await asked({ display_name: 'Sam' }), await asked({ name_asked: true })], [true, false, false]);
});

test('only something that looks like a first name is kept', () => {
  assert.equal(cleanName('  Anne-Marie  '), 'Anne-Marie');
  assert.equal(cleanName("Zoë O'Neil"), "Zoë O'Neil");
  for (const bad of ['', '   ', 'evil.example', '<b>', 'a'.repeat(41), 'Sam 2', null]) assert.equal(cleanName(bad), '', String(bad));
});
