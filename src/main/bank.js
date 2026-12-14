// The practice bank: ready-made questions that cost no AI calls. Pure functions, no Electron.
// A set is { id, title, questions: [...] }. Learner progress is { [setId]: { [questionId]: { box, seen, right, last } } }.
const DAY = 864e5;
// How long a question rests after a right answer, by box. Box 0 means it was last answered wrong.
const REST = [0, 1, 3, 7, 21, 60].map((d) => d * DAY);
const TOP = REST.length - 1;

// A drawing that goes with a question or lesson: { svg, alt }, or null. The SVG is put in the page as markup,
// so only plain drawing elements and attributes pass: no scripts, styles, links, events or outside resources.
const SVG_TAGS = new Set(['svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'tspan', 'title', 'defs', 'marker']);
const SVG_ATTRS = /^(viewBox|xmlns|width|height|x|y|x1|y1|x2|y2|cx|cy|r|rx|ry|d|points|fill|stroke|stroke-width|stroke-dasharray|stroke-linecap|stroke-linejoin|opacity|fill-opacity|transform|font-size|font-weight|font-style|text-anchor|dominant-baseline|dx|dy|marker-end|marker-start|markerWidth|markerHeight|refX|refY|orient|class|role|aria-label|aria-hidden)$/;
function image(v) {
  if (v == null) return undefined;
  const svg = typeof v?.svg === 'string' ? v.svg.trim() : '';
  const alt = typeof v?.alt === 'string' && v.alt.trim() && v.alt.length <= 400 ? v.alt.trim() : null;
  if (!alt || !svg.startsWith('<svg') || svg.length > 30000 || /[&]|<!|<\?/.test(svg)) return null;
  for (const [, tag, attrs] of svg.matchAll(/<\/?([a-zA-Z]+)([^>]*)>/g)) {
    if (!SVG_TAGS.has(tag)) return null;
    for (const [, k, val] of attrs.matchAll(/([a-zA-Z][a-zA-Z0-9:-]*)\s*=\s*"([^"]*)"/g)) if (!SVG_ATTRS.test(k) || /url\(|javascript:/i.test(val) || (k === 'fill' || k === 'stroke' ? !/^(none|currentColor|var\(--[a-z0-9-]+\)|#[0-9a-fA-F]{3,8})$/.test(val) : false)) return null;
    if (attrs.replace(/([a-zA-Z][a-zA-Z0-9:-]*)\s*=\s*"[^"]*"/g, '').replace(/\//g, '').trim()) return null; // unquoted or odd attributes
  }
  return { svg, alt };
}

// A question the app can show, or null. Anything unexpected in downloaded data is dropped.
function clean(q) {
  const str = (v, max) => (typeof v === 'string' && v.trim() && v.length <= max ? v.trim() : null);
  const id = typeof q?.id === 'string' && /^[a-z0-9-]{3,60}$/.test(q.id) ? q.id : null;
  const prompt = str(q?.prompt, 1200);
  const explanation = str(q?.explanation, 1200);
  const topic = str(q?.topic, 60);
  const options = Array.isArray(q?.options) && q.options.length >= 2 && q.options.length <= 5 ? q.options.map((o) => str(o, 400)) : null;
  const answer = Number.isInteger(q?.answer) ? q.answer : -1;
  const difficulty = Number.isInteger(q?.difficulty) && q.difficulty >= 1 && q.difficulty <= 5 ? q.difficulty : null;
  if (!id || !prompt || !explanation || !topic || !options || options.includes(null) || answer < 0 || answer >= options.length || !difficulty) return null;
  const passage = q.passage == null ? undefined : str(q.passage, 6000);
  if (q.passage != null && !passage) return null;
  const source = q.source == null ? undefined : str(q.source, 200);
  const img = image(q.image);
  if (img === null) return null;
  return { id, topic, difficulty, prompt, options, answer, explanation, ...(passage && { passage }), ...(source && { source }), ...(img && { image: img }) };
}

// The questions of a downloaded set that pass clean(), without repeated ids.
function cleanSet(set) {
  const seen = new Set();
  return (Array.isArray(set?.questions) ? set.questions : []).map(clean).filter((q) => q && !seen.has(q.id) && seen.add(q.id));
}

// The course pages of a set: { id, topic, title, body: [blocks], image? }. Anything unexpected is dropped.
// A block is a paragraph (string), { h } a heading, { note } a highlighted point, { image: { svg, alt } },
// or { table: { caption?, head: [cells], rows: [[cells]] } }.
function cleanLessons(set) {
  const str = (v, max) => (typeof v === 'string' && v.trim() && v.length <= max ? v.trim() : null);
  const cells = (row, n) => (Array.isArray(row) && row.length && row.length <= 8 && (n == null || row.length === n) ? row.map((c) => (typeof c === 'number' ? String(c) : str(c, 200) ?? (c === '' ? '' : null))) : null);
  const block = (b) => {
    if (typeof b === 'string') return str(b, 1500);
    if (b?.h != null) return str(b.h, 120) && { h: b.h.trim() };
    if (b?.note != null) return str(b.note, 800) && { note: b.note.trim() };
    if (b?.image != null) return image(b.image) && { image: image(b.image) };
    const tb = b?.table;
    if (!tb) return null;
    const head = cells(tb.head);
    const rows = Array.isArray(tb.rows) && tb.rows.length && tb.rows.length <= 25 && head ? tb.rows.map((r) => cells(r, head.length)) : null;
    const caption = tb.caption == null ? undefined : str(tb.caption, 200);
    if (!head || head.includes(null) || !rows || rows.some((r) => !r || r.includes(null)) || caption === null) return null;
    return { table: { ...(caption && { caption }), head, rows } };
  };
  const seen = new Set();
  return (Array.isArray(set?.lessons) ? set.lessons : [])
    .map((l) => {
      const id = typeof l?.id === 'string' && /^[a-z0-9-]{3,60}$/.test(l.id) ? l.id : null;
      const body = Array.isArray(l?.body) && l.body.length && l.body.length <= 40 ? l.body.map(block) : null;
      const img = image(l?.image);
      if (!id || !str(l.topic, 60) || !str(l.title, 120) || !body || body.includes(null) || img === null || seen.has(id)) return null;
      seen.add(id);
      return { id, topic: l.topic.trim(), title: l.title.trim(), body, ...(img && { image: img }) };
    })
    .filter(Boolean);
}

// A full practice exam: themed tasks, each with its information sources (the same blocks as a lesson) and
// questions. A question has options (marked by the app) or a model answer (marked by the learner).
// All or nothing: a paper with a broken question would give a wrong score.
function cleanPaper(p) {
  const str = (v, max) => typeof v === 'string' && !!v.trim() && v.length <= max;
  const list = (v, min) => Array.isArray(v) && v.length >= min && v.length <= 6 && v.every((s) => str(s, 500));
  const title = name(p?.title);
  if (!title || !/^[a-z0-9-]{3,60}$/.test(p.id) || !(p.minutes > 0) || !Array.isArray(p.contexts) || !p.contexts.length || p.contexts.length > 15) return null;
  const tasks = cleanLessons({ lessons: p.contexts.map((c) => ({ id: c?.id, topic: c?.title, title: c?.title, body: c?.body })) });
  const ids = new Set();
  const ok = (q) =>
    str(q?.id, 60) && !ids.has(q.id) && !!ids.add(q.id) && str(q.prompt, 1200) && (q.text == null || str(q.text, 1500)) && Number.isInteger(q.points) && q.points >= 1 && q.points <= 5 &&
    (q.options ? list(q.options, 2) && Number.isInteger(q.answer) && q.answer >= 0 && q.answer < q.options.length : list(q.model, 1));
  if (tasks.length !== p.contexts.length || !p.contexts.every((c) => Array.isArray(c.questions) && c.questions.length && c.questions.every(ok))) return null;
  // A real exam: its source line, links to the official PDFs, and the score-to-mark table.
  const links = (p.official?.links ?? []).filter((x) => name(x?.label) && /^https:\/\/www\.examenblad\.nl\/[\w\/.-]+$/.test(x.url)).map((x) => ({ label: name(x.label), url: x.url }));
  const official = p.official && str(p.official.source, 400) ? { source: p.official.source.trim(), links } : undefined;
  const marks = Array.isArray(p.marks) && p.marks.every((m) => typeof m === 'number' && m >= 1 && m <= 10) ? p.marks : undefined;
  return { id: p.id, title, minutes: p.minutes, ...(official && { official }), ...(marks && { marks }), contexts: p.contexts.map((c, i) => ({ id: tasks[i].id, title: tasks[i].title, body: tasks[i].body, questions: c.questions })) };
}

// A name that may be shown in several languages: { en: '...', nl: '...' }. English is required.
function name(v, max = 120) {
  if (typeof v === 'string') v = { en: v };
  if (!v || typeof v !== 'object') return null;
  const out = {};
  for (const [k, s] of Object.entries(v)) if (/^[a-z]{2}$/.test(k) && typeof s === 'string' && s.trim() && s.length <= max * 3) out[k] = s.trim().slice(0, max);
  return out.en ? out : null;
}

// The list of exams the app downloads, reduced to what it can show. Anything unexpected is dropped.
function cleanIndex(index) {
  const key = (s) => typeof s === 'string' && /^[a-z0-9-]{1,40}$/.test(s);
  const dict = (obj) => Object.fromEntries(Object.entries(obj && typeof obj === 'object' ? obj : {}).filter(([k, v]) => key(k) && name(v)).map(([k, v]) => [k, name(v)]));
  const exams = (Array.isArray(index?.exams) ? index.exams : [])
    .map((e) => {
      const sets = (Array.isArray(e?.sets) ? e.sets : [])
        .filter((s) => key(s?.id) && /^[a-z0-9-]{1,60}\.json$/.test(s.file) && name(s.title))
        .map((s) => ({ id: s.id, file: s.file, title: name(s.title), description: name(s.description, 300) ?? {}, count: Number(s.count) || 0 }));
      if (!key(e?.id) || !name(e.title) || !sets.length) return null;
      const filters = Object.fromEntries(Object.entries(e.filters && typeof e.filters === 'object' ? e.filters : {}).filter(([g, v]) => key(g) && Array.isArray(v)).map(([g, v]) => [g, v.filter(key)]));
      const papers = (Array.isArray(e.papers) ? e.papers : [])
        .filter((p) => key(p?.id) && /^[a-z0-9-]{1,60}\.json$/.test(p.file) && name(p.title))
        .map((p) => ({ id: p.id, file: p.file, title: name(p.title), minutes: Number(p.minutes) || 0, pro: p.pro === true, official: p.official === true, points: Number(p.points) || 0, questions: Number(p.questions) || 0 }));
      return { id: e.id, title: name(e.title), description: name(e.description, 300) ?? {}, filters, count: sets.reduce((n, s) => n + s.count, 0), sets, ...(papers.length && { papers }) };
    })
    .filter(Boolean);
  return { groups: dict(index?.groups), values: dict(index?.values), exams };
}

// Records an answer: right moves the question up a box, wrong sends it back to box 0.
function record(entry, correct, now = Date.now()) {
  const e = entry ?? { box: 0, seen: 0, right: 0, last: 0 };
  return { box: correct ? Math.min(TOP, e.box + 1) : 0, seen: e.seen + 1, right: e.right + (correct ? 1 : 0), last: now };
}

// How well a topic is known, 0 to 1, from the boxes of the questions tried in it.
function mastery(questions, progress, topic) {
  const tried = questions.filter((q) => q.topic === topic && progress[q.id]);
  if (!tried.length) return 0;
  return tried.reduce((sum, q) => sum + progress[q.id].box / TOP, 0) / tried.length;
}

// Picks up to n questions to ask next. New and overdue questions come first, weak topics more often,
// and the level follows how well the topic is known. `rand` is injectable for tests.
function pick(questions, progress, { n = 10, topic = null, exclude = [], now = Date.now(), rand = Math.random } = {}) {
  const skip = new Set(exclude);
  const pool = questions.filter((q) => (!topic || q.topic === topic) && !skip.has(q.id));
  const known = Object.fromEntries([...new Set(questions.map((q) => q.topic))].map((t) => [t, mastery(questions, progress, t)]));
  const weighted = pool
    .map((q) => {
      const p = progress[q.id];
      if (p && now - p.last < REST[p.box]) return null; // still resting
      const state = !p ? 1 : p.box === 0 ? 1.6 : 1.1;
      // A topic known well should get harder questions: aim at difficulty 1 + 4 * mastery, plus a little.
      const target = 1 + 4 * known[q.topic] + 0.5;
      const fit = 1 / (1 + Math.abs(q.difficulty - target));
      return { q, w: state * (1.2 - known[q.topic]) * fit };
    })
    .filter(Boolean);
  const out = [];
  while (out.length < n && weighted.length) {
    let r = rand() * weighted.reduce((s, x) => s + x.w, 0);
    let i = weighted.findIndex((x) => (r -= x.w) < 0);
    if (i < 0) i = weighted.length - 1;
    out.push(weighted.splice(i, 1)[0].q);
  }
  return out;
}

// What the learner has done in a set: tried, mastered (box 4 or more) and left.
function summary(questions, progress) {
  const tried = questions.filter((q) => progress[q.id]).length;
  const mastered = questions.filter((q) => progress[q.id]?.box >= 4).length;
  return { total: questions.length, tried, mastered };
}

module.exports = { clean, cleanSet, cleanLessons, cleanPaper, image, cleanIndex, name, record, mastery, pick, summary, REST };
