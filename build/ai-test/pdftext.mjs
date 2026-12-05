// The words of a PDF, read on this computer with Mozilla's PDF.js. A scanned page has no words to read.
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

export async function pdfText(bytes) {
  // a paper is a stranger's file: nothing in it may be run, and no fonts or files are fetched for it
  const task = getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, useSystemFonts: false, disableFontFace: true, verbosity: 0 });
  const doc = await task.promise;
  try {
    const pages = [];
    for (let n = 1; n <= Math.min(doc.numPages, 100); n++) {
      const { items } = await (await doc.getPage(n)).getTextContent();
      pages.push(items.map((i) => (i.str ?? '') + (i.hasEOL ? '\n' : '')).join('').replace(/[ \t]+/g, ' ').trim());
    }
    return { pages: pages.length, text: pages.filter(Boolean).join('\n\n') };
  } finally {
    await task.destroy();
  }
}
