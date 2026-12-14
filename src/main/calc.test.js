const test = require('node:test');
const assert = require('node:assert');

test('the calculator works out school sums and refuses nonsense', async () => {
  // The renderer's files are ES modules in a CommonJS package: load the source as a module.
  const source = require('node:fs').readFileSync(require('node:path').join(__dirname, '../renderer/calc-core.js'), 'utf8');
  const { solve, fraction, zeros, compile } = await import(`data:text/javascript,${encodeURIComponent(source)}`);
  const cases = [['2+3×4', 14], ['-2^2', -4], ['2^3^2', 512], ['(2+3)(4)', 20], ['2π/π', 2], ['0,1+0,2', 0.3], ['200×21%', 42], ['√16+cbrt(27)', 7], ['sin(30)', 0.5], ['sin(180)', 0],
    ['asin(1)', 90], ['log(1000)+ln(e)', 4], ['log(8;2)', 3], ['5!', 120], ['nCr(5;2)+nPr(5;2)', 30], ['mean(2;4;9)', 5], ['median(1;9;3;5)', 4], ['sd(2;4;6)', 2], ['gcd(12;18)+lcm(4;6)', 18],
    ['root(-8;3)', -2], ['17 mod 5', 2], ['1.5E3', 1500], ['round(2,345;2)', 2.35], ['(2+3', 5], ['3²', 9]];
  for (const [sum, want] of cases) assert.equal(solve(sum), want, sum);
  assert.equal(solve('sin(π/2)', { deg: false }), 1);
  assert.equal(solve('Ans×2', { ans: 21 }), 42);
  for (const bad of ['1/0', 'sqrt(-1)', 'tan(90)', '2+', '2 3', 'alert(1)', 'constructor', '1;2', 'sin 30)', '('.repeat(400)]) assert.throws(() => solve(bad), bad);
  assert.equal(fraction(0.375), '3/8');
  assert.equal(fraction(Math.PI), null);
  const f = (text) => (x) => compile(text)({ x });
  assert.deepEqual(zeros(f('x² - 4'), -10, 10), [-2, 2]);
  assert.deepEqual(zeros(f('1/x'), -10, 10), []);
});

test('pass rules: what a pupil needs and whether the marks pass', async () => {
  const source = require('node:fs').readFileSync(require('node:path').join(__dirname, '../renderer/pass-rules.js'), 'utf8');
  const { finalMark, needed, outcome } = await import(`data:text/javascript,${encodeURIComponent(source)}`);
  assert.equal(finalMark(5.4, 5.6), 6);
  assert.equal(finalMark(5.4, 5.5), 5); // 5.45 rounds down
  assert.equal(finalMark(6.6, null), 7);
  assert.equal(needed(6.4, 6), 4.6);
  assert.equal(needed(5.0, 6), 6.0);
  assert.equal(needed(2.0, 7), null);
  assert.equal(needed(9.0, 6), 2.0);
  const s = (name, se, ce) => ({ name, se, ce, exam: true });
  assert.equal(outcome('havo', [s('Nederlands', 6, 6), s('Engels', 6, 6), s('Wiskunde A', 6, 6)]).passed, true);
  assert.deepEqual(outcome('havo', [s('Nederlands', 7, 5.4), s('Engels', 7, 5.4), s('Economie', 7, 5.4)]).reasons, ['ce-average']);
  assert.deepEqual(outcome('havo', [s('Nederlands', 5, 5), s('Engels', 5, 5), s('Economie', 8, 8), s('Biologie', 9, 9)]).reasons, ['core']);
  assert.equal(outcome('vmbo-gt', [s('Nederlands', 6, 6), s('Engels', 4, 4), s('Economie', 7, 7)]).passed, true); // one 4 with a 7
  assert.equal(outcome('vmbo-gt', [s('Nederlands', 6, 6), s('Engels', 4, 4), s('Economie', 6, 6)]).passed, false);
  assert.deepEqual(outcome('vmbo-gt', [s('Nederlands', 4, 4), s('Engels', 7, 7)]).reasons, ['dutch']); // the 4 alone is allowed with a 7, Dutch is not
  assert.equal(outcome('havo', [s('Nederlands', 6, null)]).done, false);
});
