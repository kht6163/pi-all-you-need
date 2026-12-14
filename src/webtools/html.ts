// A web page's HTML as Markdown (Stage 12.4g, D637; design §5.1–§5.2): linkedom's DOM, Mozilla Readability's article,
// Turndown with the GFM plugin (tables, strikethrough, task lists). Pure and synchronous: it runs in a worker
// (./extract-worker.ts, so a large page does not hold the server's event loop) and in tests. Swap the extractor here
// (defuddle, say) without touching the callers: htmlToMarkdown(html, baseUrl) → ExtractedPage.
import { parseHTML } from "linkedom";
import { Readability } from "@mozilla/readability";
import TurndownService from "turndown";
import { gfm } from "@joplin/turndown-plugin-gfm";

export type ExtractedPage = {
  markdown: string;
  title?: string;
  siteName?: string;
  byline?: string;
  publishedTime?: string;
  /** How the body was picked: Readability's article, or the fallback (the longest main/article, or the body less its chrome). */
  how: "readability" | "fallback";
};

const DROP = "script, style, noscript, template, iframe, object, embed, input, select, textarea, button, [hidden], [aria-hidden=true], .linenumber, .lineno, .line-numbers-rows, td.gutter";
const CHROME = "nav, header, footer, aside, [role=navigation], [role=banner], [role=contentinfo]";

/** Makes `a[href]` and `img[src]` absolute against `base`; links that are scripts, data or this page's anchors lose their href. */
function absolutize(doc: any, base: string): void {
  const page = base.replace(/#.*$/, "");
  for (const a of doc.querySelectorAll("a[href]")) {
    const href = String(a.getAttribute("href") ?? "").trim();
    let abs: URL | undefined;
    try { abs = new URL(href, base); } catch { abs = undefined; }
    if (!abs || (abs.protocol !== "http:" && abs.protocol !== "https:" && abs.protocol !== "mailto:") || href.startsWith("#") || abs.toString().replace(/#.*$/, "") === page && abs.hash) a.removeAttribute("href");
    else a.setAttribute("href", abs.toString());
  }
  for (const img of doc.querySelectorAll("img")) {
    const src = String(img.getAttribute("src") ?? "").trim();
    let abs: URL | undefined;
    try { abs = new URL(src, base); } catch { abs = undefined; }
    if (!abs || (abs.protocol !== "http:" && abs.protocol !== "https:")) img.remove();
    else img.setAttribute("src", abs.toString());
  }
}

/** A `<pre>`'s code language from its class or its `<code>`'s (language-ts, lang-ts, highlight-source-ts). */
function langOf(pre: any): string {
  const cls = `${pre.getAttribute?.("class") ?? ""} ${pre.querySelector?.("code")?.getAttribute?.("class") ?? ""}`;
  const m = /(?:^|\s)(?:language|lang|highlight-source)-([A-Za-z0-9_+#.-]{1,30})/.exec(cls);
  return m ? m[1]! : "";
}

function turndown(): TurndownService {
  const td = new TurndownService({ headingStyle: "atx", codeBlockStyle: "fenced", bulletListMarker: "-", emDelimiter: "*" });
  td.use(gfm);
  // a <pre>: its text as it is, fenced with its language (a fence longer than any backtick run inside)
  td.addRule("pre", {
    filter: (node: any) => node.nodeName === "PRE",
    replacement: (_c: string, node: any) => {
      const text = String(node.textContent ?? "").replace(/\n$/, "");
      const run = Math.max(2, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
      const fence = "`".repeat(run + 1);
      return `\n\n${fence}${langOf(node)}\n${text}\n${fence}\n\n`;
    },
  });
  // an image without alt text says nothing: dropped
  td.addRule("img", {
    filter: "img",
    replacement: (_c: string, node: any) => {
      const alt = String(node.getAttribute("alt") ?? "").replace(/\s+/g, " ").trim(), src = String(node.getAttribute("src") ?? "");
      return alt && /^https?:/.test(src) ? `![${alt.replace(/[\[\]]/g, "")}](${src})` : "";
    },
  });
  // a link without an href (a script's, an anchor's): its text only
  td.addRule("bare-a", { filter: (node: any) => node.nodeName === "A" && !node.getAttribute("href"), replacement: (c: string) => c });
  return td;
}

/** Text tidied: no NUL or invisible format characters, no trailing blanks, at most one empty line in a row. */
export function tidyMarkdown(md: string): string {
  return md.replace(/\u0000/g, "").replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g, "").replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
}

const textLen = (el: any) => String(el?.textContent ?? "").replace(/\s+/g, " ").trim().length;

/** The page `html` (fetched from `baseUrl`) as Markdown with its title and the like. */
export function htmlToMarkdown(html: string, baseUrl: string): ExtractedPage {
  const { document } = parseHTML(html);
  const doc: any = document;
  // (a <base href> moves the links' base)
  let base = baseUrl;
  try { const b = doc.querySelector("base[href]")?.getAttribute("href"); if (b) base = new URL(b, baseUrl).toString(); } catch { /* the page's */ }
  for (const el of doc.querySelectorAll(DROP)) el.remove();
  for (const el of doc.querySelectorAll("[style]")) if (/display\s*:\s*none/i.test(String(el.getAttribute("style")))) el.remove();
  absolutize(doc, base);
  const bodyText = textLen(doc.body);
  const meta = (sel: string) => String(doc.querySelector(sel)?.getAttribute("content") ?? "").trim() || undefined;
  let article: any = null;
  try { article = new Readability(doc.cloneNode(true), { charThreshold: 500, keepClasses: true }).parse(); } catch { article = null; }
  const td = turndown();
  let html2: string, how: ExtractedPage["how"];
  const short = !article?.content || (article.textContent ?? "").trim().length < 200;
  if (article?.content && !(short && bodyText > 1000)) { html2 = article.content; how = "readability"; }
  else {
    const mains = [...doc.querySelectorAll("main, article, [role=main]")];
    const best = mains.sort((a: any, b: any) => textLen(b) - textLen(a))[0];
    if (best && textLen(best) > 200) html2 = best.innerHTML;
    else {
      for (const el of doc.querySelectorAll(CHROME)) el.remove();
      html2 = doc.body?.innerHTML ?? "";
    }
    how = "fallback";
  }
  const markdown = tidyMarkdown(td.turndown(html2));
  const title = (article?.title || String(doc.title ?? "")).replace(/\s+/g, " ").trim() || undefined;
  return {
    markdown, how,
    ...(title ? { title } : {}),
    ...(article?.siteName || meta('meta[property="og:site_name"]') ? { siteName: String(article?.siteName || meta('meta[property="og:site_name"]')).trim() } : {}),
    ...(article?.byline ? { byline: String(article.byline).replace(/\s+/g, " ").trim() } : {}),
    ...(article?.publishedTime || meta('meta[property="article:published_time"]') ? { publishedTime: String(article?.publishedTime || meta('meta[property="article:published_time"]')) } : {}),
  };
}
