// ---- math and diagrams (Stage 4.7p, D228; after pi-pocket (MIT) #253 d161b1cb, 5a5cf5ff, 79338d4d, 8187b9a8; TS since
// Stage 8.6k, was public/app.d/render.js): the math and the closed ```mermaid / ```math fences renderMarkdown marked
// (lib mathNode: .md-math[data-tex]; a fence: .codeblock[data-render]; where they start: web/lib math) are drawn here,
// once each (data-done), after fillMarkdown (markdown.ts) and the viewer's Markdown. The libraries load only when such a
// node shows up, from piayn itself (src/vendor.ts):
// - math: KaTeX (/vendor/katex/), set in the page with trust off (no \href, \url, \html*: no link, class, id or style
//   from the source), output "html", maxSize 5 (pi-pocket 79338d4d: \kern / \raisebox cannot move text far), maxExpand
//   1000. KaTeX builds DOM nodes (no HTML is parsed) and sets their sizes through the style object (CSSOM, which the
//   page's CSP allows). The one style it writes as an attribute in HTML output (a tall delimiter's or a big operator's
//   SVG "width:<w>em", the width its parent span already has) is left out while it runs (renderKatex): the CSP
//   (style-src 'self') would refuse it with a console report. A TeX error throws (throwOnError on, caught: KaTeX's own
//   red error span is such an attribute) and the math stays as written.
// - diagrams: Mermaid, in the sandboxed render frame (public/render/frame.js; an opaque origin), securityLevel strict. The
//   SVG it returns is shown as an <img> of a data: URL: an image runs no script and loads nothing. A diagram is drawn
//   once its fence has closed (a streaming fence is a code block, then the same node is kept: fillMarkdown's __same),
//   and once per source and theme (diagrams). A failure leaves the code block (pi-pocket 8187b9a8). (Stage 5.7t4, D310)
//   The SVG the frame gave for a session's log is kept on the device (web/core/device-cache.ts diagramKeep): a reload
//   shows it from there, the same <img>, without making the frame (diagram); Mermaid still runs only there.
// A drawn block keeps its code block: its Copy copies the source, and a button in its head switches between the two.
// The answer's Copy and the Markdown export use the source text (unchanged).
import { t } from "../../core/i18n.ts";
import { stores } from "../../core/store.ts";
import { pageDeviceCache } from "../../core/device-cache.ts";
import { icon } from "../../lib/core-markdown.ts";
import { DIAGRAM_LIMIT, MATH_LIMIT } from "../../lib/math.ts";

const FRAME_URL = "/vendor/render/frame.html";
const FRAME_MS = 20_000, DIAGRAM_MS = 30_000, KEEP = 64;
type Katex = { render(tex: string, out: Element, o: Record<string, unknown>): void };
type Wait = { resolve: (svg: string) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> };

let katexLoading: Promise<Katex> | null = null;
let frameLoading: Promise<HTMLIFrameElement> | null = null;
let seq = 0;
const waits = new Map<number, Wait>(); // id -> diagrams sent to the frame
const diagrams = new Map<string, Promise<string>>(); // "<theme>\n<source>" -> the promise of its data: URL (the newest KEEP)
const drawn = new Map<string, string>(); // the same keys -> the URL once drawn: shown without waiting when a block is rebuilt
const win = () => window as unknown as { katex?: Katex };

/** Loads KaTeX's script and stylesheet once: the promise of window.katex. */
function katexLoad(): Promise<Katex> {
  katexLoading ??= new Promise((resolve, reject) => {
    const css = document.createElement("link");
    css.rel = "stylesheet";
    css.href = "/vendor/katex/katex.min.css";
    const js = document.createElement("script");
    js.src = "/vendor/katex/katex.min.js";
    js.addEventListener("load", () => { const k = win().katex; if (k) resolve(k); else reject(new Error("KaTeX did not load")); });
    js.addEventListener("error", () => reject(new Error("KaTeX did not load")));
    document.head.append(css, js);
  });
  return katexLoading;
}
/**
 * `tex` set by KaTeX in a new <span> (throws on a TeX error). While it runs, a style attribute KaTeX writes is left out
 * (the CSP would refuse it; the SVG width it carries is its parent's); setAttribute is restored right after.
 */
