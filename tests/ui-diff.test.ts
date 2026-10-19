// Real diffs on edit cards (Stage 2.4b): summarize puts a successful edit's details.diff (pi-durable's edit tool) on its
// tool item as `diff`, masked, and clipItems keeps its start up to MAX_EDIT_DIFF whole lines (diffMore counts the rest).
// lib.js parses it (parseEditDiff: old / new line numbers) and ```diff fences (parseUnifiedDiff) into the same hunks,
// drawn by diffDom; toolHunks falls back to the arguments' oldText/newText without one. Browser-less: summarize,
// lib.js under a tiny fake DOM, source checks of app.js / app.css.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
// the generator pi-durable's edit tool writes details.diff with (tools/edit.js): fixtures in the real format
import { generateDiffString } from "../node_modules/@earendil-works/pi-durable/dist/tools/edit-diff.js";
import { I18N_LOCALES } from "../src/static.ts";
import { clipItems, MAX_EDIT_DIFF, summarize } from "../src/agent.ts";
import { registerSecret } from "../src/mask.ts";

const ROOT = join(import.meta.dir, "..");
for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
require("../public/lib.js");
const UI = (globalThis as any).PiaynLib;
const I18N = (globalThis as any).PiaynI18n;
const withLocale = <T,>(l: string, f: () => T): T => { const prev = I18N.locale(); I18N.setLocale(l, { persist: false }); try { return f(); } finally { I18N.setLocale(prev, { persist: false }); } };

// a minimal DOM (as tests/ui-viewer.test.ts)
class N { childNodes: N[] = []; parentNode: N | null = null; attrs: Record<string, string> = {}; dataset: Record<string, string> = {}; className = ""; data = ""; [k: string]: any;
  constructor(public nodeName: string, text = "") { this.data = text; }
  appendChild(n: N) { n.parentNode = this; this.childNodes.push(n); return n; }
  append(...ns: (N | string)[]) { for (const n of ns) this.appendChild(typeof n === "string" ? new N("#text", n) : n); }
  setAttribute(k: string, v: string) { this.attrs[k] = String(v); }
  getAttribute(k: string) { return this.attrs[k] ?? null; }
  addEventListener() {}
  get textContent(): string { return this.nodeName === "#text" ? this.data : this.childNodes.map((c) => c.textContent).join(""); }
  set textContent(v: string) { this.childNodes = []; this.append(String(v)); }
}
const doc = { createElement: (t: string) => new N(t.toUpperCase()), createElementNS: (_: string, t: string) => new N(t), createTextNode: (s: string) => new N("#text", s), createDocumentFragment: () => new N("#fragment") };
const byClass = (n: N, cls: string): N[] => [...(n.className.split(" ").includes(cls) ? [n] : []), ...n.childNodes.flatMap((c) => byClass(c, cls))];
/** Each row of a drawn diff: [class, old no, new no, gutter, text] for lines, ["hunk", text] for headers. */
const rows = (d: N) => d.childNodes.map((r) => r.className === "hunk" ? ["hunk", r.textContent]
  : [r.className, ...r.childNodes.filter((c) => c.className === "no").map((c) => c.textContent), r.childNodes.find((c) => c.className === "g")!.textContent, r.childNodes.at(-1)!.textContent]);

const OLD = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join("\n");
// line 3 becomes two lines, line 20 goes, line 28 changes: two hunks with a gap of left-out lines between them
const NEW = OLD.replace("line 3\n", "line 3a\nline 3b\n").replace("line 20\n", "").replace("line 28", "LINE 28");
const DIFF: string = generateDiffString(OLD, NEW).diff;

