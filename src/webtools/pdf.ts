// A PDF's text (Stage 12.4j, D637 commit D; design .wt/notes/12.4/design-web-tools.md §3.4, user decision Q3): unpdf
// (MIT; Mozilla's pdf.js, Apache-2.0, bundled) reads the bytes in memory — nothing is written to disk and no program
// runs on the host (pdftotext was turned down). Runs inside the extraction worker (./extract-worker.ts, imported there
// only when a PDF comes, so an HTML-only worker never loads pdf.js's 1.4 MB): pdf.js parses on the thread that calls it.
//
// The bytes are data from the internet: pdf.js 6.5 (unpdf's build) no longer evaluates font programs (the cause of
// CVE-2024-4367, fixed in 4.2); no font faces, no system fonts, no messages on the console; only the text is read (no
// rendering, no images, no scripts). The pages read are at most `maxPages` (the first ones).
import { extractText, getDocumentProxy, getMeta } from "unpdf";

export type PdfText = {
  /** The document's pages, and the text of each page read (the first min(pages, maxPages)). */
  pages: number;
  text: string[];
  title?: string;
};
/** Why a PDF could not be read: a password, or a broken file. */
export type PdfError = { error: string; password?: true };

/** The text of the PDF `data`, page by page (at most `maxPages`); rejects with pdf.js's error. */
export async function pdfText(data: Uint8Array, maxPages: number): Promise<PdfText> {
  const doc = await getDocumentProxy(data, { disableFontFace: true, useSystemFonts: false, verbosity: 0, stopAtErrors: false });
  try {
    const pages = doc.numPages;
    const read = Array.from({ length: Math.min(pages, maxPages) }, (_, i) => i + 1);
    const { text } = await extractText(doc, { pages: read, mergePages: false });
    let title: string | undefined;
    try { const t = (await getMeta(doc)).info.Title; title = typeof t === "string" && t.trim() ? t.trim() : undefined; } catch { title = undefined; }
    return { pages, text, ...(title ? { title } : {}) };
  } finally {
    await doc.loadingTask.destroy().catch(() => undefined);
  }
}
