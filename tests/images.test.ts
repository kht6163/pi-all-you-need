// Inline images (Stage 2.5m): a tool result's image parts counted on its card (summarize item.images) and served by
// agent.ts toolResultImage (sniffed, size capped, known secrets refused, this conversation's tool results only); lib.js
// ![alt](src) in renderMarkdown (a local image path -> <img data-path> through opts.image, never a web or data: URL),
// localImagePath, entryImageUrl, toolImages; source checks of the app.js / app.css / index.html / i18n wiring; and
// GET /api/sessions/:id/image/<entryId>/<n> and an answer's image path through /raw over HTTP (stub server, temp home,
// the real read tool returning a png).
// Run: bun test tests/images.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as A from "../src/agent.ts";
import { registerSecret } from "../src/mask.ts";
import { I18N_LOCALES } from "../src/static.ts";

for (const k of Object.keys(process.env)) if (k.startsWith("PIAYN_") && k !== "PIAYN_BWRAP") delete process.env[k];

const ROOT = join(import.meta.dir, "..");
for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
require("../public/lib.js");
const UI = (globalThis as any).PiaynLib;
const I18N = (globalThis as any).PiaynI18n;
const LOCALES = (globalThis as any).PiaynLocales;
const tmp = realpathSync(mkdtempSync(join(tmpdir(), "piayn-images-")));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const SECRET = "images-known-secret-value-5f1c9e0a7b3d";
registerSecret(SECRET, "images test secret");

// a 1x1 PNG, a GIF header, an SVG
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const GIF = Buffer.from("GIF89a\x01\x00\x01\x00\x00\x00\x00;", "latin1");
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
const b64 = (b: Buffer) => b.toString("base64");

/** A conversation's entries() for one id range (as pi-durable: inclusive bounds). */
const fakeConv = (entries: any[]) => ({
  entries: async (q: any) => ({ items: entries.filter((e) => (q.minEntryId === undefined || e.id >= q.minEntryId) && (q.maxEntryId === undefined || e.id <= q.maxEntryId)) }),
});
const call = (id: number, cid: string, path: string) => ({ id, kind: "pi.assistant", byTaskId: 1, model: [{ role: "assistant", stopReason: "toolUse", content: [{ type: "toolCall", id: cid, name: "read", arguments: { path } }] }] });
const result = (id: number, cid: string, content: any[]) => ({ id, kind: "pi.tool-result", model: [{ role: "toolResult", toolCallId: cid, content, isError: false }] });
const img = (b: Buffer, mimeType = "image/png") => ({ type: "image", data: b64(b), mimeType });

