// Cloudflare entry point. The work is in handler.js, which the tests can run without Cloudflare.
import { DurableObject } from 'cloudflare:workers';
import { handle, take, charge, refund } from './handler.js';

// A year and a month after an account last added a paper, its page record is deleted.
const KEEP_MS = 396 * 24 * 60 * 60 * 1000;

// One object named 'all' counts calls for everyone in the world and empties itself daily.
// One object per account counts that account's pages.
export class Limits extends DurableObject {
  take(who, caps, day) {
    return take(this.ctx.storage, who, caps, day);
  }

  async charge(doc, pages, max, month) {
    const result = await charge(this.ctx.storage, doc, pages, max, month);
    if (result.charged) await this.ctx.storage.setAlarm(Date.now() + KEEP_MS);
    return result;
  }

  refund(doc, pages, month) {
    return refund(this.ctx.storage, doc, pages, month);
  }

  alarm() {
    return this.ctx.storage.deleteAll();
  }
}

export default {
  fetch(request, env) {
    const caps = { visitor: Number(env.CALLS_PER_VISITOR), day: Number(env.CALLS_PER_DAY) };
    const counter = env.LIMITS.get(env.LIMITS.idFromName('all'));
    const month = new Date().toISOString().slice(0, 7); // UTC: pages reset on the 1st
    const max = Number(env.PAGES_PER_MONTH);
    const quota = (key) => {
      const account = env.LIMITS.get(env.LIMITS.idFromName(`account:${key}`));
      return { max, charge: (doc, pages) => account.charge(doc, pages, max, month), refund: (doc, pages) => account.refund(doc, pages, month) };
    };
    return handle(request, env, (who) => counter.take(who, caps, new Date().toISOString().slice(0, 10)), quota);
  },
};
