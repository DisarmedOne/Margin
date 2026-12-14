// Margin's AI server. It holds the Anthropic key and does exactly three jobs: plan a paper, write a
// level, grade an explanation. It is open to everyone (no account needed), so it is never a free
// pass-through to Claude: the prompts live here, every field is checked, calls are capped per day,
// and each account gets lessons for a set number of new papers a month, each of limited length.
const ai = require('../src/main/ai');
const { countPages } = require('./pages');

const MAX_BODY = 12 * 1024 * 1024;
// Above 100,000 input tokens Haiku 5.5 costs five times more. This leaves room for the prompt.
const MAX_DOC_TOKENS = 95_000;
const IMAGES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
const MAX_PARTS = 10;

// Steelfable's sign-in server. The publishable key is public; Supabase checks the user's own token.
const SUPABASE = 'https://xtptqrzjiqstyxuoglbq.supabase.co';
const SUPABASE_KEY = 'sb_publishable_31IoDX-Xw8Y1EJvAHLccPg_xNmH83Aj';

const bad = () => new ai.MarginError('BAD_REQUEST', '{name} could not process this document.', { name: 'Margin' });
const tooBig = () => new ai.MarginError('TOO_BIG', 'This document is too long for one pass. Try a shorter file or split it.');

const str = (v, max) => {
  if (typeof v !== 'string' || v.length > max) throw bad();
  return v;
};
const list = (v, max, each) => {
  if (!Array.isArray(v) || v.length > max) throw bad();
  return v.map(each);
};

// Everything is rebuilt field by field, so nothing unexpected reaches Claude.
function part(p) {
  if (!['text', 'pdf', 'image'].includes(p?.kind)) throw bad();
  const out = { kind: p.kind, data: str(p.data, MAX_BODY) };
  if (!out.data) throw bad();
  if (p.kind === 'image') {
    if (!IMAGES.includes(p.mime)) throw bad();
    out.mime = p.mime;
  }
  if (p.name) out.name = str(p.name, 300);
  return out;
}

function cleanDoc(d) {
  let doc;
  if (d?.kind === 'set') {
    doc = { kind: 'set', parts: list(d.parts, MAX_PARTS, part) };
    if (!doc.parts.length) throw bad();
  } else doc = part(d);
  if (['exam', 'understand', 'refresh'].includes(d.goal)) doc.goal = d.goal;
  if (d.note) doc.note = str(d.note, 300);
  return doc;
}

const cleanChapter = (c) => ({ title: str(c?.title, 300), summary: str(c.summary, 1500), concepts: list(c.concepts ?? [], 12, (x) => str(x, 200)) });

// Returns the job to run. It throws before anything is counted or paid for.
function plan(path, body) {
  if (path === '/v1/outline') {
    const doc = cleanDoc(body.doc);
    return { doc, run: () => ai.outline(doc) };
  }
  if (path === '/v1/level') {
    const doc = cleanDoc(body.doc);
    const outline = { chapters: list(body.outline?.chapters, 8, cleanChapter) };
    const index = body.index;
    if (!Number.isInteger(index) || !outline.chapters[index]) throw bad();
    return { doc, run: () => ai.level(doc, outline, index) };
  }
  if (path === '/v1/grade') {
    const job = {
      chapter: { title: str(body.chapter?.title, 300), summary: str(body.chapter.summary, 1500) },
      keyPoints: list(body.keyPoints, 10, (x) => str(x, 500)),
      prompt: str(body.prompt, 2000),
      answer: str(body.answer, 4000),
    };
    return { run: () => ai.grade(job) };
  }
  if (path === '/v1/mark') {
    const points = body.points;
    if (!Number.isInteger(points) || points < 1 || points > 5) throw bad();
    const job = { prompt: str(body.prompt, 2000), model: list(body.model, 6, (x) => str(x, 500)), points, answer: str(body.answer, 3000) };
    return { pro: true, run: () => ai.mark(job) };
  }
  return null;
}

// One day's counters. `storage` is the Durable Object's, which runs one request at a time,
// so two calls can never take the same last slot.
// Part of the day is kept for Pro accounts: a free account stops at caps.free calls in all, a Pro account at caps.day.
async function take(storage, who, caps, day, pro = false) {
  if ((await storage.get('day')) !== day) {
    await storage.deleteAll();
    await storage.put('day', day);
  }
  const total = (await storage.get('total')) ?? 0;
  const mine = (await storage.get(who)) ?? 0;
  if (total >= (pro ? caps.day : (caps.free ?? caps.day)) || mine >= caps.visitor) return false;
  await storage.put('total', total + 1);
  await storage.put(who, mine + 1);
  return true;
}

