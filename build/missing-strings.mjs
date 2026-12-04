// Lists English UI strings used in the renderer that a locale file lacks: node build/missing-strings.mjs [locale]
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('../src/renderer/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const files = [];
const walk = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); statSync(p).isDirectory() ? (n !== 'locales' && walk(p)) : /\.js$/.test(n) && files.push(p); } };
walk(root);
const used = new Set();
const re = /\b(?:t|tn)\((?:[^,()']+,\s*)?'((?:[^'\\]|\\.)*)'/g;
for (const f of files) for (const m of readFileSync(f, 'utf8').matchAll(re)) used.add(m[1].replace(/\\'/g, "'"));
const locale = process.argv[2] || 'de';
const have = readFileSync(join(root, 'locales', locale + '.js'), 'utf8');
const missing = [...used].filter((k) => !have.includes(`'${k.replace(/'/g, "\\'")}'`) && !have.includes(`"${k}"`));
console.log(missing.length + ' missing of ' + used.size + ' in ' + locale);
console.log(JSON.stringify(missing, null, 1));
