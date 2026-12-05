// The "Sync across devices" control in Indent's and Fluent's Settings (web). X is window.indent or window.fluent.
export function syncControl(h, t, X) {
  let on = false;
  const note = h('p.small.ink', { role: 'status' }, '');
  const btn = h('button.btn.sm.secondary', { type: 'button' }, t('Turn on'));
  const show = (s) => {
    on = s.on;
    btn.textContent = on ? t('Turn off') : t('Turn on');
    note.textContent = s.error ? t('Could not sync. It tries again after your next lesson.') : on ? (s.at ? t('Up to date.') : t('On.')) : t('Off on this device.');
  };
  X.syncStatus().then((r) => r.ok && show(r.data));
  btn.onclick = async () => {
    btn.disabled = true;
    note.textContent = t('Syncing…');
    const r = await X.setSync(!on);
    btn.disabled = false;
    if (r.ok) show(r.data);
    else note.textContent = r.error?.message ?? t('Could not sync. It tries again after your next lesson.');
  };
  return h('div.stack', { style: '--gap: var(--s3)' }, h('div', {}, btn), note);
}
