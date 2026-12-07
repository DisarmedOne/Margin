// Run with: node src/web/android-auth.test.mjs
import assert from 'node:assert';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
// loaded from text: package.json would make node read a .js file as CommonJS
const source = readFileSync(new URL('./android-auth.js', import.meta.url), 'utf8');
const { makeVerifier, challengeOf, codeFromReturn } = await import('data:text/javascript,' + encodeURIComponent(source));

const sample = makeVerifier();
assert.equal(await challengeOf(sample), createHash('sha256').update(sample).digest('base64url'));
assert.match(makeVerifier(), /^[A-Za-z0-9_-]{43}$/);
assert.notEqual(makeVerifier(), makeVerifier());
assert.equal(codeFromReturn('com.steelfable.margin://auth?code=abc'), 'abc');
for (const link of ['com.steelfable.margin://auth#access_token=x', 'https://evil.example/?code=abc', 'com.steelfable.margin://auth?error=denied']) assert.equal(codeFromReturn(link), null);
console.log('android-auth: all checks passed');
