// Markdown, math, diagrams and the log's paths (Stage 8.6k): web/features/rich in happy-dom. Replaces tests/render.test.ts's
// "page code (app.d/render.js)" source checks, tests/images.test.ts's fillMarkdown source lines, tests/ui-viewer.test.ts's
// openPathFrom / file-paths.js lines and tests/transcript-stamps.test.ts's syncDayTimer lines: what they pinned is
// checked here by what the code does (KaTeX through a stand-in window.katex; the render frame's answers by its message
// events), and the security lines stay as source checks of the new files. Chrome: tests/e2e.d/render.ts (KaTeX and
// Mermaid for real), viewer, pip, page-scroll.
// Run: bun test tests/web-rich.test.tsx
import { afterAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { webEnv } from "./helpers/web.ts";
import { setPage } from "../web/core/page-ref.ts";
import { stores as sessionStores } from "../web/core/store.ts";

const W = await webEnv();
const { act } = W;
const g = globalThis as any;
const ROOT = join(import.meta.dir, "..");
const src = (f: string) => readFileSync(join(ROOT, f), "utf8");

setPage({ closeOverlays: () => {} });
// (Stage 8.8r) the open session (a path opens in its viewer): the session store's sid
W.keep(() => sessionStores().session.setState({ sid: "7" }));
// happy-dom loads no script, stylesheet or frame page (its loading is off) and logs that it did not: not this test's failure
const realError = console.error;
console.error = (...a: unknown[]) => { if (!/loading is disabled/.test(String((a[0] as Error)?.message ?? a[0]))) realError(...a); };
afterAll(() => { setPage(null); delete g.katex; console.error = realError; });

const { fillMarkdown } = await import("../web/features/rich/markdown.ts");
const { renderRich, renderTheme } = await import("../web/features/rich/render.ts");
const { installPaths, openPathFrom } = await import("../web/features/rich/paths.ts");
const viewer = await import("../web/features/viewer/store.ts");
const openings: [string, number][] = [];
viewer.viewer.subscribe((s, was) => { if (s.seq !== was.seq) openings.push([s.path, s.line]); });

/** A stand-in KaTeX: writes the TeX as text, sets a style attribute (left out) and a style property (kept); "\\bad" throws. */
const katexCalls: [string, boolean, Record<string, unknown>][] = [];
g.katex = {
  render(tex: string, out: HTMLElement, o: Record<string, unknown>) {
    katexCalls.push([tex, o.displayMode as boolean, o]);
    if (tex.includes("\\bad")) throw new Error("ParseError");
    const s = document.createElement("span");
    s.className = "katex";
    s.setAttribute("style", "width:2em");
    s.setAttribute("data-x", "1");
    s.textContent = `K(${tex})`;
    out.append(s);
  },
};

describe("fillMarkdown", () => {
  test("Markdown as DOM nodes; a streaming tick replaces only the changed blocks; extra blocks go; math drawn after", () => {
    const n = document.createElement("div");
    document.body.append(n);
    fillMarkdown(n, "first **para**\n\nsecond", null);
    expect([n.children.length, n.querySelector("strong")!.textContent, n.lastElementChild!.textContent]).toEqual([2, "para", "second"]);
    const [p1] = [...n.children];
    fillMarkdown(n, "first **para**\n\nsecond grows", null);
    expect([n.firstElementChild === p1, n.lastElementChild!.textContent, n.children.length]).toEqual([true, "second grows", 2]);
    fillMarkdown(n, "first **para**", null);
    expect([n.children.length, n.firstElementChild === p1]).toEqual([1, true]);
    // text only: a tag in the source stays text
    fillMarkdown(n, "<b onclick=x>hi</b> <script>1</script>", null);
    expect([n.querySelector("b"), n.querySelector("script"), n.textContent!.includes("<b onclick=x>hi</b>")]).toEqual([null, null, true]);
    katexCalls.length = 0;
    fillMarkdown(n, "area $x^2$", null);
    expect([katexCalls.map(([t, d]) => [t, d]), n.querySelector(".md-math")!.getAttribute("role")]).toEqual([[["x^2", false]], "math"]);
    n.remove();
  });

  test("(Stage 13.2l) text that grows, by a character or by pieces, shows at every step what the whole text drawn afresh shows", () => {
    const texts = [
      "# Title\n\nA *b* `c.ts` [l](https://a.b/c)\nnext **line**\nSetext\n---\n\nend",
      "- a\n- b\n  - c\n\n  more\n\n- d\n\n\n1. x\n2. y\n\n   z\n3) w\n* s\n+ t\n\ntext\n    ind",
      "a | b\n--|:-:\n1 | 2\n3 | `x\\|y`\n\n| c |\n|---|\n| d |\ntail\n# h\n| e | f |\nno",
      "> q\n> - a\n> ```js\n> x\n\n> r\nlazy\n\n```ts\nlet a = 1;\n\n# no\n```\n~~~\nopen\n```\n~~~\n***\nz",
      "[ref]: https://a.b\n\n[ref] and [x][ref]\n\n[x]: https://c.d\n\n![i](img/p.png) $$\nx\n\ny\n$$\n\n\\[\na\n\\]\r\nend\r\n\r\n- z",
    ];
    // and lines put together by chance (a fixed seed): what may follow what, more than one thinks of
    const POOL = ["", "", "text", "- a", "- b", "  - c", "  more", "1. x", "2. y", "> q", ">", "# h", "---", "a | b", "--|--", "1 | 2", "```js", "```", "~~~", "    ind", "$$", "\\[", "\\]", "[r]: https://a.b", "**b", "b**"];
    let seed = 13;
    const next = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    for (let i = 0; i < 60; i++) texts.push(Array.from({ length: 14 }, () => POOL[next(POOL.length)]).join("\n"));
    const bad: unknown[] = [];
    texts.forEach((text, at) => {
      for (const step of at < 5 ? [1, 7] : [3]) {
        const grown = document.createElement("div");
        for (let i = step; i < text.length + step; i += step) {
          const fresh = document.createElement("div"), now = text.slice(0, i);
          fillMarkdown(grown, now, "7");
          fillMarkdown(fresh, now, "7");
          if (grown.innerHTML !== fresh.innerHTML) bad.push([now, grown.innerHTML, fresh.innerHTML]);
        }
      }
    });
    expect(bad.slice(0, 2)).toEqual([]);
  });

  test("images load through the session's raw route (no session: none); a code block's opened fold stays through a tick", () => {
    const n = document.createElement("div");
    fillMarkdown(n, "![x](img/p.png)", "7");
    expect(n.querySelector("img")!.getAttribute("src")).toBe("/api/sessions/7/raw?path=img%2Fp.png");
    const m = document.createElement("div");
    fillMarkdown(m, "![x](img/p.png)", null);
    expect(m.querySelector('img[src^="/api/"]')).toBeNull();
    const long = Array.from({ length: 60 }, (_, i) => `line ${i}`).join("\n");
    fillMarkdown(n, "```js\n" + long + "\n```", "7");
    const w = n.querySelector(".codeblock") as HTMLElement;
    W.lib.setFold(w, true, true); // the reader opened it
    fillMarkdown(n, "```js\n" + long + "\nmore\n```", "7");
    const w2 = n.querySelector(".codeblock") as HTMLElement;
    expect([w2 === w, w2.dataset.fold]).toEqual([false, "open"]);
  });

  test("source: no HTML parsing; images only with a session; carryFold and carryImages before a replace; renderRich last", () => {
    const md = src("web/features/rich/markdown.ts");
    expect(md).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|DOMParser|createContextualFragment|document\.write|dangerouslySetInnerHTML/);
    expect(md).toContain("const image = sid ? (p: string) => viewUrl(sid, p, true) : undefined;");
    expect(md).toContain("carryFold(old[i], b); carryImages(old[i], b); old[i]!.replaceWith(b);");
    expect(md).toMatch(/renderRich\(n\);[^\n]*\n\}\n?$/);
  });
});

