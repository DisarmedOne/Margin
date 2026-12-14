import { h } from './ui.js';
import { t, getLang } from './i18n.js';
import { compile, solve, fraction, zeros } from './calc-core.js';

// A pop-up calculator in the bottom right: scientific keys, memory, and a graph with its zeros.
// What is typed stays while the learner moves from question to question.
const state = { open: false, tab: 'calc', text: '', result: '', ans: 0, memory: 0, deg: true, history: [], formula: 'x² - 4', range: 10 };

const show = (v) => (getLang() === 'nl' ? String(v).replace('.', ',') : String(v));

// What a key types, when that differs from its label.
const KEYS = [
  ['sin', 'sin('], ['cos', 'cos('], ['tan', 'tan('], ['(', '('], [')', ')'], [';', ';'],
  ['sin⁻¹', 'asin('], ['cos⁻¹', 'acos('], ['tan⁻¹', 'atan('], ['x²', '²'], ['xʸ', '^'], ['√', '√('],
  ['ln', 'ln('], ['log', 'log('], ['eˣ', 'exp('], ['ⁿ√', 'root('], ['x!', '!'], ['1/x', '^(-1)'],
  ['nCr', 'nCr('], ['nPr', 'nPr('], ['π', 'π'], ['e', 'e'], ['%', '%'], ['EE', 'E'],
  ['7', '7'], ['8', '8'], ['9', '9'], ['÷', '÷'], ['⌫', null], ['C', null],
  ['4', '4'], ['5', '5'], ['6', '6'], ['×', '×'], ['mean', 'mean('], ['median', 'median('],
  ['1', '1'], ['2', '2'], ['3', '3'], ['−', '−'], ['sd', 'sd('], ['sum', 'sum('],
  ['0', '0'], [',', ','], ['Ans', 'Ans'], ['+', '+'], ['=', null],
];