// One account's new papers this month. A document counts once; its later levels take no new place,
// also in a later month. Every call that carries a document is also counted, per paper and for the
// whole account, because each one costs money. A failed call stays counted for the same reason.
// `storage` belongs to this account's own Durable Object, one request at a time.
// `max` is { papers, pages, calls, perPaper, lifetime }: new papers a month, pages in one paper, document
// calls a month for the account and for one paper, and (free plan only, else null) papers in all.
// The app enforces the free limit too, but an old copy of the app must not be a way around it.
async function charge(storage, doc, pages, max, month) {
  const known = await storage.get(`doc:${doc}`);
  let used = 0;
  if (!known) {
    if (pages > max.pages) return { ok: false, why: 'long' };
    used = (await storage.get('month')) === month ? ((await storage.get('papers')) ?? 0) : 0;
    if (max.lifetime != null && ((await storage.get('lifetime')) ?? 0) >= max.lifetime) return { ok: false, why: 'free' };
    if (used >= max.papers) return { ok: false, why: 'month' };
  }
  const thisMonth = (v) => (v?.month === month ? v.n : 0);
  const all = thisMonth(await storage.get('calls'));
  const own = thisMonth(await storage.get(`calls:${doc}`));
  if (own >= max.perPaper) return { ok: false, why: 'repeat' };
  if (all >= max.calls) return { ok: false, why: 'calls' };
  await storage.put({ calls: { month, n: all + 1 }, [`calls:${doc}`]: { month, n: own + 1 }, ...(!known && { month, papers: used + 1, lifetime: ((await storage.get('lifetime')) ?? 0) + 1, [`doc:${doc}`]: true }) });
  return { ok: true, charged: !known };
}

// The lesson could not be written, so the paper does not count.
// shortcut: a second call for the same new document, made while the first was still failing, stays free.
async function refund(storage, doc, month) {
  if (!(await storage.delete(`doc:${doc}`))) return;
  await storage.put('lifetime', Math.max(0, ((await storage.get('lifetime')) ?? 0) - 1));
  if ((await storage.get('month')) === month) await storage.put('papers', Math.max(0, ((await storage.get('papers')) ?? 0) - 1));
}

const sha256 = async (text) => {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
};

// The same files make the same code, whatever their names, order or study goal.
async function documentKey(doc) {
  const parts = doc.kind === 'set' ? doc.parts : [doc];
  const prints = await Promise.all(parts.map((p) => sha256(`${p.kind}\n${p.data}`)));
  return sha256(prints.sort().join('\n'));
}

// Papers are counted per email address, written the same way as paper_email_key() in
// supabase/papers.sql, so deleting the account and signing up again starts nothing over.
function accountKey({ id, email }) {
  const [name, domain] = String(email ?? '').trim().toLowerCase().split('@');
  if (!domain) return sha256(`id:${id}`);
  let local = name.split('+')[0];
  const google = domain === 'gmail.com' || domain === 'googlemail.com';
  if (google) local = local.replaceAll('.', '');
  return sha256(`email:${local}@${google ? 'gmail.com' : domain}`);
}

