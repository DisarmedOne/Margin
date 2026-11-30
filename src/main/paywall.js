// Pro-only features lock only once Pro is for sale. steelfable.com/paywall.json says when, so nothing
// is locked while there is no way to buy, and no app update is needed on the day sales open.
// state is the app's saved data: state.sale (what the website last said) and state.pro (plans last seen).
const SALE = 'https://steelfable.com/paywall.json';
const SLACK = 3 * 864e5; // a renewal that is noticed late, for example on a computer that was offline

const holds = (held, product, now = Date.now()) =>
  !!held?.some((p) => p?.product === product && (p.expiresAt === null || new Date(p.expiresAt).getTime() + (p.renews ? SLACK : 0) > now));

const locked = (state, product, now) => state.sale === true && !holds(state.pro, product, now);

// A website that cannot be reached, or answers with anything else, changes nothing.
async function refresh(state, save, get = fetch) {
  try {
    const res = await get(SALE, { cache: 'no-store', signal: AbortSignal.timeout(8000) });
    if (!res.ok) return;
    const { on } = await res.json();
    if (typeof on !== 'boolean' || on === !!state.sale) return;
    state.sale = on;
    await save();
  } catch {
    /* offline: the last answer stands */
  }
}

module.exports = { holds, locked, refresh };
