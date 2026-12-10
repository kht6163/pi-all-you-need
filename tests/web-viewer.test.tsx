// The file viewer (Stage 2.4a; React since Stage 8.3d): web/features/viewer in happy-dom with a fake api and a fake
// vanilla page (its overlay registry, back stack, hub emit, focusBack / syncInert). Replaces the viewer's source checks
// of tests/ui-viewer.test.ts (index.html's #viewer markup, openFileViewer / loadFileView / closeFileViewer /
// fileViewBody / renderFileViewer, the overlay line, relocalize 220), tests/ui-design.test.ts's emit line and
// tests/images.test.ts's viewed-Markdown image line. Chrome: tests/e2e.d/html-preview.ts, design.ts, archify-card.ts and
// the files step of tests/e2e.test.ts.
// Run: bun test tests/web-viewer.test.tsx
import { afterAll, describe, expect, test } from "bun:test";
import { webEnv } from "./helpers/web.ts";
import { setPage } from "../web/core/page-ref.ts";
import { stores } from "../web/core/store.ts";

const W = await webEnv();
const { act, waitFor } = W;
const g = globalThis as any;

const page = {
  overlays: [] as [string, Record<string, number>, () => void][],
  layers: [] as [string, () => void][],
  emits: [] as [string, unknown, unknown][],
  log: [] as unknown[][],
  current: "7",
  copied: [] as string[],
  notices: [] as string[],
};
const app = document.createElement("div");
app.id = "app";
document.body.append(app);
const opener = document.createElement("button");
opener.id = "opener";
app.append(opener);
// the page's order: the Changes view, #confirm, then the viewer (same z-index: the later one shows over the earlier)
const changes = document.createElement("div");
changes.id = "changes";
changes.className = "confirm changes";
changes.hidden = true;
const host = document.createElement("div");
host.id = "viewer";
host.className = "confirm viewer";
host.hidden = true;
document.body.append(changes, host);
setPage({
  on: () => {},
  overlay: (name: string, o: { close: () => void; closeOn: Record<string, number> }) => page.overlays.push([name, o.closeOn, o.close]),
  backStack: {
    open: (key: string, close: () => void) => { page.layers.push([key, close]); },
    close: async (key: string) => { page.layers = page.layers.filter(([k]) => k !== key); },
    has: (key: string) => page.layers.some(([k]) => k === key),
  },
  closeOverlays: (o: string) => page.log.push(["closeOverlays", o]),
  currentSession: () => page.current,
  focusBack: (n: HTMLElement | null) => { page.log.push(["focusBack", n?.id]); if (n && n.isConnected) { n.focus(); return true; } return false; },
  syncInert: () => page.log.push(["syncInert"]),
  emit: (name: string, v: unknown, head: unknown) => page.emits.push([name, v, head]),
  copyText: async (s: string) => { page.copied.push(s); return true; },
  notice: (m: () => string) => page.notices.push(m()),
});
// (Stage 8.8r) the open session the viewer reads: the session store's sid
W.keep(() => stores().session.setState({ sid: page.current }));
const realFetch = g.fetch;
// happy-dom loads no frame page (its iframe loading is off) and logs that it did not: not this test's failure
const realError = console.error;
console.error = (...a: unknown[]) => { if (!/Iframe page loading is disabled/.test(String((a[0] as Error)?.message ?? a[0]))) realError(...a); };
g.katex = { render: (tex: string, out: Element) => { const s = document.createElement("span"); s.className = "k"; s.textContent = tex; out.append(s); } };
afterAll(() => { setPage(null); delete g.katex; g.fetch = realFetch; console.error = realError; });

await act(async () => { await import("../web/features/viewer/index.ts"); });
await W.partsKept("viewer", host); // (Stage 8.9f, D438: the place's part in this page)
const store = await import("../web/features/viewer/store.ts");
const { viewer, openViewer, closeViewer } = store;