describe("renderRich: math (KaTeX)", () => {
  test("each .md-math set once, with its TeX as its name; KaTeX's style attribute left out (setAttribute restored); a TeX error stays as written", () => {
    const n = document.createElement("div");
    document.body.append(n);
    n.append(Object.assign(document.createElement("span"), { className: "md-math", textContent: "$a$" }));
    n.append(Object.assign(document.createElement("span"), { className: "md-math", textContent: "$\\bad$" }));
    n.children[0]!.setAttribute("data-tex", "a");
    n.children[1]!.setAttribute("data-tex", "\\bad");
    n.children[1]!.setAttribute("data-display", "1");
    const setAttr = Element.prototype.setAttribute;
    katexCalls.length = 0;
    renderRich(n);
    const [ok, bad] = [...n.children] as HTMLElement[];
    const k = ok!.querySelector(".katex")!;
    expect([ok!.getAttribute("role"), ok!.getAttribute("aria-label"), ok!.classList.contains("md-math-on"), k.hasAttribute("style"), k.getAttribute("data-x"), ok!.firstElementChild!.getAttribute("aria-hidden")])
      .toEqual(["math", "a", true, false, "1", "true"]);
    expect([bad!.textContent, bad!.hasAttribute("role"), bad!.hasAttribute("data-done"), Element.prototype.setAttribute === setAttr]).toEqual(["$\\bad$", false, true, true]);
    expect(katexCalls.map(([t, d, o]) => [t, d, o.trust, o.throwOnError, o.output, o.maxSize, o.maxExpand])).toEqual([["a", false, false, true, "html", 5, 1000], ["\\bad", true, false, true, "html", 5, 1000]]);
    katexCalls.length = 0;
    renderRich(n); // drawn once (data-done)
    expect(katexCalls.length).toBe(0);
    n.remove();
  });

  test("a closed ```math fence: drawn in front of its code, a head button switches; a PiP window's nodes are left as written", () => {
    const n = document.createElement("div");
    document.body.append(n);
    fillMarkdown(n, "```math\nE = mc^2\n```", null);
    const w = n.querySelector('.codeblock[data-render="math"]') as HTMLElement;
    const b = w.querySelector(".cb-head .cb-view") as HTMLButtonElement;
    expect([w.dataset.view, w.querySelector(".cb-render")!.getAttribute("aria-label"), b.getAttribute("aria-pressed"), b.textContent, b.nextElementSibling?.className]).toEqual(["render", "E = mc^2", "false", W.I18N.t("render.showSource"), "cb-copy"]);
    b.click();
    expect([w.dataset.view, b.getAttribute("aria-pressed"), b.textContent]).toEqual(["source", "true", W.I18N.t("render.showMath")]);
    // another document's node (a PiP window): nothing drawn
    const other = document.implementation.createHTMLDocument("pip");
    const o = other.createElement("div");
    const m = other.createElement("span");
    m.className = "md-math";
    m.setAttribute("data-tex", "z");
    o.append(m);
    katexCalls.length = 0;
    renderRich(o);
    expect([katexCalls.length, m.hasAttribute("data-done")]).toEqual([0, false]);
    n.remove();
  });

  test("without window.katex: its script and stylesheet are added once, from /vendor/katex/", async () => {
    const k = g.katex;
    delete g.katex;
    const n = document.createElement("div");
    const m = document.createElement("span");
    m.className = "md-math";
    m.setAttribute("data-tex", "q");
    n.append(m);
    const before = document.head.querySelectorAll('script[src="/vendor/katex/katex.min.js"]').length;
    renderRich(n);
    const n2 = document.createElement("div");
    const m2 = m.cloneNode() as HTMLElement;
    m2.removeAttribute("data-done");
    n2.append(m2);
    renderRich(n2);
    expect([document.head.querySelectorAll('script[src="/vendor/katex/katex.min.js"]').length - before, !!document.head.querySelector('link[rel=stylesheet][href="/vendor/katex/katex.min.css"]')]).toEqual([1, true]);
    g.katex = k;
  });
});

