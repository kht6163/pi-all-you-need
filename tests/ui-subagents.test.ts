// Subagents in the UI (Stage 3.2h): lib.d/subagents.js (the state's children and parent link read safely, status and
// report keys, the pill's counts), the sa.* / ext.subagents.* texts in every language, app.js's Rename in a rowless
// menu, CSS. The cards, the reports, the area and the parent line are React since Stage 8.4c (web/features/subagents):
// tests/web-subagents.test.tsx.
// Stage 3.3e: the menus of a card's, the parent line's and a list row's ⋯ are rowless (app.js's Rename: the header's
// title for the open session, another one's sidebar row while it shows, else hidden); a list row's ⋯ closes the list
// and opens the menu at the pill. Stage 3.4s: a child's model chip; Stage 3.4v: a read-only child's chip (.sa-ro).
// Browser-less (tests/e2e.d/subagents.ts spawns one in Chrome). Run: bun test tests/ui-subagents.test.ts
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./helpers/env.ts";
import { appSource, cssSource, htmlSource, loadLib, menuEntry, withLocale, sessionsSource } from "./helpers/source.ts";

for (const f of ["ko", "en", "ja", "zh-CN"]) require(`../public/i18n/${f}.js`);
require("./helpers/i18n.ts");
const UI = loadLib();
const app = appSource();
/** (Stage 8.4c) the subagents' parts are React: web/features/subagents. */
const frag = readdirSync(join(ROOT, "web/features/subagents")).map((f) => readFileSync(join(ROOT, "web/features/subagents", f), "utf8")).join("\n");

describe("lib.d/subagents.js", () => {
  test("subagentList: only well-formed children, an unknown status read as idle", () => {
    const state = { subagents: [{ name: "a", id: "5", status: "working", asked: "do x" }, { name: "b", id: "6", status: "weird", error: "e" }, { name: "c", id: "x1" }, { id: "7" }, null] };
    expect(UI.subagentList(state)).toEqual([{ name: "a", id: "5", status: "working", asked: "do x" }, { name: "b", id: "6", status: "idle", error: "e" }]);
    expect([UI.subagentList(null), UI.subagentList({}), UI.subagentList({ subagents: "x" })]).toEqual([[], [], []]);
    // Stage 3.4s: a child's model ({provider, modelId}, both non-empty strings) when it is not the session's
    const m = { provider: "stub-key", modelId: "stub-key-model" };
    expect(UI.subagentList({ subagents: [{ name: "a", id: "5", status: "idle", model: { ...m, extra: 1 } }, { name: "b", id: "6", model: { provider: "x" } }, { name: "c", id: "7", model: { provider: "", modelId: "y" } }, { name: "d", id: "8", model: "x/y" }] }))
      .toEqual([{ name: "a", id: "5", status: "idle", model: m }, { name: "b", id: "6", status: "idle" }, { name: "c", id: "7", status: "idle" }, { name: "d", id: "8", status: "idle" }]);
    // Stage 3.4v: toolset "read-only" only (another value, or none: left out)
    expect(UI.subagentList({ subagents: [{ name: "a", id: "5", toolset: "read-only" }, { name: "b", id: "6", toolset: "all" }, { name: "c", id: "7", toolset: true }] }))
      .toEqual([{ name: "a", id: "5", status: "idle", toolset: "read-only" }, { name: "b", id: "6", status: "idle" }, { name: "c", id: "7", status: "idle" }]);
  });
  test("keys, counts, the parent link", () => {
    expect([UI.subagentStatusKey("failed"), UI.subagentStatusKey("nope"), UI.subagentReportKey("stopped"), UI.subagentReportKey(undefined)]).toEqual(["sa.status.failed", "sa.status.idle", "sa.reportStatus.stopped", "sa.reportStatus.answered"]);
    expect(UI.subagentCounts([{ status: "working" }, { status: "idle" }, { status: "deleted" }])).toEqual({ count: 2, working: 1 });
    expect([UI.subagentCounts([{ status: "deleted" }]), UI.subagentCounts([])]).toEqual([null, null]);
    expect(UI.subagentParent({ subagentOf: { sessionId: "12", name: "h", title: "T", ownTitle: "h", gone: false } })).toEqual({ sessionId: "12", name: "h", title: "T", ownTitle: "h", gone: false });
    expect(UI.subagentParent({ subagentOf: { sessionId: "12", name: "h" } })).toEqual({ sessionId: "12", name: "h", title: "", ownTitle: "", gone: false });
    expect([UI.subagentParent({ subagentOf: { sessionId: "../x" } }), UI.subagentParent({}), UI.subagentParent(null)]).toEqual([null, null, null]);
    // Stage 3.4v: a read-only child's own link says so
    expect(UI.subagentParent({ subagentOf: { sessionId: "12", name: "h", toolset: "read-only" } })).toEqual({ sessionId: "12", name: "h", title: "", ownTitle: "", gone: false, toolset: "read-only" });
    expect(UI.subagentParent({ subagentOf: { sessionId: "12", name: "h", toolset: "write" } })!.toolset).toBeUndefined();
  });
});

