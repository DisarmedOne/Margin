const test = require('node:test');
const assert = require('node:assert');
const zlib = require('node:zlib');
const { handle, take, charge, refund, accountKey, documentKey, MAX_BODY, MAX_DOC_TOKENS } = require('./handler');
const { countPages, pdfPages, textPages } = require('./pages');

const env = { ANTHROPIC_API_KEY: 'sk-ant-test-' + 'x'.repeat(30) };
const post = (path, body, headers = {}) => new Request(`https://ai.test${path}`, { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) });
const doc = { kind: 'text', data: 'A short paper.' };
const as = async () => ({ id: 'user-1', email: 'a@example.com' }); // a signed-in account

// A Durable Object's storage, in memory.
function memory() {
  const map = new Map();
  return {
    get: async (k) => map.get(k),
    put: async (k, v) => void (typeof k === 'object' ? Object.entries(k).forEach(([a, b]) => map.set(a, b)) : map.set(k, v)),
    delete: async (k) => map.delete(k),
    deleteAll: async () => map.clear(),
  };
}
function paperQuota(storage = memory(), month = '2026-11', max = { papers: 40, pages: 50 }) {
  return () => ({ max, charge: (d, n) => charge(storage, d, n, max, month), refund: (d) => refund(storage, d, month) });
}
const free = paperQuota();
const gradeJob = { chapter: { title: 't', summary: 's' }, keyPoints: ['a'], prompt: 'p', answer: 'x' };

