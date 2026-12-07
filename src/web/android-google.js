// Opened in Chrome by the Android app: Google refuses sign-in inside an app's own web view. The flag tells the
// page Google returns to (shim.js) to hand the session back to the app instead of keeping it in Chrome.
const challenge = new URLSearchParams(location.search).get('c') ?? '';
if (/^[A-Za-z0-9_-]{43}$/.test(challenge)) {
  localStorage.setItem('margin.android', '1');
  location.replace('https://xtptqrzjiqstyxuoglbq.supabase.co/auth/v1/authorize?provider=google&code_challenge_method=s256&code_challenge=' + challenge + '&redirect_to=' + encodeURIComponent('https://steelfable.com/app/'));
}
