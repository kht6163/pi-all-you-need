// @ file mentions in the composer (Stage 2.4c): lib.js mentionAt / mentionText / insertMention / prepareFiles /
// mentionScore / suggestFiles / markedText, the i18n texts, and source checks of index.html / app.js / app.css (the
// #mention listbox, the keys the popup takes before Enter sends, a click picks). Browser-less.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { I18N_LOCALES } from "../src/static.ts";

const ROOT = join(import.meta.dir, "..");
for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
require("../public/lib.js");
const UI = (globalThis as any).PiaynLib;
const I18N = (globalThis as any).PiaynI18n;

// a minimal DOM for markedText
class N { childNodes: N[] = []; data = "";
  constructor(public nodeName: string, text = "") { this.data = text; }
  appendChild(n: N) { this.childNodes.push(n); return n; }
  get textContent(): string { return this.nodeName === "#text" ? this.data : this.childNodes.map((c) => c.textContent).join(""); }
  set textContent(v: string) { this.childNodes = [new N("#text", String(v))]; }
}
const doc = { createElement: (t: string) => new N(t.toUpperCase()), createTextNode: (s: string) => new N("#text", s), createDocumentFragment: () => new N("#fragment") };

describe("lib.js @ mention helpers", () => {
  test("mentionAt: at the start or after a space / bracket; quoted; the end runs past the caret; never in a@b", () => {
    expect(UI.mentionAt("@", 1)).toEqual({ start: 0, end: 1, query: "" });
    expect(UI.mentionAt("see @src/ap", 11)).toEqual({ start: 4, end: 11, query: "src/ap" });
    expect(UI.mentionAt("see @src/app.ts now", 8)).toEqual({ start: 4, end: 15, query: "src" }); // caret mid-word
    expect(UI.mentionAt("(@x", 3)).toEqual({ start: 1, end: 3, query: "x" });
    expect(UI.mentionAt('look @"my dir/no', 16)).toEqual({ start: 5, end: 16, query: "my dir/no" });
    expect(UI.mentionAt('@"my dir/notes.md" ok', 9)).toEqual({ start: 0, end: 18, query: "my dir/" }); // to the closing quote
    expect(UI.mentionAt("a\n@b", 4)).toEqual({ start: 2, end: 4, query: "b" });
    for (const [s, c] of [["me@host", 7], ["@a b", 4], ["", 0], ["no at", 5], ['@"a"', 4]] as [string, number][]) expect([s, UI.mentionAt(s, c)]).toEqual([s, null]);
  });
  test("mentionText quotes paths with spaces; insertMention puts it in with a space, a folder keeps the caret inside", () => {
    expect(UI.mentionText("src/app.ts")).toBe("@src/app.ts");
    expect(UI.mentionText("my dir/a b.md")).toBe('@"my dir/a b.md"');
    let t = "see @ap please", m = UI.mentionAt(t, 7);
    expect(UI.insertMention(t, m, { path: "src/app.ts", dir: false })).toEqual({ text: "see @src/app.ts please", caret: 16 }); // past the space that was there
    t = "see @ap"; m = UI.mentionAt(t, 7);
    expect(UI.insertMention(t, m, { path: "src/app.ts", dir: false })).toEqual({ text: "see @src/app.ts ", caret: 16 });
    expect(UI.insertMention(t, m, { path: "src/", dir: true })).toEqual({ text: "see @src/", caret: 9 });
    const r = UI.insertMention(t, m, { path: "my dir/", dir: true });
    expect(r).toEqual({ text: 'see @"my dir/"', caret: 13 });
    // typing on inside the quotes is the same mention
    expect(UI.mentionAt(r.text, r.caret)).toEqual({ start: 4, end: 14, query: "my dir/" });
    expect(UI.insertMention(r.text, UI.mentionAt(r.text, r.caret), { path: "my dir/a b.md", dir: false })).toEqual({ text: 'see @"my dir/a b.md" ', caret: 21 });
  });
  test("prepareFiles: folders first (every folder that holds a file), then files; where names start", () => {
    const l = UI.prepareFiles(["src/a.ts", "src/lib/b.ts", "README.md"]);
    expect(l.paths).toEqual(["src/", "src/lib/", "src/a.ts", "src/lib/b.ts", "README.md"]);
    expect(l.dirs).toBe(2);
    expect([...l.bases]).toEqual([0, 4, 4, 8, 0]);
    // a quote or a line break cannot be written as a mention (@"a"b.txt reads as @"a"): such paths are left out
    expect(UI.prepareFiles(['a"b.txt', 'q"d/x.ts', "n\nl.md", "ok.md"]).paths).toEqual(["ok.md"]);
  });
  test("mentionScore: the whole name, a name prefix, a word, a part, the folders, scattered letters, no match", () => {
    const s = (p: string, q: string) => { const l = UI.prepareFiles([p]); const i = l.paths.indexOf(p); return UI.mentionScore(l.lower[i], l.bases[i], q); };
    expect(s("src/app.ts", "app.ts")).toBe(1000);
    expect(s("src/app.ts", "app")).toBe(900);
    expect(s("src/my-app.ts", "app")).toBe(800);
    expect(s("src/myapp.ts", "app")).toBe(700);
    expect(s("src/app.ts", "src")).toBe(600);
    expect(s("src/app.ts", "sat")).toBeGreaterThan(0);
    expect(s("src/app.ts", "sat")).toBeLessThan(400);
    expect(s("src/app.ts", "zzz")).toBe(-1);
  });
  test("suggestFiles: best first (shorter names on a tie), narrowing, case, hits; empty and folder/ queries list a folder", () => {
    const l = UI.prepareFiles(["src/app.test.ts", "src/app.ts", "lib/mapper.ts", "docs/APP.md", "README.md", "src/deep/x.ts"]);
    expect(UI.suggestFiles(l, "app").map((x: any) => x.path)).toEqual(["src/app.ts", "docs/APP.md", "src/app.test.ts", "lib/mapper.ts"]); // same name length: the shorter path first
    expect(UI.suggestFiles(l, "app.t").map((x: any) => x.path)).toEqual(["src/app.ts", "src/app.test.ts", "lib/mapper.ts"]); // narrowed from "app"; scattered letters last
    expect(UI.suggestFiles(l, "APP.T").map((x: any) => x.path)).toEqual(["src/app.ts", "src/app.test.ts", "lib/mapper.ts"]);
    expect(UI.suggestFiles(l, "zz")).toEqual([]);
    const [top] = UI.suggestFiles(l, "sapp");
    expect(top).toMatchObject({ path: "src/app.ts", dir: false, name: "app.ts", parent: "src/" });
    expect([top.parentHits, top.nameHits]).toEqual([[0], [0, 1, 2]]);
    expect(UI.suggestFiles(l, "").map((x: any) => x.path)).toEqual(["docs/", "lib/", "src/", "README.md"]);
    const src = UI.suggestFiles(l, "src/");
    expect(src.map((x: any) => [x.path, x.dir, x.name])).toEqual([["src/deep/", true, "deep"], ["src/app.test.ts", false, "app.test.ts"], ["src/app.ts", false, "app.ts"]]);
    expect(UI.suggestFiles(l, "", 2).length).toBe(2);
    expect(UI.suggestFiles(null, "x")).toEqual([]);
    // many files: at most MENTION_SHOWN, the best kept
    const many = UI.prepareFiles([...Array.from({ length: 200 }, (_, i) => `gen/f${i}.ts`), "f.ts"]);
    const got = UI.suggestFiles(many, "f");
    expect(got.length).toBe(UI.MENTION_SHOWN);
    expect(got[0].path).toBe("f.ts");
  });
  test("markedText: hit runs in <mark>, the rest as text", () => {
    const f = UI.markedText(doc, "app.ts", [0, 1, 4]);
    expect(f.childNodes.map((n: N) => [n.nodeName, n.textContent])).toEqual([["MARK", "ap"], ["#text", "p."], ["MARK", "t"], ["#text", "s"]]);
    expect(UI.markedText(doc, "x", []).childNodes.map((n: N) => n.nodeName)).toEqual(["#text"]);
  });
  test("i18n: the popup's texts in every locale", () => {
    for (const l of ["ko", "en", "ja", "zh-CN"]) {
      const prev = I18N.locale();
      I18N.setLocale(l, { persist: false });
      try { for (const k of ["mention.label", "mention.loading", "mention.none", "mention.failed", "mention.truncated"]) expect(I18N.t(k)).not.toBe(k); }
      finally { I18N.setLocale(prev, { persist: false }); }
    }
  });
});

