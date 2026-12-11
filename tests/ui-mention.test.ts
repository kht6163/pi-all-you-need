// @ file mentions in the composer (Stage 2.4c): lib.js mentionAt / mentionText / insertMention / prepareFiles /
// mentionScore / suggestFiles / markedText, the i18n texts, and source checks of index.html / app.css (the popup
// itself: tests/web-mentions.test.tsx since Stage 8.7b). Browser-less.
import { describe, expect, test } from "bun:test";
import { I18N_LOCALES } from "../src/static.ts";
import { loadLib, withLocale } from "./helpers/source.ts";
import { decls, hasRule, pageDoc } from "./helpers/sheet.ts";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("./helpers/i18n.ts");
const UI = loadLib();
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
    for (const l of ["ko", "en", "ja", "zh-CN"]) withLocale(l, () => {
      for (const k of ["mention.label", "mention.loading", "mention.none", "mention.failed", "mention.truncated"]) expect(I18N.t(k)).not.toBe(k);
    });
  });
});

describe("@ mentions in the page (index.html and the stylesheet parsed)", () => {
  test("index.html: the @ popup's host over the composer (div#mention: web/features/composer, Stage 8.7b); the text field points at it", () => {
    // (Stage 11.7e, D585) in the composer's wrap, before the form
    const doc = pageDoc(), host = doc.getElementById("mention-host"), form = doc.getElementById("form");
    expect([host?.tagName, host?.className, host?.childNodes.length, form?.tagName]).toEqual(["SPAN", "host-part", 0, "FORM"]);
    expect([!!host?.closest(".composer-wrap"), !!(host!.compareDocumentPosition(form!) & 4 /* FOLLOWING */)]).toEqual([true, true]);
    // (the text field: web/features/composer's textarea since Stage 8.7a, role combobox, aria-controls "mention": tests/web-composer.test.tsx)
    // (drawn: tests/web-composer.test.tsx "the box: textarea#text, …, a combobox whose list is the @ popup …")
    // (the popup's keys, its list from /files with ?since=, a click picks, closed on a switch, one list kept:
    // web/features/composer/mentions.ts, tests/web-mentions.test.tsx since Stage 8.7b)
  });

  test("app.css: above the composer, touch-sized rows on phones", () => {
    const m = decls(".mention-menu"), phone = { wrap: "@media (max-width: 899px)" };
    expect([m?.position, m?.["z-index"], m?.bottom]).toEqual(["absolute", "40", "100%"]);
    expect([hasRule(".mention-menu", phone), decls(".mn-opt", phone)?.["min-height"]]).toEqual([true, "44px"]);
  });
});
