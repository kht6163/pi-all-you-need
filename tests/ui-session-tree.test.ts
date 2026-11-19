// Stage 3.6a (D125): the sidebar tree. A team's members are drawn right under their lead's row (one level), a lead's
// fold button hides them, the fold is remembered in this browser, opening a member unfolds its lead once.
// - lib.d/session-tree.js: sessionTreeRows (the order of one list part), sessionTreeLines (Stage 3.6g: the connector
//   lines), readTreeCollapsed / writeTreeCollapsed
// - the hub seam in app.js (listRows / renderSessions / sessionRow / refreshTimes, run as served over stubs and the real
//   hook registry): without a handler the list is drawn as before; with one, the given order, data-depth, no day heading
//   for a nested row; a throwing or non-array handler: the list as it is; refreshTimes does not regroup for a nested row
// - app.d/session-tree.js: its registrations, the toggle's DOM and texts, the reveal once per open, CSS and CSP
// Browser: tests/e2e.d/teams.ts (its Stage 3.6a step). Run: bun test tests/ui-session-tree.test.ts
import { describe, expect, test } from "bun:test";
import { fakeDoc, ser } from "./helpers/fakedom.ts";
import { appSource, cssSource, fnBody, hookFns, loadLib, missingFrom, publicSource, withLocale } from "./helpers/source.ts";

for (const f of ["ko", "en", "ja", "zh-CN"]) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const I18N = (globalThis as any).PiaynI18n;
const UI = loadLib();
const app = appSource();
const frag = publicSource("app.d/session-tree.js");
const declared: string[] = JSON.parse(/const App = window\.PiaynLib\.hookRegistry\((\[[^\]]*\])\);/.exec(app)![1]!);
const makeApp = () => UI.hookRegistry(declared);

/** Runs app.js's functions `names` (as served) in a scope holding `env` (as parameters) and `lets`; returns `ret`. */
function load(names: string[], env: Record<string, unknown>, ret: string, lets = "") {
  const keys = Object.keys(env);
  return new Function(...keys, `"use strict";\n${lets}\n${names.map((f) => `${fnBody(app, f)}\n}\n`).join("")}return ${ret};`)(...keys.map((k) => env[k]));
}
const el = (tag: string, cls?: string, text?: string) => { const n: any = fakeDoc.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
const icon = (name: string, cls?: string) => el("svg", `i ${name}${cls ? ` ${cls}` : ""}`);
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
  test("app.js projectHead: the fold chevron first, then the label with a folder in the project's color (no square)", () => {
    const head = fnBody(app, "projectHead");
    expect(head).toContain('const folder = icon("folder", "proj-folder");');
    expect(head).toContain("folder.dataset.color = projectColor(p);");
    expect(head).toContain("h.append(fold, lab, plus);");
    expect(head).not.toContain("projSq(p)");
    expect(head).not.toContain("h.append(fold);");
    expect(cssSource()).toContain(".proj-folder{ flex:none; width:16px; height:16px; color:var(--proj, var(--fg-muted)); }");
  });
});

