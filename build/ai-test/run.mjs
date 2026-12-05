// Makes real Margin lessons with Cloudflare's Gemma, to judge quality and measure cost.
//   node run.mjs            uses the files in papers/ (at most 3) through "wrangler dev" on port 8787
//   node run.mjs fewer      only the files with "fewer" in their name
//   node run.mjs --oss      gpt-oss-120b instead of Gemma (reasoning low); files end in -oss
//   node run.mjs --think    lets Gemma reason first: slower. Without it, that is switched off.
//   node run.mjs --check    a second call corrects each lesson; what it rewrote goes to out/*-changes.txt
//   node run.mjs --pretend no AI and no network: checks that this script itself works
// Margin's own prompts and lesson checks are used (src/main/ai.js). Only the request is translated.
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pdfText } from './pdftext.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const ai = createRequire(import.meta.url)('../../src/main/ai.js');
const pretend = process.argv.includes('--pretend');
const think = process.argv.includes('--think');
const check = process.argv.includes('--check');
const oss = process.argv.includes('--oss');
const SERVER = 'http://127.0.0.1:8787';
// Cloudflare's listed rates, read 30 November 2026: per million tokens. Gemma 4 26B, or gpt-oss-120b with --oss.
const RATE = oss ? { dollars: { in: 0.35, out: 0.75 }, neurons: { in: 31818, out: 68182 } } : { dollars: { in: 0.1, out: 0.3 }, neurons: { in: 9091, out: 27273 } };

const use = { calls: 0, in: 0, out: 0, failed: 0, fenced: 0 };
const realFetch = globalThis.fetch;

async function post(path, body) {
  if (pretend) return pretendAI(body);
  const res = await realFetch(SERVER + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(6 * 60e3) });
  const out = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
  if (!res.ok) throw new Error(out.error);
  return out;
}

// The text of a reply, whichever of the two shapes Cloudflare uses. A code fence around it is removed and counted.
function replyText(out) {
  let text = out.choices?.[0]?.message?.content ?? out.response ?? '';
  if (typeof text !== 'string') return JSON.stringify(text);
  const fenced = /^\s*```(?:json)?\s*([\s\S]*?)\s*```\s*$/.exec(text);
  if (fenced) {
    use.fenced++;
    text = fenced[1];
  }
  return text;
}

// Extra rules on trial for Gemma. They are added here only; the app's own instructions are unchanged.
const EXTRA = `Accuracy rules, which matter more than making a question interesting:
- Keep the document's level of certainty. If it says may, might, suggests, is linked to or is debated, say the same. Never turn it into a certain fact.
- A link or correlation is not a cause. Say something causes something else only if the document itself shows that.
- If the document reports disagreement, limits or open questions, include them where they belong.
- Do not add explanations, motives or consequences that the document does not state.
- Ask only questions whose answer is stated in the document. Never ask for a main, biggest or only reason unless the document names one. This includes the opening question.
- In each question exactly one option is correct, and no two options may mean the same thing.
- Before you finish, check every statement and every correct answer against the document, and rewrite any that go further than it does.`;

// --check: a second call reads each finished lesson against the paper and corrects it
const CHECKER = `The study level below was drafted from the document above. Check it strictly. Assume it contains mistakes.
Go through every string and every question, one at a time:
- Find the sentence in the document that supports it. If there is none, or the lesson says more than that sentence does, rewrite it to match.
- Compare hedges and targets: what exactly is uncertain or disputed, and what exactly each finding is about. Keep qualifiers such as "not".
- For each question, test every option on its own. Exactly one may be correct (for "spot": exactly one is unsupported). Options that overlap or mean the same thing must be replaced.
- If the document cannot answer a question, replace the question. This includes the opening question (hook).
- Check every explanation and flashcard the same way.
Return the whole level in the same JSON shape with the same number of items. Copy correct parts unchanged.`;

// Which strings the checker rewrote, so its work can be judged
const changes = [];
function diff(a, b, path = '') {
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) diff(a[key], b[key], path ? `${path}.${key}` : key);
  } else if (a !== b) changes.push(`${path}\n  was: ${a}\n  now: ${b}`);
}