describe("server: images on tool cards and toolResultImage", () => {
  test("summarize counts a result's image parts (capped) next to resultEntryId; none: no images field", () => {
    const s: any = A.summarize({ entries: [call(1, "c1", "a.png"), result(2, "c1", [img(PNG)]), call(3, "c2", "b.txt"), result(4, "c2", [{ type: "text", text: "hi" }]), call(5, "c3", "x"), result(6, "c3", Array.from({ length: 12 }, () => img(PNG)))], docs: {} });
    const [a, b, many] = s.items.filter((i: any) => i.type === "tool");
    expect([a.images, a.resultEntryId, a.output]).toEqual([1, 2, ""]);
    expect([b.images, b.resultEntryId, b.output]).toEqual([undefined, 4, "hi"]);
    expect(many.images).toBe(A.MAX_TOOL_IMAGES);
    // the state never carries the bytes
    expect(JSON.stringify(s)).not.toContain(b64(PNG).slice(0, 20));
  });

  test("toolResultImage: the n-th image part, sniffed; refused when not this conversation's tool result, out of range, not an image, SVG, bad base64, too big, or holding a secret", async () => {
    const leak = Buffer.concat([PNG, Buffer.from(SECRET)]);
    const conv = fakeConv([
      call(1, "c1", "a.png"),
      result(2, "c1", [{ type: "text", text: "two" }, img(PNG), img(GIF, "image/png")]), // the stored mimeType is not trusted
      result(3, "c2", [img(SVG, "image/svg+xml"), { type: "image", data: "@@not base64@@", mimeType: "image/png" }, img(leak), { type: "image", data: 42 }]),
      { id: 4, kind: "pi.user", model: [{ role: "user", content: [img(PNG)] }] },
    ]);
    const logs: string[] = [];
    const log = (l: string) => logs.push(l);
    const first = await A.toolResultImage(conv, 2, 0, log);
    expect(first?.mime).toBe("image/png");
    expect(Buffer.from(first!.bytes).equals(PNG)).toBe(true);
    expect((await A.toolResultImage(conv, 2, 1))?.mime).toBe("image/gif");
    for (const [id, n] of [[2, 2], [2, -1], [2, A.MAX_TOOL_IMAGES], [1, 0], [4, 0], [9, 0], [0, 0], [2.5, 0], [2, 0.5]]) expect([id, n, await A.toolResultImage(conv, id, n, log)]).toEqual([id, n, undefined]);
    for (const n of [0, 1, 2, 3]) expect([n, await A.toolResultImage(conv, 3, n, log)]).toEqual([n, undefined]);
    expect(logs).toEqual([expect.stringContaining("contains a known secret")]);
    expect(logs.join("")).not.toContain(SECRET);
    // over the size cap: refused before decoding
    const big = fakeConv([result(5, "c", [{ type: "image", data: b64(Buffer.concat([PNG, Buffer.alloc(A.TOOL_IMAGE_MAX_BYTES)])), mimeType: "image/png" }])]);
    expect(await A.toolResultImage(big, 5, 0)).toBeUndefined();
  });
});

// a minimal DOM for renderMarkdown (as tests/ui-viewer.test.ts)
class N { childNodes: N[] = []; parentNode: N | null = null; attrs: Record<string, string> = {}; dataset: Record<string, string> = {}; className = ""; data = ""; listeners: string[] = []; handlers: Record<string, () => void> = {};
  constructor(public nodeName: string, text = "") { this.data = text; }
  appendChild(n: N) { n.parentNode = this; this.childNodes.push(n); return n; }
  append(...ns: (N | string)[]) { for (const n of ns) this.appendChild(typeof n === "string" ? new N("#text", n) : n); }
  setAttribute(k: string, v: string) { this.attrs[k] = String(v); }
  getAttribute(k: string) { return this.attrs[k] ?? null; }
  removeAttribute(k: string) { delete this.attrs[k]; }
  replaceChildren(...ns: N[]) { this.childNodes = []; for (const n of ns) this.appendChild(n); }
  addEventListener(type: string, fn?: () => void) { this.listeners.push(type); if (fn) this.handlers[type] = fn; }
  get textContent(): string { return this.nodeName === "#text" ? this.data : this.childNodes.map((c) => c.textContent).join(""); }
  set textContent(v: string) { this.childNodes = []; this.append(String(v)); }
}
const doc = { createElement: (t: string) => new N(t.toUpperCase()), createElementNS: (_: string, t: string) => new N(t), createTextNode: (s: string) => new N("#text", s), createDocumentFragment: () => new N("#fragment") };
const all = (n: N): N[] => [n, ...n.childNodes.flatMap(all)];
const find = (blocks: N[], name: string) => blocks.flatMap(all).filter((n) => n.nodeName === name);
const image = (p: string) => `/api/sessions/7/raw?path=${encodeURIComponent(p)}`;
const md = (text: string, opts: any = { image }) => UI.renderMarkdown(doc, text, undefined, opts) as N[];