describe("parseEditDiff: pi-durable's edit diff as numbered hunks", () => {
  test("old / new numbers, a new hunk after each gap, unchanged lines shifted by the changes above them", () => {
    const hunks = UI.parseEditDiff(DIFF);
    expect(hunks.map((h: any) => [h.gap, h.numbered, h.add, h.del, h.lines.length])).toEqual([[false, true, 2, 1, 9], [true, true, 1, 2, 16]]);
    expect(hunks[0].lines.slice(1, 6)).toEqual([
      { t: "ctx", s: "line 2", o: 2, n: 2 }, { t: "del", s: "line 3", o: 3 }, { t: "add", s: "line 3a", n: 3 }, { t: "add", s: "line 3b", n: 4 }, { t: "ctx", s: "line 4", o: 4, n: 5 },
    ]);
    // the shift carries across the gap: old 16 is new 17; after line 20 goes, old 21 is new 21 again
    expect(hunks[1].lines[0]).toEqual({ t: "ctx", s: "line 16", o: 16, n: 17 });
    expect(hunks[1].lines.find((l: any) => l.s === "line 21")).toEqual({ t: "ctx", s: "line 21", o: 21, n: 21 });
    expect(hunks[1].lines.filter((l: any) => l.t !== "ctx")).toEqual([{ t: "del", s: "line 20", o: 20 }, { t: "del", s: "line 28", o: 28 }, { t: "add", s: "LINE 28", n: 28 }]);
  });
  test("a change far down starts with a gap; empty, indented and `...` text lines; anything else is skipped", () => {
    const far = UI.parseEditDiff(generateDiffString(OLD, OLD.replace("line 25", "x")).diff);
    expect(far.map((h: any) => [h.gap, h.lines[0].o])).toEqual([[true, 21]]);
    const odd = UI.parseEditDiff("  9 \n-10 \n+10   indented\n+11 ...\nnot a diff line\r\n 11 end");
    expect(odd).toHaveLength(1);
    expect(odd[0].lines).toEqual([
      { t: "ctx", s: "", o: 9, n: 9 }, { t: "del", s: "", o: 10 }, { t: "add", s: "  indented", n: 10 }, { t: "add", s: "...", n: 11 }, { t: "ctx", s: "end", o: 11, n: 12 },
    ]);
    expect(UI.parseEditDiff("Successfully replaced 1 block(s).")).toEqual([]);
    expect(UI.parseEditDiff("")).toEqual([]);
  });
  test("a line holding U+2028 / U+2029 is still a diff line (numbers after it stay right)", () => {
    const [h] = UI.parseEditDiff(" 1 a\n-2 x\u2028y\n+2 z\u2029w\n 3 b");
    expect([h.add, h.del]).toEqual([1, 1]);
    expect(h.lines).toEqual([{ t: "ctx", s: "a", o: 1, n: 1 }, { t: "del", s: "x\u2028y", o: 2 }, { t: "add", s: "z\u2029w", n: 2 }, { t: "ctx", s: "b", o: 3, n: 3 }]);
  });
});

describe("parseUnifiedDiff: ```diff fences", () => {
  test("@@ hunks numbered from their headers; file headers are meta; `---` inside a counted hunk is a removed line", () => {
    const text = "diff --git a/x.ts b/x.ts\nindex 1..2 100644\n--- a/x.ts\n+++ b/x.ts\n@@ -10,3 +10,3 @@ function f() {\n a\n--- old\n+++ new\n c\n@@ -0,0 +1 @@\n+first\n\\ No newline at end of file\n";
    const hunks = UI.parseUnifiedDiff(text);
    expect(hunks.map((h: any) => [h.header, h.numbered, h.add, h.del])).toEqual([["", false, 0, 0], ["@@ -10,3 +10,3 @@ function f() {", true, 1, 1], ["@@ -0,0 +1 @@", true, 1, 0], ["", false, 0, 0]]);
    expect(hunks[0].lines.map((l: any) => l.t)).toEqual(["meta", "meta", "meta", "meta"]);
    expect(hunks[1].lines).toEqual([{ t: "ctx", s: "a", o: 10, n: 10 }, { t: "del", s: "-- old", o: 11 }, { t: "add", s: "++ new", n: 11 }, { t: "ctx", s: "c", o: 12, n: 12 }]);
    expect(hunks[2].lines).toEqual([{ t: "add", s: "first", n: 1 }]);
    expect(hunks[3].lines).toEqual([{ t: "meta", s: "\\ No newline at end of file" }]);
  });
  test("`\\ No newline` inside a counted hunk keeps the hunk going and counts no line", () => {
    const hunks = UI.parseUnifiedDiff("@@ -1,2 +1 @@\n-foo\n\\ No newline at end of file\n+bar\n ctx\n@@ -9 +9 @@\n-x\n+y");
    expect(hunks.map((h: any) => [h.header, h.numbered])).toEqual([["@@ -1,2 +1 @@", true], ["@@ -9 +9 @@", true]]);
    expect(hunks[0].lines).toEqual([{ t: "del", s: "foo", o: 1 }, { t: "meta", s: "\\ No newline at end of file" }, { t: "add", s: "bar", n: 1 }, { t: "ctx", s: "ctx", o: 2, n: 2 }]);
  });
  test("a bare `@@` / `@@ context @@` starts an unnumbered hunk headed by it, not a context line", () => {
    const hunks = UI.parseUnifiedDiff("@@\n-a\n+b\n@@ class X @@\n c");
    expect(hunks.map((h: any) => [h.header, h.numbered, h.add, h.del])).toEqual([["@@", false, 1, 1], ["@@ class X @@", false, 0, 0]]);
    expect(hunks[0].lines).toEqual([{ t: "del", s: "a" }, { t: "add", s: "b" }]);
    expect(hunks[1].lines).toEqual([{ t: "ctx", s: "c" }]);
  });
  test("a bare list of +/- lines gets no made-up numbers", () => {
    const [h, ...rest] = UI.parseUnifiedDiff("- old\n+ new\n  same\nplain");
    expect(rest).toEqual([]);
    expect([h.numbered, h.add, h.del]).toEqual([false, 1, 1]);
    expect(h.lines).toEqual([{ t: "del", s: " old" }, { t: "add", s: " new" }, { t: "ctx", s: " same" }, { t: "ctx", s: "plain" }]);
  });
});

