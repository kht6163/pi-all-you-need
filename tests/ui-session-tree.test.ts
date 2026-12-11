// Stage 3.6a (D125): the sidebar tree. A team's members are drawn right under their lead's row (one level), a lead's
// fold button hides them, the fold is remembered in this browser, opening a member unfolds its lead once.
// - lib.d/session-tree.js: sessionTreeRows (the order of one list part), sessionTreeLines (Stage 3.6g: the connector
//   lines), readTreeCollapsed / writeTreeCollapsed
// - the list's drawing (the tree's order, data-depth, a lead's button and count, the reveal once per open): React since
//   Stage 8.5d, web/features/sidebar/tree.ts and List.tsx, tests/web-sidebar.test.tsx
// Browser: tests/e2e.d/teams.ts (its Stage 3.6a step). Run: bun test tests/ui-session-tree.test.ts
import { describe, expect, test } from "bun:test";
import { loadLib } from "./helpers/source.ts";
import { decls, hasRule } from "./helpers/sheet.ts";

const UI = loadLib();
/** A storage stub (getItem / setItem / removeItem) that counts its writes. */
function memStore(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return { m, writes: 0, getItem: (k: string) => m.get(k) ?? null, setItem(k: string, v: string) { this.writes++; m.set(k, String(v)); }, removeItem(k: string) { this.writes++; m.delete(k); } };
}
const KEY = "piayn.tree.collapsed";

// L leads M1 and M2; O is a plain row
const L = { id: "10", title: "Lead", updatedAt: 100 };
const M1 = { id: "11", title: "m1", updatedAt: 300, link: { kind: "team", sessionId: "10", name: "m1" } };
const M2 = { id: "12", title: "m2", updatedAt: 200, link: { kind: "team", sessionId: "10", name: "m2" } };
const O = { id: "20", title: "Other", updatedAt: 250 };
const shape = (rows: any[]) => rows.map((e) => [e.s.id, e.depth, e.kids, e.open]);

describe("lib.d/session-tree.js sessionTreeRows", () => {
  test("members right after their lead (depth 1, in the list's order), every other row in place; the rows are not changed", () => {
    const input = [M1, O, M2, L];
    const before = JSON.stringify(input);
    const out = UI.sessionTreeRows(input);
    expect(shape(out)).toEqual([["20", 0, 0, true], ["10", 0, 2, true], ["11", 1, 0, true], ["12", 1, 0, true]]);
    expect(out[1].s).toBe(L);
    expect(out[2].s).toBe(M1);
    expect(JSON.stringify(input)).toBe(before);
  });
  test("orphans, a link to itself, a lead with a link of its own and an ended link stay top level", () => {
    // the lead not in this list part (filtered, the other list, past the cap)
    expect(shape(UI.sessionTreeRows([M1, O]))).toEqual([["11", 0, 0, true], ["20", 0, 0, true]]);
    // a link to itself
    const self = { id: "30", title: "self", link: { kind: "team", sessionId: "30", name: "x" } };
    expect(shape(UI.sessionTreeRows([self]))).toEqual([["30", 0, 0, true]]);
    // a row whose lead has a link of its own: depth never exceeds 1
    const deep = { id: "31", title: "deep", link: { kind: "team", sessionId: "11", name: "d" } };
    expect(shape(UI.sessionTreeRows([L, M1, deep]))).toEqual([["10", 0, 1, true], ["11", 1, 0, true], ["31", 0, 0, true]]);
    // an ended link (3.5v: no link field): an ordinary row, its former lead has no members (no button)
    const ended = { id: "11", title: "m1", updatedAt: 300 };
    expect(shape(UI.sessionTreeRows([ended, L]))).toEqual([["11", 0, 0, true], ["10", 0, 0, true]]);
  });
  test("a folded lead hides its members (open false, kids counted); while searching nothing is folded", () => {
    const collapsed = new Set(["10"]);
    expect(shape(UI.sessionTreeRows([M1, O, M2, L], { collapsed }))).toEqual([["20", 0, 0, true], ["10", 0, 2, false]]);
    expect(shape(UI.sessionTreeRows([M1, O, M2, L], { collapsed, searching: true }))).toEqual([["20", 0, 0, true], ["10", 0, 2, true], ["11", 1, 0, true], ["12", 1, 0, true]]);
    // a folded id with no members: open (nothing to fold)
    expect(shape(UI.sessionTreeRows([O], { collapsed: new Set(["20"]) }))).toEqual([["20", 0, 0, true]]);
  });
  test("bad input: not an array gives [], rows without a string id are left out", () => {
    for (const bad of [null, undefined, "x", 3, {}]) expect(UI.sessionTreeRows(bad)).toEqual([]);
    expect(shape(UI.sessionTreeRows([null, { id: 4 }, { title: "no id" }, O, 7] as any))).toEqual([["20", 0, 0, true]]);
    expect(shape(UI.sessionTreeRows([O], { collapsed: ["20"] } as any))).toEqual([["20", 0, 0, true]]);
  });
});

