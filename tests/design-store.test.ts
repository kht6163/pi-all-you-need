// Design mode's store and page pieces (Stage 4.0a, D189; src/design/store.ts, ids.ts, inspector.ts, limits.ts): version
// numbers, the same page not saved twice, the limits (a version's bytes, designs per session, the session's bytes,
// versions per design pruned oldest-first but never one with a comment), atomic index writes, a new store reading the
// same files (a restart), folders 700 / files 600, a link planted in the folder refused and never followed, a known
// secret refused, comments, a session's folder removed, work/ emptied at start; scanHtml's ids, outside addresses and
// meta CSP; withInspector first in the page; the page's headers. No server. Run: bun test tests/design-store.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { scanHtml } from "../src/design/ids.ts";
import { DESIGN_INSPECTOR, DESIGN_PAGE_HEADERS, designSandbox, withInspector } from "../src/design/inspector.ts";
import { designId, parseDesignId } from "../src/design/limits.ts";
import { DesignError, designStore, readInside, sha256Of } from "../src/design/store.ts";
import { registerSecret } from "../src/mask.ts";
import { HTML_PREVIEW_HEADERS } from "../src/view.ts";
import { cleanEnv, TAG, tmpHome } from "./helpers/env.ts";
import { maskingOn } from "./helpers/masking.ts";

cleanEnv();
const tmp = tmpHome("piayn-design-store-");
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
let n = 0;
const fresh = (limits?: Parameters<typeof designStore>[0]["limits"]) => {
  const dataDir = join(tmp, `d${++n}`, "data");
  const changes: string[] = [];
  return { dataDir, changes, store: designStore({ dataDir, limits, changed: (c) => changes.push(c) }) };
};
const page = (s: string) => `<!doctype html><html><head><title>t</title></head><body><h1 data-pid="hero">${s}</h1></body></html>`;
const code = async (p: Promise<unknown>) => { try { await p; return "ok"; } catch (e) { return e instanceof DesignError ? `${e.status} ${e.code}` : String(e); } };
const mode = (p: string) => (statSync(p).mode & 0o777).toString(8);

