// The browser's stand-in for the desktop app's main process: the same `window.margin` calls and answers,
// so the desktop screens run unchanged. Papers and progress stay in this browser; the AI server and
// Supabase are the same ones the desktop app uses. Written to match src/main/main.js, ai-remote.js,
// account.js, limit.js and sync.js: change them together.
import bank from './bank-core.js';
import { makeVerifier, challengeOf, codeFromReturn } from './android-auth.js';
import srs from './srs-core.js';
import plan from './plan-core.js';
import LANGUAGES from './languages.js';
import exam from './exam-core.js';
import groups from './groups-core.js';
import paywall from './paywall-core.js';
import syncrun from './syncrun-core.js';
import { MarginError, PROJECT, KEY } from './shared.js';
import { readSession, writeSession } from './session.js';

const AI_URL = 'https://ai.steelfable.com';
const BANK_URL = '/bank/';
const BANK_KEY = 'margin.bank';
const STATE_KEY = 'margin.state';

// ---------- Answers ----------
const ok = (data) => ({ ok: true, data });
const fail = (e) => ({ ok: false, error: { code: e?.code ?? 'ERROR', message: e?.message ?? String(e), tkey: e?.tkey ?? null, vars: e?.vars ?? null } });
// Every call answers { ok, data } or { ok: false, error }, never throws.
const handle = (fn) => async (...args) => {
  try {
    return ok(await fn(...args));
  } catch (e) {
    return fail(e);
  }
};
const offline = (name) => new MarginError('OFFLINE', 'Cannot reach {name}. Check your internet connection.', { name });

// ---------- State ----------
const fresh = () => ({
  settings: {
    sound: true, motion: 'full', theme: 'system', language: 'en', dailyGoal: 60, readingSize: 'm', confidence: true,
    autoContinue: false, levelLength: 'standard', reviewSize: 30, prepareAhead: true, reminder: false, sync: true,
  },
  profile: { xp: 0, streak: { count: 0, last: null }, answered: 0, correct: 0, levelsDone: 0, reviewsDone: 0, calibration: { guess: { n: 0, right: 0 }, fairly: { n: 0, right: 0 }, certain: { n: 0, right: 0 } }, daily: {} },
  papers: [],
  cards: [],
  removedCards: [],
  exams: [],
  gone: {},
  account: null,
});
const S = (() => {
  const base = fresh();
  try {
    const saved = JSON.parse(localStorage.getItem(STATE_KEY)) ?? {};
    const state = { ...base, ...saved, settings: { ...base.settings, ...saved.settings }, profile: { ...base.profile, ...saved.profile } };
    // A paper that was being read when the page closed cannot carry on.
    for (const p of state.papers) if (p.status === 'reading') Object.assign(p, { status: 'error', error: 'Margin was closed while reading this paper.', errorKey: 'Margin was closed while reading this paper.' });
    return state;
  } catch {
    return base;
  }
})();
const lang = localStorage.getItem('margin.lang');
if (lang && LANGUAGES[lang] && !localStorage.getItem(STATE_KEY)) S.settings.language = lang;
else if (!localStorage.getItem(STATE_KEY)) {
  // The first language in the browser's own list that Margin has; no location is looked up.
  const guess = [...(navigator.languages?.length ? navigator.languages : [navigator.language])].map((l) => String(l).slice(0, 2).toLowerCase()).find((c) => LANGUAGES[c]);
  if (guess) S.settings.language = guess;
}

// The shared sign-in (session.js) decides who is signed in, on the website and in all three apps: signing in or out
// anywhere does the same everywhere. This app's own copy never brings a sign-in back.
{
  const shared = readSession();
  S.owner ??= S.account?.email?.toLowerCase();
  if (!shared) S.account = null;
  else if (S.account?.email === shared.email) S.account.session = shared.session;
  else S.account = { email: shared.email, session: shared.session };
  claim();
}
if (S.account) setTimeout(noteInvite, 3000);

// Papers, cards and progress belong to the account they were made on. When another account signs in on this browser,
// the earlier account's copy is removed from here (it stays in that account's sync, if it was on).
function claim() {
  const mine = S.account?.email?.toLowerCase();
  if (!mine) return false;
  const owner = S.owner ?? mine;
  S.owner = mine;
  if (owner === mine) return false;
  const keep = S.settings;
  Object.assign(S, fresh(), { owner: mine, account: S.account, settings: { ...fresh().settings, language: keep.language, theme: keep.theme, sound: keep.sound, motion: keep.motion } });
  localStorage.removeItem(BANK_KEY);
  indexedDB.deleteDatabase('margin');
  return true;
}
function save() {
  try {
    localStorage.setItem(STATE_KEY, JSON.stringify(S));
  } catch {
    throw new MarginError('STORAGE', 'This browser has no room left to save your papers. Remove a paper and try again.');
  }
  syncSoon();
}

// ---------- Keeping the account's copy in step (opt-in; src/main/syncrun.js) ----------
const syncedListeners = new Set();
let syncTimer = null;
let syncing = null;
const syncNow = () =>
  (syncing ??= (async () => {
    try {
      if (!S.settings.sync || !S.account) return;
      await syncrun.run({
        rpc: (name, args) => rpc(name, args),
        local: () => S,
        // The merged copy replaces this device's, keeping the objects other code still holds.
        apply: async (m) => {
          S.profile = m.profile;
          S.cards = m.cards;
          S.removedCards = m.removedCards;
          S.exams = m.exams;
          S.gone = m.gone;
          const have = new Map(S.papers.map((p) => [p.id, p]));
          const merged = m.papers.map((p) => (have.has(p.id) ? Object.assign(have.get(p.id), p) : p));
          S.papers = [...merged, ...S.papers.filter((p) => p.status !== 'ready' && !(p.id in S.gone))];
          localStorage.setItem(STATE_KEY, JSON.stringify(S));
          syncedListeners.forEach((fn) => fn());
        },
      });
    } catch {
      /* the next change tries again */
    } finally {
      syncing = null;
    }
  })());
function syncSoon(delay = 8e3) {
  if (!S.settings.sync || !S.account) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(syncNow, delay);
}
addEventListener('focus', () => syncSoon(500));