// ---- the hub seam (app.js as served)
const NOW = Date.UTC(2026, 9, 21, 12);
const TODAY = NOW - 3600e3, YESTERDAY = NOW - 30 * 3600e3;
const dayGroup = (ts: number) => (ts >= NOW - 12 * 3600e3 ? "Today" : "Yesterday");
/** renderSessions over stubs; returns { render, nav } for one view and query. */
function hub(App: any, view: string, list: any[], q = "") {
  const nav = el("nav");
  const env = {
    App, el, icon, t: (k: string) => k, current: "", seen: new Map(), since: 0, marked: new Set(), sideView: view,
    $: (id: string) => (id === "sessions" ? nav : id === "search" ? { value: q } : null),
    seeOpen: () => {}, closeMenu: () => {}, closeRowMenu: () => "", keepRowMenu: () => {}, syncHeader: () => {}, listFocusKey: () => null, keepListFocus: () => {},
    sessionList: list, archivedList: list, sessionMore: false, projLists: {}, projects: [{ id: "p1", name: "P" }], closedProjects: new Set(),
    sessionListFull: () => false, mergeSessionLists: UI.mergeSessionLists, groupByProject: UI.groupByProject,
    projectById: () => null, ensureProjectList: () => {}, projectEmptyState: UI.projectEmptyState,
    projectHead: (g: any) => el("div", "proj-head", g.project.id),
    filterSessions: (rows: any[], query: string) => (query ? rows.filter((s) => s.title.includes(query)) : rows), dayGroup,
    sessionTitle: (x: string) => x || "untitled", projectOfSession: () => null, projectLabel: () => "", knownSessions: () => list,
    fullTime: () => "", projSq: () => el("span", "sq"), rowStatus: () => "", rowMark: () => "", fillState: () => {}, relTime: () => "now",
    leaveSettings: () => {}, openSession: () => {}, setDrawer: () => {}, openMenu: () => {},
  };
  const render = load(["listRows", "renderSessions", "sessionRow"], env, "renderSessions", "let renaming = null;");
  render();
  return nav;
}
/** #sessions' children as [kind, id or heading, depth]. */
const lines = (nav: any) => nav.children.filter((n: any) => n.className !== "group" && n.className !== "proj-head").map((n: any) => `${n.dataset.id}:${n.dataset.tree ?? ""}`);
const drawn = (nav: any) => nav.children.map((n: any) => (n.className === "group" ? ["group", n.textContent] : n.className === "proj-head" ? ["head", n.textContent] : ["row", n.dataset.id, n.dataset.depth ?? ""]));
const tree = (collapsed = new Set<string>()) => (list: any[], ctx: any) => UI.sessionTreeRows(list, { collapsed, searching: ctx.searching });
const treeLines = (collapsed = new Set<string>()) => (list: any[], ctx: any) => UI.sessionTreeLines(UI.sessionTreeRows(list, { collapsed, searching: ctx.searching }), ctx.grouped);
// a lead from yesterday with two members from today, a plain row from today (the list's order: updatedAt desc)
const fam = () => {
  const lead = { id: "1", title: "lead", updatedAt: YESTERDAY, projectId: "p1" };
  const a = { id: "2", title: "a", updatedAt: TODAY + 20, projectId: "p1", link: { kind: "team", sessionId: "1", name: "a" } };
  const b = { id: "3", title: "b", updatedAt: TODAY + 10, projectId: "p1", link: { kind: "team", sessionId: "1", name: "b" } };
  const o = { id: "4", title: "other", updatedAt: TODAY, projectId: "p1" };
  return [a, b, o, lead];
};