describe("renderRich: diagrams (Mermaid in the render frame)", () => {
  test("the sandboxed frame (scripts only) draws it; the SVG is an <img> of a data: URL; once per source and theme; kept on the device for the log's session; a failure leaves the code", async () => {
    const kept: [string, string, string][] = [];
    // (Stage 8.8v) the page's device cache (web/core/device-cache.ts pageDeviceCache's one, imported by render.ts)
    const had = g.__piaynPageDeviceCache;
    g.__piaynPageDeviceCache = { diagram: async () => undefined, diagramKeep: async (k: string, svg: string, sid: string) => { kept.push([k, svg, sid]); } };
    const { stores } = await import("../web/core/store.ts");
    stores().session.setState({ sid: "7" }); // (the open session: a block in its log is kept for it)
    const log = document.createElement("div");
    log.id = "log";
    document.body.append(log);
    const n = document.createElement("div");
    log.append(n);
    fillMarkdown(n, "```mermaid\ngraph TD; A-->B\n```\n\n```mermaid\ngraph TD; bad\n```", "7");
    await new Promise((r) => setTimeout(r, 0)); // (the device's copy asked first: none)
    const f = document.querySelector("iframe.render-frame") as HTMLIFrameElement;
    expect([f.getAttribute("sandbox"), f.getAttribute("aria-hidden"), f.getAttribute("tabindex"), f.getAttribute("src")]).toEqual(["allow-scripts", "true", "-1", "/vendor/render/frame.html"]);
    const posted: any[] = [];
    // (happy-dom makes no frame window while its page loading is off: a stand-in that records what is sent)
    const cw = { postMessage: (m: any) => posted.push(m) };
    Object.defineProperty(f, "contentWindow", { value: cw, configurable: true });
    const say = (data: unknown) => window.dispatchEvent(new MessageEvent("message", { data, source: cw as any }));
    // a message from elsewhere is not the frame's
    window.dispatchEvent(new MessageEvent("message", { data: { piaynRender: 1, ready: true }, source: window as any }));
    await new Promise((r) => setTimeout(r, 0));
    expect(posted).toEqual([]);
    await act(async () => { say({ piaynRender: 1, ready: true }); await new Promise((r) => setTimeout(r, 0)); });
    expect(posted.map((p) => [p.piaynRender, p.source, p.theme])).toEqual([[1, "graph TD; A-->B", renderTheme()], [1, "graph TD; bad", renderTheme()]]);
    await act(async () => { say({ piaynRender: 1, id: posted[0].id, svg: "<svg>a</svg>" }); say({ piaynRender: 1, id: posted[1].id, error: "parse" }); await new Promise((r) => setTimeout(r, 0)); });
    const [ok, bad] = [...n.querySelectorAll(".codeblock")] as HTMLElement[];
    const img = ok!.querySelector(".cb-render img") as HTMLImageElement;
    expect([img.getAttribute("src"), img.alt, ok!.dataset.view, kept]).toEqual([`data:image/svg+xml;charset=utf-8,${encodeURIComponent("<svg>a</svg>")}`, W.I18N.t("render.diagram"), "render", [[`${renderTheme()}\ngraph TD; A-->B`, "<svg>a</svg>", "7"]]]);
    expect([bad!.hasAttribute("data-render-failed"), bad!.querySelector(".cb-render"), !!bad!.querySelector("pre code")]).toEqual([true, null, true]);
    // the same source again (a rebuilt block): shown at once, nothing sent
    const m = document.createElement("div");
    fillMarkdown(m, "```mermaid\ngraph TD; A-->B\n```", null);
    expect([!!m.querySelector(".cb-render img"), posted.length, document.querySelectorAll("iframe.render-frame").length]).toEqual([true, 2, 1]);
    g.__piaynPageDeviceCache = had;
    log.remove();
  });

  test("(Stage 11.6g, RV4 #2) a frame that never said ready: gone with its listener after FRAME_MS; the next block makes a new one", async () => {
    const fresh = await import("../web/features/rich/render.ts?frame-fail"); // (its own frame, not the test above's)
    const realSet = globalThis.setTimeout;
    const frameTimers: (() => void)[] = [];
    g.setTimeout = (fn: () => void, ms?: number, ...a: unknown[]) => (ms === 20_000 ? (frameTimers.push(fn), 0) : realSet(fn, ms, ...a));
    const tick = () => new Promise((r) => realSet(r, 0));
    const block = (source: string) => {
      const box = document.createElement("div");
      box.innerHTML = '<div class="codeblock" data-render="mermaid"><div class="cb-head"></div><pre><code></code></pre></div>';
      box.querySelector("code")!.textContent = source;
      document.body.append(box);
      fresh.renderRich(box);
      return box.firstElementChild as HTMLElement;
    };
    const frames = () => document.querySelectorAll("iframe.render-frame").length;
    const had = g.__piaynPageDeviceCache;
    g.__piaynPageDeviceCache = { diagram: async () => undefined, diagramKeep: async () => {} };
    try {
      const before = frames();
      const one = block("graph TD; X-->Y");
      await tick();
      expect([frames(), frameTimers.length]).toEqual([before + 1, 1]);
      await act(async () => { frameTimers[0]!(); await tick(); await tick(); });
      expect([one.hasAttribute("data-render-failed"), frames()]).toEqual([true, before]);
      const two = block("graph TD; Y-->Z");
      await tick();
      expect(frames()).toBe(before + 1); // (old code: the rejected promise kept, no frame, the block failed at once)
      const f = [...document.querySelectorAll("iframe.render-frame")].at(-1) as HTMLIFrameElement;
      const posted: any[] = [];
      const cw = { postMessage: (m: any) => posted.push(m) };
      Object.defineProperty(f, "contentWindow", { value: cw, configurable: true });
      const say = (data: unknown) => window.dispatchEvent(new MessageEvent("message", { data, source: cw as any }));
      await act(async () => { say({ piaynRender: 1, ready: true }); await tick(); });
      await act(async () => { say({ piaynRender: 1, id: posted[0].id, svg: "<svg>z</svg>" }); await tick(); await tick(); });
      expect([two.hasAttribute("data-render-failed"), !!two.querySelector(".cb-render img")]).toEqual([false, true]);
      one.parentElement!.remove();
      two.parentElement!.remove();
      f.remove();
    } finally { g.setTimeout = realSet; g.__piaynPageDeviceCache = had; }
  });

  test("source: no HTML parsed, a frame of scripts only (never same-origin), the frame's own messages, KaTeX with trust off and its style attribute dropped", () => {
    const r = src("web/features/rich/render.ts");
    expect(r).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|DOMParser|createContextualFragment|document\.write|dangerouslySetInnerHTML/);
    expect(r).toContain('f.setAttribute("sandbox", "allow-scripts")');
    expect(r).not.toContain("allow-same-origin");
    expect(r).toContain("ev.source !== f.contentWindow");
    expect(r).toMatch(/finally \{\s*proto\.setAttribute = setAttr;/);
    expect(r).toContain('if (String(name).toLowerCase() !== "style") setAttr.call(this, name, value);');
    expect(r).not.toMatch(/\.style\b|cssText|setProperty/);
    expect(r).toContain("root.ownerDocument !== document");
  });
});

