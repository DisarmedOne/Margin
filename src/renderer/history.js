// Where Back and Forward go. Pure, so it can be tested without a window.
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function makeHistory(max = 50) {
  let list = [];
  let at = -1;
  // The next page that way that still exists, or -1. A copy of the current page doesn't count.
  const find = (step, alive) => {
    for (let i = at + step; list[i]; i += step) if (alive(list[i]) && !same(list[i], list[at])) return i;
    return -1;
  };
  return {
    visit(route) {
      if (at >= 0 && same(list[at], route)) return;
      list = [...list.slice(0, at + 1), { ...route }].slice(-max);
      at = list.length - 1;
    },
    can: (step, alive = () => true) => find(step, alive) >= 0,
    move(step, alive = () => true) {
      const i = find(step, alive);
      if (i < 0) return null;
      at = i;
      return { ...list[i] };
    },
  };
}
