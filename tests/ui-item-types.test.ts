// related: whole-tree web/core/
// Stage 3.0n: the log's item types. lib.js itemTypeRegistry runs (lookup, fallback, duplicate and bad specs) — no page
// uses it since Stage 8.8a (every type is a React row view; the lib function goes with lib's unused ones). Browser-less.
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./helpers/env.ts";
import { loadLib } from "./helpers/source.ts";
import { names, pageFiles } from "./helpers/ast-names.ts";

const lib = loadLib();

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

describe("the page", () => {
  // (Stage 8.8a) every log item type is a React row view (web/features/transcript items.tsx and the features' own:
  // registerTranscriptView; tests/web-transcript.test.tsx, web-items, web-workflows, web-teams): the vanilla item types and
  // the DOM-island path (makeItem / fillItem / makeFoldCard, App.itemType, PiaynBridge.itemView) are gone
  test("no vanilla item type or island path left in app.js, app.d, the bridge or the React side", () => {
    const bridge = readFileSync(join(ROOT, "web/core/page/lent.ts"), "utf8"); // (was app.d/bridge.js, Stage 8.8m)
    // (Stage 8.9c: the page's names, parsed - comments and strings do not count)
    const page = names(pageFiles());
    for (const name of ["itemTypeRegistry", "itemType", "makeItem", "fillItem", "makeFoldCard", "timeNode", "itemView"]) expect([name, page.ids.has(name)]).toEqual([name, false]);
    const bad: string[] = [];
    for (const name of ["makeItem", "fillItem", "makeFoldCard", "itemTypeKnown", "itemType:"]) if (bridge.includes(name)) bad.push(`lent.ts: ${name}`);
    expect(existsSync(join(ROOT, "web/core/item-views.ts"))).toBe(false);
    const web = readFileSync(join(ROOT, "web/features/transcript/rows.tsx"), "utf8") + readFileSync(join(ROOT, "web/features/transcript/Transcript.tsx"), "utf8") + readFileSync(join(ROOT, "web/core/boot.ts"), "utf8");
    for (const name of ["IslandRow", "type Island", "island:", "itemTypeKnown", "makeItem", "itemView:"]) if (web.includes(name)) bad.push(`transcript, boot: ${name}`);
    expect(bad).toEqual([]);
  });
});

// (Stage 8.6e) a type nobody registered and a note's parts: React (NoteView), tests/web-items.test.tsx and web-transcript
