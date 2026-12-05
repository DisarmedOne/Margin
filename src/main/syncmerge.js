// Merges two copies of a learner's study (this device's and the account's) into one. Pure functions, no Electron.
// The same file runs in the browser (build/make-web.mjs wraps it), so both apps merge the same way.
// A copy is { profile, papers, cards, removedCards, exams, gone }. `gone` maps the id of something deleted to when.

const MERGED = ['profile', 'papers', 'cards', 'removedCards', 'exams', 'gone'];

// What leaves this device: only the parts that are kept in sync.
const pick = (state) => Object.fromEntries(MERGED.map((k) => [k, state[k]]));

const byId = (list) => new Map((list ?? []).map((x) => [x.id, x]));

function profile(a, b) {
  const [more, less] = (a.xp ?? 0) >= (b.xp ?? 0) ? [a, b] : [b, a];
  const daily = { ...less.daily };
  for (const [day, n] of Object.entries(more.daily ?? {})) daily[day] = Math.max(daily[day] ?? 0, n);
  const streak = (a.streak?.last ?? '') >= (b.streak?.last ?? '') ? a.streak : b.streak;
  return { ...less, ...more, daily, streak, bestLightning: Math.max(a.bestLightning ?? 0, b.bestLightning ?? 0) || undefined };
}

// The copy that has been studied more wins; a tie keeps the one that is due later.
const card = (a, b) => ((a.reps ?? 0) !== (b.reps ?? 0) ? ((a.reps ?? 0) > (b.reps ?? 0) ? a : b) : (a.due ?? 0) >= (b.due ?? 0) ? a : b);

function paper(a, b) {
  const [first, second] = a.status === 'ready' || b.status !== 'ready' ? [a, b] : [b, a];
  const progress = { ...second.progress };
  for (const [ch, p] of Object.entries(first.progress ?? {})) if (!progress[ch] || (p.plays ?? 0) >= (progress[ch].plays ?? 0)) progress[ch] = p;
  return {
    ...second,
    ...first,
    outline: first.outline ?? second.outline,
    levels: { ...second.levels, ...first.levels },
    progress,
    touchedAt: Math.max(a.touchedAt ?? 0, b.touchedAt ?? 0),
  };
}

function exam(a, b) {
  const results = [...new Map([...(a.results ?? []), ...(b.results ?? [])].map((r) => [r.at, r])).values()].sort((x, y) => x.at - y.at).slice(-10);
  return { ...b, ...a, results };
}

function union(x, y, both) {
  const out = byId(x);
  for (const item of y ?? []) out.set(item.id, out.has(item.id) ? both(out.get(item.id), item) : item);
  return out;
}

// Returns the merged copy. Deleting wins over everything: a deleted paper or card does not come back from the other side.
function merge(mine, theirs) {
  const gone = { ...theirs.gone, ...mine.gone };
  for (const [id, at] of Object.entries(theirs.gone ?? {})) gone[id] = Math.max(at, mine.gone?.[id] ?? 0);
  const kept = (map) => [...map.values()].filter((x) => !(x.id in gone));
  const removedCards = [...new Set([...(mine.removedCards ?? []), ...(theirs.removedCards ?? [])])];
  return {
    profile: profile(mine.profile ?? {}, theirs.profile ?? {}),
    papers: kept(union(mine.papers, theirs.papers, paper)).sort((x, y) => (y.addedAt ?? 0) - (x.addedAt ?? 0)),
    cards: kept(union(mine.cards, theirs.cards, card)).filter((c) => !removedCards.includes(c.id)),
    removedCards,
    exams: kept(union(mine.exams, theirs.exams, exam)),
    gone,
  };
}

// True when the two copies already say the same thing, so nothing needs saving.
const same = (a, b) => JSON.stringify(pick(a)) === JSON.stringify(pick(b));

module.exports = { merge, pick, same, MERGED };
