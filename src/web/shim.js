// The browser's stand-in for the desktop app's bank calls: same answers, progress kept in this browser.
import bank from './bank-core.js';

const BANK_URL = '/bank/';
const KEY = 'margin.bank';
const ok = (data) => Promise.resolve({ ok: true, data });
const fail = (error) => ({ ok: false, error });

const load = () => {
  try {
    return JSON.parse(localStorage.getItem(KEY)) ?? {};
  } catch {
    return {};
  }
};
const files = new Map();
async function file(name) {
  if (!/^[a-z0-9-]{1,60}\.json$/.test(name)) throw new Error('bad bank file');
  if (!files.has(name)) files.set(name, fetch(BANK_URL + name).then((r) => (r.ok ? r.json() : Promise.reject(new Error('bank ' + r.status)))));
  return files.get(name).catch((e) => (files.delete(name), Promise.reject(e)));
}
const guard = async (fn) => {
  try {
    return { ok: true, data: await fn() };
  } catch {
    return fail('Cannot reach Steelfable. Check your internet connection.');
  }
};
async function questions(id) {
  const { exams } = bank.cleanIndex(await file('index.json'));
  const exam = exams.find((x) => x.id === id);
  const chapters = exam ? exam.sets : exams.flatMap((x) => x.sets).filter((x) => x.id === id);
  if (!chapters.length) throw new Error('unknown set');
  return (await Promise.all(chapters.map(async (c) => bank.cleanSet(await file(c.file)).map((q) => ({ ...q, set: c.id }))))).flat();
}

window.margin = {
  noReport: true, // reporting needs an account, which the web version does not have yet
  bankIndex: () => guard(async () => bank.cleanIndex(await file('index.json'))),
  bankNext: (id, topic) =>
    guard(async () => {
      const qs = await questions(id);
      const progress = Object.assign({}, ...Object.values(load()));
      return {
        questions: bank.pick(qs, progress, { n: 10, topic: typeof topic === 'string' ? topic : null }),
        topics: [...new Set(qs.map((q) => q.topic))].map((t) => ({ topic: t, mastery: bank.mastery(qs, progress, t) })),
        summary: bank.summary(qs, progress),
      };
    }),
  bankAnswer: (id, qid, correct) => {
    if (typeof id === 'string' && typeof qid === 'string') {
      const all = load();
      const mine = (all[id] ??= {});
      mine[qid] = bank.record(mine[qid], correct === true);
      try {
        localStorage.setItem(KEY, JSON.stringify(all));
      } catch {}
    }
    return ok(null);
  },
  bankReport: () => Promise.resolve(fail('Reporting needs the Margin app.')),
};
