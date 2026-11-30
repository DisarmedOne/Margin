const test = require('node:test');
const assert = require('node:assert');
const { holds, locked, refresh } = require('./paywall');

const now = Date.parse('2026-12-01T12:00:00Z');
const plan = (expiresAt, extra) => [{ product: 'margin', expiresAt, ...extra }];

test('nothing is locked until Pro is for sale', () => {
  assert.equal(locked({}, 'margin', now), false);
  assert.equal(locked({ sale: false, pro: [] }, 'margin', now), false);
  assert.equal(locked({ sale: 'yes' }, 'margin', now), false);
  assert.equal(locked({ sale: true }, 'margin', now), true);
});

test('a running plan for this app unlocks it', () => {
  assert.equal(holds(plan(null), 'margin', now), true);
  assert.equal(holds(plan('2026-12-02T00:00:00Z'), 'margin', now), true);
  assert.equal(holds(plan('2026-11-30T00:00:00Z'), 'margin', now), false);
  assert.equal(holds(plan(null), 'indent', now), false);
  assert.equal(holds(plan(undefined), 'margin', now), false);
});

test('only a renewing plan gets a few days of slack', () => {
  assert.equal(holds(plan('2026-11-30T00:00:00Z', { renews: true }), 'margin', now), true);
  assert.equal(holds(plan('2026-11-25T00:00:00Z', { renews: true }), 'margin', now), false);
});

test('the switch follows the website, and keeps its last answer when it cannot be read', async () => {
  const state = {};
  let saved = 0;
  const run = (get) => refresh(state, () => saved++, get);
  await run(async () => Response.json({ on: true }));
  assert.deepEqual([state.sale, saved], [true, 1]);
  for (const bad of [async () => new Response('no', { status: 500 }), async () => new Response('<html>'), async () => Response.json({ on: 'false' }), async () => { throw new TypeError('offline'); }]) {
    await run(bad);
  }
  assert.deepEqual([state.sale, saved], [true, 1]);
  await run(async () => Response.json({ on: false }));
  assert.deepEqual([state.sale, saved], [false, 2]);
});