// Stands in for Anthropic; nothing leaves the computer.
async function withClaude(replies, fn) {
  const real = globalThis.fetch;
  const sent = [];
  globalThis.fetch = async (url, init) => {
    sent.push({ url: String(url), body: JSON.parse(init.body) });
    return replies(String(url));
  };
  try {
    await fn(sent);
  } finally {
    globalThis.fetch = real;
  }
}
const message = (value) =>
  Response.json({ id: 'm', type: 'message', role: 'assistant', model: 'claude-haiku-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(value) }], usage: { input_tokens: 1, output_tokens: 1 } });

test('a grade is written by Haiku 5.5 in the learner’s language', async () => {
  await withClaude(
    () => message({ score: 2, covered: [], missed: [], feedback: 'ok' }),
    async (sent) => {
      const res = await handle(post('/v1/grade', { ...gradeJob, language: 'nl' }), env, async () => true, free, as);
      assert.equal(res.status, 200);
      assert.equal((await res.json()).result.score, 2);
      assert.equal(sent.length, 1);
      assert.equal(sent[0].body.model, 'claude-haiku-5-5');
      assert.equal(sent[0].body.fallbacks, undefined);
      assert.ok(JSON.stringify(sent[0].body.messages).includes('in Dutch'));
    },
  );
});

test('bad requests, web pages and a used-up day never reach Anthropic', async () => {
  await withClaude(
    () => assert.fail('Anthropic was called'),
    async () => {
      let counted = 0;
      const open = async () => (counted++, true);
      const status = async (request, limit = open) => (await handle(request, env, limit, free, as)).status;
      assert.equal(await status(post('/v1/chat', {})), 404);
      assert.equal(await status(post('/v1/grade', 'not json')), 400);
      assert.equal(await status(post('/v1/grade', { ...gradeJob, answer: 'x'.repeat(4001) })), 400);
      assert.equal(await status(post('/v1/outline', { doc: { kind: 'url', data: 'x' } })), 400);
      assert.equal(await status(post('/v1/outline', { doc: { kind: 'image', mime: 'text/html', data: 'x' } })), 400);
      assert.equal(await status(post('/v1/level', { doc, outline: { chapters: [] }, index: 0 })), 400);
      assert.equal(await status(post('/v1/outline', 'x'.repeat(MAX_BODY + 1))), 413);
      assert.equal(await status(post('/v1/grade', gradeJob, { origin: 'https://evil.example' })), 403);
      assert.equal(await status(new Request('https://ai.test/v1/grade', { method: 'OPTIONS', headers: { origin: 'https://evil.example' } })), 405);
      const pre = await handle(new Request('https://ai.test/v1/grade', { method: 'OPTIONS', headers: { origin: 'https://steelfable.com' } }), env, open, free, as);
      assert.equal(pre.status, 204);
      assert.equal(pre.headers.get('access-control-allow-origin'), 'https://steelfable.com');
      const web = await handle(post('/v1/grade', 'not json', { origin: 'https://steelfable.com' }), env, open, free, as);
      assert.equal(web.status, 400);
      assert.equal(web.headers.get('access-control-allow-origin'), 'https://steelfable.com');
      assert.equal(counted, 0);
      const full = await handle(post('/v1/grade', gradeJob), env, async () => false, free, as);
      assert.equal(full.status, 429);
      assert.equal((await full.json()).error.code, 'LIMIT');
    },
  );
});

test('lessons are written only for a signed-in account', async () => {
  await withClaude(
    () => assert.fail('Anthropic was called'),
    async () => {
      let counted = 0;
      const open = async () => (counted++, true);
      const res = await handle(post('/v1/grade', gradeJob), env, open, free, async () => null);
      assert.equal(res.status, 401);
      assert.equal((await res.json()).error.code, 'SIGNIN');
      const bogus = await handle(post('/v1/grade', gradeJob, { authorization: 'Bearer abc' }), env, open, free);
      assert.equal(bogus.status, 401);
      assert.equal(counted, 0);
    },
  );
});

test('a paper over the token cap is turned away before it is paid for', async () => {
  await withClaude(
    () => Response.json({ input_tokens: MAX_DOC_TOKENS + 1 }),
    async (sent) => {
      const res = await handle(post('/v1/outline', { doc }), env, async () => true, free, as);
      assert.equal(res.status, 413);
      assert.equal(sent.length, 1);
      assert.ok(sent[0].url.includes('count_tokens'));
    },
  );
});

test('trouble with our key or credit is not explained to the learner', async () => {
  const log = console.error;
  console.error = () => {};
  await withClaude(
    () => Response.json({ type: 'error', error: { type: 'invalid_request_error', message: 'invalid x-api-key sk-ant-secret' } }, { status: 401 }),
    async () => {
      const res = await handle(post('/v1/grade', gradeJob), env, async () => true, free, as);
      const text = await res.text();
      assert.equal(res.status, 503);
      assert.ok(!/api.?key|sk-ant/i.test(text));
    },
  );
  console.error = log;
});

test('calls are capped per visitor and for everyone, and the count starts again each day', async () => {
  const map = new Map();
  const storage = { get: async (k) => map.get(k), put: async (k, v) => map.set(k, v), deleteAll: async () => map.clear() };
  const caps = { visitor: 2, day: 3 };
  assert.deepEqual([await take(storage, 'a', caps, 'mon'), await take(storage, 'a', caps, 'mon'), await take(storage, 'a', caps, 'mon')], [true, true, false]);
  assert.deepEqual([await take(storage, 'b', caps, 'mon'), await take(storage, 'c', caps, 'mon')], [true, false]);
  assert.equal(await take(storage, 'a', caps, 'tue'), true);
});

test('part of the day is kept for Pro accounts', async () => {
  const map = new Map();
  const storage = { get: async (k) => map.get(k), put: async (k, v) => map.set(k, v), deleteAll: async () => map.clear() };
  const caps = { visitor: 9, day: 4, free: 2 };
  assert.deepEqual([await take(storage, 'a', caps, 'mon'), await take(storage, 'b', caps, 'mon'), await take(storage, 'c', caps, 'mon')], [true, true, false], 'free stops at 2');
  assert.deepEqual([await take(storage, 'p', caps, 'mon', true), await take(storage, 'q', caps, 'mon', true), await take(storage, 'r', caps, 'mon', true)], [true, true, false], 'Pro uses the rest, up to 4');
});

test('pages: a PDF counts its own, text is estimated, a picture is one', () => {
  const plain = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Pages /Resources << /Font << >> >> /Count 12 /Kids [2 0 R] >>\nendobj\n2 0 obj\n<< /Type /Pages /Count 5 >>\nendobj\n3 0 obj\n<< /Type /Outlines /Count 99 >>\nendobj');
  assert.equal(pdfPages(plain), 12);
  const inside = zlib.deflateSync('7 0 8 40 <</Count 57/Type/Pages/Kids[9 0 R]>>');
  const packed = Buffer.concat([Buffer.from('%PDF-1.7\n4 0 obj\n<</Type/ObjStm/N 1/First 4/Filter/FlateDecode>>\nstream\n'), inside, Buffer.from('\nendstream\nendobj')]);
  assert.equal(pdfPages(packed), 57);
  assert.equal(pdfPages(Buffer.from('%PDF-1.7 locked')), 0);
  assert.equal(textPages('word '.repeat(1001)), 3);
  assert.equal(textPages('x'.repeat(7001)), 3);
  assert.equal(textPages('字'.repeat(2500)), 3);
  assert.equal(textPages('short'), 1);
  const set = { kind: 'set', parts: [{ kind: 'pdf', data: plain.toString('base64') }, { kind: 'image', data: 'x' }, { kind: 'text', data: 'word '.repeat(600) }] };
  assert.equal(countPages(set, 100), 15);
  assert.equal(countPages({ kind: 'pdf', data: Buffer.from('%PDF locked').toString('base64') }, 9000), 5);
});

test('a free account gets a set number of papers in all, not per month; Pro has none, and a refund gives the place back', async () => {
  const storage = memory();
  const max = { papers: 40, pages: 50, lifetime: 2 };
  const add = (doc, month, m = max) => charge(storage, doc, 1, m, month);
  assert.equal((await add('a', '2026-11')).ok, true);
  assert.equal((await add('b', '2026-12')).ok, true);
  assert.equal((await add('c', '2027-01')).why, 'free');
  assert.equal((await add('a', '2027-01')).ok, true, 'a counted paper stays free');
  assert.equal((await add('c', '2027-01', { ...max, lifetime: null })).ok, true, 'Pro has no limit');
  await refund(storage, 'c', '2027-01');
  assert.equal(await storage.get('lifetime'), 2);
});

test('an account gets a set number of new papers a month; a counted paper stays free', async () => {
  const storage = memory();
  const max = { papers: 2, pages: 50 };
  const add = (doc, pages, month = '2026-11') => charge(storage, doc, pages, max, month);
  assert.deepEqual(await add('long', 51), { ok: false, why: 'long' });
  assert.deepEqual(await add('a', 50), { ok: true, charged: true });
  assert.deepEqual(await add('a', 50), { ok: true, charged: false });
  assert.equal((await add('b', 1)).charged, true);
  assert.deepEqual(await add('c', 1), { ok: false, why: 'month' });
  await refund(storage, 'b', '2026-11');
  assert.equal((await add('c', 1)).charged, true);
  assert.equal((await add('d', 1, '2026-12')).charged, true);
  assert.equal((await add('a', 50, '2026-12')).charged, false);
});

test('document calls are capped per paper and per account, each month; a failed paper keeps its calls', async () => {
  const storage = memory();
  const max = { papers: 40, pages: 50, calls: 5, perPaper: 3 };
  const add = (doc, month = '2026-11') => charge(storage, doc, 1, max, month);
  for (let i = 0; i < 3; i++) assert.equal((await add('a')).ok, true);
  assert.deepEqual(await add('a'), { ok: false, why: 'repeat' });
  await add('b');
  await refund(storage, 'b', '2026-11');
  await add('b');
  assert.deepEqual(await add('c'), { ok: false, why: 'calls' });
  assert.equal(await storage.get('papers'), 2); // the refused paper took no place
  assert.deepEqual(await add('a', '2026-12'), { ok: true, charged: false });
});

test('a paper past its call limit never reaches the model', async () => {
  const quota = paperQuota(memory(), '2026-11', { papers: 40, pages: 50, calls: 500, perPaper: 1 });
  const level = () => post('/v1/level', { doc, outline: { chapters: [{ title: 't', summary: 's', concepts: [] }] }, index: 0 });
  await quota().charge(await documentKey(doc), 1);
  await withClaude(
    () => Response.json({ input_tokens: 100 }),
    async (sent) => {
      const res = await handle(level(), env, async () => true, quota, as);
      assert.equal(res.status, 429);
      assert.equal((await res.json()).error.tkey, 'This paper has reached its limit for this month. It starts again on the 1st.');
      assert.equal(sent.length, 1);
    },
  );
});

test('the same address and the same files give the same codes', async () => {
  const key = (email) => accountKey({ id: 'u', email });
  assert.equal(await key('Jan.Jansen+x@GoogleMail.com'), await key('janjansen@gmail.com'));
  assert.notEqual(await key('jan.jansen@example.com'), await key('janjansen@example.com'));
  const a = { kind: 'text', data: '1', name: 'a' };
  const b = { kind: 'text', data: '2' };
  assert.equal(await documentKey({ kind: 'set', parts: [a, b] }), await documentKey({ kind: 'set', parts: [b, { ...a, name: 'z' }], goal: 'exam' }));
  assert.notEqual(await documentKey(a), await documentKey(b));
});

test('past a limit nothing is written, also not through /v1/level; a failed paper does not count', async () => {
  const storage = memory();
  const quota = paperQuota(storage, '2026-11', { papers: 1, pages: 50 });
  const paper = (letter, pages = 30) => ({ kind: 'text', data: (letter + ' ').repeat(500 * pages) });
  const level = (d) => post('/v1/level', { doc: d, outline: { chapters: [{ title: 't', summary: 's', concepts: [] }] }, index: 0 });
  let broken = true;
  await withClaude(
    (url) => {
      if (url.includes('count_tokens')) return Response.json({ input_tokens: 100 });
      return broken ? Response.json({ type: 'error', error: { type: 'invalid_request_error', message: 'no' } }, { status: 400 }) : message({ title: 'T', authors: 'A', field: 'F', oneLiner: 'O', studyMinutes: 5, chapters: [{ title: 't', summary: 's', concepts: [] }, { title: 'u', summary: 's', concepts: [] }] });
    },
    async (sent) => {
      const run = (request) => handle(request, env, async () => true, quota, as);
      await run(post('/v1/outline', { doc: paper('a') }));
      assert.equal(await storage.get('papers'), 0);
      broken = false;
      assert.equal((await run(post('/v1/outline', { doc: paper('a') }))).status, 200);
      assert.equal(await storage.get('papers'), 1);
      for (const [doc, vars] of [[paper('b'), { max: 1 }], [paper('c', 51), { pages: 51, max: 50 }]]) {
        const before = sent.length;
        const res = await run(level(doc));
        assert.equal(res.status, 429);
        const { error } = await res.json();
        assert.equal(error.code, 'PAGES');
        assert.deepEqual(error.vars, vars);
        assert.deepEqual(sent.slice(before).map((s) => s.url.includes('count_tokens')), [true]);
      }
    },
  );
});

test('free papers earned by inviting reach the account’s count', async () => {
  const given = [];
  const quota = (key, pro, papers) => {
    given.push(papers);
    return { max: { lifetime: papers }, charge: async () => ({ ok: false, why: 'free' }), refund: async () => {} };
  };
  const invited = async () => ({ id: 'user-1', email: 'a@example.com', papers: 6 });
  await withClaude(
    () => Response.json({ input_tokens: 100 }),
    async () => {
      const res = await handle(post('/v1/outline', { doc }), env, async () => true, quota, invited);
      assert.equal(res.status, 429);
      assert.deepEqual((await res.json()).error.vars, { max: 6 });
      assert.deepEqual(given, [6]);
    },
  );
});