// The files behind each paper are too big for localStorage.
const db = new Promise((resolve, reject) => {
  const open = indexedDB.open('margin', 1);
  open.onupgradeneeded = () => open.result.createObjectStore('docs');
  open.onsuccess = () => resolve(open.result);
  open.onerror = () => reject(open.error);
});
const store = async (mode, run) => {
  const d = await db;
  return new Promise((resolve, reject) => {
    const req = run(d.transaction('docs', mode).objectStore('docs'));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
};
const putDoc = (id, doc) =>
  store('readwrite', (o) => o.put(doc, id)).catch(() => {
    throw new MarginError('STORAGE', 'This browser has no room left to save your papers. Remove a paper and try again.');
  });
const getDoc = (id) => store('readonly', (o) => o.get(id));
const delDoc = (id) => store('readwrite', (o) => o.delete(id)).catch(() => {});

// ---------- Hashing, files ----------
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha256 = async (data) => hex(await crypto.subtle.digest('SHA-256', typeof data === 'string' ? new TextEncoder().encode(data) : data));
function base64(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(out);
}
const MB = 1024 * 1024;
const IMAGES = ['.png', '.jpg', '.jpeg', '.webp', '.gif'];
const ACCEPTED = ['.pdf', '.docx', '.pptx', '.xlsx', '.csv', '.html', '.htm', '.txt', '.md', ...IMAGES];
const MAX_OFFICE_BYTES = 100 * MB; // only their text is sent, and pictures make these files big
const MAX_FILES = 10;
const MAX_BYTES = 30 * MB;
const MAX_IMAGE_BYTES = 5 * MB;
const MAX_SET_BYTES = 20 * MB;
const MAX_SET_CHARS = 600_000;
const MAX_BODY = 12 * MB;

// The desktop app passes file paths around; here a "path" is a token that stands for a chosen File.
const picked = new Map();
let counter = 0;
const token = (file) => {
  const id = `web:${++counter}:${file.name}`;
  picked.set(id, file);
  return id;
};
const extOf = (name) => (name.includes('.') ? name.slice(name.lastIndexOf('.')).toLowerCase() : '');

function imageType(b) {
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  const head = String.fromCharCode(...b.subarray(0, 12));
  if (/^GIF8[79]a/.test(head)) return 'image/gif';
  if (head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP') return 'image/webp';
  return null;
}

function checkFile(file) {
  const ext = extOf(file.name);
  if (!ACCEPTED.includes(ext)) {
    throw new MarginError('TYPE', 'Margin reads PDF, Word, PowerPoint, Excel (.xlsx and .csv), pictures, saved web pages (.html), Markdown and plain text files.');
  }
  if (IMAGES.includes(ext)) {
    if (file.size > MAX_IMAGE_BYTES) throw new MarginError('TOO_BIG', 'This picture is over 5 MB. Try a smaller copy.');
  } else if (['.pptx', '.xlsx'].includes(ext)) {
    if (file.size > MAX_OFFICE_BYTES) throw new MarginError('TOO_BIG', 'This file is over 100 MB. Try a smaller copy.');
  } else if (file.size > MAX_BYTES) throw new MarginError('TOO_BIG', 'This file is over 30 MB. Try a smaller copy.');
  return { ext, size: file.size };
}

const tooShort = () => new MarginError('EMPTY', 'This file has almost no text in it. Margin needs at least a few paragraphs.');

async function textOf(file, ext) {
  if (['.docx', '.pptx', '.xlsx'].includes(ext)) return (await import('./office.js')).officeText(file, ext);
  const text = await file.text();
  if (ext !== '.html' && ext !== '.htm') return text;
  const page = new DOMParser().parseFromString(text, 'text/html');
  page.querySelectorAll('script, style, noscript, template').forEach((n) => n.remove());
  return (page.body?.innerText ?? page.body?.textContent ?? '').replace(/\n{3,}/g, '\n\n');
}

// Reads the chosen files into what the AI gets, as src/main/sources.js does. Returns { doc, kind, fingerprint, files }.
async function readFiles(paths) {
  const unique = [...new Set(paths)];
  if (!unique.length) throw new MarginError('EMPTY', 'Add at least one file.');
  if (unique.length > MAX_FILES) throw new MarginError('TOO_MANY', 'Add up to {max} files at a time.', { max: MAX_FILES });
  const files = unique.map((p) => {
    const file = picked.get(p);
    if (!file) throw new MarginError('TYPE', 'Could not open this file. Add it again.');
    return { file, ...checkFile(file) };
  });

  if (files.length === 1 && !IMAGES.includes(files[0].ext)) {
    const { file, ext } = files[0];
    if (ext === '.pdf') {
      const bytes = new Uint8Array(await file.arrayBuffer());
      return { doc: { kind: 'pdf', data: base64(bytes) }, kind: 'pdf', fingerprint: await sha256(bytes), files: 1 };
    }
    const text = await textOf(file, ext);
    if (text.trim().length < 400) throw tooShort();
    return { doc: { kind: 'text', data: text }, kind: 'text', fingerprint: await sha256(text), files: 1 };
  }

  const parts = [];
  const prints = new Set();
  let bytes = 0;
  let chars = 0;
  let pictures = false;
  for (const { file, ext } of files) {
    const image = IMAGES.includes(ext);
    let data;
    let mime;
    let print;
    if (image || ext === '.pdf') {
      const raw = new Uint8Array(await file.arrayBuffer());
      mime = image ? imageType(raw) : 'application/pdf';
      if (!mime) throw new MarginError('TYPE', 'Could not open {file} as a picture.', { file: file.name });
      print = await sha256(raw);
      data = raw;
    } else {
      data = await textOf(file, ext);
      if (!data.trim()) throw new MarginError('EMPTY', 'Margin found no text in {file}.', { file: file.name });
      print = await sha256(data);
    }
    if (prints.has(print)) continue;
    prints.add(print);
    const kind = image ? 'image' : ext === '.pdf' ? 'pdf' : 'text';
    if (kind === 'text') chars += data.length;
    else {
      bytes += data.length;
      pictures = true;
    }
    if (bytes > MAX_SET_BYTES) throw new MarginError('TOO_BIG', 'Together, the PDFs and pictures are over 20 MB. Remove some and try again.');
    if (chars > MAX_SET_CHARS) throw new MarginError('TOO_BIG', 'Together, these files have too much text. Remove some and try again.');
    parts.push({ kind, name: file.name, mime, data: kind === 'text' ? data : base64(data) });
  }
  if (!pictures && chars < 400) throw tooShort();
  return { doc: { kind: 'set', parts }, kind: 'set', fingerprint: await sha256([...prints].sort().join('\n')), files: parts.length };
}

// ---------- Steelfable account ----------
const toError = (path, status, body) => {
  const code = body?.error_code ?? '';
  if (status === 429) return new MarginError('RATE', 'Too many tries. Wait a minute, then try again.');
  if (status >= 500) return new MarginError('SERVER', '{name} is having trouble right now. Try again in a minute.', { name: 'Steelfable' });
  if (code === 'otp_expired' || (path === 'verify' && status === 403)) return new MarginError('CODE', 'That code is wrong or has expired. Check it, or send a new one.');
  if (code === 'email_address_invalid') return new MarginError('EMAIL', 'Enter a valid email address.');
  return new MarginError('SIGNIN', 'Sign-in failed: {detail}', { detail: body?.msg ?? body?.message ?? `HTTP ${status}` });
};
const ENDED = ['session_not_found', 'session_expired', 'user_not_found', 'user_banned', 'refresh_token_not_found', 'refresh_token_already_used'];

async function auth(path, body, bearer, method = 'POST') {
  let res;
  try {
    res = await fetch(path.startsWith('https://') ? path : `${PROJECT}/auth/v1/${path}`, {
      method,
      headers: { apikey: KEY, 'content-type': 'application/json', ...(bearer && { authorization: `Bearer ${bearer}` }) },
      ...(method !== 'GET' && { body: JSON.stringify(body ?? {}) }),
      signal: AbortSignal.timeout(30e3),
    });
  } catch {
    throw offline('Steelfable');
  }
  if (res.ok) return res.status === 204 ? null : res.json();
  const answer = await res.json().catch(() => null);
  const error = toError(path, res.status, answer);
  if (ENDED.includes(answer?.error_code)) error.ended = true;
  throw error;
}

const cleanEmail = (email) => {
  const value = String(email ?? '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) throw new MarginError('EMAIL', 'Enter a valid email address.');
  return value;
};
const cleanName = (value) => {
  const name = String(value ?? '').trim().replace(/\s+/g, ' ');
  return /^[\p{L}\p{M}' ’-]{1,40}$/u.test(name) ? name : '';
};
const sessionOf = (r) => ({ access_token: r.access_token, refresh_token: r.refresh_token, expires_at: r.expires_at });
// Google sign-in returns here with the session in the address (Supabase's implicit flow). The page's
// own address must be on the project's Redirect URLs list. The session is read, saved and removed from the address.
(() => {
  // Chrome, signing in for the Android app (see signInWithGoogle): hand the one-time code to the app.
  const code = new URLSearchParams(location.search).get('code');
  if (code && localStorage.getItem('margin.android')) {
    localStorage.removeItem('margin.android');
    const link = 'com.steelfable.margin://auth?code=' + encodeURIComponent(code);
    document.body.innerHTML = `<p style="padding:24px;font:16px system-ui">Signed in. <a href="${link}">Open Margin</a></p>`;
    location.replace(link);
    throw new Error('handed to the app');
  }
  const back = new URLSearchParams(location.hash.slice(1));
  if (!back.get('access_token') && !back.get('error')) return;
  history.replaceState(null, '', location.pathname + location.search);
  (async () => {
    try {
      const access = back.get('access_token');
      // The address is not proof of anything: ask the server who this token belongs to before trusting it.
      const who = await auth('user', null, access, 'GET');
      if (!who?.email || !back.get('refresh_token')) return;
      S.account = { email: who.email, session: { access_token: access, refresh_token: back.get('refresh_token'), expires_at: Number(back.get('expires_at')) || JSON.parse(atob(access.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).exp } };
      writeSession({ email: S.account.email, session: S.account.session });
      const other = claim();
      save();
      if (other) location.reload();
      else noteInvite();
    } catch {
      /* a failed sign-in leaves the sign-in screen as it was */
    }
  })();
})();
// The Android app is sent back here by Chrome with a code, traded for a session using the secret kept here.
if (window.Capacitor?.isNativePlatform?.()) {
  window.Capacitor.Plugins.App?.addListener('appUrlOpen', async ({ url }) => {
    const code = codeFromReturn(url);
    const verifier = localStorage.getItem('margin.verifier');
    if (!code || !verifier) return;
    window.Capacitor.Plugins.Browser?.close().catch(() => {});
    try {
      const r = await auth('token?grant_type=pkce', { auth_code: code, code_verifier: verifier });
      localStorage.removeItem('margin.verifier');
      S.account = { email: r.user.email, session: sessionOf(r) };
      writeSession({ email: S.account.email, session: S.account.session });
      claim();
      save();
      noteInvite();
    } catch {
      /* a failed or forged return leaves the sign-in screen as it was */
    }
    location.reload();
  });
}
const publicAccount = () => (S.account ? { email: S.account.email, name: S.account.name ?? '' } : null);
const expired = () => new MarginError('SIGNIN', 'Your sign-in has expired. Sign out, then sign in again.');

let renewing = null;
async function accessToken() {
  const saved = S.account;
  if (!saved) throw expired();
  const shared = readSession();
  if (shared?.email === saved.email) saved.session = shared.session; // another app may have renewed it
  const { session } = saved;
  if (session.expires_at * 1000 > Date.now() + 60e3) return session.access_token;
  renewing ??= (async () => {
    try {
      saved.session = sessionOf(await auth('token?grant_type=refresh_token', { refresh_token: session.refresh_token }));
      writeSession({ email: saved.email, session: saved.session });
      save();
      return saved.session.access_token;
    } catch (e) {
      if (['OFFLINE', 'SERVER', 'RATE'].includes(e.code)) throw e;
      throw Object.assign(expired(), { ended: !!e.ended });
    } finally {
      renewing = null;
    }
  })();
  return renewing;
}

// ---------- The free paper limit (supabase/papers.sql), as src/main/limit.js ----------
async function rpc(name, args) {
  let res;
  try {
    res = await fetch(`${PROJECT}/rest/v1/rpc/${name}`, {
      method: 'POST',
      headers: { apikey: KEY, authorization: `Bearer ${await accessToken()}`, 'content-type': 'application/json' },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(20e3),
    });
  } catch (e) {
    if (e instanceof MarginError) throw e;
    throw offline('Steelfable');
  }
  if (res.ok) return res.json();
  const body = await res.json().catch(() => null);
  if (res.status === 401 || body?.message === 'margin:signin') throw new MarginError('SIGNIN', 'Your sign-in has expired. Sign out, then sign in again.');
  throw new MarginError('SERVER', 'Could not check your paper limit. Try again later.');
}
const full = (max) => new MarginError('LIMIT', 'You have used all {max} papers on this account. Papers you already added still work.', { max });
const limit = {
  usage: () => rpc('paper_status', {}),
  async check(key, pending = 0) {
    const r = await rpc('paper_status', { p_fingerprint: key });
    if (!r.unlimited && !r.known && r.used + pending >= r.max) throw full(r.max);
    return r.known;
  },
  async claim(key) {
    const r = await rpc('paper_claim', { p_fingerprint: key });
    if (r.error === 'busy') throw new MarginError('BUSY', 'Too many new papers were added from this network today. Try again tomorrow.');
    if (r.error) throw full(r.max);
    return r;
  },
};

// ---------- Invites (supabase/papers.sql), as src/main/main.js ----------
// This browser's id for invites: random, kept by the browser (in the Android app, until the app is removed).
function deviceKey() {
  let d = localStorage.getItem('margin.device');
  if (!/^[0-9a-f]{64}$/.test(d ?? '')) {
    d = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('');
    localStorage.setItem('margin.device', d);
  }
  return d;
}
// An invite code from a link (?ref=) waits here until someone signs in.
const REF = 'margin.ref';
{
  const ref = new URLSearchParams(location.search).get('ref');
  if (/^[A-Za-z0-9]{8}$/.test(ref ?? '')) localStorage.setItem(REF, ref.toUpperCase());
}
// Notes this browser for the signed-in account and uses a waiting invite code. A failure is tried again next time.
async function noteInvite() {
  if (!S.account) return;
  try {
    await rpc('referral_seen', { p_device: deviceKey() });
    const ref = localStorage.getItem(REF);
    if (ref) {
      await rpc('referral_redeem', { p_code: ref, p_device: deviceKey() });
      localStorage.removeItem(REF);
    }
  } catch {
    /* tried again at the next start */
  }
}

// ---------- Margin's AI server, as src/main/ai-remote.js ----------
async function post(path, job) {
  const body = JSON.stringify({ ...job, language: S.settings.language, length: S.settings.levelLength });
  if (body.length > MAX_BODY) throw new MarginError('TOO_BIG', 'This document is too long for one pass. Try a shorter file or split it.');
  const bearer = await accessToken().catch(() => null);
  if (!bearer) throw new MarginError('SIGNIN', 'Sign in to Margin to write lessons. Your papers stay in this browser.');
  let res;
  try {
    res = await fetch(AI_URL + path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${bearer}` }, body, signal: AbortSignal.timeout(6 * 60e3) });
  } catch {
    throw offline('Margin');
  }
  const reply = await res.json().catch(() => null);
  if (res.ok && reply?.result) return reply.result;
  const e = reply?.error;
  if (e?.tkey) throw new MarginError(e.code, e.tkey, e.vars);
  throw new MarginError('SERVER', 'Margin’s AI is not available right now. Try again later.');
}
const remote = {
  outline: (doc) => post('/v1/outline', { doc }),
  level: (doc, outline, index) => post('/v1/level', { doc, outline: { chapters: outline.chapters }, index }),
  grade: (job) => post('/v1/grade', job),
  mark: (job) => post('/v1/mark', job),
};

// ---------- Papers ----------
const listeners = new Set();
const emit = (paper) => listeners.forEach((fn) => fn(paper));
const publicPaper = (p) => {
  const { levels, ...rest } = p;
  return { ...rest, levelsReady: Object.keys(levels) };
};
const findPaper = (id) => {
  const p = S.papers.find((x) => x.id === id);
  if (!p) throw new MarginError('NOT_FOUND', 'That paper is no longer in your library.');
  return p;
};
const GOALS = ['exam', 'understand', 'refresh'];

// Files that passed the check but have no place yet, so several added at once cannot all use the last one.
const unclaimed = new Set();
let reserving = Promise.resolve();
function reserve(key) {
  const run = reserving.then(async () => {
    const known = await limit.check(key, [...unclaimed].filter((k) => k !== key).length);
    if (!known) unclaimed.add(key);
  });
  reserving = run.catch(() => {});
  return run;
}

async function loadDoc(paper) {
  const doc = await getDoc(paper.id);
  if (!doc) throw new MarginError('NOT_FOUND', 'This browser no longer has the file for this paper. Remove it and add it again.');
  return { ...doc, goal: paper.goal, note: paper.note };
}

async function addPaper(paths, options) {
  const read = await readFiles([].concat(paths).filter((p) => typeof p === 'string'));
  await reserve(read.fingerprint);
  const id = crypto.randomUUID();
  await putDoc(id, read.doc);
  const first = picked.get(paths[0]).name;
  const paper = {
    id,
    fileName: read.files > 1 ? `${first} +${read.files - 1}` : first,
    kind: read.kind,
    fingerprint: read.fingerprint,
    goal: GOALS.includes(options?.goal) ? options.goal : null,
    note: typeof options?.note === 'string' ? options.note.trim().slice(0, 300) : '',
    addedAt: Date.now(),
    touchedAt: Date.now(),
    status: 'reading',
    startedAt: Date.now(),
    error: null,
    outline: null,
    levels: {},
    progress: {},
  };
  S.papers.unshift(paper);
  save();
  runOutline(paper);
  return publicPaper(paper);
}

async function runOutline(paper) {
  paper.status = 'reading';
  paper.startedAt = Date.now();
  paper.error = null;
  emit(publicPaper(paper));
  try {
    if (!paper.outline) {
      if (paper.fingerprint) await reserve(paper.fingerprint);
      paper.outline = await remote.outline(await loadDoc(paper));
    }
    // The place is taken only now, so a paper that could not be read costs none.
    if (paper.fingerprint) await limit.claim(paper.fingerprint);
    paper.status = 'ready';
    unclaimed.delete(paper.fingerprint);
  } catch (e) {
    unclaimed.delete(paper.fingerprint);
    paper.status = 'error';
    paper.error = e.message;
    paper.errorKey = e.tkey ?? null;
    paper.errorVars = e.vars ?? null;
  }
  if (!S.papers.includes(paper)) return; // removed while reading
  try {
    save();
  } catch (e) {
    paper.status = 'error';
    paper.error = e.message;
    paper.errorKey = e.tkey;
  }
  emit(publicPaper(paper));
  if (paper.status === 'ready' && S.settings.prepareAhead) getLevel(paper.id, 0).catch(() => {});
}

const inflight = new Map();
function getLevel(paperId, index) {
  const paper = findPaper(paperId);
  if (paper.status !== 'ready') return Promise.reject(new MarginError('NOT_READY', 'This paper is still being read.'));
  if (paper.levels[index]) return Promise.resolve(paper.levels[index]);
  const key = `${paperId}:${index}`;
  if (!inflight.has(key)) {
    const job = (async () => {
      const lv = await remote.level(await loadDoc(paper), paper.outline, index);
      paper.levels[index] = lv;
      save();
      return lv;
    })().finally(() => inflight.delete(key));
    inflight.set(key, job);
  }
  return inflight.get(key);
}

const hash = (text) => {
  let h = 5381;
  for (const c of text) h = ((h << 5) + h + c.codePointAt(0)) >>> 0;
  return h.toString(36);
};
function upsertCard(paperId, chapter, key, front, back, dueNow) {
  const id = `${paperId}:${chapter}:${key}`;
  const existing = S.cards.find((c) => c.id === id);
  if (existing) {
    if (dueNow) existing.due = Date.now();
    return 0;
  }
  if (S.removedCards.includes(id)) return 0;
  S.cards.push({ id, paperId, chapter, front, back, ease: 2.5, interval: 0, reps: 0, due: Date.now(), created: Date.now() });
  return 1;
}

function profileView() {
  const p = S.profile;
  const now = Date.now();
  const upcoming = S.cards.filter((c) => c.due > now).sort((a, b) => a.due - b.due)[0];
  return { ...p, streak: srs.liveStreak(p.streak), rank: srs.rankFor(p.xp), ranks: srs.RANKS, due: S.cards.filter((c) => c.due <= now).length, deckSize: S.cards.length, nextDue: upcoming?.due ?? null, today: srs.dayKey() };
}

function completeLevel(paperId, index, result) {
  const paper = findPaper(paperId);
  const lv = paper.levels[index];
  const p = S.profile;
  const prev = paper.progress[index];
  const xp = Math.max(0, Math.round(result.xp || 0));
  paper.progress[index] = {
    done: true,
    correct: Math.max(result.correct, prev?.correct ?? 0),
    total: result.total,
    bestCombo: Math.max(result.bestCombo || 0, prev?.bestCombo ?? 0),
    plays: (prev?.plays ?? 0) + 1,
    doneAt: prev?.done ? prev.doneAt : Date.now(),
  };
  paper.touchedAt = Date.now();
  const rankBefore = srs.rankFor(p.xp).name;
  p.xp += xp;
  p.levelsDone += 1;
  p.answered += result.total;
  p.correct += result.correct;
  for (const [band, v] of Object.entries(result.calibration || {})) {
    if (p.calibration[band]) {
      p.calibration[band].n += v.n;
      p.calibration[band].right += v.right;
    }
  }
  const today = srs.dayKey();
  p.daily[today] = (p.daily[today] || 0) + xp;
  p.streak = srs.touchStreak(p.streak);
  let added = 0;
  lv?.cards.forEach((c, i) => (added += upsertCard(paperId, index, `c${i}`, c.front, c.back, false)));
  for (const m of result.missed || []) added += upsertCard(paperId, index, `m${hash(m.front)}`, m.front, m.back, true);
  save();
  reportSoon();
  return { profile: profileView(), cardsAdded: added, rankUp: srs.rankFor(p.xp).name !== rankBefore ? srs.rankFor(p.xp).name : null };
}

function dueCards(paperIds) {
  const now = Date.now();
  const titles = Object.fromEntries(S.papers.map((p) => [p.id, p.outline?.title ?? p.fileName]));
  return S.cards
    .filter((c) => c.due <= now && (!Array.isArray(paperIds) || paperIds.includes(c.paperId)))
    .sort((a, b) => a.due - b.due)
    .slice(0, S.settings.reviewSize)
    .map((c) => ({ ...c, paperTitle: titles[c.paperId] ?? '', previewMs: [0, 1, 2, 3].map((r) => srs.schedule(c, r, now).due - now) }));
}

function rateCard(id, rating) {
  const i = S.cards.findIndex((c) => c.id === id);
  if (i < 0) return profileView();
  S.cards[i] = srs.schedule(S.cards[i], rating);
  const p = S.profile;
  const gain = rating === 0 ? 1 : 3;
  p.xp += gain;
  p.reviewsDone += 1;
  p.daily[srs.dayKey()] = (p.daily[srs.dayKey()] || 0) + gain;
  p.streak = srs.touchStreak(p.streak);
  save();
  reportSoon();
  return profileView();
}

function deckView() {
  const titles = Object.fromEntries(S.papers.map((p) => [p.id, p.outline?.title ?? p.fileName]));
  const cards = [...S.cards].sort((a, b) => b.created - a.created).map((c) => ({ id: c.id, front: c.front, back: c.back, paperId: c.paperId, paperTitle: titles[c.paperId] ?? '' }));
  return { cards, profile: profileView() };
}

// ---------- Pro (src/main/paywall.js) ----------
// Pro-only screens lock only once Pro is for sale; the plans come from the last account check.
async function proLocked() {
  await paywall.refresh(S, save).catch(() => {});
  if (!paywall.locked(S, 'margin')) return false;
  if (S.account) await window.margin.sync().catch(() => {});
  return paywall.locked(S, 'margin');
}
const proOnly = (message, fn) => async (...args) => {
  if (await proLocked()) throw new MarginError('PRO', message);
  return fn(...args);
};

// ---------- Exams ----------
const findExam = (id) => {
  const e = S.exams.find((x) => x.id === id);
  if (!e) throw new MarginError('NOT_FOUND', 'That exam is no longer in your list.');
  return e;
};
function listExams() {
  const now = Date.now();
  return S.exams
    .map((e) => {
      const paperIds = e.paperIds.filter((id) => S.papers.some((p) => p.id === id));
      return { id: e.id, name: e.name, date: e.date, paperIds, last: e.results.at(-1) ?? null, ...exam.planFor(e, S.papers, now), cardsDue: S.cards.filter((c) => c.due <= now && paperIds.includes(c.paperId)).length, questions: exam.pickQuestions(e, S.papers).length };
    })
    .sort((a, b) => (a.days < 0) - (b.days < 0) || a.date.localeCompare(b.date));
}
function saveExam(input) {
  const name = String(input?.name ?? '').trim().slice(0, 80);
  const date = String(input?.date ?? '');
  const paperIds = S.papers.filter((p) => p.status === 'ready' && input?.paperIds?.includes(p.id)).map((p) => p.id);
  if (!name) throw new MarginError('EXAM', 'Give the exam a name.');
  if (!exam.validDate(date) || exam.daysUntil(date) < 0) throw new MarginError('EXAM', 'Pick today or a later date.');
  if (!paperIds.length) throw new MarginError('EXAM', 'Choose at least one paper.');
  let saved = input.id ? findExam(input.id) : null;
  if (!saved) {
    saved = { id: crypto.randomUUID(), results: [] };
    S.exams.push(saved);
  }
  Object.assign(saved, { name, date, paperIds });
  save();
  return saved.id;
}
function finishExam(id, answers) {
  const e = findExam(id);
  const valid = (Array.isArray(answers) ? answers : []).slice(0, exam.QUESTIONS).filter((a) => e.paperIds.includes(a.paperId) && Number.isInteger(a.ch));
  const chapters = new Map();
  for (const a of valid) {
    const key = `${a.paperId}:${a.ch}`;
    const c = chapters.get(key) ?? { paperId: a.paperId, ch: a.ch, right: 0, total: 0 };
    c.total++;
    if (a.right) c.right++;
    else if (a.card?.front) upsertCard(a.paperId, a.ch, `m${hash(String(a.card.front))}`, String(a.card.front), String(a.card.back), true);
    chapters.set(key, c);
  }
  const byWeakness = [...chapters.values()].sort((a, b) => a.right / a.total - b.right / b.total);
  const result = { at: Date.now(), right: valid.filter((a) => a.right).length, total: valid.length, weak: byWeakness.filter((c) => c.right < c.total).slice(0, 3) };
  e.results = [...e.results, result].slice(-10);
  S.profile.streak = srs.touchStreak(S.profile.streak);
  save();
  reportSoon();
  return { ...result, chapters: byWeakness };
}

// ---------- Study groups (src/main/groups.js) ----------
const groupsApi = groups.client(() => accessToken(), () => S.profile);
// Remembers whether this account is in a group, so study numbers are only ever sent by someone who is.
const groupResult = async (work) => {
  const list = await work;
  if (S.account) {
    S.account.inGroups = list.length > 0;
    save();
  }
  return list;
};
const group = (name) => handle((...args) => groupResult(groupsApi[name](...args)));
let reportTimer = null;
function reportSoon(delay = 20e3) {
  clearTimeout(reportTimer);
  if (!S.account?.inGroups) return;
  reportTimer = setTimeout(() => groupsApi.report().catch(() => {}), delay);
}

// ---------- Practice bank ----------
const loadBank = () => {
  try {
    return JSON.parse(localStorage.getItem(BANK_KEY)) ?? {};
  } catch {
    return {};
  }
};
const files = new Map();
async function bankFile(name) {
  if (!/^[a-z0-9-]{1,60}\.json$/.test(name)) throw new Error('bad bank file');
  if (!files.has(name)) files.set(name, fetch(BANK_URL + name).then((r) => (r.ok ? r.json() : Promise.reject(new Error('bank ' + r.status)))));
  return files.get(name).catch((e) => (files.delete(name), Promise.reject(e)));
}
async function questions(id) {
  const { exams } = bank.cleanIndex(await bankFile('index.json'));
  const exam = exams.find((x) => x.id === id);
  const chapters = exam ? exam.sets : exams.flatMap((x) => x.sets).filter((x) => x.id === id);
  if (!chapters.length) throw new Error('unknown set');
  const data = await Promise.all(chapters.map((c) => bankFile(c.file)));
  // The course pages travel with the questions; they are few and small.
  const qs = data.flatMap((f, i) => bank.cleanSet(f).map((q) => ({ ...q, set: chapters[i].id })));
  qs.lessons = data.flatMap((f) => bank.cleanLessons(f));
  return qs;
}
const guardBank = (fn) => async (...args) => {
  try {
    return ok(await fn(...args));
  } catch {
    return fail(offline('Steelfable'));
  }
};

// ---------- window.margin ----------
// Google Play does not allow an app to send people to another checkout: .store hides every .buy control.
const inStore = !!window.Capacitor?.isNativePlatform?.();
if (inStore) document.documentElement.classList.add('store');
// Reports of AI-written content share the practice bank's table and its 20-a-day limit.
async function reportAi(text) {
  const note = String(text).trim().slice(0, 300);
  let n = 5381;
  for (const c of note) n = (n * 33 + c.codePointAt(0)) >>> 0;
  const sent = await rpc('bank_report', { p_set: 'ai', p_question: `ai-${n.toString(36)}`, p_note: note }).catch((e) => {
    if (e.code === 'SERVER') return false;
    throw e;
  });
  if (!sent) throw new MarginError('WEB', 'Could not send the report. Write to support@steelfable.com.');
  return true;
}
const never = () => Promise.resolve(fail(new MarginError('WEB', 'This is part of the Margin app.')));
const open = (url) => () => (window.open(url, '_blank', 'noopener'), Promise.resolve(ok(null)));
const settingTypes = { sound: 'boolean', sync: 'boolean', motion: 'string', theme: 'string', language: 'string', dailyGoal: 'number', readingSize: 'string', confidence: 'boolean', autoContinue: 'boolean', levelLength: 'string', reviewSize: 'number', prepareAhead: 'boolean', reminder: 'boolean' };
const publicSettings = () => ({ ...S.settings });

async function pickFiles() {
  return new Promise((resolve) => {
    const input = Object.assign(document.createElement('input'), { type: 'file', multiple: true, accept: ACCEPTED.join(',') });
    input.onchange = () => resolve(ok([...input.files].map(token)));
    input.oncancel = () => resolve(ok([]));
    input.click();
  });
}

window.margin = {
  isWeb: true,
  reportAi: handle(reportAi),
  boot: handle(() => (syncSoon(1000), { settings: publicSettings(), profile: profileView(), papers: S.papers.map(publicPaper), languages: LANGUAGES, version: 'web', account: publicAccount() })),
  setSettings: handle((patch) => {
    for (const [k, v] of Object.entries(patch)) if (typeof v === settingTypes[k]) S.settings[k] = v;
    if (![10, 30, 50].includes(S.settings.reviewSize)) S.settings.reviewSize = 30;
    if (!LANGUAGES[S.settings.language]) S.settings.language = 'en';
    S.settings.dailyGoal = Math.min(500, Math.max(10, Math.round(S.settings.dailyGoal) || 60));
    save();
    if (patch.language && S.account) {
      S.accountLang = S.settings.language;
      accessToken().then((bearer) => auth('user', { data: { language: S.settings.language } }, bearer, 'PUT')).catch(() => {});
    }
    if (patch.sync === true) syncNow();
    if (patch.sync === false && S.account) rpc('sync_delete', {}).catch(() => {});
    return publicSettings();
  }),
  onSynced: (cb) => syncedListeners.add(cb),

  // Account
  sendCode: handle(async (email) => {
    const address = cleanEmail(email);
    await auth('otp', { email: address, create_user: true });
    return address;
  }),
  verifyCode: handle(async (email, code) => {
    const address = cleanEmail(email);
    const digits = String(code ?? '').replace(/\s/g, '');
    // Anything but digits is a password: only the Play review account has one, because it cannot read an email code.
    const password = String(code ?? '').trim();
    if (!/^\d{6,10}$/.test(digits) && password.length < 12) throw new MarginError('CODE', 'That code is wrong or has expired. Check it, or send a new one.');
    const r = /^\d{6,10}$/.test(digits) ? await auth('verify', { type: 'email', email: address, token: digits }) : await auth('token?grant_type=password', { email: address, password });
    S.account = { email: r.user?.email ?? address, session: sessionOf(r) };
    writeSession({ email: S.account.email, session: S.account.session });
    const other = claim();
    save();
    if (other) location.reload();
    else noteInvite();
    return publicAccount();
  }),
  signInWithGoogle: () => {
    const { Browser } = window.Capacitor?.Plugins ?? {};
    if (window.Capacitor?.isNativePlatform?.() && Browser) {
      const verifier = makeVerifier();
      localStorage.setItem('margin.verifier', verifier);
      challengeOf(verifier).then((c) => Browser.open({ url: 'https://steelfable.com/app/android-google.html?c=' + c }));
      return new Promise(() => {}); // the app comes back through appUrlOpen below
    }
    location.href = `${PROJECT}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(location.origin + location.pathname)}`;
    return new Promise(() => {}); // the page is leaving
  },
  cancelGoogle: () => {},
  onGoogleReturn: () => {},
  signOut: handle(async () => {
    const saved = S.account;
    S.account = null;
    writeSession(null);
    save();
    try {
      const fresh = await auth('token?grant_type=refresh_token', { refresh_token: saved.session.refresh_token });
      await auth('logout?scope=local', {}, fresh.access_token);
    } catch {
      /* signing out here works offline too */
    }
    return null;
  }),
  sync: handle(async () => {
    const saved = S.account;
    if (!saved) return { state: 'none' };
    try {
      const bearer = await accessToken();
      const found = await auth('user', null, bearer, 'GET');
      const [rows, usage] = await Promise.all([auth(`${PROJECT}/rest/v1/rpc/my_plans`, {}, bearer), limit.usage()]);
      if (S.account !== saved) return { state: 'changed' };
      S.pro = [...plan.describe(rows), ...(usage.unlimited ? [{ product: 'margin', expiresAt: null }] : [])];
      const name = typeof found?.user_metadata?.display_name === 'string' ? found.user_metadata.display_name.trim().slice(0, 40) : '';
      const email = found?.email || saved.email;
      if (name !== (saved.name ?? '') || email !== saved.email) {
        Object.assign(saved, { name, email });
        save();
      }
      // A language chosen on the account page, picked up once per change.
      const chosen = found?.user_metadata?.language;
      if (LANGUAGES[chosen] && chosen !== S.accountLang) {
        S.accountLang = chosen;
        if (chosen !== S.settings.language) {
          S.settings.language = chosen;
          save();
          dispatchEvent(new Event('margin-language'));
        }
      }
      return { state: 'ok', email, name, needsName: !name && !found?.user_metadata?.name_asked, plans: plan.describe(rows), unlimited: !!usage.unlimited };
    } catch (e) {
      if (S.account !== saved) return { state: 'changed' };
      if (!e.ended) throw e;
      S.account = null;
      writeSession(null);
      save();
      return { state: 'ended' };
    }
  }),
  saveName: handle(async (value) => {
    const first = value === null ? null : cleanName(value);
    if (first === '') throw new MarginError('NAME', 'Type your first name using letters only.');
    await auth('user', { data: { ...(first && { display_name: first }), name_asked: true } }, await accessToken(), 'PUT');
    return true;
  }),
  deleteAccount: handle(async () => {
    const saved = S.account;
    if (!saved) return null;
    const bearer = await accessToken();
    let result;
    try {
      result = await auth(`${PROJECT}/functions/v1/delete-account`, {}, bearer);
    } catch (e) {
      throw ['OFFLINE', 'RATE'].includes(e.code) ? e : new MarginError('SIGNIN', 'Could not delete your account. Try again in a minute.');
    }
    if (result?.deleted !== true) throw new MarginError('SIGNIN', 'Could not delete your account. Try again in a minute.');
    S.account = null;
    writeSession(null);
    save();
    return null;
  }),

  // Papers
  pickFiles,
  pathForFile: (file) => token(file),
  inspectFiles: handle((paths) =>
    [].concat(paths).slice(0, 50).map((p) => {
      const file = picked.get(p);
      const name = file?.name ?? String(p);
      try {
        if (!file) throw new MarginError('TYPE', 'Could not open this file. Add it again.');
        return { path: p, name, ...checkFile(file) };
      } catch (e) {
        return { path: p, name, error: e.message, errorKey: e.tkey ?? null, errorVars: e.vars ?? null };
      }
    }),
  ),
  addPaper: handle(addPaper),
  paperUsage: handle(() => limit.usage()),
  invite: handle(() => rpc('referral_code', { p_device: deviceKey() })),
  redeemInvite: handle((code) => rpc('referral_redeem', { p_code: String(code ?? '').slice(0, 20), p_device: deviceKey() })),
  getPaper: handle((id) => publicPaper(findPaper(id))),
  retryPaper: handle((id) => {
    const p = findPaper(id);
    if (p.status !== 'reading') runOutline(p);
    return publicPaper(p);
  }),
  removePaper: handle(async (id) => {
    findPaper(id);
    S.gone[id] = Date.now();
    S.papers = S.papers.filter((p) => p.id !== id);
    S.cards = S.cards.filter((c) => c.paperId !== id);
    S.removedCards = S.removedCards.filter((c) => !c.startsWith(`${id}:`));
    save();
    await delDoc(id);
    return profileView();
  }),
  onPaper: (cb) => {
    listeners.add(cb);
    return () => listeners.delete(cb);
  },

  // Levels and review
  getLevel: handle((id, index) => getLevel(id, index)),
  prefetchLevel: handle((id, index) => {
    if (S.settings.prepareAhead) getLevel(id, index).catch(() => {});
    return true;
  }),
  completeLevel: handle(completeLevel),
  gradeTeachBack: handle((id, index, prompt, answer) => {
    const paper = findPaper(id);
    const lv = paper.levels[index];
    return remote.grade({ chapter: paper.outline.chapters[index], keyPoints: lv.teachBack.keyPoints, prompt, answer: String(answer).slice(0, 4000) });
  }),
  dueCards: handle(dueCards),
  rateCard: handle(rateCard),
  cardPool: handle(() => [...S.cards].sort(() => Math.random() - 0.5).slice(0, 40).map((c) => ({ id: c.id, front: c.front, back: c.back }))),
  finishLightning: handle((score) => {
    const p = S.profile;
    const n = Math.max(0, Math.min(200, Math.round(score) || 0));
    const isBest = n > (p.bestLightning ?? 0);
    p.bestLightning = Math.max(p.bestLightning ?? 0, n);
    p.xp += n * 2;
    p.daily[srs.dayKey()] = (p.daily[srs.dayKey()] || 0) + n * 2;
    if (n) p.streak = srs.touchStreak(p.streak);
    save();
    reportSoon();
    return { profile: profileView(), isBest };
  }),
  profile: handle(profileView),
  listCards: handle(deckView),
  saveCard: handle((input) => {
    const front = String(input?.front ?? '').trim().slice(0, 300);
    const back = String(input?.back ?? '').trim().slice(0, 1000);
    if (!front || !back) throw new MarginError('CARD', 'A card needs a question and an answer.');
    if (input.id) {
      const card = S.cards.find((c) => c.id === input.id);
      if (!card) throw new MarginError('NOT_FOUND', 'That card is no longer in your deck.');
      Object.assign(card, { front, back });
    } else {
      const paperId = S.papers.some((p) => p.id === input.paperId) ? input.paperId : null;
      const now = Date.now();
      S.cards.push({ id: `own:${crypto.randomUUID()}`, paperId, chapter: null, front, back, ease: 2.5, interval: 0, reps: 0, due: now, created: now });
    }
    save();
    return deckView();
  }),
  removeCard: handle((id) => {
    if (S.cards.some((c) => c.id === id)) {
      S.cards = S.cards.filter((c) => c.id !== id);
      if (id.startsWith('own:')) S.gone[id] = Date.now();
      else S.removedCards.push(id);
      save();
    }
    return deckView();
  }),

  // Practice bank (no account needed)
  bankIndex: guardBank(async () => bank.cleanIndex(await bankFile('index.json'))),
  bankNext: guardBank(async (id, topic) => {
    const qs = await questions(id);
    const progress = Object.assign({}, ...Object.values(loadBank()));
    return {
      questions: bank.pick(qs, progress, { n: 10, topic: typeof topic === 'string' ? topic : null }),
      topics: [...new Set(qs.map((q) => q.topic))].map((t) => ({ topic: t, mastery: bank.mastery(qs, progress, t) })),
      summary: bank.summary(qs, progress),
      lessons: qs.lessons,
    };
  }),
  markAnswer: handle((job) => remote.mark({ prompt: String(job.prompt), model: job.model, points: job.points, answer: String(job.answer).slice(0, 3000) })),
  bankPaper: guardBank(async (file) => {
    const paper = bank.cleanPaper(await bankFile(String(file)));
    if (!paper) throw new Error('bad paper');
    return paper;
  }),
  bankSet: guardBank(async (id) => {
    const qs = await questions(id);
    return { questions: [...qs], lessons: qs.lessons, summary: bank.summary(qs, Object.assign({}, ...Object.values(loadBank()))) };
  }),
  bankAnswer: (id, qid, correct) => {
    if (typeof id === 'string' && typeof qid === 'string') {
      const all = loadBank();
      const mine = (all[id] ??= {});
      mine[qid] = bank.record(mine[qid], correct === true);
      try {
        localStorage.setItem(BANK_KEY, JSON.stringify(all));
      } catch {}
    }
    return Promise.resolve(ok(null));
  },
  bankReport: handle(async (set, question, note) => {
    const sentIt = await rpc('bank_report', { p_set: set, p_question: question, p_note: String(note ?? '').slice(0, 300) }).catch((e) => {
      if (e.code === 'SERVER') return false;
      throw e;
    });
    if (!sentIt) throw new MarginError('WEB', 'Could not send the report. Write to support@steelfable.com.');
    return true;
  }),

  // Parts of the desktop app that have no meaning in a browser
  listExams: handle(listExams),
  saveExam: handle(proOnly('Exam mode is part of Steelfable Pro.', saveExam)),
  removeExam: handle((id) => {
    S.gone[id] = Date.now();
    S.exams = S.exams.filter((e) => e.id !== id);
    save();
    return true;
  }),
  examQuestions: handle(proOnly('Exam mode is part of Steelfable Pro.', (id) => exam.pickQuestions(findExam(id), S.papers))),
  finishExam: handle(finishExam), // not guarded: an exam already taken is never thrown away
  proCheck: handle((route) => (['exams', 'dump'].includes(route?.name) ? proLocked() : false)),
  listGroups: group('list'),
  createGroup: group('create'),
  joinGroup: group('join'),
  updateGroup: group('update'),
  renameInGroup: group('rename'),
  leaveGroup: group('leave'),
  removeGroupMember: group('removeMember'),
  replaceGroupCode: group('replaceCode'),
  deleteGroup: group('remove'),
  exportCards: never,
  openData: never,
  checkUpdate: handle(() => null),
  installUpdate: never,
  onUpdate: () => {},
  onOpenReview: () => {},
  onFullScreen: () => {},
  toggleFullScreen: () => {},
  openPricing: inStore ? never : open('/pricing/'),
  openTerms: open('/terms/'),
  openPrivacy: open('/privacy/'),
  openWebsite: inStore ? never : open('/margin/'),
  openSupport: () => (location.href = 'mailto:support@steelfable.com'),
};

// On a phone the bottom bar scrolls sideways, and it is redrawn on each screen: bring the current place back into view.
const sidebar = document.getElementById('sidebar');
if (sidebar) new MutationObserver(() => {
  const nav = sidebar.querySelector('.nav');
  const here = nav?.querySelector('[aria-current="page"]');
  if (here) nav.scrollLeft = here.offsetLeft - (nav.clientWidth - here.offsetWidth) / 2;
}).observe(sidebar, { childList: true, subtree: true, attributeFilter: ['aria-current'] });
