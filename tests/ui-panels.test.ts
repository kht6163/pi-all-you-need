// A session's side panels come back with it (Stage 5.0w, D272; lib.d/panels.js, app.d/panels.js): the record's shape
// and its ring of PANELS_MAX sessions, a broken or foreign value dropped, the device keeping no empty value, the tab's
// record first; pruneDrafts taking the Files tile's open folders of sessions that are gone (piayn.files.open.<id>, a leak
// before); the hooks (sessionOpen 194, state 194, sessionForget 84) and the calls in files.js / design.js that record
// only a person's open and close. The browser flow: tests/e2e.d/files.ts, tests/e2e.d/design.ts.
// Run: bun test tests/ui-panels.test.ts
import { describe, expect, test } from "bun:test";
import { appSource, fnBody, hooks, loadLib } from "./helpers/source.ts";

const L = loadLib();
const app = appSource();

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

describe("app.d/panels.js and its calls", () => {
  test("the hooks: restored after files (65) and design (181), a waiting canvas on the state, forgotten with the session", () => {
    expect(hooks(app, "sessionOpen").find((h) => h.fn === "pnlRestore")?.order).toBe(194);
    expect(hooks(app, "sessionOpen").find((h) => h.fn.includes("ftState(id, ft.opener)"))?.order).toBe(65);
    expect(hooks(app, "state").find((h) => h.fn === "pnlState")?.order).toBe(194);
    expect(hooks(app, "sessionForget").find((h) => h.fn.includes("panelsDrop"))?.order).toBe(84);
    const r = fnBody(app, "pnlRestore");
    expect(r).toContain("if (v.f && !filesOpen && innerWidth >= 600) openFiles({ quiet: true });");
    expect(r).toContain("else if (!v.f && filesOpen) closeFiles(false);");
    expect(r).toContain("if (!v) return;"); // (no record: what shows stays)
    expect(fnBody(app, "pnlDesign")).toContain("if (innerWidth < 900 ||");
    expect(fnBody(app, "pnlDesignOk")).toContain("if (dsnOn === true) return true;");
  });
  test("only a person's open and close are recorded: Files (not quiet; close with refocus), Design (not quiet; Esc / Close / the pill, Back)", () => {
    const of = fnBody(app, "openFiles");
    expect(of).toContain("if (quiet) return;\n  focusFiles();\n  pnlNote(current, \"f\", 1);");
    expect(fnBody(app, "closeFiles")).toContain('if (refocus === true) pnlNote(ft.sid, "f", 0);');
    const show = fnBody(app, "dsnShow");
    expect(show).toContain('backStack.open("design", () => { pnlNote(sid, "d", 0); dsnClose(false); });');
    expect(show).toContain('if (!quiet) pnlNote(sid, "d", dsnMemOf(sid).sys ? "sys" : 1);');
    expect(show).toContain("if (!quiet && (mobile.matches || !again)) box.focus({ preventScroll: true });");
    expect(fnBody(app, "dsnClose")).toContain('if (refocus) pnlNote(sid, "d", 0);');
    // the session switch, a login and a deleted session close without a record
    expect(app).toContain('App.on("sessionOpen", (id) => { if (dsn && dsn.sid !== id) dsnClose(false); dsnSyncPill(); }, 181);');
    expect(app).toContain('App.overlay("files", { close: () => closeFiles(false),');
    expect(app.split("pnlNote(").length - 1).toBe(6); // (its declaration; files.js 2, design.js 3: no other caller)
  });
});
