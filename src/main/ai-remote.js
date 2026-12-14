// The app's side of Margin's AI server (server/handler.js). The app holds no AI key: it sends the
// paper to the server, which writes with Claude Haiku 5.5. Same three calls as ai.js.
const { MarginError } = require('./ai');

const URL_BASE = process.env.MARGIN_AI_URL || 'https://ai.steelfable.com';
const MAX_BODY = 12 * 1024 * 1024; // the server's limit; checked here so nothing is uploaded in vain

// `options()` gives the learner's current { language, length }.
let options = () => ({});
const setOptions = (fn) => (options = fn);

// `auth()` gives the signed-in account's access token. The server writes lessons only for accounts.
let auth = async () => null;
const setAuth = (fn) => (auth = fn);

async function post(path, job) {
  const body = JSON.stringify({ ...job, ...options() });
  if (Buffer.byteLength(body) > MAX_BODY) throw new MarginError('TOO_BIG', 'This document is too long for one pass. Try a shorter file or split it.');
  const token = await auth();
  if (!token) throw new MarginError('SIGNIN', 'Sign in to Margin to write lessons. Your papers stay on this computer.');
  let res;
  try {
    res = await fetch(URL_BASE + path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body, signal: AbortSignal.timeout(6 * 60e3) });
  } catch {
    throw new MarginError('OFFLINE', 'Cannot reach {name}. Check your internet connection.', { name: 'Margin' });
  }
  const reply = await res.json().catch(() => null);
  if (res.ok && reply?.result) return reply.result;
  const e = reply?.error;
  if (e?.tkey) throw new MarginError(e.code, e.tkey, e.vars);
  throw new MarginError('SERVER', 'Margin’s AI is not available right now. Try again later.');
}

const outline = (doc) => post('/v1/outline', { doc });
const level = (doc, outlineData, index) => post('/v1/level', { doc, outline: { chapters: outlineData.chapters }, index });
const grade = (job) => post('/v1/grade', job);
const mark = (job) => post('/v1/mark', job);

module.exports = { outline, level, grade, mark, setOptions, setAuth };
