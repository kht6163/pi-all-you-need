// related: whole-tree web/
// The time formats and the workflow progress the parts share (Stage 5.5x, review F5): lib.js fmtClock (MCP's "stops at"
// and SSH's "next try" times, their two identical clock copies before), dayNames exported (the schedule editor's day
// buttons made the same names itself), fullTime for MCP's and webhooks' dates (the same options written out), and
// lib.d/workflows.js wfProgress (the card's head and Running now's line built the same parts); each as before. Stage
// 5.8l (D316, review fe-dup §9): the counts' words, lib.d/subagents.js countsText (a group's line, Running now's agents
// and the subagents board's rows built them each), and a workflow's "wave · progress", lib.d/workflows.js wfProgressText
// (the card's head and Running now's line); the same bytes as the copies before, in every language.
// Run: bun test tests/ui-formats.test.ts
import { expect, test } from "bun:test";
import { I18N_LOCALES } from "../src/static.ts";
import ts from "typescript";
import { callsOf, code } from "./helpers/code-ast.ts";
import { tsFiles } from "./helpers/ast-names.ts";
import { fileNode } from "./helpers/fn-ast.ts";
import { callSites, keysOf, lit, nodesIn, propOf } from "./helpers/ts-calls.ts";
import { loadLib, withLocale } from "./helpers/source.ts";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("./helpers/i18n.ts");
const UI = loadLib();
const I18N = (globalThis as any).PiaynI18n;
const at = Date.UTC(2026, 9, 5, 5, 32);

test("fmtClock: the locale's short time of day, as MCP's and SSH's own clocks gave it", () => {
  for (const loc of ["ko", "en", "ja", "zh-CN"]) {
    withLocale(loc, () => expect([loc, UI.fmtClock(at)]).toEqual([loc, I18N.dateTime(new Date(at), { timeStyle: "short" })]));
  }
  // (MCP's and SSH's own clock copies gone: they call fmtClock, no clock of their own — their calls and names, parsed)
  for (const m of ["mcp", "ssh"]) {
    const c = code([`web/lib/${m}.ts`, `web/lib/${m}-first.ts`]);
    expect([m, callsOf(c, "fmtClock").length > 0, c.names.has("clock")]).toEqual([m, true, false]);
  }
});

test("dayNames: exported, the names the schedule editor's day buttons had (Sunday first)", () => {
  for (const loc of ["ko", "en"]) {
    const f = new Intl.DateTimeFormat(loc, { weekday: "short", timeZone: "UTC" });
    expect(UI.dayNames(loc)).toEqual([0, 1, 2, 3, 4, 5, 6].map((d) => f.format(new Date(Date.UTC(2026, 9, 4 + d)))));
  }
  // (the editor's day buttons: tests/web-schedules.test.tsx "New: a repeat every 2 hours, ...")
});

test("one copy each: the short clock, the day names, the full date's options; MCP and webhooks ask fullTime", () => {
  // (what each gives runs above and below. Stage 11.7i, restored by the parser — J2a2 had dropped the text counts: no copy
  // of their bodies is left elsewhere in the web code — the short clock's {timeStyle: "short"} and the full date's
  // {dateStyle: "medium", timeStyle: "short"} options (fmtClock, fullTime), the day names' Date.UTC(2026, 9, …) (dayNames),
  // a workflow's wave and running words (wfProgressText))
  const where: Record<string, string[]> = { clock: [], full: [], days: [], wave: [], running: [] };
  for (const f of tsFiles("web")) {
    const root = fileNode(f);
    for (const o of nodesIn(root, ts.isObjectLiteralExpression)) {
      const k = keysOf(o).sort().join(","), time = lit(propOf(o, "timeStyle"));
      if (k === "timeStyle" && time === "short") where.clock!.push(f);
      if (k === "dateStyle,timeStyle" && time === "short" && lit(propOf(o, "dateStyle")) === "medium") where.full!.push(f);
    }
    for (const c of callSites(root)) {
      if (c.callee === "Date.UTC" && c.args.length === 3 && c.args[0]!.getText() === "2026") where.days!.push(f);
      if (lit(c.args[0]) === "wf.wave") where.wave!.push(f);
      if (lit(c.args[0]) === "wf.running") where.running!.push(f);
    }
  }
  expect(where).toEqual({ clock: ["web/lib/core-sessions.ts"], full: ["web/lib/core-sessions.ts"], days: ["web/lib/core-composer.ts"], wave: ["web/lib/workflows-first.ts"], running: ["web/lib/workflows-first.ts"] });
  // (MCP's tools line: tests/web-mcp.test.tsx "Stage 9.6f (D453): the protocol switch ..."; a webhook's card:
  // tests/web-webhooks.test.tsx "a card's line: its last post as fullTime")
});

