// What Settings shows about Pro: which apps the account has it for, and how long each plan has left.
const APPS = ['margin', 'indent', 'fluent'];
const midnight = (d) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());

// rows is what the database function my_plans() returns: the plans that are running now.
// daysLeft counts calendar days on this computer: 0 means the plan ends today.
function describe(rows, now = new Date()) {
  if (!Array.isArray(rows)) throw new TypeError('Not a list of plans');
  return APPS.flatMap((product) => {
    const row = rows.find((r) => r?.product === product);
    if (!row) return [];
    const expiresAt = row.expiresAt ?? null;
    const daysLeft = expiresAt === null ? null : Math.max(0, Math.round((midnight(new Date(expiresAt)) - midnight(now)) / 864e5));
    return [{ product, expiresAt, daysLeft, ...(row.renews === true && { renews: true }) }];
  });
}

module.exports = { describe };