describe("paths in the log", () => {
  test("a click or Enter / Space on a path opens the viewer at its line; inside a link the link wins; a selection in it does not open", async () => {
    const opens: unknown[][] = [];
    openings.length = 0;
    // the viewer's open (web/features/viewer store) reads the open session; an empty answer is enough here
    W.fakeApi({});
    const log = document.createElement("div");
    log.id = "log";
    document.body.append(log);
    installPaths(log);
    const code = document.createElement("code");
    code.dataset.path = "src/a.ts:12";
    const a = document.createElement("a");
    a.href = "#x";
    const inLink = document.createElement("code");
    inLink.dataset.path = "b.ts";
    a.append(inLink);
    log.append(code, a);
    const after = (e: Event) => opens.push([e.type, e.defaultPrevented]);
    document.addEventListener("click", after);
    document.addEventListener("keydown", after);
    await act(async () => { code.click(); });
    await act(async () => { inLink.click(); });
    await act(async () => { code.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    await act(async () => { code.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true, repeat: true })); });
    await act(async () => { code.dispatchEvent(new KeyboardEvent("keydown", { key: "x", bubbles: true, cancelable: true })); });
    document.removeEventListener("click", after);
    document.removeEventListener("keydown", after);
    // opened: stopped at #log (no document listener saw it), not the link's; a key other than Enter / Space passes on
    // (a held key's repeat neither)
    expect([opens, openings]).toEqual([[["click", false], ["keydown", false], ["keydown", false]], [["src/a.ts", 12], ["src/a.ts", 12]]]);
    await act(async () => { viewer.closeViewer(); });
    log.remove();
  });

  test("Enter / Space on an image's path opens it (as on a code path); on another element with a path, only a click does", async () => {
    openings.length = 0;
    W.fakeApi({});
    const log = document.createElement("div");
    document.body.append(log);
    installPaths(log);
    const img = document.createElement("img"), span = document.createElement("span");
    img.dataset.path = "img/p.png"; span.dataset.path = "src/s.ts";
    log.append(img, span);
    await act(async () => { img.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true })); });
    await act(async () => { span.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    expect(openings.map(([p]) => p)).toEqual(["img/p.png"]);
    await act(async () => { span.click(); });
    expect(openings.map(([p]) => p)).toEqual(["img/p.png", "src/s.ts"]);
    await act(async () => { viewer.closeViewer(); });
    log.remove();
  });

  test("openPathFrom: the default prevented (a card's summary does not toggle); selecting the path's text does not open it", () => {
    const p = document.createElement("code");
    p.dataset.path = "c.ts";
    p.textContent = "c.ts";
    document.body.append(p);
    const sel = getSelection()!;
    const range = document.createRange();
    range.selectNodeContents(p);
    sel.removeAllRanges();
    sel.addRange(range);
    (sel as any).containsNode = (n: Node) => n === p; // (happy-dom's containsNode does not see a range in the node)
    const e = new MouseEvent("click", { bubbles: true, cancelable: true });
    let stopped = true;
    openings.length = 0;
    document.addEventListener("click", () => { stopped = false; }, { once: true });
    p.addEventListener("click", (ev) => openPathFrom(ev, p), { once: true });
    p.dispatchEvent(e);
    expect([e.defaultPrevented, stopped, openings]).toEqual([true, false, []]); // (not stopped: a selection is not an open)
    delete (sel as any).containsNode;
    sel.removeAllRanges();
    p.remove();
  });
});
