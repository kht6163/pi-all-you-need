// A fetched body as Markdown (Stage 12.4g, D637; design §3.4, §3.5, §5.2, §5.3):
// - contentKind / decodeText: what the body is (its Content-Type, else its first bytes) and its text (the header's
//   charset, then an HTML <meta charset>, then UTF-8).
// - extractHtml: ./html.ts in a worker (at most WEBTOOLS_LIMITS.workers, each ended when idle or past extractMs); on a
//   timeout or an error, plainTextOf (Bun's HTMLRewriter, no dependency) reads the page as text.
// - pageStats / needsRender: "the body is empty" (§3.5, revision 1) — whether a page HTTP gave probably needs
//   JavaScript, or is a bot check. The renderer (C) follows it; without one, web_fetch says so under the result.
// - extractPdf (Stage 12.4j): a PDF's text through ./pdf.ts (unpdf) in the same worker pool, a "## Page n" heading per
//   page; a broken, locked, slow or textless (scanned) PDF says which.
// - cutPart: a part of a long Markdown for offset / limit, its end moved back to a paragraph's, a code block cut in two
//   closed and opened again.
import { Semaphore } from "../semaphore.ts";
import { WEBTOOLS_LIMITS } from "./limits.ts";
import { tidyMarkdown, type ExtractedPage } from "./html.ts";

export type ContentKind = "markdown" | "text" | "json" | "html" | "xml" | "pdf" | "binary";

/** The body's MIME type, lower case, without parameters (none: ""). */
export const mimeOf = (contentType: string | null | undefined) => String(contentType ?? "").split(";")[0]!.trim().toLowerCase();

