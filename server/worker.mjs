// Cloudflare entry point. The work is in handler.js, which the tests can run without Cloudflare.
import { DurableObject } from 'cloudflare:workers';
import { handle, take } from './handler.js';

// The one place calls are counted, for everyone in the world.
export class Limits extends DurableObject {
  take(who, caps, day) {
    return take(this.ctx.storage, who, caps, day);
  }
}

export default {
  fetch(request, env) {
    const caps = { visitor: Number(env.CALLS_PER_VISITOR), day: Number(env.CALLS_PER_DAY) };
    const counter = env.LIMITS.get(env.LIMITS.idFromName('all'));
    return handle(request, env, (who) => counter.take(who, caps, new Date().toISOString().slice(0, 10)));
  },
};
