// Single JSON file under userData. Paper sources live in papers/<id>/.
const { app } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');

const UUID = /^[0-9a-f-]{36}$/i;
const root = () => path.join(app.getPath('userData'), 'data');
const file = () => path.join(root(), 'state.json');

const fresh = () => ({
  version: 1,
  settings: {
    sound: true, motion: 'full', theme: 'system', provider: 'anthropic', keys: {}, language: 'en', dailyGoal: 60,
    readingSize: 'm', confidence: true, autoContinue: false, levelLength: 'standard',
    reviewSize: 30, prepareAhead: true, reminder: false, sync: true,
  },
  profile: {
    xp: 0,
    streak: { count: 0, last: null },
    answered: 0,
    correct: 0,
    levelsDone: 0,
    reviewsDone: 0,
    calibration: { guess: { n: 0, right: 0 }, fairly: { n: 0, right: 0 }, certain: { n: 0, right: 0 } },
    daily: {},
  },
  papers: [],
  cards: [],
  removedCards: [],
  // Fingerprints of the papers counted on this computer.
  guestPapers: [],
  lastReminder: null,
  exams: [],
  // Ids of papers, cards and exams the learner deleted, with when: kept so syncing does not bring them back.
  gone: {},
  // Practice bank progress: { [setId]: { [questionId]: { box, seen, right, last } } }
  bank: {},
});

const store = {
  state: null,

  async load() {
    await fs.mkdir(root(), { recursive: true });
    try {
      const saved = JSON.parse(await fs.readFile(file(), 'utf8'));
      const base = fresh();
      this.state = {
        ...base,
        ...saved,
        settings: { ...base.settings, ...saved.settings },
        profile: { ...base.profile, ...saved.profile },
      };
      // Valid JSON of the wrong shape (or a paper id that is not a UUID) must not crash boot or name a folder.
      for (const k of ['papers', 'cards', 'removedCards', 'guestPapers', 'exams']) if (!Array.isArray(this.state[k])) this.state[k] = base[k];
      for (const k of ['gone', 'bank']) if (!this.state[k] || typeof this.state[k] !== 'object' || Array.isArray(this.state[k])) this.state[k] = base[k];
      this.state.papers = this.state.papers.filter((p) => p && typeof p === 'object' && UUID.test(p.id));
    } catch (e) {
      if (e.code !== 'ENOENT') {
        // Keep the unreadable file instead of silently overwriting it.
        await fs.rename(file(), `${file()}.broken-${Date.now()}`).catch(() => {});
      }
      this.state = fresh();
    }
    // A paper that was mid-outline when the app closed can't resume; mark it for retry.
    for (const p of this.state.papers) {
      if (p.status === 'reading') {
        p.status = 'error';
        p.error = 'Margin was closed while reading this paper.';
      }
    }
    return this.state;
  },

  _queue: Promise.resolve(),
  save() {
    this.onSave?.();
    // Serialise writes; write to a temp file then rename so a crash never leaves half a file.
    // A failed write must not poison the queue: later saves still run.
    this._queue = this._queue.catch(() => {}).then(async () => {
      const tmp = `${file()}.tmp`;
      await fs.writeFile(tmp, JSON.stringify(this.state));
      await fs.rename(tmp, file());
    });
    return this._queue;
  },

  paperDir(id) {
    if (!UUID.test(id)) throw new Error('Bad paper id.');
    return path.join(root(), 'papers', id);
  },

  root,
};

module.exports = store;
