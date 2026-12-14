// Cloudflare entry point. The work is in handler.js, which the tests can run without Cloudflare.
import { DurableObject } from 'cloudflare:workers';
import { handle, take, charge, refund } from './handler.js';

// A year and a month after an account last added a paper, its monthly record is deleted.
const KEEP_MS = 396 * 24 * 60 * 60 * 1000;

// One object named 'all' counts calls for everyone in the world and empties itself daily.
// One object per account counts that account's papers.
export class Limits extends DurableObject {
  take(who, caps, day, pro) {
    return take(this.ctx.storage, who, caps, day, pro);
  }

  async charge(doc, pages, max, month) {
    const result = await charge(this.ctx.storage, doc, pages, max, month);
    if (result.charged) await this.ctx.storage.setAlarm(Date.now() + KEEP_MS);
    return result;
  }

  refund(doc, month) {
    return refund(this.ctx.storage, doc, month);
  }

  alarm() {
    return this.ctx.storage.deleteAll();
  }
}

export default {
  fetch(request, env) {
    const caps = { visitor: Number(env.CALLS_PER_VISITOR), day: Number(env.CALLS_PER_DAY), free: Number(env.CALLS_PER_DAY_FREE) };
    const counter = env.LIMITS.get(env.LIMITS.idFromName('all'));
    const month = new Date().toISOString().slice(0, 7); // UTC: the count starts again on the 1st
    const max = { papers: Number(env.PAPERS_PER_MONTH), pages: Number(env.PAGES_PER_PAPER), calls: Number(env.DOC_CALLS_PER_MONTH), perPaper: Number(env.CALLS_PER_PAPER) };
    const quota = (key, pro, papers) => {
      const account = env.LIMITS.get(env.LIMITS.idFromName(`account:${key}`));
      // Free accounts get a set number of papers in all, plus up to INVITE_PAPERS earned by inviting; Pro has no such limit.
      const free = Number(env.FREE_PAPERS);
      const limits = { ...max, lifetime: pro ? null : Math.min(Math.max(papers ?? free, free), free + Number(env.INVITE_PAPERS)) };
      return { max: limits, charge: (doc, pages) => account.charge(doc, pages, limits, month), refund: (doc) => account.refund(doc, month) };
    };
    return handle(request, env, (who, pro) => counter.take(who, caps, new Date().toISOString().slice(0, 10), pro), quota);
  },
};
