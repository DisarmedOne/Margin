// Every text the app shows through t() or tn() has a translation in every language.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', 'renderer');

test('no language is missing a text', async () => {
  const files = ['', 'views'].flatMap((d) => fs.readdirSync(path.join(root, d)).filter((f) => f.endsWith('.js')).map((f) => path.join(root, d, f)));
  const keys = new Set();
  for (const file of files) {
    const src = fs.readFileSync(file, 'utf8');
    for (const m of src.matchAll(/\bt\(\s*(?:'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)")/g)) keys.add((m[1] ?? m[2]).replace(/\\(['"])/g, '$1'));
    for (const m of src.matchAll(/\btn\([^,]+,\s*'((?:[^'\\\n]|\\.)*\|(?:[^'\\\n]|\\.)*)'/g)) keys.add(m[1].replace(/\\'/g, "'"));
  }
  for (const file of fs.readdirSync(path.join(root, 'locales'))) {
    const src = fs.readFileSync(path.join(root, 'locales', file), 'utf8');
    const dict = (await import('data:text/javascript,' + encodeURIComponent(src))).default;
    assert.deepStrictEqual([...keys].filter((k) => !(k in dict)), [], file);
  }
});
