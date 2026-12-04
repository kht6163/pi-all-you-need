// Stage 3.0n: the log's item types. lib.js itemTypeRegistry runs (lookup, fallback, duplicate and bad specs); app.js's
// makeItem / fillItem only dispatch through App.itemTypeOf, and every type the log shows (working, user, tool, group,
// assistant, thinking, note) is a one-line top-level App.itemType registration right after its fill function. Then
// app.js's own makeItem / makeFoldCard / fillItem / fillNote run on a fake DOM: a type nobody registered is still the
// plain note line it was before the registry (its text, title from its time), whatever note fields it carries.
// Browser-less; the DOM of every type, old vs new, was compared in headless Chrome when the registry came in.
import { describe, expect, test } from "bun:test";
import { FakeEl, fakeDoc, ser } from "./helpers/fakedom.ts";
import { ITEM_TYPE_LINE, appSource, fnBody, itemTypeRegs, loadLib } from "./helpers/source.ts";

const lib = loadLib();
const app = appSource();
const TYPES = ["working", "user", "tool", "group", "assistant", "thinking", "note"];

describe("itemTypeRegistry", () => {
  test("looks a type up; a type nobody registered (any value) gets the fallback's spec; none before the fallback is in", () => {
    const r = lib.itemTypeRegistry("note");
    const note = { fill: () => "note" }, tool = { make: () => "made", fill: () => "tool" };
    expect(r.itemTypeOf("mystery")).toBeUndefined();
    r.itemType("tool", tool);
    r.itemType("note", note);
    expect(r.itemTypeOf("tool")).toEqual({ make: tool.make, fill: tool.fill });
    expect(r.itemTypeOf("note")).toEqual({ make: undefined, fill: note.fill });
    for (const t of ["mystery", "constructor", "__proto__", "toString", undefined, null, 3, ""]) expect(r.itemTypeOf(t).fill).toBe(note.fill);
    expect(r.itemTypes()).toEqual(["tool", "note"]);
  });

  test("a type registered twice, an empty or non-string type, a missing fill and a make that is not a function throw", () => {
    const r = lib.itemTypeRegistry("note");
    r.itemType("a", { fill: () => {} });
    expect(() => r.itemType("a", { fill: () => {} })).toThrow("item type a: registered twice");
    expect(() => r.itemType("", { fill: () => {} })).toThrow("non-empty string");
    expect(() => r.itemType(undefined, { fill: () => {} })).toThrow("non-empty string");
    expect(() => r.itemType("b", {})).toThrow("item type b: fill must be a function");
    expect(() => r.itemType("b", null)).toThrow("item type b: fill must be a function");
    expect(() => r.itemType("b", { fill: () => {}, make: "x" })).toThrow("item type b: make must be a function");
    expect(r.itemTypes()).toEqual(["a"]);
  });
});