function renderKatex(katex: Katex, tex: string, display: boolean): HTMLSpanElement {
  const out = document.createElement("span");
  const proto = Element.prototype, setAttr = proto.setAttribute;
  proto.setAttribute = function (this: Element, name: string, value: string) {
    if (String(name).toLowerCase() !== "style") setAttr.call(this, name, value);
  };
  try {
    katex.render(tex, out, { displayMode: display, output: "html", throwOnError: true, trust: false, strict: "ignore", maxSize: 5, maxExpand: 1000 });
  } finally {
    proto.setAttribute = setAttr;
  }
  out.setAttribute("aria-hidden", "true");
  return out;
}
/** One .md-math: set, with its TeX as its accessible name; as written when KaTeX cannot set it. */
function renderMath(katex: Katex, n: Element): void {
  const tex = n.getAttribute("data-tex") || "";
  try {
    n.replaceChildren(renderKatex(katex, tex, n.getAttribute("data-display") === "1"));
    n.setAttribute("role", "math");
    n.setAttribute("aria-label", tex);
    n.classList.add("md-math-on");
  } catch { /* a TeX error: the source as written stays */ }
}
/** A drawn view in front of a code block's source, and the head's button that switches between them. */
function renderShow(wrap: HTMLElement, view: HTMLElement, label: string): void {
  view.classList.add("cb-render");
  const head = wrap.querySelector(":scope > .cb-head");
  if (!head) return;
  head.after(view);
  const b = document.createElement("button");
  b.className = "cb-view";
  b.type = "button";
  const relabel = () => {
    const shown = wrap.dataset.view === "render";
    const span = document.createElement("span");
    span.textContent = t(shown ? "render.showSource" : label);
    b.replaceChildren(icon(document, shown ? "code" : "eye"), span);
    b.setAttribute("aria-pressed", String(!shown));
  };
  b.addEventListener("click", () => { wrap.dataset.view = wrap.dataset.view === "render" ? "source" : "render"; relabel(); });
  wrap.dataset.view = "render";
  relabel();
  head.insertBefore(b, head.querySelector(".cb-copy"));
}
function renderMathFence(katex: Katex, wrap: HTMLElement): void {
  const code = wrap.querySelector("pre code");
  const tex = code ? (code.textContent || "").trim() : "";
  if (!tex || tex.length > MATH_LIMIT) return;
  let out: HTMLSpanElement;
  try { out = renderKatex(katex, tex, true); } catch { return; } // the code block stays
  const view = document.createElement("div");
  view.className = "md-math md-math-display md-math-on";
  view.setAttribute("role", "math");
  view.setAttribute("aria-label", tex);
  view.append(out);
  renderShow(wrap, view, "render.showMath");
}

/** The render frame (once): the promise of the <iframe> once its script has said it is ready. */
function renderFrame(): Promise<HTMLIFrameElement> {
  frameLoading ??= new Promise((resolve, reject) => {
    const f = document.createElement("iframe");
    f.className = "render-frame";
    f.setAttribute("sandbox", "allow-scripts");
    f.setAttribute("aria-hidden", "true");
    f.setAttribute("tabindex", "-1");
    f.title = "render";
    // (Stage 11.6g, RV4 #2) a frame that did not load goes with its listener: the next block makes a new one
    const timer = setTimeout(() => { frameLoading = null; window.removeEventListener("message", onMessage); f.remove(); reject(new Error("the render frame did not load")); }, FRAME_MS);
    const onMessage = (ev: MessageEvent) => {
      const d = ev.data;
      if (ev.source !== f.contentWindow || !d || d.piaynRender !== 1) return;
      if (d.ready === true) { clearTimeout(timer); resolve(f); return; }
      const w = waits.get(d.id);
      if (!w) return;
      waits.delete(d.id);
      clearTimeout(w.timer);
      if (typeof d.svg === "string") w.resolve(d.svg); else w.reject(new Error(String(d.error || "not drawn")));
    };
    window.addEventListener("message", onMessage);
    f.src = FRAME_URL;
    document.body.append(f);
  });
  return frameLoading;
}
/** The light or dark theme the page shows now (data-theme, or the system's when it follows the system). */
export function renderTheme(): "light" | "dark" {
  const set = document.documentElement.dataset.theme;
  if (set === "light" || set === "dark") return set;
  return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}
