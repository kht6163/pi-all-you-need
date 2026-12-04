// Stage 3.0n: the log's item types. lib.js itemTypeRegistry runs (lookup, fallback, duplicate and bad specs); app.js's
// makeItem / fillItem only dispatch through App.itemTypeOf. Since Stage 8.6l app.js registers no type (every one it drew
// is a React row view); app.d/shell.js's "shell" is the vanilla type left. Browser-less.
import { describe, expect, test } from "bun:test";
import { ITEM_TYPE_LINE, appSource, fnBody, itemTypeRegs, loadLib } from "./helpers/source.ts";

const lib = loadLib();
const app = appSource();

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
  // (Stage 8.6e, 8.6l) every type app.js drew is a React row view now (web/features/transcript/items.tsx, more.tsx and
  // the features' own: background, subagents; tests/web-items.test.tsx); the vanilla type left is app.d/shell.js's
  // "shell" (8.7c moves it), drawn as a DOM island through makeItem / fillItem
  test("the page registers no vanilla item type (shell: web/features/shell since Stage 8.7c); App gets the registry once", () => {
    // (the registry and makeItem / fillItem stay for the registerItemView islands, workflow and team-message, until 8.8 R1)
    expect(itemTypeRegs(app)).toEqual([]);
    expect(app.split("\n").filter((l) => l.includes("App.itemType(") && !/^\s*(\/\/|\/\*|\*)/.test(l)).length).toBe(0); // none the parser would miss
    const made = app.indexOf('\nObject.assign(App, window.PiaynLib.itemTypeRegistry("note"));\n');
    expect(made).toBeGreaterThan(app.indexOf("const App = window.PiaynLib.hookRegistry("));
    expect(app.split("itemTypeRegistry(").length).toBe(2);
  });

  test("makeItem and fillItem only dispatch: no branch on item.type; the entry marks come first, for every type", () => {
    const make = fnBody(app, "makeItem"), fill = fnBody(app, "fillItem");
    for (const f of [make, fill]) expect(f).not.toMatch(/item\.type ===|\.type === "/);
    expect(make).toContain("const type = App.itemTypeOf(item.type);\n  if (type.make) return type.make(item, key, parent);\n  const n = el(\"div\");\n  fillItem(n, item);\n  return n;");
    expect(fill.indexOf("n.dataset.eid = String(item.entryId)")).toBeLessThan(fill.indexOf("App.itemTypeOf(item.type).fill(n, item);"));
  });
});

// (Stage 8.6e) a type nobody registered and a note's parts: React (NoteView), tests/web-items.test.tsx
