// The subagents board in the UI (Stage 3.8i, D152): lib.d/subagents-board.js — the server's answer read safely, the
// rows (sessions that need you first, then the most at work, then the most recent; squares by state, newest first),
// the counts with the older finished ones, Needs you, the filter and the search, the sub-tiles (6, 3 on a phone, the
// selected one, Show N more), the arrow moves, the bar's steps, Alt+B — and app.d/subagents-board.js's registrations
// (orders ending in 5, the overlay's occasions, the SSE handlers, the launcher and session-menu entries, the shortcut),
// the sb.* texts in every language, CSS and CSP. Browser-less (tests/e2e.d/subagents-board.ts opens it in Chrome).
// Run: bun test tests/ui-subagents-board.test.ts
import { describe, expect, test } from "bun:test";
import { appSource, cssSource, fnBody, missingKeys, hooks, loadLib, menuEntry, overlayRegs, publicSource, sseRegs, withLocale } from "./helpers/source.ts";

for (const f of ["ko", "en", "ja", "zh-CN"]) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const UI = loadLib();
const app = appSource();
const frag = publicSource("app.d/subagents-board.js");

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
    expect(fnBody(frag, "sbSince")).toContain("return (a.progress && a.progress.since) || a.askedAt;");
    expect(fnBody(frag, "sbWhen")).toContain('if (a.state === "working") return sbSince(a) ? sbElapsed(sbServerNow() - sbSince(a)) : "";');
    expect(frag).toContain('if (a.state === "working" && sbSince(a)) when.dataset.at = String(sbSince(a));');
    expect(cssSource()).toContain('.sb-cell[data-state="queued"], .sb-mark[data-state="queued"], .sb-seg[data-state="queued"]{ background:var(--fg-muted); }');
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