const deviceCache = () => pageDeviceCache() as { diagram(k: string): Promise<unknown>; diagramKeep(k: string, svg: string, sid: string): Promise<unknown> };
/**
 * The promise of a Mermaid source's drawing as a data: URL, drawn once per source and theme: kept on the device (Stage
 * 5.7t4, D310), else drawn in the frame and kept there for the session `keepFor()` names once it is drawn (a block in a
 * session's log; none: a viewed file's).
 */
function renderDiagram(source: string, theme: string, keepFor: () => string | null): Promise<string> {
  const key = `${theme}\n${source}`;
  let p = diagrams.get(key);
  if (p) return p;
  const draw = () => renderFrame().then((f) => new Promise<string>((resolve, reject) => {
    const id = ++seq;
    const timer = setTimeout(() => { waits.delete(id); reject(new Error("timed out")); }, DIAGRAM_MS);
    waits.set(id, { resolve, reject, timer });
    f.contentWindow!.postMessage({ piaynRender: 1, id, source, theme }, "*");
  })).then((svg) => {
    const sid = keepFor();
    if (sid) deviceCache().diagramKeep(key, svg, sid).catch(() => {});
    return svg;
  });
  const kept = (): Promise<unknown> => { try { return deviceCache().diagram(key); } catch (e) { return Promise.reject(e); } };
  p = kept().catch(() => undefined).then((k) => (typeof k === "string" ? k : draw())).then((svg) => {
    const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    drawn.set(key, url);
    if (drawn.size > KEEP) drawn.delete(drawn.keys().next().value!);
    return url;
  });
  p.catch(() => diagrams.delete(key)); // (a failure is asked again when the block is rebuilt)
  diagrams.set(key, p);
  if (diagrams.size > KEEP) diagrams.delete(diagrams.keys().next().value!);
  return p;
}
function renderMermaid(wrap: HTMLElement): void {
  const code = wrap.querySelector("pre code");
  const source = code ? code.textContent || "" : "";
  if (!source.trim() || source.length > DIAGRAM_LIMIT) return;
  const theme = renderTheme();
  const show = (url: string) => {
    if (wrap.dataset.view) return;
    const img = document.createElement("img");
    img.alt = t("render.diagram");
    img.decoding = "async";
    img.src = url;
    const view = document.createElement("div");
    view.append(img);
    renderShow(wrap, view, "render.showDiagram");
  };
  const done = drawn.get(`${theme}\n${source}`);
  if (done) { show(done); return; }
  // (kept on the device: a block in the session's log, not a viewed file's; asked once drawn: a new answer's block is
  // drawn before its row joins the log)
  const keepFor = () => (wrap.closest("#log") ? stores().session.getState().sid || null : null);
  renderDiagram(source, theme, keepFor).then(show, () => { wrap.setAttribute("data-render-failed", ""); }); // the code block stays
}

/** Draws the math and the diagrams in `root` (a Markdown container of this page) not drawn yet. */
export function renderRich(root: Element | null | undefined): void {
  if (!root || root.ownerDocument !== document || !root.querySelector) return; // (a PiP window's nodes: as written)
  for (const wrap of root.querySelectorAll<HTMLElement>('.codeblock[data-render="mermaid"]:not([data-done])')) {
    wrap.setAttribute("data-done", "");
    renderMermaid(wrap);
  }
  const math = [...root.querySelectorAll<HTMLElement>('.md-math:not([data-done]), .codeblock[data-render="math"]:not([data-done])')];
  if (!math.length) return;
  for (const n of math) n.setAttribute("data-done", "");
  const draw = (katex: Katex) => { for (const n of math) if (n.classList.contains("codeblock")) renderMathFence(katex, n); else renderMath(katex, n); };
  const k = win().katex;
  if (k) draw(k); else katexLoad().then(draw, () => { /* not loaded: the math stays as written */ });
}