describe("design store", () => {
  test("versions count up per design, the same page is not saved twice, a new store reads the same list (a restart)", async () => {
    const { store, dataDir, changes } = fresh();
    const a = await store.addVersion("7", { source: "html", name: "landing", origin: "pi", html: page("v1"), title: "Landing" });
    expect([a.design.id, a.version.n, a.added, a.version.sha256, a.version.ids?.pid]).toEqual(["h-landing", 1, true, sha256Of(page("v1")), ["hero"]]);
    const same = await store.addVersion("7", { source: "html", name: "landing", origin: "pi", html: page("v1") });
    expect([same.version.n, same.added]).toEqual([1, false]);
    const b = await store.addVersion("7", { source: "html", name: "landing", origin: "edit", from: 1, html: page("v2") });
    expect([b.version.n, b.version.origin, b.version.from]).toEqual([2, "edit", 1]);
    await store.addVersion("7", { source: "archify", name: "landing", origin: "import", html: page("arc"), candidate: { file: "candidate.json", text: '{"diagram_type":"workflow"}' }, type: "workflow" });
    // one name space per source; newest change first
    expect((await store.list("7")).map((d) => [d.id, d.versions.map((v) => v.n)])).toEqual([["a-landing", [1]], ["h-landing", [1, 2]]]);
    expect(changes).toEqual(["7", "7", "7"]); // (not for the page saved again)
    const again = designStore({ dataDir });
    expect((await again.list("7")).map((d) => d.id)).toEqual(["a-landing", "h-landing"]);
    expect(await again.summary("7")).toEqual({ count: 2, rev: 3 });
    expect(await again.summary("8")).toEqual({ count: 0, rev: 0 });
    const r = await again.readVersion("7", "a-landing", 1);
    expect([r?.html, r?.candidate]).toEqual([page("arc"), { file: "candidate.json", text: '{"diagram_type":"workflow"}' }]);
    expect((await again.readVersion("7", "h-landing", 2))?.html).toBe(page("v2"));
    expect([await again.readVersion("7", "h-landing", 3), await again.readVersion("8", "h-landing", 1), await again.get("7", "h-../x")]).toEqual([undefined, undefined, undefined]);
    // the files: folders 700, files 600, no tmp file left by the atomic writes
    const dir = join(dataDir, "design", "7");
    expect([mode(join(dataDir, "design")), mode(dir), mode(join(dir, "html", "landing")), mode(join(dir, "archify", "landing", "v1"))]).toEqual(["700", "700", "700", "700"]);
    expect([mode(join(dir, "designs.json")), mode(join(dir, "html", "landing", "v1.html")), mode(join(dir, "archify", "landing", "v1", "landing.html")), mode(join(dir, "archify", "landing", "v1", "candidate.json"))]).toEqual(["600", "600", "600", "600"]);
    expect(readdirSync(dir).sort()).toEqual(["archify", "designs.json", "html"]);
  });

  test("bad names and ids, too big, a known secret: refused, nothing written", async () => {
    maskingOn();
    const { store, dataDir } = fresh({ versionBytes: 1000 });
    expect(await code(store.addVersion("1", { source: "html", name: "Bad Name", origin: "pi", html: "x" }))).toBe("400 bad_design_name");
    expect(await code(store.addVersion("1", { source: "html", name: "a..b", origin: "pi", html: "x" }))).toBe("400 bad_design_name");
    expect(await code(store.addVersion("x1", { source: "html", name: "a", origin: "pi", html: "x" }))).toBe("404 no_such_design");
    expect(await code(store.addVersion("1", { source: "html", name: "a", origin: "pi", html: "x".repeat(1001) }))).toBe("413 too_large");
    const secret = `design-store-secret-${TAG}-0123456789`;
    registerSecret(secret);
    expect(await code(store.addVersion("1", { source: "html", name: "a", origin: "pi", html: `<p>${secret}</p>` }))).toBe("422 secret_in_file");
    expect(await code(store.addVersion("1", { source: "archify", name: "a", origin: "pi", html: "<p>x</p>", candidate: { file: "candidate.json", text: secret } }))).toBe("422 secret_in_file");
    expect(existsSync(join(dataDir, "design"))).toBe(false);
    expect([parseDesignId("h-ok"), parseDesignId("x-ok"), parseDesignId("a-.."), designId("archify", "w")]).toEqual([{ source: "html", name: "ok" }, undefined, undefined, "a-w"]);
  });

  test("limits: designs per session and the session's bytes (413 design_full); versions past the cap: the oldest without a comment go", async () => {
    const { store, dataDir } = fresh({ perSession: 2, sessionBytes: 3000, versions: 3 });
    await store.addVersion("2", { source: "html", name: "a", origin: "pi", html: page("a1") });
    await store.addVersion("2", { source: "html", name: "b", origin: "pi", html: page("b1") });
    expect(await code(store.addVersion("2", { source: "html", name: "c", origin: "pi", html: page("c1") }))).toBe("413 design_full");
    expect(await code(store.addVersion("2", { source: "html", name: "a", origin: "pi", html: "x".repeat(2900) }))).toBe("413 design_full");
    // a comment on v2 keeps it; v1 and v3 go first, oldest first
    await store.addVersion("2", { source: "html", name: "a", origin: "pi", html: page("a2") });
    const c = await store.addComment("2", { design: "h-a", version: 2, target: { kind: "pid", id: "hero", tag: "h1", text: "a2", at: { x: 0.5, y: 0.5 } }, text: "bigger" });
    for (const s of ["a3", "a4", "a5"]) await store.addVersion("2", { source: "html", name: "a", origin: "pi", html: page(s) });
    const d = await store.get("2", "h-a");
    expect([d?.versions.map((v) => v.n), d?.pruned]).toEqual([[2, 4, 5], 2]);
    expect(readdirSync(join(dataDir, "design", "2", "html", "a")).sort()).toEqual(["v2.html", "v4.html", "v5.html"]);
    expect((await store.comments("2", "h-a")).map((x) => [x.id, x.version, x.text, x.resolved])).toEqual([[c.id, 2, "bigger", false]]);
  });

  test("comments: add, change, mark sent, delete; checked against the design's versions and the limits", async () => {
    const { store } = fresh({ comments: 2 });
    await store.addVersion("3", { source: "html", name: "p", origin: "pi", html: page("p") });
    const t = { kind: "selector" as const, selector: "main > p", tag: "p", text: "p", at: { x: 0, y: 1 } };
    expect(await code(store.addComment("3", { design: "h-p", version: 9, target: t, text: "x" }))).toBe("404 no_such_design");
    expect(await code(store.addComment("3", { design: "h-p", version: 1, target: t, text: "   " }))).toBe("400 bad_comment");
    expect(await code(store.addComment("3", { design: "h-p", version: 1, target: t, text: "x".repeat(2001) }))).toBe("400 bad_comment");
    const a = await store.addComment("3", { design: "h-p", version: 1, target: t, text: " one " });
    const b = await store.addComment("3", { design: "h-p", version: 1, target: t, text: "two" });
    expect(await code(store.addComment("3", { design: "h-p", version: 1, target: t, text: "three" }))).toBe("413 design_full");
    const p = await store.patchComment("3", a.id, { text: "uno", resolved: true, sent: true });
    expect([p?.text, p?.resolved, typeof p?.sentAt, a.text]).toEqual(["uno", true, "number", "one"]);
    expect(await store.patchComment("3", "99", { resolved: true })).toBeUndefined();
    expect([await store.deleteComment("3", b.id), await store.deleteComment("3", b.id)]).toEqual([true, false]);
    expect((await store.comments("3")).map((x) => x.id)).toEqual([a.id]);
    // removing the design takes its comments
    expect(await store.remove("3", "h-p")).toBe(true);
    expect([await store.list("3"), await store.comments("3"), await store.remove("3", "h-p")]).toEqual([[], [], false]);
  });

  test("a link planted in the folder is refused and never followed; reads stay inside the session's folder", async () => {
    const { store, dataDir } = fresh();
    const out = join(tmp, `outside-${n}`);
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, "v1.html"), "outside");
    await store.addVersion("4", { source: "html", name: "ok", origin: "pi", html: page("ok") });
    const dir = join(dataDir, "design", "4");
    // a folder on the way replaced by a link: refused, nothing written through it
    symlinkSync(out, join(dir, "html", "linked"));
    expect(await code(store.addVersion("4", { source: "html", name: "linked", origin: "pi", html: page("x") }))).toBe("500 design_folder");
    expect(readdirSync(out)).toEqual(["v1.html"]);
    // a version file replaced by a link: not read (a 404 for the routes)
    rmSync(join(dir, "html", "ok", "v1.html"));
    symlinkSync(join(out, "v1.html"), join(dir, "html", "ok", "v1.html"));
    expect(await store.readVersion("4", "h-ok", 1)).toBeUndefined();
    // the next version's path holding a link: the link is removed, the file written in the folder, the target untouched
    symlinkSync(join(out, "v1.html"), join(dir, "html", "ok", "v2.html"));
    await store.addVersion("4", { source: "html", name: "ok", origin: "pi", html: page("ok2") });
    expect([lstatSync(join(dir, "html", "ok", "v2.html")).isSymbolicLink(), readFileSync(join(out, "v1.html"), "utf8")]).toEqual([false, "outside"]);
    // the session's folder itself a link: nothing read through it
    const other = fresh();
    mkdirSync(join(other.dataDir, "design"), { recursive: true });
    symlinkSync(dir, join(other.dataDir, "design", "4"));
    expect(await other.store.readVersion("4", "h-ok", 2)).toBeUndefined();
    expect(await code(other.store.addVersion("4", { source: "html", name: "z", origin: "pi", html: "z" }))).toBe("500 design_folder");
    // readInside (the Archify import's read too): a regular file inside the folder only, never through a link
    const box = join(tmp, `box-${n}`);
    mkdirSync(join(box, "sub"), { recursive: true });
    writeFileSync(join(box, "sub", "a.html"), "in");
    symlinkSync(join(out, "v1.html"), join(box, "sub", "l.html"));
    symlinkSync(out, join(box, "away"));
    expect([readInside(box, join(box, "sub", "a.html"), 10), readInside(box, join(box, "sub", "a.html"), 1), readInside(box, join(box, "sub", "l.html"), 10), readInside(box, join(box, "away", "v1.html"), 10), readInside(box, join(box, "sub"), 10)])
      .toEqual(["in", undefined, undefined, undefined, undefined]);
  });

  test("a session's folder removed; work/ emptied at start, the rest kept", async () => {
    const { store, dataDir } = fresh();
    await store.addVersion("5", { source: "html", name: "a", origin: "pi", html: "a" });
    await store.addVersion("6", { source: "html", name: "a", origin: "pi", html: "a" });
    mkdirSync(join(dataDir, "design", "6", "work", "run"), { recursive: true });
    writeFileSync(join(dataDir, "design", "6", "work", "run", "x.png"), "x");
    designStore({ dataDir }).sweep();
    expect([existsSync(join(dataDir, "design", "6", "work")), existsSync(join(dataDir, "design", "6", "designs.json"))]).toEqual([false, true]);
    await store.removeSession("5");
    expect([existsSync(join(dataDir, "design", "5")), (await store.list("6")).length]).toEqual([false, 1]);
  });

  test("(Stage 13.1g) an index or comments file that cannot be read is kept as .bad before the next write; new versions count on past the files there", async () => {
    for (const raw of ["{not json", JSON.stringify({ v: 2, designs: { newer: true } })]) {
      const { store, dataDir } = fresh();
      const dir = join(dataDir, "design", "4"), index = join(dir, "designs.json"), comments = join(dir, "comments.json");
      const arc = { source: "archify", name: "flow", origin: "pi", candidate: { file: "candidate.json", text: "{}" } } as const;
      for (const v of ["one", "two"]) await store.addVersion("4", { source: "html", name: "a", origin: "pi", html: page(v) });
      await store.addVersion("4", { ...arc, html: page("arc one") });
      expect(readdirSync(dir).filter((f) => f.includes(".bad"))).toEqual([]);
      writeFileSync(index, raw);
      expect([await store.list("4"), existsSync(`${index}.bad`)]).toEqual([[], false]); // (only read)
      const a = await store.addVersion("4", { source: "html", name: "a", origin: "pi", html: page("three") });
      const b = await store.addVersion("4", { ...arc, html: page("arc two") });
      expect([a.version.n, b.version.n, readFileSync(`${index}.bad`, "utf8"), mode(`${index}.bad`)]).toEqual([3, 2, raw, "600"]);
      expect([1, 2, 3].map((v) => readFileSync(join(dir, "html", "a", `v${v}.html`), "utf8"))).toEqual([page("one"), page("two"), page("three")]);
      expect(readFileSync(join(dir, "archify", "flow", "v1", "flow.html"), "utf8")).toBe(page("arc one"));
      writeFileSync(comments, raw);
      await store.addComment("4", { design: "h-a", version: 3, target: { kind: "pid", id: "hero", tag: "h1", text: "t", at: { x: 0, y: 0 } }, text: "c" });
      expect([readFileSync(`${comments}.bad`, "utf8"), readdirSync(dir).filter((f) => f.includes(".bad")).length]).toEqual([raw, 2]);
      // no copy, no write: neither the index nor a version file
      writeFileSync(index, "[]");
      rmSync(`${index}.bad`);
      mkdirSync(`${index}.bad`);
      expect(await code(store.addVersion("4", { source: "html", name: "a", origin: "pi", html: page("four") }))).not.toBe("ok");
      expect([readFileSync(index, "utf8"), existsSync(join(dir, "html", "a", "v4.html"))]).toEqual(["[]", false]);
    }
  });

  test("one change at a time per session: parallel saves get distinct version numbers", async () => {
    const { store } = fresh();
    const r = await Promise.all(Array.from({ length: 8 }, (_, i) => store.addVersion("9", { source: "html", name: "p", origin: "pi", html: page(`p${i}`) })));
    expect(r.map((x) => x.version.n).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect((await store.get("9", "h-p"))?.versions.length).toBe(8);
  });
});

