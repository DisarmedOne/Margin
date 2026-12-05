// What the desktop modules take from ai.js and account.js, for the copies that run in the browser.
export const PROJECT = 'https://xtptqrzjiqstyxuoglbq.supabase.co';
export const KEY = 'sb_publishable_31IoDX-Xw8Y1EJvAHLccPg_xNmH83Aj';

export class MarginError extends Error {
  constructor(code, message, vars) {
    super(message);
    this.code = code;
    this.tkey = message;
    this.vars = vars;
  }
}