describe("app.d/subagents-board.js", () => {
  test("registrations: orders ending in 5 (track 3.8i), no overlay of its own (5.6b: Running now's tab), both streams' sessions and open events", () => {
    for (const hook of ["relocalize", "launcher", "sessionMenu"]) {
      const h = hooks(frag, hook);
      expect([hook, h.length, h.every((x) => x.order % 10 === 5)]).toEqual([hook, 1, true]);
    }
    expect(hooks(frag, "relocalize")[0].order).toBe(295);
    expect(hooks(frag, "launcher")[0]).toMatchObject({ order: 85 });
    expect(hooks(frag, "launcher")[0].fn).toContain('keys: "Alt B"');
    expect(menuEntry(app, "sessionMenu", "subagents-board")).toContain("hidden: s.id !== current || !(window.PiaynLib.subagentList(lastState).length || window.PiaynLib.subagentParent(lastState))");
    // (Stage 5.6b, D291) Running now's second tab: its overlay and layer are the board's ("running-now"), it opens the board there
    expect(overlayRegs(app).find((o) => o.name === "subagents-board")).toBeUndefined();
    expect([frag.includes("sheetFrame("), frag.includes("sheetShow("), frag.includes("closeBoard")]).toEqual([false, false, false]);
    expect(sseRegs(frag).map((r) => [r.event, r.fn, r.stream, r.order])).toEqual([["sessions", "onBoardActivity", "both", 135], ["open", "onBoardActivity", "both", 145]]);
    expect(fnBody(app, "onBoardActivity")).toContain("if (sb && !sb.away) boardSoon();");
    expect(fnBody(app, "openBoard")).toContain('openRunning("subagents");');
    // the pane the host made, filled here; shown, left (nothing asked meanwhile, the rest kept), ended with the board
    expect(fnBody(app, "buildBoard")).toContain('const pane = $("sb-board");');
    const show = fnBody(app, "boardShow");
    for (const s of ["if (!sb) {", "tick: App.tick(tickBoard)", "sb.away = false;", "renderBoard();", "loadBoard();"]) expect([s, show.includes(s)]).toEqual([s, true]);
    expect(fnBody(app, "boardHide")).toContain("sb.away = true;\n  clearTimeout(sb.timer);");
    const end = fnBody(app, "boardEnd");
    for (const s of ["clearTimeout(sb.timer);", "sb.tick();", "sb = null;"]) expect([s, end.includes(s)]).toEqual([s, true]);
    expect(fnBody(app, "loadBoard")).toContain("if (sb.away) { clearTimeout(sb.timer); sb.due = 0; return; }");
    // Alt+B: closed, the board on this tab; the sessions tab, this tab; this tab, closed
    expect(frag).toContain('if (tab === "subagents") { e.preventDefault(); closeRunning(true); return; }');
    expect(frag).toContain('if (tab) { e.preventDefault(); rnShowTab("subagents"); $("rn-tab-subagents").focus(); return; }');
    // its Esc in the search with words clears them; any other Esc and Tab are the board's (app.d/running.js rnKey)
    const key = fnBody(app, "sbKey");
    expect(key).toContain('if (typing && sbInput().value) { e.preventDefault(); e.stopPropagation(); sbInput().value = ""; sb.query = ""; renderBoard(); }');
    expect([key.includes("trapTab("), key.includes("closeRunning")]).toEqual([false, false]);
    // the subagents area links to it (Stage 5.8v: a phone's sheet of it closes first)
    expect(publicSource("app.d/subagents.js")).toContain("all.onclick = () => { saSheetClose(false); openBoard(); };");
  });

  test("the fetch: one at a time, the timer 3 s while one works else 15 s; an event refetches soon; text only, no inline styles", () => {
    const load = fnBody(app, "loadBoard");
    expect(load).toContain('await api("/api/subagents/board")');
    expect(load).toContain("if (sb.loading) { sb.again = true; return; }");
    expect(load).toContain("pollLater(sb, working ? 3000 : 15000, loadBoard);"); // (Stage 5.5y: app.js pollLater / pollSoon)
    expect(app).toContain("function boardSoon() { pollSoon(sb, loadBoard); }");
    expect(fnBody(app, "boardDismiss")).toContain('api("/api/subagents/dismiss", { method: "POST", body: JSON.stringify({ parent: a.sid, name: a.name, at: a.answeredAt }) })');
    expect(fnBody(app, "boardStop")).toContain("api(`/api/sessions/${a.id}/abort`, { method: \"POST\" })");
    // (Stage 5.6c) a workflow node's Stop, which cancels the node, says so
    const detail = fnBody(app, "renderBoardDetail");
    expect(detail).toContain('const stop = el("button", "btn btn-outline sb-stop", t(a.workflow ? "wf.cancelNode" : "sb.stop"));');
    expect(detail).toContain('if (a.workflow) stop.title = t("wf.cancelNodeTitle");');
    expect(missingKeys(["wf.cancelNode", "wf.cancelNodeTitle"])).toEqual([]);
    expect(frag).not.toMatch(/\.style\b|style=|setProperty|innerHTML|insertAdjacentHTML|fillMarkdown/);
  });

  test("the sb.* texts in every language (the same keys), CSS: state colors by data-*, the bar's 20 steps, one column on a phone, 44 px on touch", () => {
    const keys = (loc: string) => Object.keys((globalThis as any).PiaynLocales[loc] ?? {}).filter((k) => k.startsWith("sb.") || k === "err.no_such_subagent" || k === "err.subagent_not_failed").sort();
    const en = keys("en");
    expect(en.length).toBeGreaterThan(40);
    for (const loc of ["ko", "ja", "zh-CN"]) expect([loc, keys(loc)]).toEqual([loc, en]);
    expect([en.includes("sb.title"), en.includes("sb.close")]).toEqual([false, false]); // (Stage 5.6b: the tab's name, the board's Close)
    for (const k of ["sb.menu", "sb.keys", "sb.needs", "sb.dismiss", "sb.state.done", "sb.listLink"]) expect([k, en.includes(k)]).toEqual([k, true]);
    const css = cssSource();
    for (const w of [5, 50, 100]) expect(css).toContain(`.sb-seg[data-w="${w}"]{ flex-grow:${w}; }`);
    expect(css).toContain('.sb-cell[data-state="failed"], .sb-mark[data-state="failed"], .sb-seg[data-state="failed"]{ background:var(--danger); }');
    expect(css).toMatch(/@media \(max-width: 699px\)\{[^]*\.sb-body\{ display:flex; flex-direction:column;/);
    expect(css).toMatch(/@media \(pointer: coarse\)\{\n  \.sb-cell\{ width:44px; height:44px; \}/);
  });

  test("(Stage 5.8m, D316) the board says a state and a row's counts in the cards' words (sa.status.*, sa.count.*): its own copies are gone (zh-CN done, ja stopped had other words)", () => {
    const L = (globalThis as any).PiaynLocales;
    for (const loc of ["ko", "en", "ja", "zh-CN"]) expect([loc, Object.keys(L[loc]).filter((k) => /^sb\.(count\.|state\.(?!done$))/.test(k))]).toEqual([loc, []]);
    expect(UI.BOARD_STATES.map(UI.boardStateKey)).toEqual(["sa.status.failed", "sa.status.working", "sa.status.queued", "sa.status.stopped", "sb.state.done"]);
    expect(missingKeys(UI.BOARD_STATES.map(UI.boardStateKey))).toEqual([]);
    withLocale("zh-CN", () => expect([UI.countsText({ done: 2, stopped: 1 }, UI.BOARD_STATES), UI.subagentGroupText([{ status: "done", count: 2 }])]).toEqual(["1 个已停止 · 2 个已完成", "2 个已完成"]));
    withLocale("ja", () => expect([(globalThis as any).PiaynI18n.t(UI.boardStateKey("stopped")), (globalThis as any).PiaynI18n.t(UI.subagentStatusKey("stopped"))]).toEqual(["停止済み", "停止済み"]));
    // the fragment asks for the words, it does not name the board's own keys
    expect([frag.includes("sb.state.${"), frag.includes("sb.count"), frag.split("window.PiaynLib.boardStateKey(").length - 1]).toEqual([false, false, 2]);
    expect(frag).toContain("window.PiaynLib.countsText(r.counts, window.PiaynLib.BOARD_STATES)");
  });
});