describe("lib.js: images in Markdown", () => {
  test("localImagePath: relative, absolute and file:// paths (decoded); never a URL, //host, ~, an empty or control-character path", () => {
    expect(UI.localImagePath("shots/a.png")).toBe("shots/a.png");
    expect(UI.localImagePath(" /p/a b.png ")).toBe("/p/a b.png");
    expect(UI.localImagePath("my%20shot.png")).toBe("my shot.png");
    expect(UI.localImagePath("file:///tmp/x.png")).toBe("/tmp/x.png");
    expect(UI.localImagePath("file://localhost/tmp/x.png")).toBe("/tmp/x.png");
    expect(UI.localImagePath("bad%zz.png")).toBe("bad%zz.png");
    for (const s of ["https://e.com/a.png", "http://e.com/a.png", "data:image/png;base64,AAAA", "javascript:alert(1)", "//e.com/a.png", "~/a.png", "", "  ", "/", "a%0Ab.png", "C:x.png"]) expect([s, UI.localImagePath(s)]).toEqual([s, undefined]);
  });

  test("![alt](path): an <img> loading through opts.image, alt, lazy, data-path / role / tabindex (opens the viewer), an error handler", () => {
    const blocks = md('Here: ![the shot](shots/a.png "Title") and text.');
    const [im] = find(blocks, "IMG");
    expect(im.className).toBe("md-img");
    expect(im.attrs).toMatchObject({ src: image("shots/a.png"), alt: "the shot", loading: "lazy", decoding: "async", "data-path": "shots/a.png", role: "button", tabindex: "0" });
    expect(im.listeners).toEqual(["error"]);
    expect(blocks[0].textContent).toBe("Here:  and text.");
    // no alt: the path is the alt; <path> and an absolute path
    expect(find(md("![](</p/x y.webp>)"), "IMG")[0].attrs).toMatchObject({ alt: "/p/x y.webp", src: image("/p/x y.webp") });
    expect(find(md("![a](a.JPG)"), "IMG")).toHaveLength(1);
  });

  test("not an <img>: a web image (a link), data: / javascript: (alt text), a non-image path (a path chip), no opts.image (a path chip), an unclosed or broken form", () => {
    let b = md("![logo](https://e.com/logo.png)");
    expect(find(b, "IMG")).toHaveLength(0);
    expect(find(b, "A")[0].attrs).toMatchObject({ href: "https://e.com/logo.png", rel: "noopener noreferrer" });
    expect(b[0].textContent).toBe("logo");
    for (const s of ["![x](data:image/png;base64,AAAA)", "![x](javascript:void0)", "![x](~/a.png)"]) {
      b = md(s);
      expect([s, find(b, "IMG").length, find(b, "A").length, b[0].textContent]).toEqual([s, 0, 0, "x"]);
    }
    for (const [s, opts] of [["![src](src/app.ts)", { image }], ["![logo](logo.svg)", { image }], ["![a](a.png)", {}]] as const) {
      b = md(s, opts);
      const [chip] = find(b, "CODE");
      expect([s, find(b, "IMG").length, chip?.className, chip?.attrs["data-path"]]).toEqual([s, 0, "md-img-path", s.slice(s.indexOf("(") + 1, -1)]);
    }
    for (const s of ["![a](a.png", "![a]\n(a.png)", "![a](a\n.png)", "![[a](a.png)", "!a](a.png)"]) expect([s, find(md(s), "IMG").length]).toEqual([s, 0]);
    // a link still works next to an image; an image inside a link label is not one
    b = md("[site](https://e.com) ![a](a.png)");
    expect([find(b, "A").length, find(b, "IMG").length]).toEqual([1, 1]);
  });

  test("opts.image is only in effect for its own call; many '![' stay linear", () => {
    md("![a](a.png)");
    expect(find(UI.renderMarkdown(doc, "![a](a.png)"), "IMG")).toHaveLength(0);
    const t0 = performance.now();
    UI.renderMarkdown(doc, "![".repeat(100000), undefined, { image });
    UI.renderMarkdown(doc, "![a](".repeat(50000), undefined, { image });
    expect(performance.now() - t0).toBeLessThan(2000);
  });

  test("carryImages: a rebuilt block takes the old block's image node for the same src (a failed one's chip too); new images stay", () => {
    const mk = (nodeName: string, attrs: Record<string, string> = {}, extra: any = {}) => ({ nodeName, attrs, replaced: null as any, getAttribute(k: string) { return this.attrs[k] ?? null; }, replaceWith(n: any) { this.replaced = n; }, ...extra });
    const oldA = mk("IMG", { src: "/a" }), oldChip = mk("CODE", {}, { __imgSrc: "/b" });
    const newA = mk("IMG", { src: "/a" }), newB = mk("IMG", { src: "/b" }), newC = mk("IMG", { src: "/c" }), newA2 = mk("IMG", { src: "/a" });
    UI.carryImages({ querySelectorAll: () => [oldA, oldChip] }, { querySelectorAll: () => [newA, newB, newC, newA2] });
    expect(newA.replaced).toBe(oldA);
    expect(newB.replaced).toBe(oldChip);
    expect([newC.replaced, newA2.replaced]).toEqual([null, null]); // an old node moves once
    UI.carryImages(null, { querySelectorAll: () => [newC] }); // nothing to carry: no throw
  });

  test("entryImageUrl and toolImages: thumbnails linking to GET /image/<entryId>/<n> (new tab), labelled, capped, unlinked when broken; none without a count or an entry", () => {
    expect(UI.entryImageUrl("7", 12, 0)).toBe("/api/sessions/7/image/12/0");
    for (const a of [["x", 12, 0], ["7", 0, 0], ["7", 1.5, 0], ["7", 12, -1]]) expect(UI.entryImageUrl(...a)).toBeUndefined();
    const row = UI.toolImages(doc, "7", { images: 2, resultEntryId: 12 }) as N;
    expect(row.className).toBe("attach-row tool-images");
    const links = row.childNodes;
    expect(links.map((a) => a.attrs.href)).toEqual(["/api/sessions/7/image/12/0", "/api/sessions/7/image/12/1"]);
    expect(links[0].attrs).toMatchObject({ target: "_blank", rel: "noopener noreferrer", title: I18N.t("tool.image", { n: 1 }) });
    expect(links[1].childNodes[0].attrs).toMatchObject({ src: "/api/sessions/7/image/12/1", alt: I18N.t("tool.image", { n: 2 }), loading: "lazy" });
    // a thumbnail that fails to load: its label, no longer a link
    links[1].childNodes[0].handlers.error();
    expect([links[1].className, links[1].textContent]).toEqual(["att-img broken", I18N.t("tool.imageFailed", { n: 2 })]);
    expect(["href", "target", "rel"].map((k) => links[1].getAttribute(k))).toEqual([null, null, null]);
    expect(links[0].attrs.href).toBe("/api/sessions/7/image/12/0");
    expect((UI.toolImages(doc, "7", { images: 30, resultEntryId: 12 }) as N).childNodes).toHaveLength(8);
    for (const it of [{ images: 0, resultEntryId: 12 }, { images: 2 }, {}, null]) expect(UI.toolImages(doc, "7", it)).toBeNull();
  });

  test("i18n: the tool image keys in every locale", () => {
    for (const k of ["tool.image", "tool.imageFailed", "tool.images"]) for (const l of Object.keys(LOCALES)) expect([l, k, typeof LOCALES[l][k]]).toEqual([l, k, "string"]);
    const prev = I18N.locale();
    I18N.setLocale("en", { persist: false });
    try { expect([I18N.t("tool.images", { count: 1 }), I18N.t("tool.images", { count: 3 })]).toEqual(["1 image", "3 images"]); } finally { I18N.setLocale(prev, { persist: false }); }
  });
});

