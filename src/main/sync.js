// One look at the server: is this sign-in still accepted, and what does the account hold now?
const { describe } = require('./plan');

// The name set on steelfable.com/account.
const nameOf = (user) => {
  const name = user?.user_metadata?.display_name;
  return typeof name === 'string' ? name.trim().slice(0, 40) : '';
};

// A typed first name, tidied. Empty when it isn't one: only letters, spaces, hyphens and apostrophes.
const cleanName = (value) => {
  const name = String(value ?? '').trim().replace(/\s+/g, ' ');
  return /^[\p{L}\p{M}' \u2019-]{1,40}$/u.test(name) ? name : '';
};

// current: the saved account, or null. forget: removes it from this computer.
// Anything but a clear "this sign-in has ended" is thrown, and nobody is signed out for it.
async function check({ current, token, user, plans, unlimited = async () => false, save, forget }) {
  const saved = current();
  if (!saved) return { state: 'none' };
  try {
    const access = await token();
    const found = await user(access);
    const [rows, free] = await Promise.all([plans(access), unlimited()]);
    // Signed out, or someone else signed in, while we were asking.
    if (current() !== saved) return { state: 'changed' };
    const name = nameOf(found);
    const email = found?.email || saved.email;
    if (name !== (saved.name ?? '') || email !== saved.email) {
      Object.assign(saved, { name, email });
      await save();
    }
    // Nobody has answered the first-name question for this account yet.
    const needsName = !name && !found?.user_metadata?.name_asked;
    return { state: 'ok', email, name, needsName, plans: describe(rows), unlimited: free };
  } catch (e) {
    if (current() !== saved) return { state: 'changed' };
    if (!e.ended) throw e;
    await forget();
    return { state: 'ended' };
  }
}

module.exports = { check, cleanName };
