// The calculator's sums. A small parser instead of eval: the app's content policy forbids eval, and a typo
// must give "no answer", never run something. compile(text) returns a function of { x, ans, deg }.

const fact = (n) => {
  if (!Number.isInteger(n) || n < 0 || n > 170) throw new Error('domain');
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
};
const whole = (...v) => v.every(Number.isInteger) || fail('domain');
const fail = (why) => {
  throw new Error(why);
};
const gcd2 = (a, b) => (b ? gcd2(b, a % b) : Math.abs(a));
const sum = (v) => v.reduce((a, b) => a + b, 0);
const mean = (v) => sum(v) / v.length;
const median = (v) => {
  const s = [...v].sort((a, b) => a - b);
  return (s[Math.floor((s.length - 1) / 2)] + s[Math.ceil((s.length - 1) / 2)]) / 2;
};
const choose = (n, k) => {
  whole(n, k);
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 1; i <= Math.min(k, n - k); i++) r = (r * (n - i + 1)) / i;
  return Math.round(r);
};

// [number of arguments (null: one or more), function]. Angles go through `rad` and `back`.
const FUNCTIONS = {
  sin: [1, (v, o) => Math.sin(v[0] * o.rad)],
  cos: [1, (v, o) => Math.cos(v[0] * o.rad)],
  tan: [1, (v, o) => (Math.abs(Math.cos(v[0] * o.rad)) < 1e-15 ? fail('domain') : Math.tan(v[0] * o.rad))],
  asin: [1, (v, o) => Math.asin(v[0]) / o.rad],
  acos: [1, (v, o) => Math.acos(v[0]) / o.rad],
  atan: [1, (v, o) => Math.atan(v[0]) / o.rad],
  sinh: [1, ([a]) => Math.sinh(a)],
  cosh: [1, ([a]) => Math.cosh(a)],
  tanh: [1, ([a]) => Math.tanh(a)],
  ln: [1, ([a]) => Math.log(a)],
  log: [[1, 2], ([a, base]) => (base === undefined ? Math.log10(a) : Math.log(a) / Math.log(base))],
  exp: [1, ([a]) => Math.exp(a)],
  sqrt: [1, ([a]) => Math.sqrt(a)],
  cbrt: [1, ([a]) => Math.cbrt(a)],
  root: [2, ([a, n]) => (a < 0 && Math.abs(n % 2) === 1 ? -((-a) ** (1 / n)) : a ** (1 / n))],
  abs: [1, ([a]) => Math.abs(a)],
  round: [[1, 2], ([a, d = 0]) => Math.round((a + Math.sign(a) * Number.EPSILON * Math.abs(a)) * 10 ** d) / 10 ** d],
  floor: [1, ([a]) => Math.floor(a)],
  ceil: [1, ([a]) => Math.ceil(a)],
  ncr: [2, ([n, k]) => choose(n, k)],
  npr: [2, ([n, k]) => (whole(n, k), k < 0 || k > n ? 0 : Math.round(fact(n) / fact(n - k)))],
  gcd: [null, (v) => (whole(...v), v.reduce(gcd2))],
  lcm: [null, (v) => (whole(...v), v.reduce((a, b) => (a && b ? Math.abs(a * b) / gcd2(a, b) : 0)))],
  mean: [null, mean],
  median: [null, median],
  sum: [null, sum],
  min: [null, (v) => Math.min(...v)],
  max: [null, (v) => Math.max(...v)],
  // Sample standard deviation.
  sd: [null, (v) => (v.length < 2 ? fail('domain') : Math.sqrt(sum(v.map((a) => (a - mean(v)) ** 2)) / (v.length - 1)))],
};
const CONSTANTS = { pi: Math.PI, 'π': Math.PI, e: Math.E };

function tokens(text) {
  const out = [];
  const re = /\s*(?:(\d+(?:[.,]\d*)?(?:E[+-]?\d+)?|[.,]\d+(?:E[+-]?\d+)?)|(mod|[a-zA-Z]+|π)|([+\-−*×·/÷^();!%²³√]))/y;
  let m;
  while (re.lastIndex < text.trimEnd().length) {
    if (!(m = re.exec(text))) fail('syntax');
    if (m[1]) out.push({ n: Number(m[1].replace(',', '.')) });
    else if (m[2]) out.push({ w: m[2] === 'Ans' ? 'ans' : m[2].toLowerCase() });
    else out.push({ s: { '−': '-', '×': '*', '·': '*', '÷': '/' }[m[3]] ?? m[3] });
  }
  return out;
}

