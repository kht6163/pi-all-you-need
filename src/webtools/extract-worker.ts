// The extraction worker (Stage 12.4g, D637; design §5.2): ./html.ts htmlToMarkdown off the server's event loop. A
// message {id, html, url} is answered {id, page} or {id, error}. Started and ended by ./extract.ts (a pool of at most
// WEBTOOLS_LIMITS.workers, each ended when idle or when an extraction runs past its time).
// (Stage 12.4j) A message {id, pdf, maxPages} is answered {id, pdf: PdfText} or {id, error, password?}: ./pdf.ts,
// imported on the first PDF only.
import { htmlToMarkdown } from "./html.ts";
import { errLine } from "../mask.ts";

declare const self: Worker;
self.onmessage = async (ev: MessageEvent) => {
  const { id, html, url, pdf, maxPages } = ev.data ?? {};
  if (pdf instanceof Uint8Array) {
    try {
      const { pdfText } = await import("./pdf.ts");
      self.postMessage({ id, pdf: await pdfText(pdf, Number(maxPages) || 1) });
    } catch (e) {
      self.postMessage({ id, error: errLine(e, 200), ...((e as Error)?.name === "PasswordException" ? { password: true } : {}) });
    }
    return;
  }
  try { self.postMessage({ id, page: htmlToMarkdown(String(html ?? ""), String(url ?? "")) }); }
  catch (e) { self.postMessage({ id, error: errLine(e, 200) }); }
};