const tt = (k: string, p?: Record<string, unknown>) => W.I18N.t(k, p);
const $ = (id: string) => document.getElementById(id) as HTMLElement;
const L = () => g.PiaynLib;
const view = (path: string) => `/api/sessions/7/view?path=${encodeURIComponent(path)}`;
const TEXT = { kind: "text", path: "/p/src/a.ts", display: "src/a.ts", size: 2048, lang: "ts", text: "const a = 1;\n", download: true };
const MD = { kind: "text", path: "/p/docs/r.md", display: "docs/r.md", size: 40, lang: "md", text: "# Hi\n\nSee `../src/a.ts:3` and ![x](img/p.png), $x^2$\n" };
const DIR = { kind: "dir", path: "/p/docs", display: "docs", size: 3, parent: "/p", entries: [{ name: "sub", dir: true }, { name: "r.md" }, { name: "sk-***", masked: true }], truncated: true };

async function open(path: string, answers: Record<string, unknown>, line = 0) {
  W.fakeApi(answers);
  await act(async () => { openViewer(path, line); });
  await waitFor(() => expect($("fv-panel")).not.toBeNull());
}
async function shut() {
  await act(async () => { closeViewer(); });
  page.log.length = 0;
  page.emits.length = 0;
}

describe("registrations and the frame", () => {
  test("the island in #viewer, the overlay at app.js's orders (login 60, hashchange 20); nothing drawn while closed", () => {
    expect(page.overlays.map(([n, o]) => [n, o])).toEqual([["viewer", { login: 60, hashchange: 20 }]]);
    expect(host.hidden).toBe(true);
    expect(host.children.length).toBe(0); // (nothing drawn while closed)
  });

  test("opening: the menus close first, #viewer shows over an inert #app as layer \"viewer\", the focus on Close, GET /view", async () => {
    opener.focus();
    await open("src/a.ts", { [view("src/a.ts")]: TEXT });
    expect(page.log[0]).toEqual(["closeOverlays", "open:overlay"]);
    expect([host.hidden, app.inert, page.layers.map(([k]) => k)]).toEqual([false, true, ["viewer"]]);
    await waitFor(() => expect(document.activeElement?.id).toBe("fv-close"));
    expect(W.calls).toEqual([view("src/a.ts")]);
    const panel = $("fv-panel");
    expect([panel.getAttribute("role"), panel.getAttribute("aria-modal"), panel.getAttribute("aria-labelledby"), panel.getAttribute("aria-describedby"), panel.className]).toEqual(["dialog", "true", "fv-title", "fv-meta", "cf-panel fv-panel"]);
    expect([...panel.querySelector(".fv-head")!.children].map((n) => n.id)).toEqual(["fv-up", "fv-title", "fv-mode", "fv-download", "fv-copy", "fv-close"]);
    expect([$("fv-body").tabIndex, $("fv-body").getAttribute("aria-label"), $("fv-backdrop").className]).toEqual([0, tt("viewer.label"), "cf-backdrop"]);
  });

  test("a text file: highlighted in .fv-code, its size, title and path; Download's link; Copy path; the hook got the view and the head", async () => {
    await waitFor(() => expect(document.querySelector("#fv-body .fv-code code")).not.toBeNull());
    expect($("fv-body").textContent).toBe("const a = 1;\n");
    expect(document.querySelector("#fv-body .fv-code code span")).not.toBeNull(); // (segments: highlightFile + appendSegs)
    expect([$("fv-title").textContent, $("fv-title").title, $("fv-meta").textContent]).toEqual(["src/a.ts", "/p/src/a.ts", L().formatBytes(2048)]);
    expect([$("fv-up").hidden, $("fv-mode").hidden, $("fv-download").hidden, $("fv-download").getAttribute("href"), $("fv-copy").hidden]).toEqual([false, true, false, "/api/sessions/7/download?path=%2Fp%2Fsrc%2Fa.ts", false]);
    await act(async () => { $("fv-copy").click(); });
    await waitFor(() => expect($("fv-copy").title).toBe(tt("viewer.copied")));
    expect(page.copied).toEqual(["/p/src/a.ts"]);
    expect($("fv-copy").querySelector("use")!.getAttribute("href")).toBe("#i-check");
    const last = page.emits[page.emits.length - 1]!;
    expect([last[0], (last[1] as { path: string }).path, last[2]]).toEqual(["fileViewer", "/p/src/a.ts", document.querySelector("#fv-panel .fv-head")]);
  });

  test("Esc closes it: the layer off, #app given back, the focus back on the opener (the frame's inside goes)", async () => {
    const ev = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    await act(async () => { $("fv-close").dispatchEvent(ev); });
    expect([ev.defaultPrevented, host.hidden, app.inert, page.layers.length, $("fv-panel")]).toEqual([true, true, false, 0, null]);
    expect(page.log).toContainEqual(["syncInert"]);
    expect(page.log).toContainEqual(["focusBack", "opener"]);
    expect(document.activeElement?.id).toBe("opener");
    page.log.length = 0;
  });

  test("Back (the layer's close), the overlay's close and the backdrop close it too; opened over the Changes view #app stays inert", async () => {
    await open("src/a.ts", { [view("src/a.ts")]: TEXT });
    await act(async () => { page.layers[0]![1](); });
    expect(host.hidden).toBe(true);
    await open("src/a.ts", { [view("src/a.ts")]: TEXT });
    await act(async () => { page.overlays[0]![2](); });
    expect(host.hidden).toBe(true);
    changes.hidden = false;
    await open("src/a.ts", { [view("src/a.ts")]: TEXT });
    await act(async () => { $("fv-backdrop").click(); });
    expect([host.hidden, app.inert]).toEqual([true, true]);
    changes.hidden = true;
    app.inert = false;
    page.log.length = 0;
  });

  test("Tab and Shift+Tab go round the panel's shown stops", async () => {
    await open("src/a.ts", { [view("src/a.ts")]: TEXT });
    await waitFor(() => expect($("fv-download").hidden).toBe(false));
    const tab = async (shift = false) => { await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: shift, bubbles: true, cancelable: true })); }); return document.activeElement?.id; };
    $("fv-close").focus();
    expect(await tab()).toBe("fv-body");
    expect(await tab()).toBe("fv-up");
    expect(await tab(true)).toBe("fv-body");
    await shut();
  });
});