describe("edit cards: toolHunks / toolSummary / diffDom", () => {
  const args = { path: "a.txt", edits: [{ oldText: "line 3", newText: "line 3a\nline 3b" }] };
  test("the real diff wins over the arguments; without one (running, failed, older) the arguments' view", () => {
    const real = UI.toolHunks("edit", args, DIFF);
    expect(real.map((h: any) => [h.numbered, h.add, h.del])).toEqual([[true, 2, 1], [true, 1, 2]]);
    const fallback = UI.toolHunks("edit", args);
    expect(fallback.map((h: any) => [!!h.numbered, h.add, h.del])).toEqual([[false, 2, 1]]);
    expect(UI.toolHunks("edit", args, "no diff here").map((h: any) => !!h.numbered)).toEqual([false]);
    // the summary's +/- count is the shown source's
    expect(UI.toolSummary({ name: "edit", status: "done", args, diff: DIFF }).count).toEqual({ add: 3, del: 3 });
    expect(UI.toolSummary({ name: "edit", status: "running", args }).count).toEqual({ add: 2, del: 1 });
  });
  test("a long diff shows 400 lines; the rest and the server's cut (diffMore) are counted under the last hunk", () => {
    const big = Array.from({ length: 450 }, (_, i) => `+${i + 1} x${i}`).join("\n");
    const hunks = UI.toolHunks("edit", {}, big, 7);
    expect([hunks.length, hunks[0].lines.length, hunks[0].more]).toEqual([1, 400, 57]);
  });
  test("diffDom: numbers, gutters, ⋯ at a gap, the 'more' row; text stays text", () => {
    const d = withLocale("en", () => UI.diffDom(doc, UI.toolHunks("edit", {}, `-1 <b>x</b>\n+1 y\n    ...\n 9 z`, 3)));
    expect([d.className, d.attrs.role, d.attrs["aria-label"]]).toEqual(["diff", "table", "Changes"]);
    expect(rows(d)).toEqual([
      ["ln del", "1", "", "−", "<b>x</b>"], ["ln add", "", "1", "+", "y"], ["hunk", "⋯"], ["ln ctx", "9", "9", " ", "z"], ["hunk", "… 3 more lines"],
    ]);
    expect(byClass(d, "no").every((n) => n.attrs["aria-hidden"] === "true")).toBe(true);
    // no numbers columns for an unnumbered hunk (the arguments' view, a bare fence)
    expect(rows(UI.diffDom(doc, UI.toolHunks("edit", args)))[0]).toEqual(["ln del", "−", "line 3"]);
  });
});

describe("```diff fences in answers", () => {
  test("drawn as the diff view; the source kept for copy; other fences unchanged", () => {
    const src = "@@ -1,2 +1,2 @@\n-a\n+b\n c";
    const [cb] = UI.renderMarkdown(doc, "```diff\n" + src + "\n```");
    expect(cb.className).toBe("codeblock");
    expect(cb.__code).toBe(src);
    const body = cb.childNodes[1];
    expect(body.className).toBe("cb-diff");
    expect(rows(body.childNodes[0])).toEqual([["hunk", "@@ -1,2 +1,2 @@"], ["ln del", "1", "", "−", "a"], ["ln add", "", "1", "+", "b"], ["ln ctx", "2", "2", " ", "c"]]);
    // patch is the same language; a streaming (open) fence is drawn too
    expect(UI.renderMarkdown(doc, "```patch\n-x\n+y")[0].childNodes[1].className).toBe("cb-diff");
    // over MAX_FENCE_DIFF lines: a highlighted code block again
    const long = UI.renderMarkdown(doc, "```diff\n" + "+x\n".repeat(2100) + "```")[0];
    expect([long.childNodes[1].nodeName, long.__code]).toEqual(["PRE", undefined]);
    expect(UI.renderMarkdown(doc, "```ts\nconst a = 1;\n```")[0].childNodes[1].nodeName).toBe("PRE");
    // a long diff fence folds like any code block (CSS folds .cb-diff too)
    const folded = UI.renderMarkdown(doc, "```diff\n" + "+x\n".repeat(60) + "```")[0];
    expect(folded.dataset.fold).toBe("closed");
  });
});

