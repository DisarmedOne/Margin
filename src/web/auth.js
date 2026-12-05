// Steelfable account calls for the web versions of Indent and Fluent, as src/main/account.js, sync.js and the
// account handlers in their main.js. The sign-in itself lives in session.js and is shared with Margin.
import { readSession, writeSession } from './session.js';

export const PROJECT = 'https://xtptqrzjiqstyxuoglbq.supabase.co';
export const KEY = 'sb_publishable_31IoDX-Xw8Y1EJvAHLccPg_xNmH83Aj';
const ENDED = ['session_not_found', 'session_expired', 'user_not_found', 'user_banned', 'refresh_token_not_found', 'refresh_token_already_used'];

const cleanName = (value) => {
  const name = String(value ?? '').trim().replace(/\s+/g, ' ');
  return /^[\p{L}\p{M}' ’-]{1,40}$/u.test(name) ? name : '';
};

// Err(code, message, vars) makes the app's own error type. state() is the app's saved state, describe(rows) the plan reader.
export function makeAccount({ Err, state, save, describe, product }) {
  const offline = () => new Err('OFFLINE', 'Cannot reach {name}. Check your internet connection.', { name: 'Steelfable' });
  const expired = () => new Err('SIGNIN', 'Your sign-in has expired. Sign out, then sign in again.');

  async function call(path, body, bearer, method = 'POST') {
    let res;
    try {
      res = await fetch(path.startsWith('https://') ? path : `${PROJECT}/auth/v1/${path}`, {
        method,
        headers: { apikey: KEY, 'content-type': 'application/json', ...(bearer && { authorization: `Bearer ${bearer}` }) },
        ...(method !== 'GET' && { body: JSON.stringify(body ?? {}) }),
        signal: AbortSignal.timeout(30e3),
      });
    } catch {
      throw offline();
    }
    if (res.ok) return res.status === 204 ? null : res.json();
    const answer = await res.json().catch(() => null);
    const code = answer?.error_code ?? '';
    let error;
    if (res.status === 429) error = new Err('RATE', 'Too many tries. Wait a minute, then try again.');
    else if (res.status >= 500) error = new Err('SERVER', '{name} is having trouble right now. Try again in a minute.', { name: 'Steelfable' });
    else if (code === 'otp_expired' || (path === 'verify' && res.status === 403)) error = new Err('CODE', 'That code is wrong or has expired. Check it, or send a new one.');
    else if (code === 'email_address_invalid') error = new Err('EMAIL', 'Enter a valid email address.');
    else error = new Err('SIGNIN', 'Sign-in failed: {detail}', { detail: answer?.msg ?? answer?.message ?? `HTTP ${res.status}` });
    if (ENDED.includes(code)) error.ended = true;
    throw error;
  }

  const cleanEmail = (email) => {
    const value = String(email ?? '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) throw new Err('EMAIL', 'Enter a valid email address.');
    return value;
  };
  const sessionOf = (r) => ({ access_token: r.access_token, refresh_token: r.refresh_token, expires_at: r.expires_at });

  // Google returns here with the session in the address (Supabase's implicit flow); this page's address must be
  // on the project's Redirect URLs list. The session is saved and removed from the address.
  {
    const back = new URLSearchParams(location.hash.slice(1));
    if (back.get('access_token') || back.get('error')) {
      history.replaceState(null, '', location.pathname + location.search);
      try {
        const access = back.get('access_token');
        const claims = JSON.parse(atob(access.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
        if (claims.email && back.get('refresh_token')) writeSession({ email: claims.email, session: { access_token: access, refresh_token: back.get('refresh_token'), expires_at: Number(back.get('expires_at')) || claims.exp } });
      } catch {
        /* a failed sign-in leaves the sign-in screen as it was */
      }
    }
  }

  let renewing = null;
  async function accessToken() {
    const saved = readSession();
    if (!saved) throw expired();
    if (saved.session.expires_at * 1000 > Date.now() + 60e3) return saved.session.access_token;
    renewing ??= (async () => {
      try {
        const fresh = sessionOf(await call('token?grant_type=refresh_token', { refresh_token: saved.session.refresh_token }));
        writeSession({ email: saved.email, session: fresh });
        return fresh.access_token;
      } catch (e) {
        if (['OFFLINE', 'SERVER', 'RATE'].includes(e.code)) throw e;
        throw Object.assign(expired(), { ended: !!e.ended });
      } finally {
        renewing = null;
      }
    })();
    return renewing;
  }

  const current = () => {
    const s = readSession();
    return s ? { email: s.email, name: state().account?.name ?? '' } : null;
  };
  const rpc = async (name, args = {}) => call(`${PROJECT}/rest/v1/rpc/${name}`, args, await accessToken());

  return {
    accessToken,
    rpc,
    current,
    handlers: {
      sendCode: async (email) => {
        const address = cleanEmail(email);
        await call('otp', { email: address, create_user: true });
        return address;
      },
      verifyCode: async (email, code) => {
        const address = cleanEmail(email);
        const digits = String(code ?? '').replace(/\s/g, '');
        if (!/^\d{6,10}$/.test(digits)) throw new Err('CODE', 'That code is wrong or has expired. Check it, or send a new one.');
        const r = await call('verify', { type: 'email', email: address, token: digits });
        writeSession({ email: r.user?.email ?? address, session: sessionOf(r) });
        delete state().pro;
        state().account = { email: r.user?.email ?? address, name: '' };
        await save();
        return current();
      },
      signInWithGoogle: () => {
        location.href = `${PROJECT}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(location.origin + location.pathname)}`;
        return new Promise(() => {}); // the page is leaving
      },
      signOut: async () => {
        const saved = readSession();
        writeSession(null);
        delete state().pro;
        delete state().account;
        await save();
        try {
          const fresh = await call('token?grant_type=refresh_token', { refresh_token: saved.session.refresh_token });
          await call('logout?scope=local', {}, fresh.access_token);
        } catch {
          /* signing out here works offline too */
        }
        return null;
      },
      sync: async () => {
        const saved = readSession();
        if (!saved) return { state: 'none' };
        try {
          const bearer = await accessToken();
          const found = await call('user', null, bearer, 'GET');
          const rows = await call(`${PROJECT}/rest/v1/rpc/my_plans`, {}, bearer);
          if (readSession()?.email !== saved.email) return { state: 'changed' };
          const name = typeof found?.user_metadata?.display_name === 'string' ? found.user_metadata.display_name.trim().slice(0, 40) : '';
          const plans = describe(rows);
          state().account = { email: found?.email || saved.email, name };
          state().pro = plans;
          await save();
          return { state: 'ok', email: state().account.email, name, needsName: !name && !found?.user_metadata?.name_asked, plans, unlimited: false };
        } catch (e) {
          if (!e.ended) throw e;
          writeSession(null);
          delete state().account;
          await save();
          return { state: 'ended' };
        }
      },
      saveName: async (value) => {
        const first = value === null ? null : cleanName(value);
        if (first === '') throw new Err('NAME', 'Type your first name using letters only.');
        await call('user', { data: { ...(first && { display_name: first }), name_asked: true } }, await accessToken(), 'PUT');
        return true;
      },
      deleteAccount: async () => {
        if (!readSession()) return null;
        let result;
        try {
          result = await call(`${PROJECT}/functions/v1/delete-account`, {}, await accessToken());
        } catch (e) {
          throw ['OFFLINE', 'RATE'].includes(e.code) ? e : new Err('SIGNIN', 'Could not delete your account. Try again in a minute.');
        }
        if (result?.deleted !== true) throw new Err('SIGNIN', 'Could not delete your account. Try again in a minute.');
        writeSession(null);
        delete state().account;
        await save();
        return null;
      },
    },
  };
}