test("wfProgress: done, then at work and failed when there are; the card's head and Running now's line use it", () => {
  withLocale("en", () => {
    expect(UI.runningWorkflowText({ name: "w", run: 3, wave: 2, waves: 3, done: 2, total: 5, running: 1, failed: 0 })).toBe(`${I18N.t("wf.card", { name: "w" })} · ${I18N.t("wf.wave", { current: 2, total: 3 })} · ${I18N.t("wf.done", { done: 2, total: 5 })}, ${I18N.t("wf.running", { count: 1 })}`);
    expect(UI.runningWorkflowText({ run: 3, wave: 4, waves: 3, done: 1, total: 5, running: 0, failed: 2 })).toBe(`${I18N.t("wf.cardRun", { run: 3 })} · ${I18N.t("wf.wave", { current: 3, total: 3 })} · ${I18N.t("wf.done", { done: 1, total: 5 })}, ${I18N.t("wf.failed", { count: 2 })}`);
  });
  // (the line after each one's head; Stage 5.8l: both through wfProgressText; Stage 8.8f: top-level, no indent)
  // (Stage 11.7f, D585) both say what wfProgressText says, in every language: "wfProgressText (Stage 5.8l, D316): …" below
});

// the copies before Stage 5.8l, as they were written (lib.d/subagents.js subagentGroupText,
// lib.d/workflows.js wfHead and runningWorkflowText with wfProgress)
const OLD = {
  group: (list: any[]) => list.map((c) => I18N.t(`sa.count.${c.status}`, { count: c.count })).join(" · "),
  progress: (done: number, total: number, running: number, failed: number) => [I18N.t("wf.done", { done, total }), ...(running ? [I18N.t("wf.running", { count: running })] : []), ...(failed ? [I18N.t("wf.failed", { count: failed })] : [])].join(", "),
  head(run: any) { const c = UI.wfCounts(run); return `${I18N.t("wf.wave", { current: Math.min(run.waves.current, run.waves.total), total: run.waves.total })} · ${OLD.progress(c.completed, c.total, c.running + c.held, c.failed + c.stopped)}`; },
  running: (w: any) => `${w.name ? I18N.t("wf.card", { name: w.name }) : I18N.t("wf.cardRun", { run: w.run })} · ${I18N.t("wf.wave", { current: Math.min(w.wave, w.waves), total: w.waves })} · ${OLD.progress(w.done, w.total, w.running, w.failed)}`,
};
/** Every way of 0, 1 or 3 of each name. */
const spreads = (names: string[]) => names.reduce<Record<string, number>[]>((acc, k) => acc.flatMap((o) => [0, 1, 3].map((n) => ({ ...o, [k]: n }))), [{}]);

test("countsText (Stage 5.8l, D316): a group's line and Running now's agents say what their own copy said, the board's rows (Stage 5.8m) what a group's line says for the same counts, in every language", () => {
  const states = ["working", "queued", "idle", "done", "failed", "stopped", "deleted"];
  let n = 0;
  for (const loc of I18N_LOCALES) withLocale(loc, () => {
    for (const counts of spreads(UI.BOARD_STATES)) {
      n++;
      const asList = UI.BOARD_STATES.filter((k: string) => counts[k] > 0).map((k: string) => ({ status: k, count: counts[k] }));
      expect([loc, counts, UI.countsText(counts, UI.BOARD_STATES)]).toEqual([loc, counts, UI.subagentGroupText(asList)]);
    }
    for (const s of spreads(states)) {
      // a group's cards (subagentGroupCounts) and a Running now row's agents (runningView: the server's counts)
      const group = UI.subagentGroupCounts(Object.entries(s).flatMap(([status, k]) => Array.from({ length: k }, () => ({ status }))));
      const row = UI.runningView({ sessions: [{ id: "7", title: "t", agents: s }] }).sessions[0].agents || [];
      for (const list of [group, row]) { n++; expect([loc, list, UI.subagentGroupText(list)]).toEqual([loc, list, OLD.group(list)]); }
    }
    expect(UI.countsText(null, UI.BOARD_STATES)).toBe("");
    expect(UI.countsText({ working: 2 }, ["working"])).toBe(I18N.t("sa.count.working", { count: 2 }));
  });
  expect(n).toBeGreaterThan(4 * 243);
  // one copy: the board's row asks countsText, no other page code builds a count.<state> key (countsText's own line)
  // (the board's row: tests/web-running.test.tsx "the board: its rows and squares, ...")
  // (Stage 11.7f, D585: the words each gives run above; that no other copy builds them is no longer counted in the text)
});

test("wfProgressText (Stage 5.8l, D316): the card's head and Running now's line say what their own copies said, in every language", () => {
  const node = (state: string) => ({ id: `n${Math.random()}`, state });
  for (const loc of I18N_LOCALES) withLocale(loc, () => {
    for (const k of spreads(["completed", "running", "held", "failed", "stopped", "pending"])) {
      const nodes = Object.entries(k).flatMap(([state, m]) => Array.from({ length: m }, () => node(state)));
      for (const [current, total] of [[1, 1], [2, 4], [5, 3]]) {
        const run = { waves: { current, total }, nodes };
        expect([loc, k, current, total, UI.wfHead(run)]).toEqual([loc, k, current, total, OLD.head(run)]);
      }
    }
    for (const w of [{ run: "wf2", name: "", wave: 1, waves: 1, done: 0, total: 1, running: 0, failed: 0 }, { run: "wf3", name: "auth", wave: 6, waves: 4, done: 3, total: 8, running: 2, failed: 1 }, { run: "wf4", name: "x", wave: 2, waves: 2, done: 2, total: 2, running: 0, failed: 3 }]) {
      expect([loc, UI.runningWorkflowText(w)]).toEqual([loc, OLD.running(w)]);
    }
  });
});