describe("the page wiring (source checks)", () => {
  const app = readFileSync(join(ROOT, "public/app.js"), "utf8");
  const css = readFileSync(join(ROOT, "public/app.css"), "utf8");
  const html = readFileSync(join(ROOT, "public/index.html"), "utf8");
  const fn = (name: string) => { const i = app.indexOf(`function ${name}(`); return app.slice(i, app.indexOf("\n}\n", i)); };
  test("answers and viewed Markdown resolve image paths (the session's folder / the file's folder); tool cards show thumbnails; keys open an image", () => {
    expect(fn("fillAnswer")).toContain("fillMarkdown(body, item.text, current)");
    expect(fn("fillMarkdown")).toContain("const image = sid ? (p) => viewUrl(sid, p, true) : undefined;");
    expect(fn("fillMarkdown")).toContain("renderMarkdown(document, text, old.map((o) => o.__src), { image })");
    // a rebuilt block (streaming) keeps its images: no second request, no flicker
    expect(fn("fillMarkdown")).toContain("carryFold(old[i], b); carryImages(old[i], b); old[i].replaceWith(b);");
    expect(fn("fileViewBody")).toContain("renderMarkdown(document, text, undefined, { image: (p) => viewUrl(fv.sid, fromBase(base, p), true) })");
    expect(fn("fillTool")).toContain("syncToolImages(body, item);");
    expect(fn("fillTool")).toContain('t("tool.images", { count: item.images })');
    expect(fn("syncToolImages")).toContain("toolImages(document, current, item)");
    expect(fn("toolOutput")).toContain('item.status === "pending" || item.images > 0 ? ""');
    expect(app).toContain('e.target.matches("code[data-path], img[data-path]")');
    expect(app).toContain('e.target.closest("code[data-path], img[data-path]")');
    expect(css).toContain(".md img.md-img{ display:block; max-width:100%;");
    expect(css).toContain(".tool-images{");
    expect(html).toContain('<symbol id="i-image" viewBox="0 0 24 24">');
  });
});