describe("scanHtml, withInspector, the page's headers", () => {
  test("scanHtml: ids per kind (unique, valid only), duplicate pids, outside addresses, meta CSP", () => {
    const s = scanHtml(`<html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'">
      <link rel=stylesheet href="https://cdn.example/x.css"><style>.a{background:url("//img.example/b.png")} @import 'http://e.example/c.css';</style></head>
      <body><h1 data-pid="hero">x</h1><p data-pid="hero">y</p><p data-pid="bad id">z</p><img src="data:image/png;base64,AA" srcset="a.png 1x, https://i.example/2.png 2x">
      <g data-node-id="api"></g><g data-edge-from="a" data-edge-key="0"></g><g data-edge-id="e1" data-edge-key="1"></g><section data-block-type="note" id="b1"></section>
      <a href="#top" style="background:url(https://x.example/y)">t</a><script src="http://s.example/s.js"></script></body></html>`);
    expect(s.ids).toEqual({ pid: ["hero"], node: ["api"], edge: ["0", "e1"], block: ["b1"] });
    expect(s.duplicatePids).toEqual(["hero"]);
    expect([s.external.count, s.external.first]).toEqual([6, ["https://cdn.example/x.css", "//img.example/b.png", "http://e.example/c.css"]]);
    expect(s.metaCsp).toBe(true);
    expect(scanHtml("<p>plain</p>")).toEqual({ ids: { pid: [], node: [], edge: [], block: [] }, duplicatePids: [], external: { count: 0, first: [] }, metaCsp: false });
  });

  test("withInspector: one fixed script first in the page (after a doctype or comment, inside <html>, before a script ahead of <head>)", () => {
    const tag = `<script data-piayn-design="inspector">${DESIGN_INSPECTOR}</script>`;
    expect(DESIGN_INSPECTOR).not.toContain("</script");
    expect(withInspector("<!doctype html><html><head><title>t</title></head><body>b</body></html>")).toBe(`<!doctype html><html>${tag}<head><title>t</title></head><body>b</body></html>`);
    expect(withInspector("<!doctype html><!-- c --><script>first()</script><p>x</p>")).toBe(`<!doctype html><!-- c -->${tag}<script>first()</script><p>x</p>`);
    expect(withInspector("<head><script>a()</script></head>")).toBe(`${tag}<head><script>a()</script></head>`);
    expect(withInspector("<!DOCTYPE html>")).toBe(`<!DOCTYPE html>${tag}`);
    expect(withInspector("")).toBe(tag);
    // a page that writes the inspector's own text gets a second, real one first
    expect(withInspector(`<html>${tag}</html>`)).toBe(`<html>${tag}${tag}</html>`);
  });

  test("DESIGN_PAGE_HEADERS: the HTML preview's with the sandbox of the source; never allow-same-origin", () => {
    const h = DESIGN_PAGE_HEADERS("html"), a = DESIGN_PAGE_HEADERS("archify");
    expect(h["content-security-policy"]).toBe("sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' blob:; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; worker-src blob:; connect-src 'none'; frame-src 'none'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'");
    expect(a["content-security-policy"]).toBe(HTML_PREVIEW_HEADERS["content-security-policy"]);
    expect(a["content-security-policy"].startsWith("sandbox allow-scripts allow-downloads;")).toBe(true);
    for (const x of [h, a]) {
      expect([x["x-content-type-options"], x["cache-control"], x["referrer-policy"], x["cross-origin-resource-policy"], x["content-type"]]).toEqual(["nosniff", "private, no-store", "no-referrer", "same-origin", "text/html; charset=utf-8"]);
      expect(x["content-security-policy"]).not.toContain("allow-same-origin");
    }
    expect([designSandbox("html"), designSandbox("archify")]).toEqual(["allow-scripts", "allow-scripts allow-downloads"]);
  });
});
