// One round of keeping a device and the account's saved study together (supabase/sync.sql). No Electron.
// `rpc(name, args)` calls the database. `local()` gives this device's copy, `apply(merged)` stores the merged one.
const { merge, pick, same } = require('./syncmerge');

const TRIES = 3;

// Only papers that are finished are shared; one still being read, or that failed, stays on this device.
const outgoing = (state) => ({ ...pick(state), papers: state.papers.filter((p) => p.status === 'ready') });

async function run({ rpc, local, apply }) {
  let remote = await rpc('sync_get', {});
  for (let i = 0; i < TRIES; i++) {
    const mine = outgoing(local());
    const merged = remote ? merge(mine, remote.data) : mine;
    if (!same(merged, mine)) await apply(merged);
    if (remote && same(merged, remote.data)) return { saved: false };
    const r = await rpc('sync_put', { p_data: merged, p_base: remote?.version ?? 0 });
    if (r?.error === 'big') return { saved: false, tooBig: true };
    if (r?.error === 'newer') {
      remote = { version: r.version, data: r.data };
      continue; // someone saved while we were merging: merge theirs in and try again
    }
    return { saved: true };
  }
  return { saved: false, busy: true };
}

module.exports = { run, outgoing };
