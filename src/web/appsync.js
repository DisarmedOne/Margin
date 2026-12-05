// Opt-in sync of Indent's and Fluent's progress across devices (supabase/app-sync.sql). One document per account and
// app. Merging never loses progress: the further-along side wins each item, and counters take the larger value.
import { PROJECT, KEY } from './shared.js';
import { readSession } from './session.js';

const TRIES = 3;
const num = (x) => (typeof x === 'number' ? x : 0);
const maxNum = (a, b) => Math.max(num(a), num(b));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// The item that is further along: more repetitions, then more practice, then the later one.
const score = (x) => [num(x?.reps), num(x?.n), num(x?.last)];
const further = (a, b) => {
  if (!a) return b;
  if (!b) return a;
  const [sa, sb] = [score(a), score(b)];
  for (let i = 0; i < 3; i++) if (sa[i] !== sb[i]) return sa[i] > sb[i] ? a : b;
  return a;
};
const mergeMap = (a = {}, b = {}, pick) => {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = k in out ? pick(out[k], v) : v;
  return out;
};
const mergeProgress = (a, b) => ({
  ...a,
  ...b,
  done: maxNum(a.done, b.done) || undefined,
  placed: a.placed || b.placed || undefined,
  xp: maxNum(a.xp, b.xp),
  steps: mergeMap(a.steps, b.steps, (x, y) => (x?.right && !y?.right ? x : y?.right && !x?.right ? y : maxNum(x?.hints, y?.hints) > maxNum(y?.hints, x?.hints) ? y : x)),
});
const mergeProfile = (a = {}, b = {}) => {
  const out = { ...a, ...b };
  for (const k of Object.keys(out)) if (typeof out[k] === 'number') out[k] = maxNum(a[k], b[k]);
  out.daily = mergeMap(a.daily, b.daily, maxNum);
  out.challenges = { ...a.challenges, ...b.challenges };
  const [sa, sb] = [a.streak ?? { count: 0, last: null }, b.streak ?? { count: 0, last: null }];
  out.streak = (sa.last ?? '') > (sb.last ?? '') ? sa : (sb.last ?? '') > (sa.last ?? '') ? sb : sa.count >= sb.count ? sa : sb;
  return out;
};
const mergeCommon = (a, b) => ({
  profile: mergeProfile(a.profile, b.profile),
  progress: mergeMap(a.progress, b.progress, mergeProgress),
  position: mergeMap(a.position, b.position, maxNum),
  started: mergeMap(a.started, b.started, (x, y) => Math.min(x, y)),
  onboarding: { ...a.onboarding, ...b.onboarding, done: !!(a.onboarding?.done || b.onboarding?.done), firstWin: !!(a.onboarding?.firstWin || b.onboarding?.firstWin) },
});

// What leaves this device: progress only. Settings, the sign-in and the plan stay here.
const PICK = {
  fluent: ['profile', 'progress', 'position', 'started', 'words', 'onboarding'],
  indent: ['profile', 'progress', 'position', 'started', 'concepts', 'cards', 'drafts', 'playground', 'onboarding'],
};
export const pick = (app, state) => Object.fromEntries(PICK[app].map((k) => [k, state[k]]));

export function merge(app, a, b) {
  const out = mergeCommon(a, b);
  if (app === 'fluent') out.words = mergeMap(a.words, b.words, further);
  else {
    out.concepts = mergeMap(a.concepts, b.concepts, further);
    const cards = new Map();
    for (const c of [...(a.cards ?? []), ...(b.cards ?? [])]) cards.set(c.id, further(cards.get(c.id), c));
    out.cards = [...cards.values()];
    out.drafts = { ...b.drafts, ...a.drafts };
    out.playground = { ...b.playground, ...a.playground };
  }
  return out;
}

// ---------- talking to the database ----------
async function rpc(name, args) {
  const saved = readSession();
  if (!saved) throw new Error('signin');
  const res = await fetch(`${PROJECT}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { apikey: KEY, 'content-type': 'application/json', authorization: `Bearer ${saved.session.access_token}` },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(30e3),
  });
  if (!res.ok) throw new Error(`sync ${res.status}`);
  return res.status === 204 ? null : res.json();
}

// One round: merge this device with the account's copy and save the result. local() is the app's state,
// apply(merged) puts the merged progress back into it. `token` makes sure the access token is fresh first.
export async function runSync({ app, local, apply, token }) {
  await token();
  let remote = await rpc('app_sync_get', { p_app: app });
  for (let i = 0; i < TRIES; i++) {
    const mine = pick(app, local());
    const merged = remote ? merge(app, mine, remote.data) : mine;
    if (!same(merged, mine)) await apply(merged);
    if (remote && same(merged, remote.data)) return { saved: false };
    const r = await rpc('app_sync_put', { p_app: app, p_data: merged, p_base: remote?.version ?? 0 });
    if (r?.error === 'big') return { saved: false, tooBig: true };
    if (r?.error === 'newer') {
      remote = { version: r.version, data: r.data };
      continue;
    }
    return { saved: true };
  }
  return { saved: false, busy: true };
}

export const removeSynced = (app) => rpc('app_sync_delete', { p_app: app });

// The switch in Settings and the timing. The choice is kept per device. `touch()` is called after progress is saved.
export function syncControl({ app, local, apply, token }) {
  const flag = `${app}.sync`;
  // Sync starts on for someone new, with no progress yet. Anyone who already used the app keeps what they chose (off unless they switched it on).
  if (localStorage.getItem(flag) === null && !Object.keys(local()?.progress ?? {}).length) localStorage.setItem(flag, 'on');
  const on = () => localStorage.getItem(flag) === 'on';
  let timer = null;
  let running = null;
  let last = { at: null, error: null };
  async function now() {
    if (!on() || !readSession()) return last;
    running ??= runSync({ app, local, apply, token })
      .then((r) => (last = { at: Date.now(), error: null, ...r }))
      .catch((e) => (last = { at: last.at, error: String(e?.message ?? e) }))
      .finally(() => (running = null));
    return running;
  }
  return {
    on,
    status: () => ({ on: on(), signedIn: !!readSession(), ...last }),
    now,
    touch() {
      if (!on()) return;
      clearTimeout(timer);
      timer = setTimeout(now, 4000);
    },
    async set(value) {
      if (value) {
        localStorage.setItem(flag, 'on');
        await now();
      } else {
        localStorage.removeItem(flag);
        clearTimeout(timer);
        await removeSynced(app).catch(() => {});
      }
      return this.status();
    },
  };
}
