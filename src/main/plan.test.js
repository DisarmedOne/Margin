const test = require('node:test');
const assert = require('node:assert');
const { describe } = require('./plan');

const now = new Date(2026, 10, 29, 15, 0);
const at = (y, m, d, h = 12) => new Date(y, m, d, h).toISOString();

test('plans come back in a fixed order with the days left', () => {
  const plans = describe([
    { product: 'fluent', expiresAt: null },
    { product: 'margin', expiresAt: at(2026, 11, 29) },
    { product: 'something-else', expiresAt: null },
  ], now);
  assert.deepEqual(plans.map((p) => [p.product, p.daysLeft]), [['margin', 30], ['fluent', null]]);
});

test('a plan that ends later today or tomorrow morning counts calendar days', () => {
  assert.equal(describe([{ product: 'indent', expiresAt: at(2026, 10, 29, 23) }], now)[0].daysLeft, 0);
  assert.equal(describe([{ product: 'indent', expiresAt: at(2026, 10, 30, 1) }], now)[0].daysLeft, 1);
});

test('an answer that is not a list is an error, never the free plan', () => {
  assert.throws(() => describe(null, now));
  assert.throws(() => describe({ message: 'no' }, now));
  assert.deepEqual(describe([], now), []);
});