async function run(body) {
  const began = Date.now();
  const out = await post('/run', body);
  console.log(`  reply after ${Math.round((Date.now() - began) / 1000)} s, ${out.usage?.completion_tokens ?? '?'} tokens out`);
  use.calls++;
  use.in += out.usage?.prompt_tokens ?? 0;
  use.out += out.usage?.completion_tokens ?? 0;
  return replyText(out);
}

// ai.js thinks it is talking to OpenAI.
globalThis.fetch = async (url, init) => {
  if (!String(url).startsWith('https://api.openai.com/v1/responses')) throw new Error(`Unexpected request to ${url}`);
  const asked = JSON.parse(init.body);
  const [system, user] = asked.input;
  if (user.content.some((c) => c.type !== 'input_text')) throw new Error('Only text can be sent in this test');
  const schema = asked.text.format.schema;
  const parts = user.content.map((c) => c.text);
  const send = (texts) => ({ think, oss, messages: [{ role: 'system', content: `${system.content}\n\n${EXTRA}` }, { role: 'user', content: texts.join('\n\n') }], schema });
  const answer = async () => {
    let text = await run(send(parts));
    if (check && schema.properties.explainer) {
      const draft = JSON.parse(text);
      console.log('  checking');
      // the document first, then the checking task in place of the writing task
      text = await run(send([...parts.slice(0, -1), `${CHECKER}\n\nThe writing task was:\n${parts.at(-1)}\n\nDraft:\n${JSON.stringify(draft)}`]));
      changes.push(`--- ${draft.hook?.question}`);
      diff(draft, JSON.parse(text));
    }
    return text;
  };
  // ai.js reports any failure here as "offline", so the real reason is printed first
  const text = await answer().catch((e) => {
    console.log(`  Cloudflare: ${e.message}`);
    throw e;
  });
  return Response.json({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text }] }] });
};

// One retry, like pressing "Try again". Every failure is counted, because it matters for the decision.
async function twice(work) {
  try {
    return await work();
  } catch (e) {
    use.failed++;
    console.log(`  failed once: ${e.message}`);
    return work();
  }
}

async function textOf(file) {
  const data = readFileSync(join(here, 'papers', file));
  if (['.txt', '.md'].includes(extname(file).toLowerCase())) return data.toString('utf8');
  if (extname(file).toLowerCase() === '.pdf') {
    const { pages, text } = await pdfText(data);
    enough(text, pages);
    return text;
  }
  const mime = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg' }[extname(file).toLowerCase()];
  if (!mime) throw new Error('Use a .pdf, .txt, .md, .png or .jpg file');
  const out = await post('/text', { name: file, mime, base64: data.toString('base64') });
  if (typeof out.data !== 'string') throw new Error(out.error ?? 'Could not turn this file into text');
  return bodyText(out.data);
}