// (Stage 5.2c, D273) how far a linked session's run has come, a group's counts, its fold
describe("lib.d/subagents.js: progress, counts, the fold", () => {
  test("subagentProgress / linkedProgressOf: read safely; queued is a status", () => {
    expect(UI.subagentProgress({ turns: 4, tools: 12, since: 77, now: { tool: "bash", arg: "ls", x: 1 } })).toEqual({ turns: 4, tools: 12, more: false, since: 77, now: { tool: "bash", arg: "ls" } });
    expect(UI.subagentProgress({ turns: -2, tools: "x", more: true, since: -1, now: { y: 1 } })).toEqual({ turns: 0, tools: 0, more: true, since: 0, now: null });
    expect([UI.subagentProgress(null), UI.subagentProgress("x")]).toEqual([null, null]);
    expect(UI.linkedProgressOf({ linkedProgress: { 5: { turns: 1, tools: 1 }, x: { turns: 2 }, 6: null } })).toEqual({ 5: { turns: 1, tools: 1, more: false, since: 0, now: null } });
    expect([UI.linkedProgressOf(null), UI.linkedProgressOf({ linkedProgress: "x" })]).toEqual([{}, {}]);
    expect(UI.subagentList({ subagents: [{ name: "q", id: "5", status: "queued" }] })[0].status).toBe("queued");
    expect(UI.subagentStatusKey("queued")).toBe("sa.status.queued");
  });

  test("subagentProgressText: turn (tools; none while nothing answered; 1 tool; 500+), what it does now, the elapsed time (coarse: minutes)", () => withLocale("en", () => {
    const txt = (p: any, now = 100_000, o?: any) => UI.subagentProgressText(UI.subagentProgress(p), now, o).map((x: any) => `${x.kind}:${x.text}`);
    expect(txt({ turns: 4, tools: 12, since: 1_000_000 - 185_000, now: { tool: "bash", arg: "npm test" } }, 1_000_000)).toEqual(["turn:turn 4 (12 tools)", "now:bash npm test", "elapsed:3m 05s"]);
    expect(txt({ turns: 1, tools: 1, since: 58_000 })).toEqual(["turn:turn 1 (1 tool)", "elapsed:42s"]);
    expect(txt({ turns: 2, tools: 0, now: { thinking: true } })).toEqual(["turn:turn 2", "now:Thinking"].map((s) => s.replace("Thinking", UI.subagentNowText({ thinking: true }))));
    expect(txt({ turns: 0, tools: 0, since: 99_000, now: { text: "Writing" } })).toEqual(["now:Writing", "elapsed:1s"]);
    expect(txt({ turns: 499, tools: 499, more: true })).toEqual(["turn:turn 499+ (499+ tools)"]);
    expect(txt({ turns: 1, tools: 2, since: 1_000_000 - 185_000 }, 1_000_000, { coarse: true })).toEqual(["turn:turn 1 (2 tools)", "elapsed:3m"]);
    expect([txt({ since: 90_000 }, 100_000, { coarse: true }), txt({ since: 1 }, 1 + 3_720_000, { coarse: true })]).toEqual([["elapsed:<1m"], ["elapsed:1h 02m"]]);
    expect([UI.subagentProgressText(null, 5), txt({ turns: 1, tools: 1, since: 5 }, NaN)]).toEqual([[], ["turn:turn 1 (1 tool)"]]);
    // what it does now (the board's words too): the call, the words, a compaction, a provider's limit; with none, what it was asked
    expect([UI.subagentNowText({ tool: "read" }), UI.subagentNowText({ text: "w" }), UI.subagentNowText(null, "Find TODOs")]).toEqual(["read", "w", (globalThis as any).PiaynI18n.t("sb.workingOn", { text: "Find TODOs" })]);
    expect([UI.subagentNowText({ compacting: true }), UI.subagentNowText({ limited: true }), UI.subagentNowText(null)]).toEqual(["sb.compacting", "limits.board", "sb.working"].map((k) => (globalThis as any).PiaynI18n.t(k)));
  }));

  test("subagentGroupCounts / Text: working, queued, done (idle), failed, stopped; deleted and zero left out; subagentRunFold", () => withLocale("en", () => {
    const list = ["idle", "working", "failed", "queued", "deleted", "idle", "working", "stopped", "weird"].map((status) => ({ status }));
    expect(UI.subagentGroupCounts(list)).toEqual([{ status: "working", count: 2 }, { status: "queued", count: 1 }, { status: "done", count: 2 }, { status: "failed", count: 1 }, { status: "stopped", count: 1 }]);
    expect(UI.subagentGroupText(UI.subagentGroupCounts([{ status: "working" }, { status: "idle" }]))).toBe("1 working · 1 done");
    expect([UI.subagentGroupCounts([]), UI.subagentGroupText([]), UI.subagentGroupCounts([{ status: "deleted" }])]).toEqual([[], "", []]);
    // a group of 5 or fewer folds nothing; a longer one its finished cards but the first; at work, waiting or failed: never
    const g = (sts: string[]) => sts.map((status, i) => ({ id: String(i + 1), status }));
    expect(UI.subagentRunFold(g(["idle", "idle", "idle", "idle", "idle"]))).toEqual([]);
    expect(UI.subagentRunFold(g(["idle", "working", "idle", "queued", "failed", "stopped", "deleted", "idle"]))).toEqual(["3", "6", "7", "8"]);
    expect(UI.SUBAGENT_RUN_FOLD).toBe(5);
  }));
});

