// Opened in Chrome by the Android app: Google refuses sign-in inside an app's own web view. The flag tells the
// page Google returns to (shim.js) to hand the session back to the app instead of keeping it in Chrome.
localStorage.setItem('margin.android', '1');
location.replace('https://xtptqrzjiqstyxuoglbq.supabase.co/auth/v1/authorize?provider=google&redirect_to=' + encodeURIComponent('https://steelfable.com/app/'));