describe("(Stage 11.3d, D570) the list without its team members", () => {
  const team = (rows: any[]) => rows.map((e) => [e.s.id, e.depth, e.kids, e.open, (e.team || []).map((m: any) => m.id), !!e.hidden]);
  test("members false: a listed lead's members are left out, its entry has them as `team` and is `hidden` (its fold has no say); searching: nested as before", () => {
    expect(team(UI.sessionTreeRows([M1, O, M2, L], { members: false }))).toEqual([["20", 0, 0, true, [], false], ["10", 0, 2, false, ["11", "12"], true]]);
    expect(team(UI.sessionTreeRows([M1, O, M2, L], { members: false, collapsed: new Set(["10"]) }))).toEqual([["20", 0, 0, true, [], false], ["10", 0, 2, false, ["11", "12"], true]]);
    expect(team(UI.sessionTreeRows([M1, O, M2, L], { members: false, searching: true }))).toEqual([["20", 0, 0, true, [], false], ["10", 0, 2, true, ["11", "12"], false], ["11", 1, 0, true, [], false], ["12", 1, 0, true, [], false]]);
    // shown (the default for old callers): the tree as before, the lead's entry with its team
    expect(team(UI.sessionTreeRows([M1, O, M2, L], { members: true }))).toEqual([["20", 0, 0, true, [], false], ["10", 0, 2, true, ["11", "12"], false], ["11", 1, 0, true, [], false], ["12", 1, 0, true, [], false]]);
    // a member whose lead is not in this list part stays a row of its own (its failure is not hidden)
    expect(team(UI.sessionTreeRows([M1, O], { members: false }))).toEqual([["11", 0, 0, true, [], false], ["20", 0, 0, true, [], false]]);
  });
  test("a link marked ended (its lead deleted) nests nowhere, also when its lead is listed", () => {
    const gone = { ...M1, link: { ...M1.link, ended: true } };
    expect(team(UI.sessionTreeRows([gone, M2, L], { members: false }))).toEqual([["11", 0, 0, true, [], false], ["10", 0, 1, false, ["12"], true]]);
  });
  test("memberState: the board's states; teamSummary: the counts, an unread one, what the lead's line says (failed, else stalled, else a limit)", () => {
    const seen = {}, since = 0, marked = new Set();
    const F = { id: "1", failed: "boom", link: { name: "f" } }, A = { id: "2", failedAgents: ["x"], link: { name: "a" } }, W = { id: "3", busy: true, link: { name: "w" } };
    const S = { id: "4", busy: true, stalled: 5, link: { name: "s" } }, Lm = { id: "5", busy: true, limited: true, link: { name: "l" } }, K = { id: "6", linkedBusy: true, link: { name: "k" } };
    const D = { id: "7", link: { name: "d" } }, U = { id: "8", endedAt: 9, link: { name: "u" } };
    expect([F, A, W, S, Lm, K, D, U].map((m) => UI.memberState(m, seen, since, marked))).toEqual(["failed", "failed", "working", "working", "working", "working", "done", "done"]);
    expect(UI.teamSummary([F, A, W, S, Lm, K, D, U], seen, since, marked)).toEqual({ failed: 2, working: 4, done: 2, unread: true, need: ["failed", ["f", "a"]] });
    expect(UI.teamSummary([W, S, Lm, D], seen, since, marked)).toEqual({ failed: 0, working: 3, done: 1, unread: false, need: ["stalled", ["s"]] });
    expect(UI.teamSummary([W, Lm], seen, since, marked).need).toEqual(["limited", ["l"]]);
    expect(UI.teamSummary([W, D], seen, since, marked).need).toBe(null);
    expect(UI.teamSummary(null, seen, since, marked)).toEqual({ failed: 0, working: 0, done: 0, unread: false, need: null });
  });
});