// Cloudflare adds file details and its own descriptions of pictures. Neither is the paper, and a paper
// of only those must stop here, or the AI fills the gap with things the paper never said.
export function bodyText(converted) {
  const start = converted.indexOf('## Contents');
  const contents = start < 0 ? converted : converted.slice(start + '## Contents'.length);
  const text = contents.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/^### Page \d+\s*$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
  const pages = (contents.match(/^### Page \d+/gm) ?? []).length || 1;
  enough(text, pages);
  return text;
}
// A scanned or unreadable paper stops here.
function enough(text, pages) {
  if (text.length < 1500 || text.length / pages < 300) throw new Error(`Body text is missing: ${text.length} characters from ${pages} pages`);
}

const list = (items) => items.map((x) => `- ${x}`).join('\n');
const questions = (qs) => qs.map((q, i) => `${i + 1}. (${q.kind ?? 'choice'}) ${q.prompt}\n${q.options.map((o, n) => `   ${n === q.answerIndex ? '**→**' : ' -'} ${o}`).join('\n')}\n   Why: ${q.explanation}`).join('\n');

async function lessons(name, text) {
  const before = { ...use };
  const started = Date.now();
  const doc = { kind: 'text', data: text, name };
  const plan = await twice(() => ai.outline(doc));
  let page = `# ${plan.title}\n\nSource: ${name}, ${text.length.toLocaleString()} characters of text\n\n${plan.oneLiner}\n`;
  let first = null;
  for (const [i, chapter] of plan.chapters.entries()) {
    console.log(`  chapter ${i + 1} of ${plan.chapters.length}`);
    try {
      const lv = await twice(() => ai.level(doc, plan, i));
      first ??= { chapter, lv };
      page += `\n## ${i + 1}. ${chapter.title}\n\n${chapter.summary}\n\n**Opening question:** ${lv.hook.question}\n${list(lv.hook.options.map((o, n) => (n === lv.hook.answerIndex ? `**→** ${o}` : o)))}\n\nAnswer shown: ${lv.hook.reveal}\n\n${lv.explainer.map((p) => `### ${p.heading}\n${p.body}`).join('\n\n')}\n\n### Questions\n${questions(lv.challenges)}\n\n### Final questions\n${questions(lv.boss)}\n\n### Cards\n${list(lv.cards.map((c) => `${c.front} = ${c.back}`))}\n`;
    } catch (e) {
      page += `\n## ${i + 1}. ${chapter.title}\n\nNO LESSON: ${e.message}\n`;
    }
  }
  if (first) {
    const t = first.lv.teachBack;
    // a deliberately half-right answer, to see whether marking is strict enough
    const answer = `${t.keyPoints[0]}. I am not sure about the rest.`;
    try {
      const mark = await twice(() => ai.grade({ chapter: first.chapter, keyPoints: t.keyPoints, prompt: t.prompt, answer }));
      page += `\n## Marking check\n\nQuestion: ${t.prompt}\n\nAnswer sent: ${answer}\n\nScore: ${mark.score} of 3\n\n${mark.feedback}\n`;
    } catch (e) {
      page += `\n## Marking check\n\nFAILED: ${e.message}\n`;
    }
  }
  const spent = { in: use.in - before.in, out: use.out - before.out };
  const cost = (r) => (spent.in * r.in + spent.out * r.out) / 1e6;
  const summary = `${name}: ${plan.chapters.length} chapters, ${use.calls - before.calls} AI calls, ${use.failed - before.failed} failures, ${use.fenced - before.fenced} replies needing cleanup, ${spent.in} tokens in, ${spent.out} out, about ${Math.round(cost(RATE.neurons))} Neurons or $${cost(RATE.dollars).toFixed(4)}, ${Math.round((Date.now() - started) / 1000)} seconds`;
  mkdirSync(join(here, 'out'), { recursive: true });
  const stem = join(here, 'out', `${pretend ? 'pretend-' : ''}${name.replace(/\.\w+$/, '')}${oss ? '-oss' : ''}${think ? '' : '-fast'}${check ? '-checked' : ''}`);
  writeFileSync(`${stem}.md`, `${page}\n---\n\n${summary}\n`);
  if (check) writeFileSync(`${stem}-changes.txt`, `${changes.splice(0).join('\n')}\n`);
  return summary;
}

// ---------- the pretend AI ----------
function pretendAI({ schema }) {
  const make = (s) => {
    if (s.enum) return s.enum[0];
    if (s.const !== undefined) return s.const;
    if (s.anyOf) return make(s.anyOf[0]);
    if (s.type === 'object') return Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, make(v)]));
    if (s.type === 'array') return Array.from({ length: Math.max(s.minItems ?? 4, 4) }, () => make(s.items));
    if (s.type === 'integer' || s.type === 'number') return 1;
    if (s.type === 'boolean') return true;
    return 'Pretend words ____ here';
  };
  return { choices: [{ message: { content: `\`\`\`json\n${JSON.stringify(make(schema))}\n\`\`\`` } }], usage: { prompt_tokens: 1000, completion_tokens: 500 } };
}

ai.configure('openai', 'sk-not-a-real-key-only-for-this-test');
mkdirSync(join(here, 'papers'), { recursive: true });
const only = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? '';
const files = pretend ? ['sample.txt'] : readdirSync(join(here, 'papers')).filter((f) => f.includes(only)).slice(0, 3);
if (!files.length) {
  console.log('Put up to 3 papers in build/ai-test/papers/, then run this again.');
  process.exit(1);
}
const results = [];
for (const file of files) {
  console.log(file);
  try {
    const text = pretend ? 'Plants make food from light. '.repeat(40) : await textOf(file);
    if (text.trim().length < 400) throw new Error(`Only ${text.trim().length} characters of text came out. A scanned page may need another way.`);
    results.push(await lessons(file, text.slice(0, 150_000)));
  } catch (e) {
    results.push(`${file}: stopped. ${e.message}`);
  }
}
console.log(`\n${results.join('\n')}\n\nLessons are in build/ai-test/out/.`);
