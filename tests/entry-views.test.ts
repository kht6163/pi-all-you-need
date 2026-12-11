// related: whole-tree src/
// The transcript's entry -> item conversion (src/transcript.ts viewItems, Stage 3.0y; src/agent.ts until 5.7s3): a converter table that features
// register a kind into (src/features/entry-views.ts), each declaring the note codes it emits.
// - tests/fixtures/view-items.json pins the items of every kind and branch (summarize {full: true}, which masks them;
//   the fixture holds no secret), captured from the switch the table replaced: every existing kind converts identically.
// - The note codes: the codes the fixture emits are exactly the declared ones (a new code is declared and gets a fixture
//   row), every declared code has its text in every dictionary, and no note in src/ is emitted without a code.
// Run: bun test tests/entry-views.test.ts
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { entryViewKinds, noteCodes, summarize } from "../src/agent.ts";
import { entryViewTable } from "../src/features/entry-views.ts";
import { I18N_LOCALES } from "../src/static.ts";
import ts from "typescript";
import { cleanEnv, ROOT } from "./helpers/env.ts";
import { keysOf, lit, nodesIn, propOf } from "./helpers/ts-calls.ts";

cleanEnv();
for (const l of I18N_LOCALES) require(`../public/i18n/${l}.js`);
const dicts = (globalThis as any).PiaynLocales as Record<string, Record<string, string>>;

type Case = { name: string; value: any; opts: { stopped?: number[]; laterTasks?: unknown[] }; items: any[] };
const cases: Case[] = JSON.parse(readFileSync(join(ROOT, "tests/fixtures/view-items.json"), "utf8"));
const T0 = 1_760_000_000_000;
const itemsOf = (c: Case) => summarize(structuredClone(c.value), {
  full: true, now: () => T0,
  ...(c.opts.stopped ? { stopped: new Set(c.opts.stopped) } : {}),
  ...(c.opts.laterTasks ? { laterTasks: new Set(c.opts.laterTasks) } : {}),
}).items;
const emitted = () => new Set(cases.flatMap((c) => itemsOf(c).filter((i: any) => i.type === "note").map((i: any) => i.code)));

describe("entry views (Stage 3.0y)", () => {
  test("every kind and branch converts as the fixture pins (items, order, fields)", () => {
    for (const c of cases) expect([c.name, itemsOf(c)]).toEqual([c.name, c.items]);
  });

  test("the fixture covers every registered kind; an unknown kind (also an Object prototype key) shows nothing", () => {
    const kinds = new Set(cases[0]!.value.entries.map((e: any) => e.kind));
    for (const k of entryViewKinds()) expect([k, kinds.has(k)]).toEqual([k, true]);
    expect(entryViewKinds()).toEqual(expect.arrayContaining(["pi.user", "piayn.user", "pi.assistant", "pi.tool-result", "pi.compaction", "pi.reset", "piayn.worktree", "piayn.revert", "piayn.goal", "piayn.schedule"]));
    for (const kind of ["pi.unknown-kind", "toString", "__proto__", "constructor"]) {
      expect([kind, summarize({ entries: [{ id: 1, kind, model: [{ role: "user", content: "x" }], data: { branch: "b", path: "p", command: "c", event: "failed" } }] }, { full: true }).items]).toEqual([kind, []]);
    }
  });

  test("note codes: the fixture emits exactly the declared codes; each has a text in every dictionary", () => {
    const declared = noteCodes();
    expect(declared.length).toBeGreaterThanOrEqual(19);
    expect([...emitted()].sort()).toEqual([...declared].sort());
    for (const l of I18N_LOCALES) for (const c of declared) expect([l, c, typeof dicts[l]?.[`note.${c}`]]).toEqual([l, c, "string"]);
  });

  test("no note in src/ is emitted without a code; every literal code there is declared", () => {
    const declared = new Set(noteCodes());
    const files = (readdirSync(join(ROOT, "src"), { recursive: true }) as string[]).filter((f) => f.endsWith(".ts"));
    // (Stage 11.7b, D585: the object literals as the parser reads them, whatever the order of their keys)
    let codes = 0;
    for (const f of files) {
      const notes = nodesIn(`src/${f}`, ts.isObjectLiteralExpression).filter((o) => lit(propOf(o, "type")) === "note");
      // (a spread may bring the code: `{ type: "note", ...check }` - check's own code is a literal below)
      expect([f, notes.filter((o) => !keysOf(o).some((k) => k === "code" || k === "...")).map((o) => o.getText())]).toEqual([f, []]);
      for (const o of notes) {
        const code = lit(propOf(o, "code"));
        if (code === undefined) continue;
        codes++;
        expect([f, code, declared.has(code)]).toEqual([f, code, true]);
      }
    }
    expect(codes).toBeGreaterThan(5); // (the walk sees the notes)
  }, 30_000); // (every src/ file parsed: about 1 s alone)

  test("the table: one converter per kind, a note code declared once, lookups never reach the prototype", () => {
    const t = entryViewTable();
    t.register("k.one", { notes: ["a_note"], view: (_e, ctx) => { ctx.items.push({ type: "note", code: "a_note" }); } });
    expect(() => t.register("k.one", { view: () => {} })).toThrow(/registered twice/);
    expect(() => t.register("k.two", { notes: ["a_note"], view: () => {} })).toThrow(/a_note/);
    t.register("k.three", { notes: ["b_note"], view: () => {} });
    expect(t.get("toString")).toBeUndefined();
    expect(t.get("k.one")).toBeDefined();
    expect(t.kinds()).toEqual(["k.one", "k.three"]);
    expect(t.noteCodes()).toEqual(["a_note", "b_note"]);
  });
});
