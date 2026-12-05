// One sign-in for Margin, Indent and Fluent on the web: they share this entry in the browser's storage,
// so signing in to one signs in to all. Renewing a session replaces its refresh token, so every app reads
// the entry again before using it, never a copy of its own.
const KEY = 'steelfable.web.session';

export const readSession = () => {
  try {
    const found = JSON.parse(localStorage.getItem(KEY));
    return found?.email && found.session?.access_token ? found : null;
  } catch {
    return null;
  }
};
export const writeSession = (value) => {
  try {
    if (value) localStorage.setItem(KEY, JSON.stringify(value));
    else localStorage.removeItem(KEY);
  } catch {
    /* storage blocked: signed in until the page closes */
  }
};

// Signed in or out in another tab: every open Steelfable page follows.
addEventListener('storage', (e) => {
  if (e.key === KEY) location.reload();
});
