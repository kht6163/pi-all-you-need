// The subagents board in the UI (Stage 3.8i, D152): lib.d/subagents-board.js — the server's answer read safely, the
// rows (sessions that need you first, then the most at work, then the most recent; squares by state, newest first),
// the counts with the older finished ones, Needs you, the filter and the search, the sub-tiles (6, 3 on a phone, the
// selected one, Show N more), the arrow moves, the bar's steps, Alt+B — and the sb.* texts in every language, CSS. The
// board is React since Stage 8.4b (web/features/running): tests/web-running.test.tsx; in Chrome tests/e2e.d/subagents-board.ts.
// Run: bun test tests/ui-subagents-board.test.ts
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./helpers/env.ts";
import { missingKeys, loadLib, withLocale } from "./helpers/source.ts";
import { decls } from "./helpers/sheet.ts";
import { callsOf, code } from "./helpers/code-ast.ts";
import { fileNode } from "./helpers/fn-ast.ts";
import ts from "typescript";

for (const f of ["ko", "en", "ja", "zh-CN"]) require(`../public/i18n/${f}.js`);
require("./helpers/i18n.ts");
const UI = loadLib();
/** (Stage 8.4b) the board is React: web/features/running (its behaviour: tests/web-running.test.tsx). */
const BOARD_FILES = ["store.ts", "Board.tsx"].map((f) => `web/features/running/${f}`);
const frag = ["store.ts", "Board.tsx"].map((f) => readFileSync(join(ROOT, "web/features/running", f), "utf8")).join("\n");

const ag = (id: string, state: string, extra: Record<string, unknown> = {}) => ({ name: `n${id}`, id, state, ...extra });
const answer = {
  now: 5000,
  sessions: [
    { id: "1", title: "Quiet", archived: false, agents: [ag("10", "done", { answeredAt: 4000 }), ag("11", "stopped", { answeredAt: 3000 })], older: { done: 30 } },
    { id: "2", title: "Busy", archived: true, agents: [ag("20", "working", { askedAt: 100, now: { tool: "bash", arg: "sleep 9" } }), ag("21", "working", { askedAt: 200, now: { text: "Writing the tests" } }), ag("22", "done", { answeredAt: 300 })], older: {} },
    { id: "3", title: "Broken", archived: false, agents: [ag("30", "failed", { answeredAt: 50, error: "model said no", dismissed: false, needs: true }), ag("31", "failed", { answeredAt: 60, error: "old", dismissed: true }), ag("32", "working", { askedAt: 10, asked: "Find the TODOs", now: { thinking: true } })], older: { failed: 2 } },
    { id: "x", agents: [ag("9", "done")] }, { id: "4", agents: [] }, null,
  ],
};

