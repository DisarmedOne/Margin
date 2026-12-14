// This computer's own id, for invites: an account that was first used on a device cannot be invited
// on it again (supabase/papers.sql). Only a scrambled form leaves the computer. Reinstalling Margin keeps
// the id; reinstalling the system changes it.
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const { execFile } = require('node:child_process');

const run = (file, args) =>
  new Promise((done) => execFile(file, args, { timeout: 5e3, windowsHide: true }, (e, out) => done(e ? '' : String(out))));

async function machineId(platform = process.platform) {
  if (platform === 'win32') return run('reg', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid']).then((o) => o.match(/MachineGuid\s+REG_SZ\s+(\S+)/)?.[1] ?? null);
  if (platform === 'darwin') return run('ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice']).then((o) => o.match(/"IOPlatformUUID" = "([^"]+)"/)?.[1] ?? null);
  return fs.readFile('/etc/machine-id', 'utf8').then((t) => t.trim() || null, () => null);
}

// `fallback()` gives a random id kept by the app, for a computer whose own id cannot be read.
async function deviceKey(fallback) {
  const id = (await machineId()) ?? fallback();
  return crypto.createHash('sha256').update(`margin-device|${id}`).digest('hex');
}

module.exports = { deviceKey, machineId };