describe("app.js sessionTree seam (Stage 3.6a)", () => {
  test("declared in the hook list after sessionRow; renderSessions' two loops go through listRows; sessionRow writes data-depth", () => {
    expect(declared.indexOf("sessionTree")).toBe(declared.indexOf("sessionRow") + 1);
    expect(fnBody(app, "listRows")).toContain('App.first("sessionTree", list, { searching: !!q, grouped: !!grouped })');
    const r = fnBody(app, "renderSessions");
    expect(r).toContain("listRows(g.sessions, q, true)"); // (Stage 3.6g) a project group: grouped
    expect(r).toContain("listRows(shown, q)");
    expect(fnBody(app, "sessionRow")).toContain("if (depth) row.dataset.depth = String(depth);");
    expect(fnBody(app, "sessionRow")).toContain("if (tree) row.dataset.tree = tree;");
  });
  test("no handler: the Recent view as before (a heading per day, no data-depth)", () => {
    expect(drawn(hub(makeApp(), "recent", fam()))).toEqual([["group", "Today"], ["row", "2", ""], ["row", "3", ""], ["row", "4", ""], ["group", "Yesterday"], ["row", "1", ""]]);
  });
  test("a handler: the family under its lead's heading, nested rows with data-depth 1 and no heading of their own", () => {
    const App = makeApp();
    App.on("sessionTree", tree(), 16);
    expect(drawn(hub(App, "recent", fam()))).toEqual([["group", "Today"], ["row", "4", ""], ["group", "Yesterday"], ["row", "1", ""], ["row", "2", "1"], ["row", "3", "1"]]);
    // folded: the members are not drawn
    const F = makeApp();
    F.on("sessionTree", tree(new Set(["1"])), 16);
    expect(drawn(hub(F, "recent", fam()))).toEqual([["group", "Today"], ["row", "4", ""], ["group", "Yesterday"], ["row", "1", ""]]);
    // a search: the tree over the filtered rows, folds ignored ("a" matches a and lead); a member whose lead does not
    // match ("b") is top level; the Archived list nests too
    expect(drawn(hub(F, "recent", fam(), "a"))).toEqual([["group", "Yesterday"], ["row", "1", ""], ["row", "2", "1"]]);
    expect(drawn(hub(F, "recent", fam(), "b"))).toEqual([["group", "Today"], ["row", "3", ""]]);
    expect(drawn(hub(App, "archived", fam()))).toEqual([["group", "group.archived"], ["row", "4", ""], ["row", "1", ""], ["row", "2", "1"], ["row", "3", "1"]]);
    expect(drawn(hub(F, "archived", fam()))).toEqual([["group", "group.archived"], ["row", "4", ""], ["row", "1", ""]]);
  });
  test("Projects view: the family nested inside its project group", () => {
    const App = makeApp();
    App.on("sessionTree", tree(), 16);
    expect(drawn(hub(App, "projects", fam()))).toEqual([["head", "p1"], ["row", "4", ""], ["row", "1", ""], ["row", "2", "1"], ["row", "3", "1"]]);
    expect(drawn(hub(makeApp(), "projects", fam()))).toEqual([["head", "p1"], ["row", "2", ""], ["row", "3", ""], ["row", "4", ""], ["row", "1", ""]]);
  });
  test("tree lines (Stage 3.6g): a project group's rows hang under it, a nested row under its lead; #sessions[data-grouped] only in a group", () => {
    const App = makeApp();
    App.on("sessionTree", treeLines(), 16);
    const p = hub(App, "projects", fam());
    expect(lines(p)).toEqual(["4:t", "1:l", "2:_t", "3:_l"]);
    expect(p.dataset.grouped).toBe("1");
    const r = hub(App, "recent", fam());
    expect(lines(r)).toEqual(["4:", "1:", "2:t", "3:l"]);
    expect(r.dataset.grouped).toBe(undefined);
    expect(hub(App, "projects", fam(), "a").dataset.grouped).toBe(undefined); // a search in the Projects view: one flat list
    // no handler: no lines
    expect(lines(hub(makeApp(), "projects", fam()))).toEqual(["2:", "3:", "4:", "1:"]);
  });
  test("a handler that throws or returns no array: the flat list as it is, no throw", () => {
    const flat = drawn(hub(makeApp(), "recent", fam()));
    for (const h of [() => { throw new Error("broken"); }, () => ({ rows: [] }), () => "x"]) {
      const App = makeApp();
      App.on("sessionTree", h, 16);
      expect(drawn(hub(App, "recent", fam()))).toEqual(flat);
    }
  });
  test("refreshTimes: a nested row from another day does not regroup, its time text still updates; an unnested one does", () => {
    const rows = fam();
    const run = (depth: string | undefined) => {
      const time = { textContent: "old" };
      const group = { classList: { contains: (c: string) => c === "group" }, textContent: "Yesterday" };
      const lead = { classList: { contains: () => false }, dataset: { id: "1" }, querySelector: () => ({ textContent: "now" }) };
      const kid = { classList: { contains: () => false }, dataset: { id: "2", ...(depth ? { depth } : {}) }, querySelector: () => time };
      const nav = { children: [group, lead, kid], contains: () => false };
      let renders = 0;
      const refresh = load(["refreshTimes"], {
        $: (id: string) => (id === "app" ? { hidden: false } : id === "sessions" ? nav : id === "session-menu" ? { hidden: true } : null),
        knownSessions: () => rows, relTime: () => "now", sideView: "recent", dayGroup, renderSessions: () => { renders++; },
        document: { activeElement: null }, page: "chat", settingsTab: "", provider: null, pvBusy: false, renderPvMeta: () => {},
      }, "refreshTimes");
      refresh();
      return [renders, time.textContent];
    };
    expect(run("1")).toEqual([0, "now"]);
    expect(run(undefined)).toEqual([1, "now"]);
  });
});