describe("lib.d/subagents-board.js", () => {
  test("boardView: only well-formed sessions and subagents; error, dismissed and now only where they mean something", () => {
    const v = UI.boardView({ now: 7, sessions: [{ id: "5", title: 3, agents: [ag("6", "working", { now: { tool: "read", arg: "a.ts", x: 1 }, error: "e", dismissed: true, needs: true }), ag("7", "weird"), { id: "8", state: "done" }, ag("x9", "done"), ag("10", "done", { now: { tool: "bash" }, askedAt: -1 }), ag("11", "failed", { error: "boom", dismissed: true }), ag("12", "failed", { error: "bad", needs: true })], older: { done: 2.5, stopped: 3 } }] });
    expect(v).toEqual({ now: 7, sessions: [{ id: "5", title: "", archived: false, older: { done: 0, stopped: 3, failed: 0 }, agents: [
      { name: "n6", id: "6", sid: "5", state: "working", asked: "", askedAt: 0, answeredAt: 0, error: "", dismissed: false, needs: false, now: { tool: "read", arg: "a.ts" }, queued: 0, stalled: 0 },
      { name: "n10", id: "10", sid: "5", state: "done", asked: "", askedAt: 0, answeredAt: 0, error: "", dismissed: false, needs: false, queued: 0, stalled: 0 },
      { name: "n11", id: "11", sid: "5", state: "failed", asked: "", askedAt: 0, answeredAt: 0, error: "boom", dismissed: true, needs: false, queued: 0, stalled: 0 },
      { name: "n12", id: "12", sid: "5", state: "failed", asked: "", askedAt: 0, answeredAt: 0, error: "bad", dismissed: false, needs: true, queued: 0, stalled: 0 },
    ] }] });
    expect([UI.boardView(null), UI.boardView({ sessions: "x" })]).toEqual([{ sessions: [], now: 0 }, { sessions: [], now: 0 }]);
    expect([{ thinking: true }, { compacting: true }, { text: "t" }, { tool: "" }, {}].map((n) => UI.boardView({ sessions: [{ id: "1", agents: [ag("2", "working", { now: n })] }] }).sessions[0].agents[0].now))
      .toEqual([{ thinking: true }, { compacting: true }, { text: "t" }, undefined, undefined]);
  });

  test("(4.9i) boardView keeps waiting messages, and a working one's last activity and stalled mark (5.6a: since when); the stalled time's choices", () => {
    const v = UI.boardView({ sessions: [{ id: "1", agents: [ag("2", "working", { queued: 2, lastAt: 50, stalled: 40 }), ag("3", "done", { queued: 1, lastAt: 50, stalled: 40 }), ag("4", "working", { queued: -1, lastAt: "x", stalled: true })] }] });
    expect(v.sessions[0].agents.map((a: any) => [a.queued, a.lastAt, a.stalled])).toEqual([[2, 50, 40], [1, undefined, 0], [0, undefined, 0]]);
    expect([UI.stallChoices(30), UI.stallChoices(45), UI.stallChoices(0), UI.stallChoices(undefined)]).toEqual([[10, 15, 30, 60, 120, 240], [10, 15, 30, 45, 60, 120, 240], [10, 15, 30, 60, 120, 240], [10, 15, 30, 60, 120, 240]]);
  });

  test("(5.0k, D267) boardView keeps a well-formed model (thinking off left out), the search finds it, its words", () => {
    const v = UI.boardView({ sessions: [{ id: "1", agents: [ag("2", "working", { model: { provider: "p", modelId: "big", thinking: "high", other: true } }), ag("3", "done", { model: { provider: "p", modelId: "small", thinking: "off" } }), ag("4", "done", { model: { provider: "", modelId: "x" } }), ag("5", "done", { model: "p/x" })] }] });
    const [a, b, c, d] = v.sessions[0].agents;
    expect([a.model, b.model, c.model, d.model]).toEqual([{ provider: "p", modelId: "big", thinking: "high", other: true }, { provider: "p", modelId: "small", thinking: "", other: false }, undefined, undefined]);
    expect([UI.boardMatches(a, "all", "p/big"), UI.boardMatches(b, "all", "big")]).toEqual([true, false]);
    expect([UI.boardModelText(a.model, true), UI.boardModelText(a.model, false), UI.boardModelText(b.model, false), UI.boardModelText(undefined, true)]).toEqual(["p/big · high", "big · high", "small", ""]);
  });

  // (Stage 5.2b, D273) queued: asked, not yet at work; a working one's run so far, its elapsed time from the run's start
  test("(5.2b) a queued subagent: its own state after working (squares, counts, bar, filter); a working one's progress (since: the run's start)", () => {
    const v = UI.boardView({ sessions: [{ id: "1", agents: [ag("2", "queued", { askedAt: 9, progress: { turns: 1 } }), ag("3", "working", { askedAt: 900, progress: { turns: 4, tools: 12, since: 500, now: { x: 1 } } }), ag("4", "working", { progress: { turns: -1, tools: "x", more: true } }), ag("5", "done", { progress: { turns: 1 } })] }] });
    const [q, w, odd, d] = v.sessions[0].agents;
    expect([q.state, q.progress, w.progress, odd.progress, d.progress]).toEqual(["queued", undefined, { turns: 4, tools: 12, more: false, since: 500 }, { turns: 0, tools: 0, more: true, since: 0 }, undefined]);
    const rows = UI.boardRows(v);
    expect([rows[0].agents.map((a: any) => a.id), rows[0].counts]).toEqual([["3", "4", "2", "5"], { failed: 0, working: 2, queued: 1, stopped: 0, done: 1 }]);
    expect(UI.boardBar(UI.boardCounts(rows)).map((s: any) => s.state)).toEqual(["working", "queued", "done"]);
    expect(rows[0].agents.filter((a: any) => UI.boardMatches(a, "queued", "")).map((a: any) => a.id)).toEqual(["2"]);
    // the elapsed time and its tick count from the run's start (a steer moves askedAt, not that)
    expect(frag).toContain("const since = (a: any): number => (a.progress && a.progress.since) || a.askedAt;");
    expect(frag).toContain("{working ? (since(a) ? <Elapsed at={since(a)} offset={s.offset} /> : \"—\")");
    for (const s of ["cell", "mark", "seg"]) expect([s, decls(`.sb-${s}[data-state="queued"]`)?.background]).toEqual([s, "var(--fg-muted)"]); // (Stage 11.7e: parsed)
  });

  test("boardRows: needs first, then the most at work, then the most recent; squares by state, the newest first; counts with the older ones", () => {
    const rows = UI.boardRows(UI.boardView(answer));
    expect(rows.map((r: any) => r.id)).toEqual(["3", "2", "1"]);
    expect(rows.map((r: any) => r.agents.map((a: any) => a.id))).toEqual([["31", "30", "32"], ["21", "20", "22"], ["11", "10"]]);
    expect(rows.map((r: any) => [r.needs, r.older, r.counts])).toEqual([
      [true, 2, { failed: 4, working: 1, queued: 0, stopped: 0, done: 0 }],
      [false, 0, { failed: 0, working: 2, queued: 0, stopped: 0, done: 1 }],
      [false, 30, { failed: 0, working: 0, queued: 0, stopped: 1, done: 31 }],
    ]);
    expect(UI.boardCounts(rows)).toEqual({ failed: 4, working: 3, queued: 0, stopped: 1, done: 32, total: 40 });
    // Needs you: what the server says needs someone (Stage 5.6a, D291: src/subagents.ts childNeedsYou, the Priority view's)
    expect(UI.boardNeedsList(rows).map((a: any) => a.id)).toEqual(["30"]);
    expect([UI.boardNeeds({ state: "failed", needs: true }), UI.boardNeeds({ state: "failed" }), UI.boardNeeds({ state: "failed", dismissed: true }), UI.boardNeeds({ state: "working" }), UI.boardNeeds(null)]).toEqual([true, false, false, false, false]);
    // the most recent breaks a tie
    const tie = UI.boardRows(UI.boardView({ sessions: [{ id: "1", agents: [ag("2", "done", { answeredAt: 5 })] }, { id: "3", agents: [ag("4", "done", { answeredAt: 9 })] }] }));
    expect(tie.map((r: any) => r.id)).toEqual(["3", "1"]);
  });

  test("the filter and the search: name, task, what it does now, error", () => {
    const all = UI.boardRows(UI.boardView(answer)).flatMap((r: any) => r.agents);
    const hits = (f: string, q: string) => all.filter((a: any) => UI.boardMatches(a, f, q)).map((a: any) => a.id);
    expect(hits("all", "")).toHaveLength(8);
    expect(hits("working", "")).toEqual(["32", "21", "20"]);
    expect([hits("all", "SLEEP"), hits("all", "writing the"), hits("all", "todos"), hits("all", "said no"), hits("all", "n11"), hits("failed", "todo"), hits("all", "  ")]).toEqual([["20"], ["21"], ["32"], ["30"], ["11"], [], all.map((a: any) => a.id)]);
    expect([UI.boardNowText({ now: { tool: "bash", arg: "ls" } }), UI.boardNowText({ now: { tool: "read" } }), UI.boardNowText({ now: { text: "w" } }), UI.boardNowText({ now: { thinking: true } }), UI.boardNowText({})]).toEqual(["bash ls", "read", "w", "", ""]);
  });

  test("the sub-tiles: the working ones that match, 6 (3 on a phone) and the selected one, all when unfolded or one more", () => {
    const row = { agents: Array.from({ length: 10 }, (_, i) => ag(String(i + 1), i === 9 ? "done" : "working", { asked: i === 2 ? "special" : "" })) };
    const ids = (r: any) => [r.tiles.map((a: any) => a.id), r.more, r.all, r.folds];
    expect(ids(UI.boardTiles(row, {}))).toEqual([["1", "2", "3", "4", "5", "6"], 3, false, true]);
    expect(ids(UI.boardTiles(row, { phone: true, selected: "8" }))).toEqual([["1", "2", "3", "8"], 5, false, true]);
    expect(ids(UI.boardTiles(row, { unfolded: true }))).toEqual([["1", "2", "3", "4", "5", "6", "7", "8", "9"], 0, true, true]);
    expect(ids(UI.boardTiles(row, { query: "special" }))).toEqual([["3"], 0, true, false]);
    expect(ids(UI.boardTiles(row, { filter: "done" }))).toEqual([[], 0, true, false]);
    // one more than the cap: all of them (a button for one would take its place)
    expect(ids(UI.boardTiles({ agents: row.agents.slice(0, 7) }, {}))).toEqual([["1", "2", "3", "4", "5", "6", "7"], 0, true, false]);
  });

  test("the arrows: along a row and wrapping, up and down to the same column (or the row's last), the first when none", () => {
    const grid = UI.boardGrid([{ agents: [{ id: "a" }, { id: "b" }, { id: "c" }] }, { agents: [] }, { agents: [{ id: "d" }] }, { agents: [{ id: "e" }, { id: "f" }] }]);
    expect(grid).toEqual([["a", "b", "c"], ["d"], ["e", "f"]]);
    const mv = (s: string | null, k: string) => UI.boardMove(grid, s, k);
    expect([mv("a", "ArrowRight"), mv("c", "ArrowRight"), mv("f", "ArrowRight"), mv("d", "ArrowLeft"), mv("a", "ArrowLeft")]).toEqual(["b", "d", "f", "c", "a"]);
    expect([mv("c", "ArrowDown"), mv("d", "ArrowDown"), mv("f", "ArrowUp"), mv("b", "ArrowUp"), mv("e", "ArrowDown")]).toEqual(["d", "e", "d", "b", "e"]);
    expect([mv(null, "ArrowDown"), mv("gone", "ArrowLeft"), mv("a", "Enter"), UI.boardMove([], "a", "ArrowDown")]).toEqual(["a", "a", null, null]);
  });

  test("the bar's steps (5 %, at least one), Alt+B", () => {
    expect(UI.boardBar({ failed: 1, working: 0, stopped: 0, done: 99, total: 100 })).toEqual([{ state: "failed", count: 1, w: 5 }, { state: "done", count: 99, w: 100 }]);
    expect(UI.boardBar({ failed: 0, working: 1, stopped: 1, done: 2, total: 4 }).map((s: any) => s.w)).toEqual([25, 25, 50]);
    expect(UI.boardBar({ total: 0 })).toEqual([]);
    const k = (e: any, env = {}) => UI.boardShortcut({ code: "KeyB", altKey: true, ...e }, env);
    expect([k({}), k({ shiftKey: true }), k({ ctrlKey: true }), k({ repeat: true }), k({ isComposing: true }), k({}, { altGraph: true }), k({}, { mac: true, typing: true }), k({}, { mac: true }), k({ code: "KeyN" }), k({ altKey: false })])
      .toEqual([true, false, false, false, false, false, false, true, false, false]);
    expect(UI.SHORTCUTS.find(([s]: any) => s === "keys.general")[1]).toContainEqual(["Alt B", "sb.keys"]);
  });
});

