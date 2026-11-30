const test = require('node:test');
const assert = require('node:assert');
const { handle, take, MAX_BODY, MAX_DOC_TOKENS } = require('./handler');

const env = { ANTHROPIC_API_KEY: 'sk-ant-test-' + 'x'.repeat(30) };
const post = (path, body, headers = {}) => new Request(`https://ai.test${path}`, { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) });
const doc = { kind: 'text', data: 'A short paper.' };
const as = async () => 'user-1'; // a signed-in account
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
      const res = await handle(post('/v1/grade', { ...gradeJob, language: 'nl' }), env, async () => true, as);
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
      const status = async (request, limit = open) => (await handle(request, env, limit, as)).status;
      assert.equal(await status(post('/v1/chat', {})), 404);
      assert.equal(await status(post('/v1/grade', 'not json')), 400);
      assert.equal(await status(post('/v1/grade', { ...gradeJob, answer: 'x'.repeat(4001) })), 400);
      assert.equal(await status(post('/v1/outline', { doc: { kind: 'url', data: 'x' } })), 400);
      assert.equal(await status(post('/v1/outline', { doc: { kind: 'image', mime: 'text/html', data: 'x' } })), 400);
      assert.equal(await status(post('/v1/level', { doc, outline: { chapters: [] }, index: 0 })), 400);
      assert.equal(await status(post('/v1/outline', 'x'.repeat(MAX_BODY + 1))), 413);
      assert.equal(await status(post('/v1/grade', gradeJob, { origin: 'https://evil.example' })), 403);
      assert.equal(counted, 0);
      const full = await handle(post('/v1/grade', gradeJob), env, async () => false, as);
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
      const res = await handle(post('/v1/grade', gradeJob), env, open, async () => null);
      assert.equal(res.status, 401);
      assert.equal((await res.json()).error.code, 'SIGNIN');
      const bogus = await handle(post('/v1/grade', gradeJob, { authorization: 'Bearer abc' }), env, open);
      assert.equal(bogus.status, 401);
      assert.equal(counted, 0);
    },
  );
});

test('a paper over the token cap is turned away before it is paid for', async () => {
  await withClaude(
    () => Response.json({ input_tokens: MAX_DOC_TOKENS + 1 }),
    async (sent) => {
      const res = await handle(post('/v1/outline', { doc }), env, async () => true, as);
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
      const res = await handle(post('/v1/grade', gradeJob), env, async () => true, as);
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
