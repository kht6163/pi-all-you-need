// Workflows in the UI (Stage 5.2k, D276): lib.d/workflows.js (the state's runs read safely, the head line, the node rows'
// order and cap, each row's line, the retry mark), the wf.* texts in every language, and app.d/workflows.js' item type
// and hooks. The card in Chrome: tests/e2e.d/workflow.ts. Run: bun test tests/ui-workflows.test.ts
import { describe, expect, test } from "bun:test";
import { appSource, hooks, itemTypeRegs, loadLib, publicSource, withLocale } from "./helpers/source.ts";

for (const f of ["ko", "en", "ja", "zh-CN"]) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
const UI = loadLib();
const node = (id: string, state: string, extra: Record<string, unknown> = {}) => ({ id, state, wave: 1, dependsOn: [], attempt: 1, ...extra });
const run = (nodes: any[], extra: Record<string, unknown> = {}) => UI.workflowRuns({ workflows: [{ id: "wf1", status: "running", waves: { total: 4, current: 2 }, nodes, ...extra }] })[0];

describe("lib.d/workflows.js", () => {
  test("workflowRuns: only well-formed runs and nodes; unknown states read as pending or running", () => {
    const got = UI.workflowRuns({ workflows: [{ id: "wf2", name: "x", status: "weird", nodes: [{ id: "a", state: "odd", sessionId: "12", retryable: true }, { id: "Bad" }, null], waves: {} }, { id: "nope" }, null] });
    expect(got).toEqual([{ id: "wf2", name: "x", status: "running", createdAt: 0, endedAt: 0, waves: { total: 1, current: 1 }, nodes: [{ id: "a", state: "pending", wave: 1, dependsOn: [], attempt: 1, sessionId: "12", queuedAt: 0, startedAt: 0, endedAt: 0, retryable: true }] }]);
    expect([UI.workflowRuns(null), UI.workflowRuns({ workflows: "x" })]).toEqual([[], []]);
  });

  test("the head line: the wave, done of all, then running and failed when there are any", () => {
    withLocale("en", () => {
      expect(UI.wfHead(run([node("a", "completed"), node("b", "completed"), node("c", "completed"), node("d", "running"), node("e", "held"), node("f", "failed"), node("g", "pending"), node("h", "pending")]))).toBe("wave 2/4 · 3/8 done, 2 running, 1 failed");
      expect(UI.wfHead(run([node("a", "completed")], { waves: { total: 1, current: 1 }, status: "completed" }))).toBe("wave 1/1 · 1/1 done");
    });
  });

  test("the rows: at work first (oldest start), waiting, failed, done (newest first), the rest; at most 12 unless more work", () => {
    const r = run([node("done1", "completed", { endedAt: 5 }), node("skip", "skipped"), node("late", "running", { startedAt: 20 }), node("bad", "failed"), node("done2", "completed", { endedAt: 9 }), node("early", "running", { startedAt: 10 }), node("wait", "queued"), node("pend", "pending")]);
    expect(UI.wfOrder(r.nodes).map((n: any) => n.id)).toEqual(["early", "late", "wait", "pend", "bad", "done2", "done1", "skip"]);
    const many = run([...Array.from({ length: 14 }, (_, i) => node(`w${i}`, "running", { startedAt: i + 1 })), node("x", "pending"), node("y", "completed")]);
    const cut = UI.wfRows(many, false);
    expect([cut.rows.length, cut.more]).toEqual([14, 2]);
    const few = run(Array.from({ length: 15 }, (_, i) => node(`p${i}`, "pending")));
    expect([UI.wfRows(few, false).rows.length, UI.wfRows(few, false).more, UI.wfRows(few, true).more]).toEqual([12, 3, 0]);
  });

  test("a row's line: what it waits for and since when, why it failed or was skipped, how long it took; the retry mark", () => {
    withLocale("en", () => {
      const now = 100_000;
      const r = run([node("a", "running", { startedAt: 40_000 }), node("b", "pending", { dependsOn: ["a", "c"] }), node("c", "completed", { startedAt: 1000, endedAt: 131_000 }), node("d", "queued", { queuedAt: 88_000, waitsFor: "scope", scopeWith: "a" }), node("e", "queued", { queuedAt: 99_000 }), node("f", "failed", { error: "boom", attempt: 2 }), node("g", "skipped", { skippedFor: "f" })]);
      const line = (id: string, p?: any) => UI.wfNodeLine(r.nodes.find((n: any) => n.id === id), r, now, p).map((x: any) => x.text);
      expect(line("a")).toEqual(["1m 00s"]);
      expect(line("b")).toEqual(["waiting for a"]);
      expect(line("c")).toEqual(["2m 10s"]);
      expect(line("d")).toEqual(["waiting 12s", "after a (same files)"]);
      expect(line("e")).toEqual(["waiting 1s", "for a free slot"]);
      expect(line("f")).toEqual(["boom"]);
      expect(line("g")).toEqual(["skipped: needs f"]);
      // a working node with its progress: the subagents' line
      const p = UI.subagentProgress({ turns: 4, tools: 12, since: 70_000, now: { tool: "bash", arg: "npm test" } });
      expect(line("a", p)).toEqual(["turn 4 (12 tools)", "bash npm test", "30s"]);
      expect([UI.wfAttempt(r.nodes.find((n: any) => n.id === "f")), UI.wfAttempt(r.nodes[0])]).toEqual(["x2", ""]);
      expect([UI.wfEnded({ status: "failed" }), UI.wfEnded({ status: "paused" })]).toEqual([true, false]);
    });
  });
});

