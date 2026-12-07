// Google sign-in for the Android app uses PKCE: the app keeps a one-time secret, and the code Chrome hands back
// is worthless without it. So another app that catches the return link gets nothing, and a forged link signs nobody in.
const url64 = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export const makeVerifier = () => url64(crypto.getRandomValues(new Uint8Array(32)));
export const challengeOf = async (verifier) => url64(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
export const codeFromReturn = (link) => (String(link).startsWith('com.steelfable.margin://auth?') ? new URLSearchParams(link.slice(link.indexOf('?') + 1)).get('code') : null);
