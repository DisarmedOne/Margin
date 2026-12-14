// The Dutch pass rules (uitslagregel) for the final exam, as far as grades decide them. Pure functions.
// shortcut: leaves out LO/kunstvakken "voldoende", the combination mark's parts and resits; the page says so.

// Half up, on the unrounded number. 1e-9 keeps 5.45 + 0.05 from landing just under.
const roundHalfUp = (x) => Math.floor(x + 0.5 + 1e-9);

// The final mark of one subject. Without a central exam the school exam mark is the final mark.
export function finalMark(se, ce) {
  if (se == null) return null;
  return roundHalfUp(ce == null ? se : (se + ce) / 2);
}

// The lowest central exam mark (one decimal) that gives at least `target` as final mark, or null if 10 is not enough.
export function needed(se, target) {
  const ce = Math.ceil((2 * target - 1 - se) * 10 - 1e-9) / 10;
  if (ce > 10) return null;
  return Math.max(1, ce);
}

const isCore = (name, level) => {
  const n = name.trim().toLowerCase();
  if (n.startsWith('nederlands')) return 'nl';
  if (level === 'havo' || level === 'vwo') return n.startsWith('engels') ? 'en' : n.startsWith('wiskunde') ? 'wi' : null;
  return null;
};

// subjects: [{ name, se, ce, exam }]. exam false means no central exam (the school exam is the final mark).
// Returns { done, passed, reasons } where done is false while a mark is missing.
export function outcome(level, subjects) {
  const list = subjects.filter((s) => s.name?.trim());
  const marks = list.map((s) => ({ ...s, final: finalMark(s.se, s.exam === false ? null : s.ce) }));
  if (!marks.length || marks.some((s) => s.final == null || (s.exam !== false && s.ce == null))) return { done: false, passed: false, reasons: [] };
  const reasons = [];
  const finals = marks.map((s) => s.final);
  const fives = finals.filter((m) => m === 5).length;
  const fours = finals.filter((m) => m === 4).length;
  const low = finals.filter((m) => m <= 3).length;
  const rest = finals.length - fives - fours - low;
  const avg = finals.reduce((a, b) => a + b, 0) / finals.length;
  const sevens = finals.some((m) => m >= 7);
  if (low) reasons.push('low');

  if (level === 'havo' || level === 'vwo') {
    const ces = marks.filter((s) => s.exam !== false).map((s) => s.ce);
    if (ces.length && ces.reduce((a, b) => a + b, 0) / ces.length < 5.5) reasons.push('ce-average');
    const core = marks.filter((s) => isCore(s.name, level)).map((s) => s.final);
    if (core.some((m) => m < 5) || core.filter((m) => m === 5).length > 1) reasons.push('core');
    const ok =
      fives + fours === 0 ||
      (fives === 1 && fours === 0) ||
      (fours === 1 && fives === 0 && avg >= 6) ||
      (fives + fours === 2 && fours <= 1 && avg >= 6);
    if (!ok || rest + fives + fours !== finals.length) reasons.push('marks');
  } else {
    const dutch = marks.find((s) => isCore(s.name, level) === 'nl');
    if (dutch && dutch.final < 5) reasons.push('dutch');
    const ok =
      fives + fours === 0 ||
      (fives === 1 && fours === 0) ||
      (fours === 1 && fives === 0 && sevens) ||
      (fives === 2 && fours === 0 && sevens);
    if (!ok) reasons.push('marks');
  }
  return { done: true, passed: reasons.length === 0, reasons: [...new Set(reasons)], average: Math.round(avg * 10) / 10 };
}