describe("summarize: an edit's diff on its tool item", () => {
  const entries = (details: any, isError = false, name = "edit") => [
    { id: 1, kind: "pi.assistant", byTaskId: 1, model: [{ role: "assistant", stopReason: "toolUse", content: [{ type: "toolCall", id: "c1", name, arguments: { path: "a.txt", edits: [] } }] }] },
    { id: 2, kind: "pi.tool-result", model: [{ role: "toolResult", toolCallId: "c1", content: [{ type: "text", text: "Successfully replaced 1 block(s) in a.txt." }], isError, ...(details === undefined ? {} : { details }) }] },
  ];
  test("a successful edit carries details.diff (not the patch), masked; failures, other tools and no details carry none", () => {
    const secret = `sk-diff-${"q".repeat(24)}`;
    registerSecret(secret);
    const s: any = summarize({ entries: entries({ diff: `-1 key = ""\n+1 key = "${secret}"`, patch: "--- a\n+++ b", firstChangedLine: 1 }), docs: {} });
    const tool = s.items.find((i: any) => i.type === "tool");
    expect(tool.diff.startsWith('-1 key = ""\n+1 key = "')).toBe(true);
    expect(JSON.stringify(s)).not.toContain(secret);
    expect(JSON.stringify(s)).not.toContain("+++ b");
    expect(tool.diffMore).toBeUndefined();
    for (const e of [entries(undefined), entries({ diff: "" }), entries({ diff: "-1 a\n+1 b" }, true), entries({ diff: "-1 a\n+1 b" }, false, "write")]) {
      expect("diff" in summarize({ entries: e, docs: {} }).items[0]).toBe(false);
    }
  });
  test("clipItems keeps the start, cut at a line end, and counts the lines left out", () => {
    const lines = Array.from({ length: 3000 }, (_, i) => `+${i + 1} ${"x".repeat(10)}`);
    const [item]: any[] = clipItems([{ type: "tool", name: "edit", output: "", diff: lines.join("\n") }]);
    expect(item.diff.length).toBeLessThanOrEqual(MAX_EDIT_DIFF);
    const kept = item.diff.split("\n");
    expect(kept).toEqual(lines.slice(0, kept.length));
    expect(kept.length + item.diffMore).toBe(3000);
    // a short diff is left alone; a first line past the cap leaves the card on the arguments' view
    expect(clipItems([{ type: "tool", diff: "-1 a" }])[0]).toEqual({ type: "tool", diff: "-1 a" });
    expect(clipItems([{ type: "tool", diff: "+1 " + "y".repeat(MAX_EDIT_DIFF + 5) }])[0]).toEqual({ type: "tool" });
    // the state clips it too (not the full export view)
    const big = entries({ diff: lines.join("\n") });
    expect(summarize({ entries: big, docs: {} }).items[0].diffMore).toBeGreaterThan(0);
    expect(summarize({ entries: big, docs: {} }, { full: true }).items[0].diffMore).toBeUndefined();
  });
});

describe("app.js / app.css wiring", () => {
  const app = readFileSync(join(ROOT, "public/app.js"), "utf8");
  const css = readFileSync(join(ROOT, "public/app.css"), "utf8");
  test("the card rebuilds when the diff arrives; copy takes a diff fence's source; numbers and fold styled", () => {
    expect(app).toContain("toolHunks(item.name, item.args, item.diff, item.diffMore)");
    expect(app).toMatch(/const argsSig = [^\n]*item\.diff/);
    expect(app).toContain("wrap.__code");
    expect(app).toContain("diffDom(document, hunks)");
    expect(css).toContain(".ln .no{");
    expect(css).toContain(".codeblock[data-fold=closed] .cb-diff{");
  });
});