/** What the body is: by its MIME type, or (none, or a generic one) by its first 512 bytes. */
export function contentKind(contentType: string | null | undefined, body: Uint8Array): ContentKind {
  const m = mimeOf(contentType);
  if (m === "text/markdown" || m === "text/x-markdown") return "markdown";
  if (m === "text/html" || m === "application/xhtml+xml") return "html";
  if (m === "application/json" || m.endsWith("+json")) return "json";
  if (m === "application/xml" || m === "text/xml" || m.endsWith("+xml")) return "xml";
  if (m === "application/pdf") return "pdf";
  if (m.startsWith("text/") || ["application/javascript", "application/x-sh", "application/x-yaml", "application/yaml", "application/toml", "application/x-httpd-php", "application/sql", "application/ecmascript"].includes(m)) return "text";
  if (m && m !== "application/octet-stream" && m !== "binary/octet-stream") return "binary";
  // sniffed
  const head = new TextDecoder("latin1").decode(body.subarray(0, 512));
  if (head.startsWith("%PDF-")) return "pdf";
  if (/^\s*(<!doctype html|<html|<head|<body)/i.test(head)) return "html";
  if (/^\s*<\?xml/i.test(head)) return "xml";
  let ctl = 0;
  for (const b of body.subarray(0, 512)) if (b === 0 || (b < 9) || (b > 13 && b < 32)) ctl++;
  if (ctl > 0) return "binary";
  return /^\s*[\[{]/.test(head) ? "json" : "text";
}

/** A charset name TextDecoder knows (else undefined). */
function decoderFor(name: string | undefined): TextDecoder | undefined {
  if (!name) return undefined;
  try { return new TextDecoder(name.trim().replace(/^["']|["']$/g, "") as ConstructorParameters<typeof TextDecoder>[0]); } catch { return undefined; }
}
/** The body's text: the Content-Type's charset, an HTML page's <meta charset> (its first 4 KiB), else UTF-8; no NUL. */
export function decodeText(body: Uint8Array, contentType: string | null | undefined, html = false): string {
  const fromHeader = /charset\s*=\s*([^;\s]+)/i.exec(String(contentType ?? ""))?.[1];
  let dec = decoderFor(fromHeader);
  if (!dec && html) {
    const head = new TextDecoder("latin1").decode(body.subarray(0, 4096));
    const m = /<meta[^>]+charset\s*=\s*["']?([A-Za-z0-9_.:-]+)/i.exec(head);
    dec = decoderFor(m?.[1]);
  }
  return (dec ?? new TextDecoder("utf-8")).decode(body).replace(/\u0000/g, "");
}

// ---- "the body is empty" (design §3.5) --------------------------------------------------------------------------

export type PageStats = {
  /** The HTML's bytes (UTF-8), its body's visible text characters (outside script, style, noscript, template, svg). */
  htmlBytes: number;
  visibleChars: number;
  scripts: number;
  scriptBytes: number;
  links: number;
  /** A <noscript> asks to turn JavaScript on. */
  noscriptAsksJs: boolean;
  /** A single-page app's root (#root, #app, #__next, #__nuxt, app-root, [data-reactroot]) with nothing in it. */
  emptyAppRoot: boolean;
  metaRefresh: boolean;
  /** A script from Cloudflare's challenge platform (/cdn-cgi/challenge-platform/). */
  challengeScript: boolean;
  title: string;
};

const HIDDEN = new Set(["script", "style", "noscript", "template", "svg", "head"]);
const APP_ROOT = "#root, #app, #__next, #__nuxt, app-root, [data-reactroot]";

/** The numbers needsRender reads, from one streaming pass of Bun's HTMLRewriter (a few ms). */
export async function pageStats(html: string): Promise<PageStats> {
  const s: PageStats = { htmlBytes: Buffer.byteLength(html), visibleChars: 0, scripts: 0, scriptBytes: 0, links: 0, noscriptAsksJs: false, emptyAppRoot: false, metaRefresh: false, challengeScript: false, title: "" };
  let hidden = 0, inScript = 0, inNoscript = 0, inTitle = 0, noscript = "";
  // (the open app root with nothing in it yet: one at most, as whatever comes next fills it; never a list of the open
  // ones to go through at each element, which a page of nested roots makes quadratic on the main thread)
  let bare: object | undefined;
  const end = (el: any, f: () => void) => { try { el.onEndTag(f); } catch { f(); } };
  await new HTMLRewriter()
    .on("*", {
      element(el: any) {
        bare = undefined;
        const tag = String(el.tagName).toLowerCase();
        if (HIDDEN.has(tag)) { hidden++; if (tag === "script") { inScript++; s.scripts++; } if (tag === "noscript") inNoscript++; end(el, () => { hidden--; if (tag === "script") inScript--; if (tag === "noscript") inNoscript--; }); }
        if (tag === "title") { inTitle++; end(el, () => { inTitle--; }); }
        if (tag === "a" && el.getAttribute("href")) s.links++;
        if (tag === "script" && String(el.getAttribute("src") ?? "").includes("/cdn-cgi/challenge-platform/")) s.challengeScript = true;
        if (tag === "meta" && /refresh/i.test(String(el.getAttribute("http-equiv") ?? ""))) s.metaRefresh = true;
      },
    })
    .on(APP_ROOT, {
      element(el: any) {
        // (the "*" handler ran first for this element itself: it filled the root around it, not this one)
        const r = bare = {};
        end(el, () => { if (bare === r) { bare = undefined; s.emptyAppRoot = true; } });
      },
    })
    .onDocument({
      text(t: any) {
        const v = String(t.text);
        if (inScript) { s.scriptBytes += Buffer.byteLength(v); if (v.includes("/cdn-cgi/challenge-platform/")) s.challengeScript = true; return; }
        if (inTitle) { s.title += v; return; }
        if (inNoscript) { noscript += v; return; }
        if (v.trim()) bare = undefined;
        if (!hidden) s.visibleChars += v.replace(/\s+/g, " ").trim().length;
      },
    })
    .transform(new Response(html)).text();
  s.noscriptAsksJs = /enable javascript|javascript (is )?(required|disabled|needed)|turn on javascript|\uC790\uBC14\uC2A4\uD06C\uB9BD\uD2B8/i.test(noscript);
  s.title = s.title.replace(/\s+/g, " ").trim();
  return s;
}

/** needsRender's answer: whether to render, why, and whether the page is a bot check (never rendered for "auto"). */
export type RenderNeed = { render: boolean; why?: string; challenge?: true };

/**
 * Whether a page HTTP gave probably needs JavaScript to show its text (design §3.5 rules 2–4 and 6; rule 1, render
 * "always", is the caller's). Rule 5 (revision 1): a bot check (403/503 with cf-mitigated: challenge, the title "Just a
 * moment…" or Cloudflare's challenge script) is not rendered — the renderer cannot pass it — but said (`challenge`).
 * `extractedChars`: the Markdown's length; `status` and `headers`: the response's. The renderer (C) follows `render`.
 */
export function needsRender(s: PageStats, extractedChars: number, status = 200, headers?: Headers): RenderNeed {
  if ((status === 403 || status === 503) && (headers?.get("cf-mitigated") === "challenge" || /^just a moment/i.test(s.title) || s.challengeScript)) return { render: false, why: "a bot check", challenge: true };
  if (extractedChars < 400 && s.scripts > 0) return { render: true, why: "little text and scripts" };
  if (s.emptyAppRoot && s.visibleChars < 2000) return { render: true, why: "an empty app root" };
  if (s.noscriptAsksJs && extractedChars < 2000) return { render: true, why: "the page asks for JavaScript" };
  if (s.htmlBytes > 50 * 1024 && extractedChars / s.htmlBytes < 0.005 && s.scriptBytes >= s.htmlBytes / 2) return { render: true, why: "an app shell" };
  return { render: false };
}

// ---- extraction -------------------------------------------------------------------------------------------------

type Slot = { w: Worker; busy: boolean; idle?: ReturnType<typeof setTimeout> };
const pool: Slot[] = [];
const slots = new Semaphore(WEBTOOLS_LIMITS.workers);
let seq = 0;
function endSlot(s: Slot): void {
  clearTimeout(s.idle);
  const i = pool.indexOf(s);
  if (i >= 0) pool.splice(i, 1);
  try { s.w.terminate(); } catch { /* gone */ }
}
function newSlot(): Slot {
  const w = new Worker(new URL("./extract-worker.ts", import.meta.url).href);
  (w as any).unref?.();
  const s: Slot = { w, busy: false };
  pool.push(s);
  return s;
}

/** The workers alive now (tests). */
export const extractWorkers = () => pool.length;

/** The worker's answer to `msg` (its field `key`) within `ms`; rejects on a timeout (the worker ended) or the worker's error. */
async function inWorker<T>(msg: Record<string, unknown>, key: "page" | "pdf", ms: number): Promise<T> {
  await slots.take();
  const slot = pool.find((s) => !s.busy) ?? newSlot();
  slot.busy = true;
  clearTimeout(slot.idle);
  try {
    return await new Promise<T>((resolve, reject) => {
      const id = ++seq;
      const timer = setTimeout(() => { endSlot(slot); reject(new Error("timeout")); }, ms);
      slot.w.onmessage = (ev: MessageEvent) => {
        if (ev.data?.id !== id) return;
        clearTimeout(timer);
        if (ev.data[key]) resolve(ev.data[key]);
        else reject(Object.assign(new Error(String(ev.data.error ?? "failed")), ev.data.password ? { password: true } : {}));
      };
      slot.w.onerror = (e) => { clearTimeout(timer); endSlot(slot); reject(new Error(String((e as ErrorEvent)?.message ?? "worker error"))); };
      slot.w.postMessage({ id, ...msg });
    });
  } finally {
    slot.busy = false;
    if (pool.includes(slot)) { slot.idle = setTimeout(() => endSlot(slot), WEBTOOLS_LIMITS.workerIdleMs); (slot.idle as any).unref?.(); }
    slots.give();
  }
}

const BLOCK = new Set(["p", "div", "section", "article", "main", "li", "ul", "ol", "table", "tr", "br", "hr", "h1", "h2", "h3", "h4", "h5", "h6", "pre", "blockquote", "dd", "dt", "header", "footer", "nav", "aside", "figure", "figcaption", "form"]);
/** The last resort (design §5.2 step 7): the page's visible text, a line break at each block element, by Bun's HTMLRewriter. */
export async function plainTextOf(html: string): Promise<string> {
  let out = "", hidden = 0;
  await new HTMLRewriter()
    .on("*", {
      element(el: any) {
        const tag = String(el.tagName).toLowerCase();
        if (HIDDEN.has(tag)) { hidden++; try { el.onEndTag(() => { hidden--; }); } catch { hidden--; } return; }
        if (BLOCK.has(tag)) { out += "\n"; if (tag.startsWith("h") && tag.length === 2) out += "#".repeat(Number(tag[1])) + " "; }
      },
    })
    .onDocument({ text(t: any) { if (!hidden) out += String(t.text); } })
    .transform(new Response(html)).text();
  return tidyMarkdown(out.replace(/[ \t]+/g, " ").replace(/\n /g, "\n"));
}

/** The page `html` (from `url`) as Markdown: in a worker, else (timeout, error) its plain text with `plain` set. */
export async function extractHtml(html: string, url: string, ms: number = WEBTOOLS_LIMITS.extractMs): Promise<ExtractedPage & { plain?: true }> {
  try { return await inWorker<ExtractedPage>({ html, url }, "page", ms); }
  catch { return { markdown: await plainTextOf(html), how: "fallback", plain: true }; }
}

// ---- PDF (Stage 12.4j; design §3.4, user decision Q3) -------------------------------------------------------------

/** A PDF read: its Markdown (a "## Page n" heading per page, so a part ends at a page), or why it gave nothing. */
export type PdfPage =
  | { markdown: string; title?: string; pages: number; read: number; notes: string[] }
  | { failed: "broken" | "password" | "timeout" | "no-text"; pages?: number; why?: string };

/** The PDF `body` as Markdown, read in the extraction worker (./pdf.ts, unpdf) within `ms`; the bytes stay in memory. */
export async function extractPdf(body: Uint8Array, ms: number = WEBTOOLS_LIMITS.pdfMs, maxPages: number = WEBTOOLS_LIMITS.pdfPages): Promise<PdfPage> {
  let got: { pages: number; text: string[]; title?: string };
  // (a copy: pdf.js takes the buffer it is given, and the caller's body may be a view of a larger one)
  try { got = await inWorker({ pdf: body.slice(), maxPages }, "pdf", ms); }
  catch (e) {
    const why = String((e as Error)?.message ?? e);
    return why === "timeout" ? { failed: "timeout" } : (e as { password?: true }).password ? { failed: "password" } : { failed: "broken", why };
  }
  const pages = got.text.map((t) => tidyMarkdown(String(t ?? "")));
  if (!pages.some((t) => t.length)) return { failed: "no-text", pages: got.pages };
  let markdown = pages.map((t, i) => `## Page ${i + 1}\n\n${t || "(no text on this page)"}`).join("\n\n");
  const notes: string[] = [];
  if (got.pages > pages.length) notes.push(`Read the first ${pages.length} of ${got.pages} pages.`);
  if (markdown.length > WEBTOOLS_LIMITS.pdfChars) {
    markdown = markdown.slice(0, WEBTOOLS_LIMITS.pdfChars);
    notes.push(`Cut at ${WEBTOOLS_LIMITS.pdfChars} characters.`);
  }
  return { markdown, ...(got.title ? { title: got.title } : {}), pages: got.pages, read: pages.length, notes };
}

// ---- parts (design §5.3) ----------------------------------------------------------------------------------------

/** The fenced code blocks of `md`: [start, end) of each, and its opening line. */
function fences(md: string): { start: number; end: number; open: string }[] {
  const out: { start: number; end: number; open: string }[] = [];
  let pos = 0, cur: { start: number; open: string; ch: string; n: number } | undefined;
  while (pos <= md.length) {
    const nl = md.indexOf("\n", pos);
    const lineEnd = nl < 0 ? md.length : nl;
    const line = md.slice(pos, lineEnd);
    const m = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (m) {
      if (!cur) cur = { start: pos, open: line.trim(), ch: m[1]![0]!, n: m[1]!.length };
      else if (m[1]![0] === cur.ch && m[1]!.length >= cur.n && line.trim() === m[1]) { out.push({ start: cur.start, end: lineEnd, open: cur.open }); cur = undefined; }
    }
    if (nl < 0) break;
    pos = nl + 1;
  }
  if (cur) out.push({ start: cur.start, end: md.length, open: cur.open });
  return out;
}

export type Part = { text: string; start: number; end: number; total: number };
/**
 * md[offset, offset+limit) as a part: its end moved back (at most cutBack) to a paragraph's or a heading's start outside
 * a code block; a code block cut in two closed with its fence, and the next part opens it again "(continued code block)".
 */
export function cutPart(md: string, offset: number, limit: number, cutBack: number = WEBTOOLS_LIMITS.cutBack): Part {
  const total = md.length;
  const start = Math.max(0, Math.min(offset, total));
  let end = Math.min(total, start + limit);
  const blocks = fences(md);
  const inside = (p: number) => blocks.find((b) => p > b.start && p < b.end);
  if (end < total) {
    let best = -1;
    for (let i = end; i > Math.max(start, end - cutBack); i--) {
      if (md[i - 1] === "\n" && md[i] !== "\n" && (md[i - 2] === "\n" || md[i] === "#") && !inside(i)) { best = i; break; }
    }
    // (a paragraph right under a heading: cut before the heading, which goes with it)
    if (best > start) {
      const prev = md.lastIndexOf("\n", best - 3) + 1;
      if (prev > start && /^#{1,6} /.test(md.slice(prev, best)) && !inside(prev)) best = prev;
    }
    if (best > start) end = best;
    else {
      const b = inside(end);
      if (b && b.start > start) end = b.start;
      else { const nl = md.lastIndexOf("\n", end - 1); if (nl > start) end = nl + 1; }
    }
  }
  let text = md.slice(start, end);
  const openAt = inside(start);
  if (openAt && start > 0) text = `(continued code block)\n${openAt.open}\n${text}`;
  const openEnd = end < total ? inside(end) : undefined;
  if (openEnd) text = `${text.replace(/\n?$/, "\n")}${/^ {0,3}(`{3,}|~{3,})/.exec(openEnd.open)![1]}`;
  return { text: text.replace(/^\n+/, "").replace(/\s+$/, ""), start, end, total };
}
