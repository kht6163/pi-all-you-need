// A session's side panels come back with it (Stage 5.0w, D272; lib.d/panels.js, web/features/panels since Stage 8.6b): the record's shape
// and its ring of PANELS_MAX sessions, a broken or foreign value dropped, the device keeping no empty value, the tab's
// record first; pruneDrafts taking the Files tile's open folders of sessions that are gone (piayn.files.open.<id>, a leak
// before); the hooks (sessionOpen 194, state 194, sessionForget 84) and the lend of pnlNote that records only a person's
// open and close (the Files tile's, React since Stage 8.3f: tests/web-files.test.tsx; the design canvas's, 8.3l:
// tests/web-design.test.tsx). The browser flow: tests/e2e.d/files.ts, tests/e2e.d/design.ts.
// Run: bun test tests/ui-panels.test.ts
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./helpers/env.ts";
import { code, pageFiles } from "./helpers/code-ast.ts";
import { loadLib } from "./helpers/source.ts";
import { pageLent } from "../web/core/page/lent.ts";
import { resetPorts, standInPorts } from "./helpers/ports.ts";

const L = loadLib();

describe("lib.d/panels.js", () => {
  test("the value: f 1, d 1 or sys; anything else dropped", () => {
    expect([L.panelsValue({ f: 1, d: "sys", x: 2 }), L.panelsValue({ f: true, d: 2 }), L.panelsValue({}), L.panelsValue(null), L.panelsValue([1])]).toEqual([{ f: 1, d: "sys" }, {}, {}, null, null]);
  });
  test("the list: bad entries and broken JSON dropped, a session once (its last), PANELS_MAX at most, the newest last", () => {
    expect(L.PANELS_MAX).toBe(200);
    for (const raw of [null, "", "{", "{}", '"x"', "[1,2]"]) expect([raw, L.panelsList(raw)]).toEqual([raw, []]);
    expect(L.panelsList(JSON.stringify([["1", { f: 1 }], ["01", { f: 1 }], [2, { f: 1 }], ["3", null], ["4"], ["1", { d: 1 }], ["5", { d: "sys" }]]))).toEqual([["1", { d: 1 }], ["5", { d: "sys" }]]);
    let raw: string | null = null;
    for (let i = 1; i <= 205; i++) raw = L.panelsPut(raw, String(i), { f: 1 }, false);
    const list = L.panelsList(raw);
    expect([list.length, list[0][0], list.at(-1)[0]]).toEqual([200, "6", "205"]);
    // a session set again moves to the newest
    raw = L.panelsPut(raw, "6", { d: 1 }, false);
    expect(L.panelsList(raw).at(-1)).toEqual(["6", { d: 1 }]);
    expect(L.panelsList(L.panelsDrop(raw, "6")).some((e: any) => e[0] === "6")).toBe(false);
  });
  test("the tab keeps \"closed\" ({}), the device does not (its entry goes); the tab's record first, else the device's", () => {
    let tab = L.panelsPut(null, "7", {}, false), dev = L.panelsPut(L.panelsPut(null, "7", { f: 1 }, true), "7", {}, true);
    expect([L.panelsList(tab), L.panelsList(dev)]).toEqual([[["7", {}]], []]);
    dev = L.panelsPut(dev, "7", { f: 1, d: 1 }, true);
    expect(L.panelsGet(tab, dev, "7")).toEqual({});
    expect(L.panelsGet(null, dev, 7)).toEqual({ f: 1, d: 1 });
    expect(L.panelsGet("{broken", null, "7")).toBeUndefined();
    expect(L.panelsList(L.panelsPut(null, "x", { f: 1 }, false))).toEqual([]); // (not a session id)
  });
  test("pruneDrafts takes the Files tile's open folders of sessions that are gone (5.0w: they piled up before)", () => {
    const m = new Map<string, string>([["piayn.files.open.1", '["a"]'], ["piayn.files.open.2", '["b"]'], ["piayn.files.all", "1"]]);
    const st = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); }, get length() { return m.size; }, key: (i: number) => [...m.keys()][i] ?? null };
    expect(L.pruneDrafts(st, ["1"])).toBe(1);
    expect([...m.keys()]).toEqual(["piayn.files.open.1", "piayn.files.all"]);
  });
});

describe("web/features/panels (Stage 8.6b, D425; was app.d/panels.js) and its calls", () => {
  const src = readFileSync(join(ROOT, "web/features/panels/index.ts"), "utf8");
  const body = (name: string) => { const i = src.indexOf(`function ${name}(`); return src.slice(i, src.indexOf("\n}\n", i)); };
  test("the hooks: restored after files (65, web/features/files) and design (181), a waiting canvas on the state, forgotten with the session", () => {
    expect(src).toContain("  onOpen(194, pnlRestore);");
    expect(src).toContain("  onState(194, waitState);");
    expect(src).toMatch(/ {2}onForget\(84, \(id\) => \{ write\("tab", panelsDrop/);
    const r = body("pnlRestore");
    expect(r).toContain('if (v.f && !filesOpen && innerWidth >= 600) openFiles({ quiet: true });');
    expect(r).toContain('else if (!v.f && filesOpen) closeFiles(false);');
    expect(r).toContain("if (!v) return;"); // (no record: what shows stays)
    expect(body("openDesign")).toContain("if (innerWidth < 900 ||");
    expect(body("designOk")).toContain("if (on === true) return true;"); // (the switch through the design feature's dsnSwitch)
  });
  test("only a person's open and close are recorded: the Files tile and the design canvas borrow pnlNote (tests/web-files.test.tsx, tests/web-design.test.tsx)", () => {
    expect(src).toContain("  fill({ pnlNote });");
    // (Stage 8.9d) the page lends it as the feature's port, at call time (web/core/page/lent.ts; tests/helpers/ports.ts, Stage 8.9i)
    const seen: unknown[][] = [];
    standInPorts({ pnlNote: (...a: unknown[]) => seen.push(a) });
    try { (pageLent({ App: {} }) as any).pnlNote("s1", "f", 1); } finally { resetPorts(); }
    expect(seen).toEqual([["s1", "f", 1]]);
    // the lend only: no other caller in the page (AST: comments do not count)
    expect(code(pageFiles().filter((f) => f !== "web/core/page/lent.ts")).names.has("pnlNote")).toBe(false);
  });
});