// ---- the fragment
/** app.d/session-tree.js's functions over stubs; the store and the redraws are recorded. */
function fragment(opts: { known?: any[]; store?: any } = {}) {
  const st = opts.store ?? memStore();
  let renders = 0;
  const focused: any[] = [], selectors: string[] = [], queued: (() => void)[] = [];
  const btn = { focus() { focused.push(this); } };
  const env = {
    sessionTreeRows: UI.sessionTreeRows, sessionTreeLines: UI.sessionTreeLines, readTreeCollapsed: UI.readTreeCollapsed, writeTreeCollapsed: UI.writeTreeCollapsed,
    store: () => st, el, icon, t: I18N.t, sessionTitle: UI.sessionTitle, renderSessions: () => { renders++; },
    $: (id: string) => ({ querySelector: (sel: string) => { selectors.push(`#${id} ${sel}`); return btn; } }), CSS: { escape: (x: string) => x },
    knownSessions: () => opts.known ?? [], queueMicrotask: (fn: () => void) => { queued.push(fn); },
  };
  const f = load(["stTree", "stRowToggle", "stToggle", "stReveal"], env,
    "{ stTree, stRowToggle, stToggle, stReveal, stEntries, get collapsed() { return stCollapsed; }, get pending() { return stPending; }, set pending(v) { stPending = v; }, set current(v) { current = v; } }",
    "let current = null;\nlet stCollapsed = readTreeCollapsed(store());\nconst stEntries = new Map();\nlet stPending = null;");
  const flush = () => { for (const fn of queued.splice(0)) fn(); };
  return { f, st, renders: () => renders, focused, selectors, flush };
}