// ---- over HTTP --------------------------------------------------------------------------------------------------
const freePort = () => { const l = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } }); const p = l.port; l.stop(true); return p; };
const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });
const STUB_SECRET = "images-http-stub-secret-0123456789abcdef";
async function startServer(home: string) {
  const port = freePort();
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...process.env, HOME: testHome, PIAYN_STUB: "1", PIAYN_STUB_SECRET: STUB_SECRET })) if (v !== undefined) e[k] = v;
  const p = Bun.spawn([process.execPath, join(ROOT, "bin/piayn.ts"), "serve", "--home", home, "--host", "127.0.0.1", "--port", String(port)], { env: e, stdout: "pipe", stderr: "pipe" });
  let out = "";
  const dec = new TextDecoder();
  const reader = (p.stdout as ReadableStream<Uint8Array>).getReader();
  const until = Date.now() + 30000;
  let pending: Promise<any> | undefined;
  while (!out.includes("piayn listening") && Date.now() < until) {
    const got = await Promise.race([(pending ??= reader.read()), Bun.sleep(500).then(() => null)]) as any;
    if (got === null) continue;
    pending = undefined;
    const { value, done } = got;
    if (done) break;
    if (value) out += dec.decode(value);
  }
  (async () => { try { for (;;) { const { value, done } = await (pending ?? reader.read()); pending = undefined; if (done) break; out += dec.decode(value); } } catch {} })();
  if (!out.includes("piayn listening")) { p.kill("SIGKILL"); await p.exited; throw new Error(`server did not start: ${out.slice(-600)}`); }
  return { base: `http://127.0.0.1:${port}`, log: () => out, stop: async () => { p.kill("SIGTERM"); await p.exited; } };
}