describe("lib.d/session-tree.js storage", () => {
  test("round trip; bad JSON, non-strings and non-ids dropped; the newest 500 kept; an empty set removes the key", () => {
    const st = memStore();
    UI.writeTreeCollapsed(st, new Set(["10", "11"]));
    expect(st.m.get(KEY)).toBe('["10","11"]');
    expect([...UI.readTreeCollapsed(st)]).toEqual(["10", "11"]);
    expect([...UI.readTreeCollapsed(memStore({ [KEY]: "{not json" }))]).toEqual([]);
    expect([...UI.readTreeCollapsed(memStore({ [KEY]: '{"a":1}' }))]).toEqual([]);
    expect([...UI.readTreeCollapsed(memStore({ [KEY]: '["1", 2, null, "../x", "1234567890123456", "3"]' }))]).toEqual(["1", "3"]);
    const many = Array.from({ length: 520 }, (_, i) => String(i + 1));
    UI.writeTreeCollapsed(st, new Set(many));
    const kept = JSON.parse(st.m.get(KEY)!);
    expect([kept.length, kept[0], kept.at(-1)]).toEqual([500, "21", "520"]);
    expect(UI.readTreeCollapsed(memStore({ [KEY]: JSON.stringify(many) })).size).toBe(500);
    UI.writeTreeCollapsed(st, new Set());
    expect(st.m.has(KEY)).toBe(false);
  });
  test("a storage that throws, or none: nothing folded, no throw", () => {
    const bad = { getItem() { throw new Error("denied"); }, setItem() { throw new Error("denied"); }, removeItem() { throw new Error("denied"); } };
    expect(UI.readTreeCollapsed(bad).size).toBe(0);
    expect(UI.readTreeCollapsed(null).size).toBe(0);
    expect(() => UI.writeTreeCollapsed(bad, new Set(["1"]))).not.toThrow();
    expect(() => UI.writeTreeCollapsed(null, new Set(["1"]))).not.toThrow();
  });
});

describe("lib.d/session-tree.js sessionTreeLines (Stage 3.6g, D128)", () => {
  const R = (...d: number[]) => d.map((depth, i) => ({ s: { id: String(i) }, depth }));
  const t = (rows: any[], g: boolean) => UI.sessionTreeLines(rows, g).map((e: any) => e.tree);
  test("grouped: every row hangs under the project; a nested row keeps its lead's line while the lead has siblings below", () => {
    expect(t(R(0, 0, 0), true)).toEqual(["t", "t", "l"]);
    expect(t(R(0, 1, 1, 0), true)).toEqual(["t", "|t", "|l", "l"]);
    expect(t(R(0, 0, 1, 1), true)).toEqual(["t", "l", "_t", "_l"]); // the last lead: its line ended
    expect(t(R(0), true)).toEqual(["l"]);
  });
  test("not grouped: only nested rows hang, under their lead", () => {
    expect(t(R(0, 1, 1, 0, 1), false)).toEqual(["", "t", "l", "", "l"]);
    expect(t(R(0, 0), false)).toEqual(["", ""]);
  });
  test("the entries are copies with the other fields kept; not an array: []", () => {
    const rows = [{ s: { id: "1" }, depth: 0, kids: 2, open: true }];
    const out = UI.sessionTreeLines(rows, true);
    expect(out).toEqual([{ s: { id: "1" }, depth: 0, kids: 2, open: true, tree: "l" }]);
    expect((rows[0] as any).tree).toBe(undefined);
    for (const bad of [null, undefined, "x", {}]) expect(UI.sessionTreeLines(bad, true)).toEqual([]);
  });
  test("CSS: the header's folder, the indent and the folded chevron, the tree lines (Stage 3.6g)", () => {
    // (Stage 11.7e, D585) the stylesheet parsed (tests/helpers/sheet.ts): what each selector gets, under which condition
    const TOUCH = "@media (hover: none), (pointer: coarse)";
    expect(decls(".proj-folder")).toEqual({ flex: "none", width: "16px", height: "16px", color: "var(--proj, var(--fg-muted))" });
    expect(decls('.s-row[data-depth="1"]:not([data-tree])')?.["padding-left"]).toBe("24px");
    expect(decls(".st-toggle[aria-expanded=false] .i")?.transform).toBe("rotate(-90deg)");
    const toggle = decls(".st-toggle", { wrap: TOUCH });
    expect([toggle?.width, toggle?.height, decls('.s-row[data-depth="1"]:not([data-tree])', { wrap: TOUCH })?.["padding-left"]]).toEqual(["36px", "36px", "36px"]);
    // (Stage 3.6g) the lines: the row's ::before backgrounds per data-tree form; the group hides the rows' project squares
    expect(hasRule(".s-row[data-tree]::before")).toBe(true);
    expect(decls("#sessions[data-grouped] .s-row[data-tree]::before")?.["--w"]).toBe("var(--tc1)");
    expect(decls('.s-row[data-tree^="|"]::before')?.["--anc"]).toBeTruthy();
    expect(decls('.s-row[data-tree$="l"]::before')?.["--vh"]).toBe("50%");
    const touch = decls("#sessions", { wrap: TOUCH });
    expect([touch?.["--tc1"], touch?.["--tc2"]]).toEqual(["44px", "36px"]);
  });
  // (the list's own parts - a project header, the rows' order, data-depth / data-tree, #sessions[data-grouped], a lead's
  // fold button and count, the reveal once per open - are drawn by web/features/sidebar since Stage 8.5d:
  // tests/web-sidebar.test.tsx)
});