// The signed-in account (id and email), or null when the sign-in is missing or has ended.
async function signedInUser(request) {
  const auth = request.headers.get('authorization') ?? '';
  if (!auth.startsWith('Bearer ') || auth.length < 20) return null;
  const res = await fetch(`${SUPABASE}/auth/v1/user`, {
    headers: { apikey: SUPABASE_KEY, authorization: auth },
    signal: AbortSignal.timeout(10e3),
  });
  if (res.status === 401 || res.status === 403) return null;
  if (!res.ok) throw new Error(`sign-in check failed: HTTP ${res.status}`);
  const user = await res.json();
  if (typeof user?.id !== 'string') return null;
  const rpc = (name) => fetch(`${SUPABASE}/rest/v1/rpc/${name}`, { method: 'POST', headers: { apikey: SUPABASE_KEY, authorization: auth, 'content-type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(5e3) })
    .then((r) => (r.ok ? r.json() : null), () => null);
  // Pro (a Margin plan) gets the part of the day kept for it. If the check fails, the account is treated as free.
  // paper_status gives the free papers including those earned by invites; if it fails, the plain number applies.
  const [plans, status] = await Promise.all([rpc('my_plans'), rpc('paper_status')]);
  return { id: user.id, email: user.email, pro: Array.isArray(plans) && plans.some((p) => p.product === 'margin'), papers: Number.isInteger(status?.max) ? status.max : null };
}

// One day's count per account, scrambled so the stored key is not the account id.
const visitor = (userId, day) => sha256(`${day}|${userId}`);

// The wording and values for each reason charge() gives.
const REFUSALS = {
  long: (pages, max) => ['Pages in this paper: {pages}. One paper can have up to {max} pages, so try a shorter file or split it.', { pages, max: max.pages }],
  free: (pages, max) => ['The free plan includes {max} papers. Margin Pro has no such limit.', { max: max.lifetime }],
  month: (pages, max) => ['You have reached this month’s limit of {max} new papers. It starts again on the 1st.', { max: max.papers }],
  repeat: () => ['This paper has reached its limit for this month. It starts again on the 1st.', {}],
  calls: () => ['You have reached this month’s limit for writing lessons. It starts again on the 1st.', {}],
};
const refused = (why, pages, max) => new ai.MarginError('PAGES', ...REFUSALS[why](pages, max));

// Read in pieces, so a body without a length header cannot fill the memory.
async function readBody(request) {
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY) throw tooBig();
  const chunks = [];
  let size = 0;
  for await (const chunk of request.body ?? []) {
    size += chunk.length;
    if (size > MAX_BODY) throw tooBig();
    chunks.push(chunk);
  }
  try {
    return JSON.parse(await new Blob(chunks).text());
  } catch {
    throw bad();
  }
}

// What the learner is told. Problems with our key, credit or setup stay on the server.
const UNAVAILABLE = 'Margin’s AI is not available right now. Try again later.';
function publicError(e) {
  const f = ai.friendly(e);
  if (['REFUSAL', 'INCOMPLETE', 'TOO_BIG', 'BAD_REQUEST', 'LIMIT', 'PAGES', 'SIGNIN'].includes(f.code)) return { code: f.code, tkey: f.tkey, vars: f.vars };
  if (f.code === 'RATE') return { code: 'RATE', tkey: 'Margin’s AI is busy. Wait a minute, then try again.' };
  return { code: 'SERVER', tkey: UNAVAILABLE };
}
const STATUS = { SIGNIN: 401, LIMIT: 429, PAGES: 429, RATE: 429, TOO_BIG: 413, BAD_REQUEST: 400, REFUSAL: 422, INCOMPLETE: 502 };

// Only Margin's own web app may call this from a browser. The desktop app sends no Origin at all.
const WEB_ORIGIN = 'https://steelfable.com';
const cors = (request) =>
  request.headers.get('origin') === WEB_ORIGIN
    ? { 'access-control-allow-origin': WEB_ORIGIN, 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'POST', 'access-control-max-age': '86400', vary: 'origin' }
    : {};

const reply = (status, body, extra = {}) => Response.json(body, { status, headers: { 'cache-control': 'no-store', ...extra } });

// `limit(who)` resolves to true when today still has room for this account. `signedIn(request)`
// gives the account, or null when the sign-in is missing or has ended. `quota(key)` gives that
// account's papers: quota(key, pro, papers) gives { max: { papers, pages, lifetime }, charge(doc, pages), refund(doc) },
// where papers is the account's free papers including invites (null: the plan's own number).
async function handle(request, env, limit, quota, signedIn = signedInUser) {
  const { pathname } = new URL(request.url);
  const origin = cors(request);
  if (request.method === 'OPTIONS' && origin['access-control-allow-origin']) return new Response(null, { status: 204, headers: origin });
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { allow: 'POST' } });
  // Other web pages may not use this: browsers always send Origin, and the desktop app never does.
  if (request.headers.get('origin') && !origin['access-control-allow-origin']) return new Response(null, { status: 403 });
  try {
    if (!env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY is not set');
    const user = await signedIn(request);
    if (!user) throw new ai.MarginError('SIGNIN', 'Sign in to Margin to write lessons. Your papers stay on this computer.');
    const body = await readBody(request);
    const job = plan(pathname, body ?? {});
    if (!job) return new Response(null, { status: 404 });
    if (job.pro && user.pro !== true) throw new ai.MarginError('PRO', 'Marking by AI is part of Margin Pro.');
    if (!(await limit(await visitor(user.id, new Date().toISOString().slice(0, 10)), user.pro === true))) {
      throw new ai.MarginError('LIMIT', 'Margin’s AI has reached its limit for today. Try again tomorrow.');
    }
    ai.configure('anthropic', env.ANTHROPIC_API_KEY);
    let paid; // set when this call added a paper to the month
    if (job.doc) {
      const tokens = await ai.countTokens(job.doc);
      if (tokens > MAX_DOC_TOKENS) throw tooBig();
      // Every call that carries a document must have paid for it, so /v1/level is no way around.
      const account = quota(await accountKey(user), user.pro === true, user.papers);
      const key = await documentKey(job.doc);
      const pages = countPages(job.doc, tokens);
      const taken = await account.charge(key, pages);
      if (!taken.ok) throw refused(taken.why, pages, account.max);
      if (taken.charged) paid = () => account.refund(key);
    }
    // Set and used with no pause in between: ai.js reads both before its first await,
    // so one learner's choices cannot leak into another's request.
    ai.setLanguage(ai.LANGUAGES[body.language] ? body.language : 'en');
    ai.setLevelLength(body.length);
    try {
      return reply(200, { result: await job.run() }, origin);
    } catch (e) {
      await paid?.();
      throw e;
    }
  } catch (e) {
    const error = publicError(e);
    // The log keeps the reason, never the paper or the answer.
    if (error.code === 'SERVER') console.error(pathname, e?.status ?? '', e?.message);
    return reply(STATUS[error.code] ?? 503, { error }, origin);
  }
}

module.exports = { handle, take, charge, refund, accountKey, documentKey, MAX_BODY, MAX_DOC_TOKENS };