describe("GET /api/sessions/:id/image/<entryId>/<n>", () => {
  const P = join(tmp, "proj");
  mkdirSync(P, { recursive: true });
  let srv: Awaited<ReturnType<typeof startServer>>;
  let base = "", sid = "", other = "";
  const post = (path: string, body: unknown) => fetch(`${base}${path}`, { method: "POST", headers: { origin: base, "content-type": "application/json" }, body: JSON.stringify(body) });
  const get = (path: string, headers: Record<string, string> = {}) => fetch(`${base}${path}`, { headers });
  const idle = async (id = sid) => {
    for (let i = 0; i < 200; i++) {
      const st: any = await (await fetch(`${base}/api/sessions/${id}/state`)).json();
      if (!st.busy && !(st.items ?? []).some((x: any) => x.queued)) return st;
      await Bun.sleep(50);
    }
    throw new Error("session did not settle");
  };
  afterAll(async () => { await srv?.stop(); });

  test("a read of a png: the card counts it, the route serves it (sniffed, no-store, same-origin); every other id / index / method / site is refused", async () => {
    writeFileSync(join(P, "pic.png"), PNG);
    writeFileSync(join(P, "notes.txt"), "plain\n");
    srv = await startServer(join(tmp, "home"));
    base = srv.base;
    const p: any = await (await post("/api/projects", { path: P })).json();
    sid = (await (await post("/api/sessions", { projectId: p.id })).json() as any).id;
    other = (await (await post("/api/sessions", { projectId: p.id })).json() as any).id;
    expect((await post(`/api/sessions/${sid}/messages`, { text: 'STUB_TOOL:read {"path":"pic.png"}' })).status).toBe(202);
    let st = await idle();
    const tool = st.items.find((i: any) => i.type === "tool");
    expect(tool).toMatchObject({ name: "read", status: "done", images: 1 });
    expect(typeof tool.resultEntryId).toBe("number");
    const r = await get(`/api/sessions/${sid}/image/${tool.resultEntryId}/0`);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toMatch(/^image\/(png|jpeg|gif|webp)$/);
    expect([r.headers.get("cache-control"), r.headers.get("cross-origin-resource-policy"), r.headers.get("x-content-type-options")]).toEqual(["private, no-store", "same-origin", "nosniff"]);
    const bytes = new Uint8Array(await r.arrayBuffer());
    expect(bytes.length).toBeGreaterThan(0);
    expect((await get(`/api/sessions/${sid}/image/${tool.resultEntryId}/0`, { "sec-fetch-site": "same-origin" })).status).toBe(200);
    expect((await get(`/api/sessions/${sid}/image/${tool.resultEntryId}/0`, { "sec-fetch-site": "cross-site" })).status).toBe(403);
    for (const path of [`/api/sessions/${sid}/image/${tool.resultEntryId}/1`, `/api/sessions/${sid}/image/${tool.entryId}/0`, `/api/sessions/${other}/image/${tool.resultEntryId}/0`, `/api/sessions/${sid}/image/999999999/0`, `/api/sessions/999999/image/${tool.resultEntryId}/0`, `/api/sessions/${sid}/image/abc/0`, `/api/sessions/${sid}/image/${tool.resultEntryId}`, `/api/sessions/${sid}/image/${tool.resultEntryId}/0/1`]) {
      expect([path, (await get(path)).status]).toEqual([path, 404]);
    }
    expect((await post(`/api/sessions/${sid}/image/${tool.resultEntryId}/0`, {})).status).toBe(405);
    // a text read: no images on its card
    expect((await post(`/api/sessions/${sid}/messages`, { text: 'STUB_TOOL:read {"path":"notes.txt"}' })).status).toBe(202);
    st = await idle();
    const text = st.items.filter((i: any) => i.type === "tool").at(-1);
    expect([text.output.includes("plain"), text.images]).toEqual([true, undefined]);
    // the history route carries the count too
    const h: any = await (await get(`/api/sessions/${sid}/history?before=${text.entryId}`)).json();
    expect(h.items.find((i: any) => i.type === "tool")?.images).toBe(1);
  }, 60000);

  test("an answer's image path loads through /raw from the session's folder", async () => {
    expect((await post(`/api/sessions/${sid}/messages`, { text: "see ![pic](pic.png)" })).status).toBe(202);
    const st = await idle();
    expect(st.items.at(-1)).toMatchObject({ type: "assistant", text: "stub reply: see ![pic](pic.png)" });
    const r = await get(`/api/sessions/${sid}/raw?path=${encodeURIComponent("pic.png")}`);
    expect([r.status, r.headers.get("content-type"), Buffer.from(await r.arrayBuffer()).equals(PNG)]).toEqual([200, "image/png", true]);
  }, 30000);
});