describe("the board's texts and CSS", () => {


  test("the sb.* texts in every language (the same keys), CSS: state colors by data-*, the bar's 20 steps, one column on a phone, 44 px on touch", () => {
    const keys = (loc: string) => Object.keys((globalThis as any).PiaynLocales[loc] ?? {}).filter((k) => k.startsWith("sb.") || k === "err.no_such_subagent" || k === "err.subagent_not_failed").sort();
    const en = keys("en");
    expect(en.length).toBeGreaterThan(40);
    for (const loc of ["ko", "ja", "zh-CN"]) expect([loc, keys(loc)]).toEqual([loc, en]);
    expect([en.includes("sb.title"), en.includes("sb.close")]).toEqual([false, false]); // (Stage 5.6b: the tab's name, the board's Close)
    for (const k of ["sb.menu", "sb.keys", "sb.needs", "sb.dismiss", "sb.state.done", "sb.listLink"]) expect([k, en.includes(k)]).toEqual([k, true]);
    // (Stage 11.7e, D585: the stylesheet parsed)
    for (const w of [5, 50, 100]) expect([w, decls(`.sb-seg[data-w="${w}"]`)]).toEqual([w, { "flex-grow": String(w) }]);
    for (const s of ["cell", "mark", "seg"]) expect([s, decls(`.sb-${s}[data-state="failed"]`)?.background]).toEqual([s, "var(--danger)"]);
    const body = decls(".sb-body", { wrap: "@media (max-width: 699px)" });
    expect([body?.display, body?.["flex-direction"]]).toEqual(["flex", "column"]);
    const cell = decls(".sb-cell", { wrap: "@media (pointer: coarse)" });
    expect([cell?.width, cell?.height]).toEqual(["44px", "44px"]);
  });

  test("(Stage 5.8m, D316) the board says a state and a row's counts in the cards' words (sa.status.*, sa.count.*): its own copies are gone (zh-CN done, ja stopped had other words)", () => {
    const L = (globalThis as any).PiaynLocales;
    for (const loc of ["ko", "en", "ja", "zh-CN"]) expect([loc, Object.keys(L[loc]).filter((k) => /^sb\.(count\.|state\.(?!done$))/.test(k))]).toEqual([loc, []]);
    expect(UI.BOARD_STATES.map(UI.boardStateKey)).toEqual(["sa.status.failed", "sa.status.working", "sa.status.queued", "sa.status.stopped", "sb.state.done"]);
    expect(missingKeys(UI.BOARD_STATES.map(UI.boardStateKey))).toEqual([]);
    withLocale("zh-CN", () => expect([UI.countsText({ done: 2, stopped: 1 }, UI.BOARD_STATES), UI.subagentGroupText([{ status: "done", count: 2 }])]).toEqual(["1 个已停止 · 2 个已完成", "2 个已完成"]));
    withLocale("ja", () => expect([(globalThis as any).PiaynI18n.t(UI.boardStateKey("stopped")), (globalThis as any).PiaynI18n.t(UI.subagentStatusKey("stopped"))]).toEqual(["停止済み", "停止済み"]));
    // the fragment asks for the words, it does not name the board's own keys
    // (Stage 11.7e, D585: by the AST - no literal or template part names sb.state. / sb.count; a row's line through
    // countsText: tests/web-running.test.tsx "a row's line: its counts as countsText says them")
    const texts: string[] = [];
    const v = (n: ts.Node): void => { if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)) texts.push(n.text); ts.forEachChild(n, v); };
    for (const f of BOARD_FILES) v(fileNode(f));
    expect([texts.filter((s) => /sb\.(state\.|count)/.test(s)), callsOf(code(BOARD_FILES), "boardStateKey").length]).toEqual([[], 2]);
  });
});
