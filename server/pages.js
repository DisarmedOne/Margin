// How many pages a paper counts as, for the monthly limit. A PDF counts its own pages, a picture
// is one page, and other text is estimated.
const { inflateSync } = require('node:zlib');

const WORDS_PER_PAGE = 500;
const CHARS_PER_PAGE = 3500; // catches text with very long "words"
const CJK_PER_PAGE = 1000; // Chinese and Japanese have no spaces between words
const CJK = /[぀-ヿ㐀-鿿豈-﫿]/g;
const TOKENS_PER_PDF_PAGE = 2000; // only for a PDF whose page tree cannot be read, such as a locked one
const MAX_UNPACKED = 20 * 1024 * 1024;

function textPages(text) {
  const rest = text.replace(CJK, ' ');
  const cjk = text.length - text.replace(CJK, '').length;
  const words = rest.match(/\S+/g)?.length ?? 0;
  const chars = rest.replace(/\s+/g, ' ').length;
  return Math.max(1, Math.ceil(Math.max(words / WORDS_PER_PAGE, chars / CHARS_PER_PAGE) + cjk / CJK_PER_PAGE));
}

// The << >> dictionary around position `at`, without the dictionaries nested inside it.
function dictAround(s, at) {
  const marks = /<<|>>/g;
  let start = at;
  for (let depth = 0; ; ) {
    const open = s.lastIndexOf('<<', start - 1);
    const close = s.lastIndexOf('>>', start - 1);
    if (open < 0 || at - open > 100_000) return '';
    start = Math.max(open, close);
    if (close > open) depth++;
    else if (depth) depth--;
    else break;
  }
  let own = '';
  let depth = 0;
  let from = start + 2;
  marks.lastIndex = from;
  for (let m; (m = marks.exec(s)) && m.index - start < 200_000; ) {
    if (!depth) own += s.slice(from, m.index);
    if (m[0] === '<<') depth++;
    else if (!depth--) return own;
    from = marks.lastIndex;
  }
  return '';
}

// The top of a PDF's page tree holds the number of pages: the largest /Count of any /Pages entry.
function countIn(s) {
  let most = 0;
  for (const m of s.matchAll(/\/Type\s*\/Pages(?![A-Za-z])/g)) {
    const count = dictAround(s, m.index).match(/\/Count\s+(\d{1,6})(?!\s+\d+\s+R)(?!\d)/);
    if (count) most = Math.max(most, Number(count[1]));
  }
  return most;
}

// Newer PDFs pack the page tree into compressed object streams; only those are unpacked.
// shortcut: a hand-crafted PDF can state fewer pages than it has. The token cap and the daily call
// caps still bound the cost; use a full PDF parser if people start doing that.
function pdfPages(bytes) {
  const s = bytes.toString('latin1');
  let most = countIn(s);
  let unpacked = 0;
  for (const m of s.matchAll(/\/Type\s*\/ObjStm(?![A-Za-z])/g)) {
    const open = /stream\r?\n/g;
    open.lastIndex = m.index;
    const head = open.exec(s);
    if (!head) continue;
    const end = s.indexOf('endstream', open.lastIndex);
    if (end < 0) continue;
    try {
      const out = inflateSync(bytes.subarray(open.lastIndex, end), { maxOutputLength: MAX_UNPACKED - unpacked });
      unpacked += out.length;
      most = Math.max(most, countIn(out.toString('latin1')));
    } catch {
      // not packed this way, locked, or too large: the other streams may still tell
    }
    if (unpacked >= MAX_UNPACKED) break;
  }
  return most;
}

// `tokens` is Anthropic's count for the whole document, used when a PDF hides its page count.
function countPages(doc, tokens) {
  const parts = doc.kind === 'set' ? doc.parts : [doc];
  let total = 0;
  for (const p of parts) {
    if (p.kind === 'text') total += textPages(p.data);
    else if (p.kind === 'image') total += 1;
    else total += pdfPages(Buffer.from(p.data, 'base64')) || Math.max(1, Math.ceil(tokens / parts.length / TOKENS_PER_PDF_PAGE));
  }
  return total;
}

module.exports = { countPages, pdfPages, textPages };