describe("app.d/session-tree.js", () => {
  test("registrations: sessionTree stTree, sessionRow stRowToggle after the teams' mark, sessionOpen stReveal; the lib exports; one line each", () => {
    expect(hookFns(app, "sessionTree")).toContain("stTree");
    expect(missingFrom(hookFns(app, "sessionRow"), ["tmRowMark", "stRowToggle"])).toEqual([]);
    expect(hookFns(app, "sessionOpen")).toContain("stReveal");
    for (const l of ['App.on("sessionTree", stTree, 16);', 'App.on("sessionRow", stRowToggle, 16);', 'App.on("sessionOpen", stReveal, 66);']) expect(frag.split("\n")).toContain(l);
    expect(frag.split("\n").filter((l) => l.includes("App.on(")).length).toBe(3);
    expect(frag).toContain("const { sessionTreeRows, sessionTreeLines, readTreeCollapsed, writeTreeCollapsed } = window.PiaynLib;");
    expect(frag).toContain("let stCollapsed = readTreeCollapsed(store());");
  });
  test("stRowToggle: a lead's button first in the row (type, aria-expanded, label and title from i18n, the chevron); folded: the count; others: nothing", () => {
    const { f } = fragment();
    withLocale("en", () => {
      f.stTree([L, M1, M2, O], { searching: false });
      const row = el("div", "s-row"), line = el("span", "s-line");
      f.stRowToggle(L, line, row);
      expect(row.children.length).toBe(1);
      const b = row.children[0];
      expect([b.nodeName, b.className, b.type, b.getAttribute("aria-expanded")]).toEqual(["BUTTON", "st-toggle", "button", "true"]);
      expect(b.getAttribute("aria-label")).toBe("Collapse the members of “Lead”");
      expect(b.title).toBe(b.getAttribute("aria-label"));
      expect(ser(b)).toContain('class="i chevron-down"');
      expect(line.children.length).toBe(0);
      // a plain row and a member: nothing
      for (const s of [O, M1]) { const r = el("div"), ln = el("span"); f.stRowToggle(s, ln, r); expect([r.children.length, ln.children.length]).toEqual([0, 0]); }
      // folded
      f.collapsed.add("10");
      f.stTree([L, M1, M2, O], { searching: false });
      const row2 = el("div", "s-row"), line2 = el("span", "s-line");
      f.stRowToggle(L, line2, row2);
      expect(row2.children[0].getAttribute("aria-expanded")).toBe("false");
      expect(row2.children[0].getAttribute("aria-label")).toBe("Expand 2 members of “Lead”");
      expect(ser(line2)).toBe('<span class="s-line"><span aria-hidden="true" class="st-count">2</span></span>');
      expect([b.disabled, row2.children[0].disabled]).toEqual([undefined, undefined]);
      // searching: the folded lead's button shows expanded and is disabled (a click would change only the stored fold)
      f.stTree([L, M1, M2, O], { searching: true });
      const row3 = el("div", "s-row"), line3 = el("span", "s-line");
      f.stRowToggle(L, line3, row3);
      expect([row3.children[0].getAttribute("aria-expanded"), row3.children[0].disabled, line3.children.length]).toEqual(["true", true, 0]);
      expect(row3.children[0].getAttribute("aria-label")).toBe("Collapse the members of “Lead”");
      f.stTree([L, M1, M2, O], { searching: false }); // (folded again, not searching)
    });
    withLocale("ko", () => {
      const r = el("div"), ln = el("span");
      f.stRowToggle(L, ln, r);
      expect(r.children[0].getAttribute("aria-label")).toBe("“Lead” 팀원 2명 펼치기");
    });
    // a lead whose members left the list: no button
    f.stTree([L, O], { searching: false });
    const r = el("div"), ln = el("span");
    f.stRowToggle(L, ln, r);
    expect(r.children.length).toBe(0);
  });
  test("stToggle: flips the fold, stores it, redraws, focuses the new button (the lead's row's toggle in #sessions)", () => {
    const { f, st, renders, focused, selectors } = fragment();
    f.stToggle("10");
    expect([[...f.collapsed], st.m.get(KEY), renders(), focused.length]).toEqual([["10"], '["10"]', 1, 1]);
    expect(selectors).toEqual(['#sessions .s-row[data-id="10"] .st-toggle']);
    f.stToggle("10");
    expect([[...f.collapsed], st.m.has(KEY), renders(), focused.length]).toEqual([[], false, 2, 2]);
  });
  test("opening a member unfolds its lead once: at the first render that lists it (stored once); later folds stay", () => {
    const { f, st, renders, flush } = fragment({ known: [L, M1, M2], store: memStore({ [KEY]: '["10"]' }) });
    expect([...f.collapsed]).toEqual(["10"]);
    // a session not in the lists: pending, no redraw
    f.current = "99";
    f.stReveal("99");
    flush();
    expect([f.pending, renders()]).toEqual(["99", 0]);
    // the member of a folded lead: a redraw, whose stTree unfolds the lead — after the sessionOpen chain (a microtask),
    // not inside it (there renderSessions' syncHeader would draw the previous session's lastState for the new one)
    f.current = "11";
    f.stReveal("11");
    expect([f.pending, renders()]).toEqual(["11", 0]);
    flush();
    expect([f.pending, renders()]).toEqual(["11", 1]);
    // another session opened before the microtask: no redraw for this one
    f.stReveal("11");
    f.current = "20";
    flush();
    expect(renders()).toBe(1);
    const w = st.writes;
    f.stTree([O], { searching: false }); // a list part without it: still pending
    expect([f.pending, [...f.collapsed], st.writes]).toEqual(["11", ["10"], w]);
    const rows = f.stTree([L, M1, M2], { searching: false });
    expect([f.pending, [...f.collapsed], st.writes, st.m.has(KEY)]).toEqual([null, [], w + 1, false]);
    expect(rows.map((e: any) => e.s.id)).toEqual(["10", "11", "12"]);
    // folded again afterwards: stays folded (once per open)
    f.stToggle("10");
    expect(f.stTree([L, M1, M2], { searching: false }).map((e: any) => e.s.id)).toEqual(["10"]);
    expect([...f.collapsed]).toEqual(["10"]);
    // a member of a lead that is not folded: pending, no redraw
    const { f: g, renders: gr, flush: gf } = fragment({ known: [L, M1] });
    g.current = "11";
    g.stReveal("11");
    gf();
    expect([g.pending, gr()]).toEqual(["11", 0]);
  });
  test("CSS: the indent and the folded chevron; the fragment sets no inline style (CSP)", () => {
    const css = cssSource();
    expect(css).toContain('.s-row[data-depth="1"]:not([data-tree]){ padding-left:24px; }');
    expect(css).toContain(".st-toggle[aria-expanded=false] .i{ transform:rotate(-90deg); }");
    expect(css).toMatch(/@media \(hover: none\), \(pointer: coarse\)\{ \.st-toggle\{ width:36px; height:36px; \} \.s-row\[data-depth="1"\]:not\(\[data-tree\]\)\{ padding-left:36px; \} \}/);
    // (Stage 3.6g) the lines: the row's ::before backgrounds per data-tree form; the group hides the rows' project squares
    for (const r of ['.s-row[data-tree]::before{', '#sessions[data-grouped] .s-row[data-tree]::before{ --w:var(--tc1); }',
      '.s-row[data-tree^="|"]::before{ --anc:', '.s-row[data-tree$="l"]::before{ --vh:50%; }', '#sessions[data-grouped] .s-line > .proj-sq{ display:none; }',
      '@media (hover: none), (pointer: coarse){ #sessions{ --tc1:36px; --tc2:36px; } }']) expect(css).toContain(r);
    expect(frag).not.toMatch(/\.style\b|setProperty|cssText/);
    expect(publicSource("lib.d/session-tree.js")).not.toMatch(/\.style\b/);
  });
});