export function compile(text) {
  const list = tokens(String(text).slice(0, 500));
  let i = 0;
  let depth = 0;
  const eat = (s) => (list[i]?.s === s ? (i++, true) : false);
  // A missing ")" at the very end is forgiven, like on a school calculator.
  const close = () => eat(')') || i >= list.length || fail('syntax');

  function expr() {
    if (++depth > 100) fail('syntax');
    let left = term();
    for (;;) {
      const a = left;
      if (eat('+')) {
        const b = term();
        left = (o) => a(o) + b(o);
      } else if (eat('-')) {
        const b = term();
        left = (o) => a(o) - b(o);
      } else return (depth--, left);
    }
  }
  function term() {
    let left = factor();
    for (;;) {
      const a = left;
      const next = list[i];
      if (eat('*')) {
        const b = factor();
        left = (o) => a(o) * b(o);
      } else if (eat('/')) {
        const b = factor();
        left = (o) => a(o) / b(o);
      } else if (next?.w === 'mod') {
        i++;
        const b = factor();
        left = (o) => a(o) % b(o);
      } else if (next && (next.w || next.s === '(' || next.s === '√')) {
        const b = factor(); // 2π, 3x, 2(4+1)
        left = (o) => a(o) * b(o);
      } else return left;
    }
  }
  function factor() {
    if (eat('-')) {
      const a = factor();
      return (o) => -a(o);
    }
    if (eat('+')) return factor();
    const base = postfix();
    if (!eat('^')) return base;
    const power = factor();
    return (o) => base(o) ** power(o);
  }
  function postfix() {
    let v = atom();
    for (;;) {
      const a = v;
      if (eat('!')) v = (o) => fact(a(o));
      else if (eat('%')) v = (o) => a(o) / 100;
      else if (eat('²')) v = (o) => a(o) ** 2;
      else if (eat('³')) v = (o) => a(o) ** 3;
      else return v;
    }
  }
  function atom() {
    const tok = list[i++];
    if (!tok) fail('syntax');
    if (tok.n !== undefined) return () => tok.n;
    if (tok.s === '√') {
      const a = postfix();
      return (o) => Math.sqrt(a(o));
    }
    if (tok.s === '(') {
      const a = expr();
      close();
      return a;
    }
    if (tok.w === 'x') return (o) => o.x ?? fail('syntax');
    if (tok.w === 'ans') return (o) => o.ans ?? 0;
    if (Object.hasOwn(CONSTANTS, tok.w)) return () => CONSTANTS[tok.w];
    if (Object.hasOwn(FUNCTIONS, tok.w)) {
      const [arity, run] = FUNCTIONS[tok.w];
      if (!eat('(')) fail('syntax');
      const args = [expr()];
      while (eat(';')) args.push(expr());
      close();
      if (arity !== null && ![arity].flat().includes(args.length)) fail('syntax');
      return (o) => run(args.map((a) => a(o)), o);
    }
    fail('syntax');
  }

  const root = expr();
  if (i < list.length) fail('syntax');
  return ({ x, ans, deg = true } = {}) => root({ x, ans, rad: deg ? Math.PI / 180 : 1 });
}

// The answer as a number, or an error. Rounded to 12 figures so 0.1 + 0.2 reads 0.3 and sin(180) reads 0.
export function solve(text, options) {
  const v = compile(text)(options);
  if (!Number.isFinite(v)) fail('domain');
  return Math.abs(v) < 1e-12 ? 0 : Number(v.toPrecision(12));
}

// The nearest simple fraction, for "0,375 = 3/8". null when there is none with a small denominator.
export function fraction(v) {
  if (Number.isInteger(v)) return null;
  for (let d = 2; d <= 10000; d++) {
    const n = Math.round(v * d);
    if (Math.abs(v - n / d) < 1e-10 * Math.max(1, Math.abs(v))) return `${n}/${d}`;
  }
  return null;
}

// Where f crosses or touches zero between from and to. Sign changes over a jump (1/x) are not zeros.
export function zeros(f, from, to, steps = 1000) {
  const out = [];
  const add = (x) => {
    const r = Math.abs(x) < 1e-7 ? 0 : Number(x.toPrecision(8));
    if (!out.some((o) => Math.abs(o - r) < (to - from) / steps)) out.push(r);
  };
  let a = from;
  let fa = f(a);
  for (let k = 1; k <= steps; k++) {
    const b = from + ((to - from) * k) / steps;
    const fb = f(b);
    if (fa === 0) add(a);
    else if (fa * fb < 0) {
      let lo = a;
      let hi = b;
      let flo = fa;
      for (let n = 0; n < 60; n++) {
        const mid = (lo + hi) / 2;
        const fm = f(mid);
        if (flo * fm <= 0) hi = mid;
        else ((lo = mid), (flo = fm));
      }
      if (Math.abs(f(lo)) < 1e-4) add(lo);
    }
    a = b;
    fa = fb;
  }
  if (fa === 0) add(a);
  return out;
}