describe("the page", () => {
  test("every language has the subagent texts, with the same placeholders as English; every key the fragment uses exists", () => {
    const dicts: Record<string, Record<string, string>> = (globalThis as any).PiaynLocales;
    const keys = Object.keys(dicts.en!).filter((k) => k.startsWith("sa.") || k.startsWith("ext.subagents.") || k === "err.subagents_in_worktree");
    expect(keys).toContain("err.subagents_in_worktree"); // (Remove worktree while subagents work in it: lib.d registerErrors)
    expect(UI.requestErrorText("subagents_in_worktree", "x", { count: 2 })).not.toBe("x");
    expect(keys.length).toBeGreaterThanOrEqual(25);
    const used = [...frag.matchAll(/t\("((?:sa|ext\.subagents)\.[\w.]+)"/g)].map((m) => m[1]!);
    expect(used.filter((k) => !(k in dicts.en!))).toEqual([]);
    for (const s of ["working", "idle", "failed", "stopped", "deleted"]) expect(`sa.status.${s}` in dicts.en!).toBe(true);
    for (const s of ["answered", "failed", "stopped"]) expect(`sa.reportStatus.${s}` in dicts.en!).toBe(true);
  });



  test("Rename in a rowless menu (Stage 3.3e): the open session's header title, another session's sidebar row while it shows, else hidden", () => {
    // (Stage 8.8j: web/core/page/sessions.ts shownRow, its TypeScript transpiled)
    const line = sessionsSource().split("\n").find((l) => l.startsWith("const shownRow = "))!;
    expect(line).toBeTruthy();
    const rows: Record<string, any> = {};
    const shownRow = new Function("$", "CSS", `${new Bun.Transpiler({ loader: "ts" }).transformSync(line)}\nreturn shownRow;`)((id: string) => ({ querySelector: (sel: string) => rows[/data-id="(\d+)"/.exec(sel)![1]!] ?? null }), { escape: (x: string) => x });
    const row = (inert: boolean, rects: number) => ({ closest: (sel: string) => (sel === "[inert]" && inert ? {} : null), getClientRects: () => ({ length: rects }) });
    rows["2"] = row(false, 1); rows["3"] = row(true, 1); rows["4"] = row(false, 0);
    expect([shownRow("2"), shownRow("3"), shownRow("4"), shownRow("5")]).toEqual([rows["2"], null, null, null]); // (the closed phone drawer is inert; a collapsed sidebar has no box)
    const calls: any[] = [];
    const entry = (current: string, s: any) => {
      let item: any;
      new Function("P", "shownRow", "renameInRow", "editHeaderTitle", `${new Bun.Transpiler({ loader: "ts" }).transformSync(`var entry = ${menuEntry(app, "sessionMenu", "rename")};`)}\nreturn entry;`)({ current }, shownRow, (x: any, r: any) => calls.push(["row", x.id, r]), () => calls.push(["title"]))({ item: (i: any) => { item = i; } }, s);
      return item;
    };
    // a sidebar row's ⋯ (not rowless): always there, renames in that row
    const fromRow = entry("1", { id: "9" });
    expect(fromRow.hidden).toBe(false);
    fromRow.run({ id: "9" }, "ROW");
    // rowless: the open session (a child's parent line) → the header's title; one with a shown row → that row; a child
    // (in no list) or a row in the closed drawer → no Rename
    const open = entry("1", { id: "1", rowless: true }), other = entry("1", { id: "2", rowless: true });
    expect([open.hidden, other.hidden, entry("1", { id: "3", rowless: true }).hidden, entry("1", { id: "5", rowless: true }).hidden]).toEqual([false, false, true, true]);
    open.run({ id: "1", rowless: true }, null);
    other.run({ id: "2", rowless: true }, null);
    expect(calls).toEqual([["row", "9", "ROW"], ["title"], ["row", "2", rows["2"]]]);
    expect(fromRow.refocus).toBe(false);
  });

  test("the parent line's session menu stays inside #app; CSS and no inline style", () => {
    // (Stage 3.3e) the session menu those ⋯ open is not in the sidebar: a closed phone drawer is off-screen and inert, a
    // collapsed one display:none, and either hid it; it stays inside #app (a modal's #app.inert covers it)
    // (Stage 8.5g: drawn by web/features/menus in #app, not #sidebar: tests/web-menus.test.tsx)
    expect(readFileSync(join(ROOT, "web/features/menus/MenuHost.tsx"), "utf8")).toContain('<Box kind="session" label="menu.label" target={app} />');
    expect(frag).not.toMatch(/style=|setProperty|innerHTML/);
    // its classes are its own: app.js's #log handler acts on .ans-copy / .tool-full
    expect(frag).not.toMatch(/ans-copy|tool-full|msg-edit|q-withdraw/);
    const css = cssSource();
    for (const sel of [".sa-card{", ".sa-badge[data-status=working]{", ".tool.sa-report .sa-report-text{", ".lp-panel, .lp-line{", ".lp-sheet-panel{", ".lp-body{", ".sa-rows .sa-row-link{", ".sa-rows .sa-row:has(.sa-row-more){", ".sa-row-more{", ".sa-card[data-fold]{ display:none; }"]) expect([sel, css.includes(sel)]).toEqual([sel, true]);
    expect(css).toMatch(/\.sa-progress-now\{[^}]*text-overflow:ellipsis/);
    expect(css).toMatch(/\.sa-model\{[^}]*text-overflow:ellipsis/);
    expect(css).toMatch(/\.sa-ro\{[^}]*white-space:nowrap/);
    // on a narrow screen a card's chip is its lock alone (the word kept for screen readers) and the model chip gives way
    const narrow = css.split("@media (max-width: 599px){").slice(1).join("\n");
    expect(narrow).toMatch(/\.sa-head \.sa-ro-text\{[^}]*position:absolute[^}]*clip-path:inset\(50%\)/);
    expect(narrow).toMatch(/\.sa-head \.sa-model\{[^}]*flex-shrink:1000/);
  });
});
// (the card, the reports, the parent's message, the area's rows and ⋯, the hooks and entries: React since Stage 8.4c,
// tests/web-subagents.test.tsx)
