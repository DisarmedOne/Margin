// Word, PowerPoint and Excel text, read in the browser with the same readers as the desktop app.
// Loaded only when such a file is added, because the readers are large.
import { MarginError } from './shared.js';

export async function officeText(file, ext) {
  const bytes = await file.arrayBuffer();
  if (ext === '.docx') {
    const mammoth = (await import('./mammoth-core.js')).default;
    try {
      return (await mammoth.extractRawText({ arrayBuffer: bytes })).value;
    } catch {
      throw new MarginError('TYPE', 'Could not open this Word file. Save it again as .docx and retry.');
    }
  }
  const extract = (await import('./extract-core.js')).default;
  try {
    return ext === '.pptx' ? await extract.readPptx(bytes) : await extract.readXlsx(bytes);
  } catch {
    throw new MarginError('TYPE', ext === '.pptx' ? 'Could not open this PowerPoint file. Save it again as .pptx and retry.' : 'Could not open this Excel file. Save it again as .xlsx and retry.');
  }
}
