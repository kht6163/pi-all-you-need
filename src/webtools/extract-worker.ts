// The extraction worker (Stage 12.4g, D637; design §5.2): ./html.ts htmlToMarkdown off the server's event loop. A
// message {id, html, url} is answered {id, page} or {id, error}. Started and ended by ./extract.ts (a pool of at most
// WEBTOOLS_LIMITS.workers, each ended when idle or when an extraction runs past its time).
import { htmlToMarkdown } from "./html.ts";
import { errLine } from "../mask.ts";

declare const self: Worker;
self.onmessage = (ev: MessageEvent) => {
  const { id, html, url } = ev.data ?? {};
  try { self.postMessage({ id, page: htmlToMarkdown(String(html ?? ""), String(url ?? "")) }); }
  catch (e) { self.postMessage({ id, error: errLine(e, 200) }); }
};