describe("app.js registrations", () => {
  const regs = itemTypeRegs(app);

  test("every App.itemType( is a one-line top-level registration, after App gets the registry; no type twice", () => {
    const all = app.split("\n").filter((l) => l.includes("App.itemType(") && !/^\s*(\/\/|\/\*|\*)/.test(l)); // (comments left out)
    expect(regs.length).toBe(all.length); // none the parser would miss (indented, split over lines, ...)
    const made = app.indexOf('\nObject.assign(App, window.PiaynLib.itemTypeRegistry("note"));\n');
    expect(made).toBeGreaterThan(app.indexOf("const App = window.PiaynLib.hookRegistry("));
    expect(app.search(ITEM_TYPE_LINE)).toBeGreaterThan(made);
    expect(app.split("itemTypeRegistry(").length).toBe(2);
    const types = regs.map((r) => r.type);
    expect(types.filter((t, i) => types.indexOf(t) !== i)).toEqual([]);
  });

  test("every type the log shows is registered, right after its fill function; folding cards share makeFoldCard", () => {
    const by = Object.fromEntries(regs.map((r) => [r.type, r]));
    expect(TYPES.filter((t) => !by[t])).toEqual([]);
    const want: Record<string, [string, string]> = {
      working: ['(item) => { const n = el("div", "thinking live"); fillItem(n, item); return n; }', "fillWorking"],
      user: ["", "fillUser"], tool: ["makeFoldCard", "fillTool"], group: ["makeGroup", "fillGroup"],
      assistant: ["", "fillAnswer"], thinking: ["makeFoldCard", "fillThinking"], note: ["", "fillNote"],
    };
    for (const t of TYPES) {
      expect([t, by[t]!.make, by[t]!.fill]).toEqual([t, ...want[t]!]);
      expect([t, app.includes(`${fnBody(app, by[t]!.fill)}\n}\n${by[t]!.line}\n`)]).toEqual([t, true]);
    }
    // fill gets (n, item) only: fillGroup's parent stays its own node's, makeGroup gets the parent reconcile passes
    expect(fnBody(app, "fillGroup")).toStartWith("function fillGroup(n, item, parent = n.parentNode) {");
    expect(fnBody(app, "makeFoldCard")).toContain('const n = el("details");');
    expect(fnBody(app, "makeFoldCard")).toContain('n.addEventListener("click", (e) => { const sm = e.target.closest("summary"); if (sm && sm.parentNode === n) n.dataset.user = "1"; });');
  });

  test("makeItem and fillItem only dispatch: no branch on item.type; the entry marks come first, for every type", () => {
    const make = fnBody(app, "makeItem"), fill = fnBody(app, "fillItem");
    for (const f of [make, fill]) expect(f).not.toMatch(/item\.type ===|\.type === "/);
    expect(make).toContain("const type = App.itemTypeOf(item.type);\n  if (type.make) return type.make(item, key, parent);\n  const n = el(\"div\");\n  fillItem(n, item);\n  return n;");
    expect(fill.indexOf("n.dataset.eid = String(item.entryId)")).toBeLessThan(fill.indexOf("App.itemTypeOf(item.type).fill(n, item);"));
  });
});

describe("app.js makeItem / fillItem on a fake DOM", () => {
  // the app.js functions as served, with the registry and just enough of their surroundings
  class El extends FakeEl {
    removeAttribute(k: string) { delete this.attrs[k]; if (k === "title") delete this.title; }
  }
  const doc = { ...fakeDoc, createElement: (t: string) => new El(t.toUpperCase()) };
  const el = (tag: string, cls?: string, text?: string) => { const n = doc.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const App = lib.itemTypeRegistry("note");
  const texts: Record<string, string> = { "note.aborted": "Stopped", "note.compaction_summary": "Summary", "note.goal_output": "Output", "resend.retry": "Retry", "resend.retryMenu": "Retry menu" };
  const fns = ["makeItem", "makeFoldCard", "fillItem", "fillNote"].map((n) => `${fnBody(app, n)}\n}\n`).join("");
  // (Stage 8.6a: itemView, a type's React view — none here: tests/web-item-views.test.tsx)
  const { makeItem, fillItem, fillNote, makeFoldCard } = new Function("App", "itemView", "el", "icon", "t", "I18N", "fullTime",
    `"use strict";\n${fns}return { makeItem, fillItem, fillNote, makeFoldCard };`)(
    App, () => undefined, el, (name: string) => el("svg", `i ${name}`), (k: string) => texts[k] ?? k, { has: (k: string) => k in texts }, (at: number) => `T${at}`);
  App.itemType("note", { fill: fillNote });
  App.itemType("tool", { make: makeFoldCard, fill: (n: any, item: any) => { n.className = "tool"; n.textContent = item.name; } });
  const show = (item: any) => { const n = makeItem(item, "k", null); return [n.nodeName, ser(n), n.title ?? null, { ...n.dataset }]; };

  test("a type nobody registered is the plain note line (its text, its time as title), with any note fields it carries", () => {
    expect(show({ type: "mystery", text: "hello", at: 5 })).toEqual(["DIV", '<div class="note">hello</div>', "T5", {}]);
    const loaded = { text: "plain", code: "aborted", summary: "s", output: "o", handoff: "h", retryable: true, entryId: 4 };
    for (const type of ["mystery", "constructor", "__proto__", undefined]) {
      expect(show({ type, ...loaded })).toEqual(["DIV", '<div class="note">plain</div>', null, { eid: "4", itype: type }]); // (a fake dataset keeps the value)
    }
  });

  test("a note gets its own parts; a registered type its make and fill; a refill as another type clears the entry marks", () => {
    expect(show({ type: "note", code: "aborted", text: "Aborted" })[1]).toBe('<div class="note">Stopped</div>');
    expect(show({ type: "note", text: "Compacted", summary: "sum" })[1]).toBe('<div class="note"><div>Compacted</div><details class="summary"><summary>Summary</summary><div role="region" aria-label="Summary" class="summary-text">sum</div></details></div>');
    expect(show({ type: "tool", name: "bash", entryId: 7 })).toEqual(["DETAILS", '<details class="tool">bash</details>', null, { eid: "7", itype: "tool" }]);
    const n = makeItem({ type: "tool", name: "read", entryId: 2 }, "k", null);
    fillItem(n, { type: "mystery", text: "now a note" });
    expect([ser(n), { ...n.dataset }]).toEqual(['<details class="note">now a note</details>', {}]);
  });
});
