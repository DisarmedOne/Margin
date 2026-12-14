const { contextBridge, ipcRenderer, webUtils } = require('electron');

const call = (channel, ...args) => ipcRenderer.invoke(channel, ...args);

contextBridge.exposeInMainWorld('margin', {
  boot: () => call('boot'),
  bankIndex: () => call('bank:index'),
  bankNext: (id, topic) => call('bank:next', id, topic),
  bankSet: (id) => call('bank:set', id),
  bankPaper: (file) => call('bank:paper', file),
  markAnswer: (job) => call('exam:mark', job),
  bankAnswer: (id, qid, correct) => call('bank:answer', id, qid, correct),
  reportAi: (text) => call('ai:report', text),
  bankReport: (id, qid, note) => call('bank:report', id, qid, note),
  setSettings: (patch) => call('settings:set', patch),
  sendCode: (email) => call('account:send', email),
  verifyCode: (email, code) => call('account:verify', email, code),
  signInWithGoogle: () => call('account:google'),
  cancelGoogle: () => call('account:google-cancel'),
  onGoogleReturn: (cb) => {
    ipcRenderer.removeAllListeners('google-return');
    ipcRenderer.once('google-return', () => cb());
  },
  signOut: () => call('account:signout'),
  sync: () => call('account:sync'),
  saveName: (name) => call('account:name', name),
  toggleFullScreen: () => call('window:fullscreen'),
  onFullScreen: (cb) => {
    ipcRenderer.on('fullscreen', (_e, on) => cb(on));
  },
  deleteAccount: () => call('account:delete'),
  pickFiles: () => call('papers:pick'),
  addPaper: (paths, options) => call('papers:add', paths, options),
  inspectFiles: (paths) => call('papers:inspect', paths),
  paperUsage: () => call('papers:usage'),
  invite: () => call('invite:get'),
  redeemInvite: (code) => call('invite:redeem', code),
  getPaper: (id) => call('papers:get', id),
  retryPaper: (id) => call('papers:retry', id),
  removePaper: (id) => call('papers:remove', id),
  getLevel: (id, index) => call('level:get', id, index),
  prefetchLevel: (id, index) => call('level:prefetch', id, index),
  completeLevel: (id, index, result) => call('level:complete', id, index, result),
  gradeTeachBack: (id, index, prompt, answer) => call('teach:grade', id, index, prompt, answer),
  dueCards: (paperIds) => call('review:due', paperIds),
  listGroups: () => call('groups:list'),
  createGroup: (input) => call('groups:create', input),
  joinGroup: (code, display) => call('groups:join', code, display),
  updateGroup: (id, input) => call('groups:update', id, input),
  renameInGroup: (id, display) => call('groups:rename', id, display),
  leaveGroup: (id) => call('groups:leave', id),
  removeGroupMember: (id, member) => call('groups:remove-member', id, member),
  replaceGroupCode: (id) => call('groups:code', id),
  deleteGroup: (id) => call('groups:delete', id),
  listExams: () => call('exam:list'),
  saveExam: (exam) => call('exam:save', exam),
  removeExam: (id) => call('exam:remove', id),
  examQuestions: (id) => call('exam:questions', id),
  finishExam: (id, answers) => call('exam:finish', id, answers),
  rateCard: (cardId, rating) => call('review:rate', cardId, rating),
  cardPool: () => call('review:pool'),
  listCards: () => call('cards:list'),
  saveCard: (card) => call('cards:save', card),
  removeCard: (id) => call('cards:remove', id),
  onSynced: (cb) => {
    ipcRenderer.removeAllListeners('synced');
    ipcRenderer.on('synced', () => cb());
  },
  onOpenReview: (cb) => {
    ipcRenderer.removeAllListeners('open-review');
    ipcRenderer.on('open-review', () => cb());
  },
  finishLightning: (score) => call('review:lightning', score),
  profile: () => call('profile:get'),
  openData: () => call('open:data'),
  openPrivacy: () => call('open:privacy'),
  openPricing: () => call('open:pricing'),
  proCheck: (route) => call('pro:check', route),
  openTerms: () => call('open:terms'),
  onUpdate: (cb) => {
    ipcRenderer.on('update-ready', (_e, update) => cb(update));
    call('update:pending').then((r) => r.ok && r.data && cb(r.data));
  },
  checkUpdate: () => call('update:check'),
  exportCards: () => call('cards:export'),
  openSupport: () => call('open:support'),
  openWebsite: () => call('open:website'),
  installUpdate: () => call('update:install'),
  pathForFile: (file) => webUtils.getPathForFile(file),
  onPaper: (cb) => {
    const listener = (_e, paper) => cb(paper);
    ipcRenderer.on('paper', listener);
    return () => ipcRenderer.removeListener('paper', listener);
  },
});