describe("@ mentions in the page (source checks)", () => {
  const html = readFileSync(join(ROOT, "public/index.html"), "utf8");
  const app = readFileSync(join(ROOT, "public/app.js"), "utf8");
  const css = readFileSync(join(ROOT, "public/app.css"), "utf8");
  const fn = (name: string) => { const i = app.indexOf(`function ${name}(`); expect(i).toBeGreaterThan(-1); return app.slice(i, app.indexOf("\n}\n", i)); };

  test("index.html: a #mention listbox over the composer; the text field points at it", () => {
    const i = html.indexOf('<div id="mention"');
    expect(i).toBeGreaterThan(html.indexOf('<div class="composer-wrap">'));
    expect(i).toBeLessThan(html.indexOf('<form id="form"'));
    expect(html).toContain('<div id="mention" class="mention-menu" role="listbox" data-i18n-aria-label="mention.label" hidden></div>');
    expect(html).toContain('<textarea id="text" rows="1" role="combobox" data-i18n-aria-label="composer.label" aria-autocomplete="list" aria-controls="mention" aria-expanded="false">');
  });

  test("app.js: the popup's keys come before Enter sends; the list from /files with ?since=; a click picks; closed on a switch; one list kept", () => {
    const keydown = app.slice(app.indexOf("text.onkeydown = (e) => {"), app.indexOf("\n};\n", app.indexOf("text.onkeydown = (e) => {")));
    expect(keydown.indexOf("if (mentionKey(e)) return;")).toBeGreaterThan(-1);
    expect(keydown.indexOf("if (mentionKey(e)) return;")).toBeLessThan(keydown.indexOf("requestSubmit()"));
    const keys = fn("mentionKey");
    for (const s of ['e.key === "Escape"', '"ArrowDown"', '"ArrowUp"', 'e.key === "Enter"', 'e.key === "Tab"', "e.isComposing", "pickMention(mention.pick)", "e.preventDefault()"]) expect(keys).toContain(s);
    expect(fn("loadFileList")).toContain("api(`/api/sessions/${sid}/files${since}`)");
    expect(fn("loadFileList")).toContain("prepareFiles(");
    expect(fn("updateMention")).toContain("mentionAt(text.value, text.selectionStart)");
    expect(fn("updateMention")).toContain("suggestFiles(entry.list, m.query)");
    const pick = fn("pickMention");
    for (const s of ["insertMention(text.value, mention.m, it)", "text.setSelectionRange(r.caret, r.caret)", "syncComposer()", "updateMention()"]) expect(pick).toContain(s);
    // mousedown only keeps the focus; the pick is on click (a finger scrolling the list fires no click)
    expect(app).toContain('$("mention").addEventListener("mousedown", (e) => e.preventDefault());');
    expect(app).not.toContain('$("mention").addEventListener("pointerdown"');
    const click = app.slice(app.indexOf('$("mention").addEventListener("click"'));
    expect(app.indexOf('$("mention").addEventListener("click"')).toBeGreaterThan(-1);
    expect(click.slice(0, 200)).toContain("pickMention(Number(o.dataset.i))");
    expect(app.split("pickMention(Number(").length).toBe(2); // nowhere else (not on mousedown / pointerdown)
    // the caret moved by ↑/↓ (an empty popup does not take them) or PageUp/PageDown updates the popup
    for (const k of ["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"]) expect(app).toContain(`"${k}"`);
    expect(app).toContain('text.addEventListener("keyup", (e) => { if (CARET_KEYS.has(e.key)) updateMention(); });');
    expect(fn("openSession")).toContain("closeMention();");
    expect(fn("openSession")).toContain("if (sid !== id) fileLists.delete(sid)");
    expect(fn("relocalize")).toContain("renderMention(");
    // rows built with createElement (markedText), never HTML
    expect(fn("renderMention")).not.toContain("innerHTML");
  });

  test("app.css: above the composer, touch-sized rows on phones", () => {
    expect(css).toContain(".mention-menu{ position:absolute; z-index:40; bottom:100%;");
    expect(css).toMatch(/@media \(max-width: 899px\)\{\n  \.mention-menu\{[^}]*\}\n  \.mn-opt\{ min-height:44px; \}/);
  });
});