describe("what it shows", () => {
  test("Markdown: rendered (images and paths relative to the file's folder, renderRich after), Source shows the text", async () => {
    await open("docs/r.md", { [view("docs/r.md")]: MD });
    await waitFor(() => expect(document.querySelector("#fv-body .md.fv-md h1")?.textContent).toBe("Hi"));
    expect(document.querySelector<HTMLImageElement>("#fv-body img")!.getAttribute("src")).toBe("/api/sessions/7/raw?path=%2Fp%2Fdocs%2Fimg%2Fp.png");
    // its math drawn after (web/features/rich renderRich; a stand-in KaTeX)
    expect([document.querySelector("#fv-body .md-math")!.getAttribute("aria-label"), document.querySelector("#fv-body .md-math .k")?.textContent]).toEqual(["x^2", "x^2"]);
    expect([$("fv-mode").hidden, $("fv-mode").textContent]).toEqual([false, tt("viewer.source")]);
    await act(async () => { $("fv-mode").click(); });
    expect([document.querySelector("#fv-body .md"), document.querySelector("#fv-body .fv-code")?.textContent, $("fv-mode").textContent]).toEqual([null, MD.text, tt("viewer.rendered")]);
    await act(async () => { $("fv-mode").click(); });
    // a path in it (and Enter on it) opens relative to the file's folder, at its line; the focus stays in the viewer
    W.fakeApi({ [view("/p/src/a.ts")]: TEXT });
    const first = viewer.getState().opener;
    const code = document.querySelector<HTMLElement>("#fv-body code[data-path]")!;
    expect(code.dataset.path).toBe("../src/a.ts:3");
    await act(async () => { code.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    await waitFor(() => expect($("fv-title").textContent).toBe("src/a.ts"));
    expect([viewer.getState().path, viewer.getState().line, viewer.getState().opener === first, document.activeElement?.id]).toEqual(["/p/src/a.ts", 3, true, "fv-body"]);
    await shut();
  });

  test("a folder: its entries open in place (a masked one disabled, no path), the truncated note, Up opens the parent", async () => {
    await open("/p/docs", { [view("/p/docs")]: DIR });
    await waitFor(() => expect(document.querySelectorAll("#fv-body .fv-entry").length).toBe(3));
    const e = [...document.querySelectorAll<HTMLButtonElement>("#fv-body .fv-entry")];
    expect(e.map((b) => [b.className, b.dataset.path ?? null, b.disabled, b.textContent])).toEqual([["fv-entry dir", "/p/docs/sub", false, "sub"], ["fv-entry", "/p/docs/r.md", false, "r.md"], ["fv-entry", null, true, "sk-***"]]);
    expect([e[2]!.title, $("fv-meta").textContent, document.querySelector("#fv-body > .fv-note")?.textContent]).toEqual([tt("viewer.maskedName"), tt("viewer.items", { count: 3 }), tt("viewer.truncated", { count: 3 })]);
    W.fakeApi({ [view("/p/docs/r.md")]: MD, [view("/p")]: { ...DIR, path: "/p", parent: null, entries: [] } });
    await act(async () => { e[1]!.click(); });
    await waitFor(() => expect($("fv-title").textContent).toBe("docs/r.md"));
    await act(async () => { $("fv-up").click(); });
    await waitFor(() => expect(W.calls).toContain(view("/p/docs")));
    W.fakeApi({ [view("/p")]: { ...DIR, path: "/p", parent: null, entries: [] } });
    await act(async () => { openViewer("/p"); });
    await waitFor(() => expect(document.querySelector("#fv-body .fv-note")?.textContent).toBe(tt("viewer.emptyDir")));
    expect($("fv-up").hidden).toBe(true); // (no parent)
    await shut();
  });

  test("an HTML file: a sandboxed frame of the html route (scripts and downloads, never same-origin, no referrer); Source shows the text", async () => {
    const HTML = { kind: "text", path: "/p/d.html", display: "d.html", size: 9, lang: "html", text: "<p>hi</p>", preview: true };
    await open("d.html", { [view("d.html")]: HTML });
    await waitFor(() => expect(document.querySelector("#fv-body iframe.fv-frame")).not.toBeNull());
    const f = document.querySelector<HTMLIFrameElement>("#fv-body iframe.fv-frame")!;
    expect([f.getAttribute("sandbox"), f.getAttribute("referrerpolicy"), f.getAttribute("src"), f.title, $("fv-body").className, $("fv-mode").hidden]).toEqual(["allow-scripts allow-downloads", "no-referrer", "/api/sessions/7/html?path=%2Fp%2Fd.html", "d.html", "fv-body framed", false]);
    await act(async () => { $("fv-mode").click(); });
    expect([document.querySelector("#fv-body iframe"), document.querySelector("#fv-body .fv-code")?.textContent, $("fv-body").className]).toEqual([null, "<p>hi</p>", "fv-body"]);
    expect(document.querySelector("#fv-body p")).toBeNull(); // (the HTML is text: nothing parsed)
    await shut();
  });

  test("a large HTML file (no text): the html route's check first; its src after a pass, file_no_access's text instead of the frame", async () => {
    const BIG = { kind: "too_large", path: "/p/big.html", display: "big.html", size: 9e6, preview: true };
    const asked: string[] = [];
    let answer: Response = new Response(null, { status: 204 });
    g.fetch = async (u: string) => { asked.push(String(u)); return answer; };
    await open("big.html", { [view("big.html")]: BIG });
    await waitFor(() => expect(document.querySelector("#fv-body iframe.fv-frame")?.getAttribute("src")).toBe("/api/sessions/7/html?path=%2Fp%2Fbig.html"));
    expect(asked).toEqual(["/api/sessions/7/html?path=%2Fp%2Fbig.html&check=1"]);
    await shut();
    answer = new Response(JSON.stringify({ code: "file_no_access" }), { status: 403 });
    await open("big.html", { [view("big.html")]: BIG });
    const want = tt("viewer.failed", { error: L().requestErrorText("file_no_access") });
    await waitFor(() => expect(document.querySelector("#fv-body .fv-error")?.textContent).toBe(want));
    expect(document.querySelector("#fv-body iframe")).toBeNull();
    await shut();
    g.fetch = realFetch;
  });

  test("an image from /raw; one that fails asks why: file_no_access's text, else the bad-image note", async () => {
    const IMG = { kind: "image", path: "/p/i.png", display: "i.png", size: 70 };
    let answer = new Response(JSON.stringify({ code: "file_no_access" }), { status: 403 });
    g.fetch = async () => answer;
    await open("i.png", { [view("i.png")]: IMG });
    await waitFor(() => expect(document.querySelector("#fv-body img.fv-img")).not.toBeNull());
    const img = document.querySelector<HTMLImageElement>("#fv-body img.fv-img")!;
    expect([img.getAttribute("src"), img.alt]).toEqual(["/api/sessions/7/raw?path=%2Fp%2Fi.png", "i.png"]);
    await act(async () => { img.dispatchEvent(new Event("error")); });
    await waitFor(() => expect(document.querySelector("#fv-body .fv-error")?.textContent).toBe(tt("viewer.failed", { error: L().requestErrorText("file_no_access") })));
    await shut();
    answer = new Response("{}", { status: 404 });
    await open("i.png", { [view("i.png")]: IMG });
    await waitFor(() => expect(document.querySelector("#fv-body img.fv-img")).not.toBeNull());
    await act(async () => { document.querySelector("#fv-body img.fv-img")!.dispatchEvent(new Event("error")); });
    await waitFor(() => expect(document.querySelector("#fv-body .fv-note")?.textContent).toBe(tt("viewer.badImage")));
    await shut();
    g.fetch = realFetch;
  });

  test("binary, too large, empty: their notes; a failed /view: its error (no hook view), an answer for an older opening dropped", async () => {
    await open("b.bin", { [view("b.bin")]: { kind: "binary", path: "/p/b.bin", display: "b.bin", size: 4096 } });
    await waitFor(() => expect(document.querySelector("#fv-body .fv-note")?.textContent).toBe(tt("viewer.binary", { size: L().formatBytes(4096) })));
    await open("t.log", { [view("t.log")]: { kind: "too_large", path: "/p/t.log", display: "t.log", size: 9e6 } });
    await waitFor(() => expect(document.querySelector("#fv-body .fv-note")?.textContent).toBe(tt("viewer.tooLarge", { size: L().formatBytes(9e6) })));
    await open("e.txt", { [view("e.txt")]: { kind: "text", path: "/p/e.txt", display: "e.txt", size: 0, lang: "", text: "" } });
    await waitFor(() => expect(document.querySelector("#fv-body .fv-note")?.textContent).toBe(tt("viewer.emptyFile")));
    const err = Object.assign(new Error("nope"), { code: "no_such_file" });
    page.emits.length = 0;
    await open("gone.txt", { [view("gone.txt")]: err });
    await waitFor(() => expect(document.querySelector("#fv-body .fv-error")?.textContent).toBe(tt("viewer.failed", { error: L().requestErrorText("no_such_file", "nope") })));
    expect([$("fv-meta").textContent, $("fv-title").textContent, $("fv-copy").hidden, page.emits[page.emits.length - 1]![1]]).toEqual(["", "gone.txt", true, null]);
    // a slow answer for an earlier opening comes after a newer one: dropped
    let release: (v: unknown) => void = () => {};
    W.fakeApi({ [view("slow.txt")]: () => new Promise((r) => { release = r; }), [view("src/a.ts")]: TEXT });
    await act(async () => { openViewer("slow.txt"); });
    await act(async () => { openViewer("src/a.ts"); });
    await waitFor(() => expect($("fv-title").textContent).toBe("src/a.ts"));
    await act(async () => { release({ ...TEXT, display: "slow.txt" }); await Promise.resolve(); });
    expect($("fv-title").textContent).toBe("src/a.ts");
    await shut();
  });

  test("Download asks first (?check=1): 204 follows the link; a refusal is a notice, no download", async () => {
    const asked: string[] = [];
    let answer = new Response(JSON.stringify({ code: "file_too_large", error: "big" }), { status: 413 });
    g.fetch = async (u: string) => { asked.push(String(u)); return answer; };
    await open("src/a.ts", { [view("src/a.ts")]: TEXT });
    await waitFor(() => expect($("fv-download").hidden).toBe(false));
    const click = () => { const ev = new MouseEvent("click", { bubbles: true, cancelable: true }); $("fv-download").dispatchEvent(ev); return ev; };
    let ev!: MouseEvent;
    await act(async () => { ev = click(); });
    await waitFor(() => expect(page.notices.length).toBe(1));
    expect([ev.defaultPrevented, asked, page.notices[0]]).toEqual([true, ["/api/sessions/7/download?path=%2Fp%2Fsrc%2Fa.ts&check=1"], tt("viewer.downloadFailed", { error: L().requestErrorText("file_too_large", "big") })]);
    answer = new Response(null, { status: 204 });
    const seen: boolean[] = [];
    document.addEventListener("click", (e) => { if ((e.target as Element).id === "fv-download") seen.push(e.defaultPrevented); });
    await act(async () => { click(); });
    await waitFor(() => expect(seen.length).toBe(2)); // the person's click (stopped), then the link followed (not stopped)
    expect(seen).toEqual([true, false]);
    await shut();
    g.fetch = realFetch;
  });

  test("a language switch draws the texts again (no relocalize handler)", async () => {
    await open("/p/docs", { [view("/p/docs")]: DIR });
    await waitFor(() => expect($("fv-meta").textContent).toBe(tt("viewer.items", { count: 3 })));
    const was = W.I18N.locale();
    await act(async () => { W.I18N.setLocale(was === "en" ? "ko" : "en", { persist: false }); });
    expect([$("fv-meta").textContent, $("fv-close").title]).toEqual([tt("viewer.items", { count: 3 }), tt("viewer.close")]);
    await act(async () => { W.I18N.setLocale(was, { persist: false }); });
    await shut();
  });
});

// (Stage 11.1n) a bare name (no "/") in an answer: `2026-12-10-x.html` under a table, its folder named above it
// (`docs/plan/`). As written it is looked for in the session's folder (a file there wins: what the name says, one
// request); missing there, in the folders the answer's other paths name (the nearest before it first), then the one
// file of the project with that name (GET /files?q=); several: which, in the error.
describe("a bare name from the log", () => {
  const files = (q: string) => `/api/sessions/7/files?q=${encodeURIComponent(q)}&fresh=1`; // (Stage 11.1s: made now)
  const missing = () => Object.assign(new Error("no such file or folder"), { code: "no_such_file" });
  const html = (path: string) => ({ ...TEXT, path: `/p/${path}`, display: path, lang: "html" });

  test("nearFolders: the row's other paths' folders, the nearest before first, then after; no dupes, no line suffix", async () => {
    const { nearFolders } = await import("../web/features/rich/paths.ts");
    const row = document.createElement("div");
    row.dataset.key = "a1";
    const code = (path: string) => { const c = document.createElement("code"); c.dataset.path = path; row.append(c); return c; };
    code("src/z/far.ts:3"); code("docs/plan/"); code("docs/plan/a.md"); const me = code("b.html"); code("web/x/y.ts:12-14"); code("c.pdf");
    document.body.append(row);
    expect(nearFolders(me)).toEqual(["docs/plan", "src/z", "web/x"]);
    row.remove();
  });

  test("the name where it is: opened as is, nothing else asked", async () => {
    await act(async () => { W.fakeApi({ [view("b.html")]: html("b.html") }); openViewer("b.html", 0, ["docs/plan"]); });
    await waitFor(() => expect($("fv-title").textContent).toBe("b.html"));
    expect(W.calls).toEqual([view("b.html")]);
    await shut();
  });

  test("missing as is: the answer's folders in turn, the first that has it opens (its line kept)", async () => {
    W.fakeApi({ [view("b.ts")]: missing(), [view("docs/plan/b.ts")]: missing(), [view("src/z/b.ts")]: { ...TEXT, path: "/p/src/z/b.ts", display: "src/z/b.ts" } });
    await act(async () => { openViewer("b.ts", 12, ["docs/plan", "src/z", "web/x"]); });
    await waitFor(() => expect($("fv-title").textContent).toBe("src/z/b.ts"));
    expect(W.calls).toEqual([view("b.ts"), view("docs/plan/b.ts"), view("src/z/b.ts")]);
    expect([viewer.getState().path, viewer.getState().line]).toEqual(["src/z/b.ts", 12]);
    await shut();
  });

  test("in none of them: the project's one file of that name (GET /files?q=)", async () => {
    W.fakeApi({ [view("b.pdf")]: missing(), [view("docs/b.pdf")]: missing(), [files("b.pdf")]: { files: ["a/b.pdf.md", "x/b.pdf", "xb.pdf"], truncated: false, version: "v", source: "git" }, [view("x/b.pdf")]: { kind: "binary", path: "/p/x/b.pdf", display: "x/b.pdf", size: 9 } });
    await act(async () => { openViewer("b.pdf", 0, ["docs"]); });
    await waitFor(() => expect($("fv-title").textContent).toBe("x/b.pdf"));
    expect(W.calls).toEqual([view("b.pdf"), view("docs/b.pdf"), files("b.pdf"), view("x/b.pdf")]);
    await shut();
  });

  test("several files of that name: the error says which; none: the first error as before", async () => {
    W.fakeApi({ [view("b.md")]: missing(), [files("b.md")]: { files: ["a/b.md", "c/d/b.md"], truncated: false, version: "v", source: "git" } });
    await act(async () => { openViewer("b.md", 0, []); });
    await waitFor(() => expect(document.querySelector("#fv-body .fv-error")?.textContent).toBe(tt("viewer.manyNamed", { name: "b.md", count: 2, paths: "a/b.md, c/d/b.md" })));
    W.fakeApi({ [view("n.md")]: missing(), [files("n.md")]: { files: [], truncated: false, version: "v", source: "git" } });
    await act(async () => { openViewer("n.md", 0, []); });
    await waitFor(() => expect(document.querySelector("#fv-body .fv-error")?.textContent).toBe(tt("viewer.failed", { error: L().requestErrorText("no_such_file", "no such file or folder") })));
    expect(W.calls).toEqual([view("b.md"), files("b.md"), view("n.md"), files("n.md")]);
    await shut();
  });

  test("a path with a folder, or opened from elsewhere (no folders given): no search", async () => {
    W.fakeApi({ [view("docs/b.md")]: missing(), [view("c.md")]: missing() });
    await act(async () => { openViewer("docs/b.md", 0, ["src"]); });
    await waitFor(() => expect(document.querySelector("#fv-body .fv-error")).not.toBeNull());
    await act(async () => { openViewer("c.md"); });
    await waitFor(() => expect(W.calls).toEqual([view("docs/b.md"), view("c.md")]));
    await waitFor(() => expect(viewer.getState().error).not.toBeNull());
    await shut();
  });

  test("a click on a bare name in an answer asks with that answer's folders", async () => {
    const { installPaths } = await import("../web/features/rich/paths.ts");
    const log = document.createElement("div");
    log.innerHTML = '<div data-key="a2"><div class="md"><p><code data-path="docs/plan/">docs/plan/</code></p><table><tr><td><code data-path="b.ts:7">b.ts:7</code></td></tr></table></div></div>';
    document.body.append(log);
    installPaths(log);
    W.fakeApi({ [view("b.ts")]: missing(), [view("docs/plan/b.ts")]: { ...TEXT, path: "/p/docs/plan/b.ts", display: "docs/plan/b.ts" } });
    await act(async () => { (log.querySelector('[data-path="b.ts:7"]') as HTMLElement).click(); });
    await waitFor(() => expect($("fv-title").textContent).toBe("docs/plan/b.ts"));
    expect(viewer.getState().line).toBe(7);
    log.remove();
    await shut();
  });
});