describe("app.d/workflows.js", () => {
  test("the item type, the hooks at their orders, the texts in every language", () => {
    const app = appSource();
    expect(itemTypeRegs(app).find((r) => r.type === "workflow")?.fill).toBe("wfFillCard");
    expect(hooks(app, "state")).toEqual(expect.arrayContaining([{ fn: "wfState", order: 183 }]));
    expect(hooks(app, "toolCard")).toEqual(expect.arrayContaining([{ fn: "wfToolCard", order: 63 }]));
    for (const [hook, order] of [["sessionOpen", 173], ["sessionClose", 183], ["relocalize", 253]] as const) expect(hooks(app, hook).filter((h) => h.order === order && h.fn.includes("wf")).length).toBe(1);
    const src = publicSource("app.d/workflows.js");
    // the card puts what the server sent as text only
    expect(src).not.toMatch(/innerHTML|insertAdjacentHTML|\.style\./);
    const dicts = (globalThis as any).PiaynLocales;
    for (const l of ["ko", "en", "ja", "zh-CN"]) for (const k of ["wf.card", "wf.guideCard", "wf.cancelBody", "wf.state.skipped", "err.no_such_workflow"]) expect([l, k, typeof dicts[l][k]]).toEqual([l, k, "string"]);
  });
});

describe("Stage 5.2l: Running now's line, the board's node, the parent line", () => {
  test("runningWorkflows and their text, boardWorkflow, subagentParent's workflow", () => {
    withLocale("en", () => {
      const list = UI.runningWorkflows([{ run: "wf1", name: "auth", wave: 2, waves: 4, done: 3, total: 8, running: 2, failed: 1 }, { run: "x" }, null]);
      expect(list).toEqual([{ run: "wf1", name: "auth", wave: 2, waves: 4, done: 3, total: 8, running: 2, failed: 1 }]);
      expect(UI.runningWorkflowText(list[0])).toBe("Workflow auth · wave 2/4 · 3/8 done, 2 running, 1 failed");
      expect(UI.runningWorkflowText({ run: "wf2", name: "", wave: 1, waves: 1, done: 0, total: 1, running: 0, failed: 0 })).toBe("Workflow wf2 · wave 1/1 · 0/1 done");
      expect(UI.runningView({ sessions: [{ id: "3", title: "t", busy: true, workflows: [{ run: "wf1", wave: 1, waves: 1, done: 0, total: 1, running: 1, failed: 0 }] }] }).sessions[0].workflows).toEqual([{ run: "wf1", name: "", wave: 1, waves: 1, done: 0, total: 1, running: 1, failed: 0 }]);
    });
    expect([UI.boardWorkflow({ run: "wf3", node: "a", attempt: 2 }), UI.boardWorkflow({ run: "wf3", node: "A" }), UI.boardWorkflow(null)]).toEqual([{ run: "wf3", node: "a", attempt: 2 }, null, null]);
    expect(UI.boardView({ sessions: [{ id: "1", agents: [{ id: "2", name: "wf3-a", state: "done", workflow: { run: "wf3", node: "a", attempt: 1 } }] }] }).sessions[0].agents[0].workflow).toEqual({ run: "wf3", node: "a", attempt: 1 });
    expect(UI.subagentParent({ subagentOf: { sessionId: "4", name: "wf1-a", workflow: { run: "wf1", node: "a" } } }).workflow).toEqual({ run: "wf1", node: "a" });
  });
});

