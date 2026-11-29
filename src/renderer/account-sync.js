// Keeps one up-to-date picture of the signed-in account for the sidebar and Settings.
// It asks again when the window is looked at and every few minutes. No imports, so it can be tested.
export function makeAccountSync({ who, fetch, onChange, onEnded, now = Date.now, gap = 15000 }) {
  const listeners = new Set();
  let state = { who: '', status: 'none' };
  let running = null;
  let last = -Infinity;
  const set = (next) => {
    state = next;
    onChange(state);
    for (const listen of listeners) listen(state);
  };

  function run({ force = false } = {}) {
    const email = who();
    if (!email) {
      if (state.status !== 'none') set({ who: '', status: 'none' });
      return Promise.resolve();
    }
    if (email !== state.who) {
      running = null;
      last = -Infinity;
      set({ who: email, status: 'loading' });
    }
    if (running) return running;
    if (!force && now() - last < gap) return Promise.resolve();
    last = now();
    if (state.status === 'error') set({ who: email, status: 'loading' });
    const mine = (running = (async () => {
      try {
        const answer = await fetch();
        if (who() !== email) return;
        if (answer.state === 'ok') set({ who: answer.email, status: 'ok', data: answer });
        else if (answer.state === 'ended') {
          set({ who: '', status: 'none' });
          onEnded();
        }
      } catch (error) {
        // The last good answer stays on screen while the server can't be reached.
        if (who() === email && state.status !== 'ok') set({ who: email, status: 'error', error });
      }
    })().finally(() => {
      if (running === mine) running = null;
    }));
    return mine;
  }

  return {
    run,
    // Calls back now and on every change. Returns how to stop.
    subscribe(listen) {
      listeners.add(listen);
      listen(state);
      return () => listeners.delete(listen);
    },
    watch(target = window) {
      target.addEventListener('focus', () => run());
      setInterval(() => run(), 3 * 60e3);
    },
  };
}