export function calculator() {
  const panel = h('div.calc-panel', { role: 'dialog', 'aria-label': t('Calculator') });
  const toggle = h('button.btn.calc-toggle', { type: 'button' });
  const root = h('div.calc', {}, panel, toggle);
  const paint = () => {
    panel.hidden = !state.open;
    toggle.textContent = state.open ? t('Close') : t('Calculator');
    toggle.setAttribute('aria-expanded', String(state.open));
    if (state.open) panel.replaceChildren(tabs(), state.tab === 'calc' ? keypad() : graph());
  };
  toggle.onclick = () => ((state.open = !state.open), paint());
  root.addEventListener('keydown', (e) => {
    e.stopPropagation(); // typing 1 to 4 here must not answer the question behind
    if (e.key === 'Escape') ((state.open = false), paint(), toggle.focus());
  });

  const tabs = () =>
    h('div.calc-tabs', {}, [['calc', t('Calculate')], ['graph', t('Graph')]].map(([id, label]) =>
      h('button', { type: 'button', 'aria-pressed': String(state.tab === id), onclick: () => ((state.tab = id), paint()) }, label)));

  function keypad() {
    const input = h('input.calc-input', { type: 'text', inputmode: 'none', spellcheck: 'false', autocomplete: 'off', 'aria-label': t('Sum') });
    input.value = state.text;
    const out = h('output.calc-result', {}, state.result);
    const note = h('div.calc-history');
    const listHistory = () =>
      note.replaceChildren(...state.history.map((r) => h('button', { type: 'button', onclick: () => type(show(r.value)) }, `${r.text} = ${show(r.value)}`)));
    const run = () => {
      if (!input.value.trim()) return;
      try {
        const v = solve(input.value, { ans: state.ans, deg: state.deg });
        state.ans = v;
        const f = fraction(v);
        state.result = f ? `${show(v)}  =  ${f}` : show(v);
        state.history = [{ text: input.value, value: v }, ...state.history].slice(0, 4);
        listHistory();
      } catch (e) {
        state.result = e.message === 'domain' ? t('Not possible') : t('Check the sum');
      }
      out.textContent = state.result;
    };
    const type = (s) => {
      const [a, b] = [input.selectionStart ?? input.value.length, input.selectionEnd ?? input.value.length];
      input.setRangeText(s, a, b, 'end');
      state.text = input.value;
      input.focus();
    };
    input.oninput = () => (state.text = input.value);
    input.onkeydown = (e) => e.key === 'Enter' && (e.preventDefault(), run());

    const key = ([label, types]) =>
      h(`button${/^[\d,]$/.test(label) ? '.num' : ''}${label === '=' ? '.go' : ''}`, {
        type: 'button',
        onclick: () => {
          if (label === '=') return run();
          if (label === 'C') {
            state.text = state.result = input.value = out.textContent = '';
            return input.focus();
          }
          if (label === '⌫') {
            const b = input.selectionEnd ?? input.value.length;
            const a = input.selectionStart === b ? Math.max(0, b - 1) : input.selectionStart;
            input.setRangeText('', a, b, 'end');
            state.text = input.value;
            return input.focus();
          }
          type(types);
        },
      }, label);

    const mode = h('button', { type: 'button', title: t('Angle unit') }, state.deg ? 'DEG' : 'RAD');
    mode.onclick = () => ((state.deg = !state.deg), (mode.textContent = state.deg ? 'DEG' : 'RAD'));
    const memory = (label, act) => h('button', { type: 'button', onclick: act }, label);
    listHistory();
    return h(
      'div.calc-body',
      {},
      note,
      input,
      out,
      h('div.calc-memory', {}, mode,
        memory('M+', () => (run(), (state.memory += state.ans))),
        memory('M−', () => (run(), (state.memory -= state.ans))),
        memory('MR', () => type(show(state.memory))),
        memory('MC', () => (state.memory = 0))),
      h('div.calc-keys', {}, KEYS.map(key)),
    );
  }

  function graph() {
    const input = h('input.calc-input', { type: 'text', spellcheck: 'false', 'aria-label': 'y =' });
    input.value = state.formula;
    const canvas = h('canvas.calc-graph', { width: '600', height: '440', role: 'img', 'aria-label': t('Graph') });
    const note = h('p.calc-zeros');
    const draw = () => {
      const g = canvas.getContext('2d');
      const { width: w, height: ht } = canvas;
      const r = state.range;
      g.clearRect(0, 0, w, ht);
      let f;
      try {
        const run = compile(state.formula);
        f = (x) => {
          try {
            return run({ x, deg: state.deg, ans: state.ans });
          } catch {
            return NaN;
          }
        };
        if (!Array.from({ length: 41 }, (_, k) => f(-r + (r * k) / 20)).some(Number.isFinite)) throw new Error('empty');
      } catch {
        note.textContent = t('Check the sum');
        return;
      }
      // The height follows the values, ignoring the runaway ends of something like 1/x.
      const ys = Array.from({ length: 201 }, (_, k) => f(-r + (r * k) / 100)).filter(Number.isFinite).map(Math.abs).sort((a, b) => a - b);
      const top = Math.max(1, Math.min(ys.at(-1), ys[Math.floor(ys.length * 0.9)] * 1.2)) || 1;
      const px = (x) => ((x + r) / (2 * r)) * w;
      const py = (y) => ht / 2 - (y / top) * (ht / 2 - 16);
      const ink = getComputedStyle(canvas).color;
      g.strokeStyle = g.fillStyle = ink;
      g.font = '18px monospace';
      g.globalAlpha = 0.35;
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(0, py(0));
      g.lineTo(w, py(0));
      g.moveTo(px(0), 0);
      g.lineTo(px(0), ht);
      g.stroke();
      g.globalAlpha = 0.8;
      g.fillText(show(-r), 4, py(0) - 6);
      g.fillText(show(r), w - 40, py(0) - 6);
      g.fillText(show(Number(top.toPrecision(3))), px(0) + 6, 18);
      g.globalAlpha = 1;
      g.lineWidth = 3;
      g.beginPath();
      let drawing = false;
      let last = 0;
      for (let k = 0; k <= w; k++) {
        const y = f(-r + (2 * r * k) / w);
        const at = py(y);
        const jump = drawing && Math.abs(at - last) > ht;
        if (!Number.isFinite(y) || jump) drawing = false;
        else {
          if (drawing) g.lineTo(k, at);
          else g.moveTo(k, at);
          drawing = true;
          last = at;
        }
      }
      g.stroke();
      const found = zeros(f, -r, r);
      note.textContent = found.length ? `y = 0: x = ${found.slice(0, 8).map(show).join('  ;  ')}` : t('No zeros in this range');
    };
    input.oninput = () => ((state.formula = input.value), draw());
    const zoom = (factor) => () => ((state.range = Math.min(1000, Math.max(1, state.range * factor))), draw());
    requestAnimationFrame(draw);
    return h(
      'div.calc-body',
      {},
      h('label.calc-formula', {}, h('span', {}, 'y ='), input),
      canvas,
      note,
      h('div.calc-memory', {}, h('button', { type: 'button', onclick: zoom(0.5) }, t('Zoom in')), h('button', { type: 'button', onclick: zoom(2) }, t('Zoom out'))),
    );
  }

  paint();
  return root;
}
