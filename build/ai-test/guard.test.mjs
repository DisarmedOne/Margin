// Run with: node build/ai-test/guard.test.mjs
// A converted PDF with only file details and picture descriptions must never become a lesson.
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('./run.mjs', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const start = src.indexOf('export function bodyText');
// bodyText and the length check right after it
const end = src.indexOf('\n}\n', src.indexOf('function enough', start)) + 2;
const bodyText = new Function(`${src.slice(start, end).replace('export ', '')}; return bodyText;`)();

const picture = '![A long made-up description of a chart. ' + 'It shows a line going down. '.repeat(80) + ']()\n';
const meta = '# a.pdf\n## Metadata\n- Title=A paper\n- dc:description=' + 'About the paper. '.repeat(200) + '\n\n## Contents\n';
assert.throws(() => bodyText(`${meta}### Page 1\n\n${picture}\n### Page 2\n\n\n`), /Body text is missing/);
const real = `${meta}### Page 1\n\n${'The study counted citations. '.repeat(80)}\n${picture}`;
assert.ok(bodyText(real).startsWith('The study counted') && !bodyText(real).includes('Title=') && !bodyText(real).includes('chart'));
console.log('text guard: all checks passed');
