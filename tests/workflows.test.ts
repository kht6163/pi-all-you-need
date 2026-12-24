// Workflows (Stage 5.2g, D276; src/workflows.ts, src/subagents.ts' workflow action), end to end over HTTP with the stub
// model: nodes start once their dependencies completed (independent ones at once), each one's answer goes to
// <folder>/.piayn/workflows/<run>/<node>.md and the nodes after it read it there (their read tool), overlapping writes run
// one after the other, a failed node blocks only those after it (skipped once the run is quiet), the parent hears ONE
// report per run, independent nodes all start at once (no slots since Stage 10.9t, nor a cap on the session's children),
// wf<n>- names are the workflows', and a restart while a node works finishes the run once. A node that has to be at
// work while the test looks waits for a gate the test opens (Stage 5.4c, tests/helpers/gate.ts: a command, or a held
// stub answer for a read-only node), not for a sleep of seconds or a long STUB_LONG. Run:
//   bun test tests/workflows.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { FIX_PATCH, NODE_BRIEF, nodeCounts, nodeFooter, nodeLine, noteNodeFeedback, scheduleRuns, WORKFLOW_CHECK, workflowReportText, workflowsView, type WorkflowNode, type WorkflowRun } from "../src/workflows.ts";
import { writesOverlap } from "../src/workflow-graph.ts";
import { cleanEnv, TAG, tmpHome } from "./helpers/env.ts";
import { gate } from "./helpers/gate.ts";
import { client, newSession, pollState, send, stateOf, tool, type Client } from "./helpers/http.ts";
import { maskingOn } from "./helpers/masking.ts";
import { poll } from "./helpers/poll.ts";
import { startServer, waitLog, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-workflows-");
const fakeHome = join(tmp, "fake-home");
mkdirSync(fakeHome, { recursive: true });
// (Stage 5.4c) the stub's answers here echo long texts (the workflow guide each start reads first, a run's report): at
// the default 400 tokens a second each took a second or more, most of the file's time; no test here needs a paced
// answer (a node at work waits for a gate)
const ENV = { HOME: fakeHome, PIAYN_SUBAGENT_GATHER_MS: "60", PIAYN_STALL_LOOK_MS: "3600000" };
const home = join(tmp, "home");
let srv: Srv, c: Client;
beforeAll(async () => {
  srv = await startServer({ home, seedProject: true, env: ENV });
  c = client(srv.base);
}, 30_000);
afterAll(async () => { await srv?.stop(); });

const state = (id: string) => stateOf(c, id);
const until = <T>(id: string, pick: (st: any) => T, ms = 20_000) => pollState(c, id, pick, { ms });
const toolMsg = (args: unknown) => `STUB_TOOL:subagent ${JSON.stringify(args)}`;
/** Sessions that read the workflow guide (Stage 5.2j: a start or amend before it is refused once, guide_first). */
const guided = new Set<string>();
/** Runs one subagent tool call in `parent` and returns its card once done (a start or amend reads the guide first). */
async function call(parent: string, args: any) {
  if ((args?.workflow?.op === "start" || args?.workflow?.op === "amend") && !guided.has(parent)) { guided.add(parent); await raw(parent, wf("guide")); }
  return raw(parent, args);
}
/** One subagent tool call as it is. */
async function raw(parent: string, args: unknown) {
  const before = (await state(parent)).items.filter((x: any) => x.type === "tool").length;
  await send(c, parent, toolMsg(args));
  return until(parent, (st) => { const t = st.items.filter((x: any) => x.type === "tool"); return !st.busy && t.length > before && t[t.length - 1].status !== "pending" && t[t.length - 1].status !== "running" ? t[t.length - 1] : undefined; });
}
const wf = (op: string, extra: Record<string, unknown> = {}) => ({ action: "workflow", workflow: { op, ...extra } });
const wfReports = (st: any) => (st.items ?? []).filter((x: any) => x.type === "subagent-report").flatMap((r: any) => String(r.text ?? "").split("\n\n").filter((t: string) => t.startsWith("[workflow ")));
const kid = (st: any, name: string) => (st.subagents ?? []).find((s: any) => s.name === name);
const folder = () => realpathSync(join(home, "workspace"));
/** The live durable tasks of `kind` in `parent` (the stub's debug route: state, checkpoint, wake keys, ownership). */
const tasksOf = async (cl: Client, kind: string, parent: string) => ((await cl.get(`/api/debug/tasks?kind=${kind}`)).j.records ?? []).filter((r: any) => String(r.conversationId) === parent);
/**
 * (Stage 12.1f) Nothing left that could tell `parent` of a run again: its workflows' scheduler and the courier of its
 * reports have both ended (a report is put in the outbox by the scheduler's pass, carried by the courier). Was a sleep of
 * 300-400 ms before counting the reports.
 */
const quiet = (cl: Client, parent: string) => poll("no scheduler or courier left in the parent", async () =>
  (await tasksOf(cl, "piayn.workflow-scheduler", parent)).length === 0 && (await tasksOf(cl, "piayn.subagent-courier", parent)).length === 0, { ms: 10_000, every: 50 });
const ro0 = { id: "r", brief: "x", toolset: "read-only" };

describe("the pure parts", () => {
  test("scheduling: dependencies, no slots, overlapping writes, plan mode, the skip cascade only when quiet, the run's status", () => {
    const defs: any = { wf1: { def: { nodes: [{ id: "a", brief: "x", writes: ["src/**"] }, { id: "b", brief: "x", dependsOn: ["a"], toolset: "read-only" }, { id: "c", brief: "x", writes: ["src/c.ts"] }, { id: "d", brief: "x", toolset: "read-only" }] } } };
    const fresh = (): Record<string, WorkflowRun> => ({ wf1: { gen: 1, round: 1, status: "running", createdAt: 1, waves: 2, nodes: { a: { state: "pending", wave: 1, attempt: 1 }, b: { state: "pending", wave: 2, attempt: 1 }, c: { state: "pending", wave: 1, attempt: 1 }, d: { state: "pending", wave: 1, attempt: 1 } } } });
    let runs = fresh();
    // a starts; c writes under a's src/**: it waits for a; d starts (read-only); b waits for a
    expect(scheduleRuns(runs, defs, { planOn: false, now: 5, overlap: writesOverlap })).toEqual([{ run: "wf1", node: "a" }, { run: "wf1", node: "d" }]);
    expect(runs.wf1!.nodes.c).toMatchObject({ state: "queued", waitsFor: "scope", scopeWith: "a", queuedAt: 5 });
    expect(runs.wf1!.nodes.b).toMatchObject({ state: "pending" });
    // (Stage 10.9t, D552) no slots: twelve independent nodes (with nodes of another run at work) all start in one pass
    const many: any = { wf2: { def: { nodes: Array.from({ length: 12 }, (_, i) => ({ id: `n${i}`, brief: "x", toolset: "read-only" })) } } };
    const wide: Record<string, WorkflowRun> = { ...fresh(), wf2: { gen: 1, round: 1, status: "running", createdAt: 2, waves: 1, nodes: Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`n${i}`, { state: i === 11 ? "queued" : "pending", waitsFor: i === 11 ? "slot" : undefined, wave: 1, attempt: 1 }])) as any } };
    for (const n of Object.values(wide.wf1!.nodes)) n.state = "running";
    expect(scheduleRuns(wide, { ...defs, ...many }, { planOn: false, now: 5, overlap: writesOverlap })).toEqual(Array.from({ length: 12 }, (_, i) => ({ run: "wf2", node: `n${i}` })));
    expect(Object.values(wide.wf2!.nodes).every((n) => n.state === "running" && n.waitsFor === undefined)).toBe(true); // (an old document's "slot" wait too)
    expect(nodeCounts(wide.wf1!).running + nodeCounts(wide.wf2!).running).toBe(16);
    // plan mode: writing nodes wait, read-only ones start
    runs = fresh();
    expect(scheduleRuns(runs, defs, { planOn: true, now: 5, overlap: writesOverlap })).toEqual([{ run: "wf1", node: "d" }]);
    expect(runs.wf1!.nodes.a).toMatchObject({ state: "queued", waitsFor: "plan" });
    // (Stage 12.6e, D653) a read-only node with checks runs commands: it waits too
    const chk: any = { wf3: { def: { nodes: [{ id: "v", brief: "x", toolset: "read-only", checks: ["bun run t x"] }] } } };
    const one: Record<string, WorkflowRun> = { wf3: { gen: 1, round: 1, status: "running", createdAt: 3, waves: 1, nodes: { v: { state: "pending", wave: 1, attempt: 1 } } } };
    expect(scheduleRuns(one, chk, { planOn: true, now: 5, overlap: writesOverlap })).toEqual([]);
    expect(one.wf3!.nodes.v).toMatchObject({ state: "queued", waitsFor: "plan" });
    // a fails while d still runs: b is not skipped yet (quiet only); once d ended, b is skipped and the run failed
    runs = fresh();
    runs.wf1!.nodes.a!.state = "failed"; runs.wf1!.nodes.c!.state = "completed"; runs.wf1!.nodes.d!.state = "running";
    expect(scheduleRuns(runs, defs, { planOn: false, now: 6, overlap: writesOverlap })).toEqual([]);
    expect([runs.wf1!.nodes.b!.state, runs.wf1!.status]).toEqual(["pending", "running"]);
    runs.wf1!.nodes.d!.state = "completed";
    scheduleRuns(runs, defs, { planOn: false, now: 7, overlap: writesOverlap });
    expect([runs.wf1!.nodes.b, runs.wf1!.status, runs.wf1!.endedAt]).toEqual([{ state: "skipped", wave: 2, attempt: 1, skippedFor: "a", endedAt: 7 }, "failed", 7]);
    // all completed: completed; a held node with nothing else to do: paused
    runs = fresh();
    for (const n of Object.values(runs.wf1!.nodes)) n.state = "completed";
    scheduleRuns(runs, defs, { planOn: false, now: 8, overlap: writesOverlap });
    expect(runs.wf1!.status).toBe("completed");
    runs = fresh();
    runs.wf1!.nodes.a!.state = "held"; runs.wf1!.nodes.c!.state = "completed"; runs.wf1!.nodes.d!.state = "completed";
    scheduleRuns(runs, defs, { planOn: false, now: 9, overlap: writesOverlap });
    expect([runs.wf1!.status, runs.wf1!.pauseWhy, nodeCounts(runs.wf1!).held]).toEqual(["paused", "held", 1]);
    // a node whose writes wait behind the held one waits for it too: paused (AU1 #1)
    runs = fresh();
    runs.wf1!.nodes.a!.state = "held"; runs.wf1!.nodes.d!.state = "completed";
    scheduleRuns(runs, defs, { planOn: false, now: 10, overlap: writesOverlap });
    expect([runs.wf1!.nodes.c, runs.wf1!.status, runs.wf1!.pauseWhy]).toEqual([expect.objectContaining({ state: "queued", waitsFor: "scope", scopeWith: "a" }), "paused", "held"]);
  });

  test("(Stage 11.0b) an old document's slot wait is read as no reason: op status says only how long it is queued, the view has no waitsFor; the other lines are as they were", () => {
    maskingOn();
    const now = 20_000;
    const at = (n: Partial<WorkflowNode>): WorkflowNode => ({ wave: 1, attempt: 1, state: "queued", ...n }) as WorkflowNode;
    const old = at({ waitsFor: "slot" as any, queuedAt: 15_000 });
    expect(nodeLine("a", old, { id: "a", brief: "x" }, "wf1", now)).toBe("- a: queued 5 s");
    expect(nodeLine("a", at({}), { id: "a", brief: "x" }, "wf1", now)).toBe("- a: queued");
    const doc: any = { next: 1, tick: 0, runs: { wf1: { gen: 1, round: 1, status: "running", createdAt: 1, waves: 1, nodes: { a: old } } } };
    const [view] = workflowsView(doc, { runs: { wf1: { gen: 1, def: { nodes: [{ id: "a", brief: "x" }] }, fp: {}, models: {} } } } as any);
    expect(view!.nodes[0]).toMatchObject({ id: "a", state: "queued", queuedAt: 15_000 });
    expect("waitsFor" in view!.nodes[0]!).toBe(false);
    // (Stage 11.9s, D600) a node's model, chosen at the start, "<provider>/<modelId>" (display-masked); none when not chosen
    expect("model" in view!.nodes[0]!).toBe(false);
    const TOKEN = `ghp_${"c".repeat(36)}`;
    const two: any = { next: 1, tick: 0, runs: { wf1: { gen: 1, round: 1, status: "running", createdAt: 1, waves: 1, nodes: { a: old, b: at({ state: "running" }) } } } };
    const [mv] = workflowsView(two, { runs: { wf1: { gen: 1, def: { nodes: [{ id: "a", brief: "x" }, { id: "b", brief: "y" }] }, fp: {}, models: { a: { provider: "anthropic", modelId: "claude-x", thinking: "high" }, b: { provider: "p", modelId: `m-${TOKEN}`, thinking: "off", other: true } } } } } as any);
    expect(mv!.nodes.map((n) => n.model)).toEqual(["anthropic/claude-x", "p/m-[REDACTED]"]);
    // (Stage 12.2c, D622) a node's brief: display-masked, its first NODE_BRIEF characters; none when empty
    const [bv] = workflowsView(two, { runs: { wf1: { gen: 1, def: { nodes: [{ id: "a", brief: `  use ${TOKEN} ${"w".repeat(700)}` }, { id: "b", brief: " " }] }, fp: {}, models: {} } } } as any);
    expect([bv!.nodes[0]!.brief!.startsWith("use [REDACTED] www"), bv!.nodes[0]!.brief!.length <= NODE_BRIEF, bv!.nodes[0]!.brief!.endsWith("…"), "brief" in bv!.nodes[1]!]).toEqual([true, true, true, false]);
    // every other line, byte for byte (the model reads them; Stage 11.0b changes the slot line only)
    const nd = { id: "a", brief: "x", dependsOn: ["p", "q"] };
    const lines = [
      nodeLine("a", at({ waitsFor: "scope", scopeWith: "b", queuedAt: 15_000 }), nd, "wf1", now),
      nodeLine("a", at({ waitsFor: "plan", queuedAt: 15_000 }), nd, "wf1", now),
      nodeLine("a", at({ waitsFor: "model", queuedAt: 15_000 }), nd, "wf1", now),
      nodeLine("a", at({ state: "completed", sessionId: "7", attempt: 2 }), nd, "wf1", now),
      nodeLine("a", at({ state: "running", sessionId: "7", startedAt: 10_000 }), nd, "wf1", now),
      nodeLine("a", at({ state: "held", sessionId: "7" }), nd, "wf1", now),
      nodeLine("a", at({ state: "pending" }), nd, "wf1", now),
      nodeLine("a", at({ state: "skipped", skippedFor: "p" }), nd, "wf1", now),
      nodeLine("a", at({ state: "failed", sessionId: "7", error: "boom", modelFailed: true }), nd, "wf1", now),
    ];
    expect(lines).toEqual([
      "- a: queued 5 s: after b (same files)",
      "- a: queued 5 s: plan mode: writes and checks wait for the plan's approval",
      "- a: queued 5 s: the run paused for a model failure",
      "- a: completed (session 7, attempt 2) -> .piayn/workflows/wf1/a.md",
      "- a: running (session 7), 10 s",
      "- a: held (session 7): the user stopped it",
      "- a: pending: needs p, q",
      "- a: skipped (needs p)",
      "- a: failed (session 7): boom [model or provider]",
    ]);
  });

  test("the report: one message, failures first, cut to its size; the footer names the files", async () => {
    const run: WorkflowRun = { name: "auth", gen: 1, round: 1, status: "failed", createdAt: 1, waves: 2, nodes: {
      a: { state: "completed", wave: 1, attempt: 1, output: "found 3 files" },
      b: { state: "failed", wave: 1, attempt: 1, error: "boom", modelFailed: true },
      c: { state: "skipped", wave: 2, attempt: 1, skippedFor: "b" },
    } };
    expect(workflowReportText("wf3", run, ["a", "b", "c"], "MODEL TEXT")).toBe([
      '[workflow wf3 "auth" ended with failures: 1 completed, 1 failed, 1 skipped] Results: .piayn/workflows/wf3/<node>.md',
      "- b failed: boom [MODEL_FAILED]", "- c skipped (needs b)", "- a: found 3 files",
      "MODEL TEXT When the user has fixed it, retry the failed nodes.",
    ].join("\n"));
    const many: WorkflowRun = { gen: 1, round: 1, status: "completed", createdAt: 1, waves: 1, nodes: {} };
    for (let i = 0; i < 32; i++) many.nodes[`n${i}`] = { state: "completed", wave: 1, attempt: 1, output: "y".repeat(600) };
    const text = workflowReportText("wf1", many, Object.keys(many.nodes), "");
    expect(text.length).toBeLessThanOrEqual(6000);
    expect(text).toStartWith("[workflow wf1 completed: 32/32 nodes] Results: .piayn/workflows/wf1/<node>.md\n");
    // (Stage 11.9s, D600) a completed run's report is a claim to check: no "no reply needed", the check sentence last
    const lines = text.split("\n");
    expect(lines.at(-2)).toMatch(/^- … \d+ more \(see their files and op status\)$/);
    expect(lines.at(-1)).toBe(WORKFLOW_CHECK);
    expect(text).not.toContain("no reply needed");
    const small: WorkflowRun = { name: "docs", gen: 1, round: 1, status: "completed", createdAt: 1, waves: 1, nodes: { a: { state: "completed", wave: 1, attempt: 1, output: "wrote it" } } };
    expect(workflowReportText("wf2", small, ["a"], "MODEL TEXT")).toBe(['[workflow wf2 "docs" completed: 1/1 nodes] Results: .piayn/workflows/wf2/<node>.md', "- a: wrote it", WORKFLOW_CHECK].join("\n"));
    // (Stage 13.3c) the last 5 notes, and how many earlier ones there were (in a record kept before too); still in its size
    const line = (o: Partial<WorkflowRun>, r = small) => workflowReportText("wf2", { ...r, ...o }, Object.keys(r.nodes), "").split("\n").at(-2);
    const notes = (n: number) => Array.from({ length: n }, (_, i) => `note ${i + 1}`);
    expect(line({ notes: notes(5) })).toBe("(note 1; note 2; note 3; note 4; note 5)");
    expect(line({ notes: notes(8) })).toBe("(3 earlier notes left out; note 4; note 5; note 6; note 7; note 8)");
    // (10 are kept: those gone before are counted too)
    const busy: WorkflowRun = { gen: 1, round: 1, status: "running", createdAt: 1, waves: 1, nodes: { a: { state: "running", wave: 1, attempt: 1, sessionId: "7" } } };
    for (let i = 0; i < 12; i++) await noteNodeFeedback({ doc: async () => ({ next: 1, tick: 0, runs: { wf2: busy } }) }, 1, { run: "wf2", node: "a", sessionId: "7" });
    expect(line({ notes: busy.notes, notesCut: busy.notesCut })).toStartWith("(7 earlier notes left out; node a was sent the user's feedback while it worked; ");
    expect(workflowReportText("wf1", { ...many, notes: notes(10).map((x) => x.padEnd(400, "z")), notesCut: 99 }, Object.keys(many.nodes), "").length).toBeLessThanOrEqual(6000);
    // (Stage 13.3c) a node that answered and whose result file was not written: the answer is in no file, so it is here
    const lost: WorkflowNode = { state: "failed", wave: 1, attempt: 1, sessionId: "7", error: "handoff_write_failed: cannot write b.md: no", output: "y".repeat(600) };
    const said = `failed: handoff_write_failed: cannot write b.md: no; its answer, saved in no file: ${"y".repeat(600)}`;
    expect(workflowReportText("wf3", { ...run, nodes: { ...run.nodes, b: lost } }, ["a", "b", "c"], "").split("\n")[1]).toBe(`- b ${said}`);
    expect(nodeLine("b", lost, undefined, "wf3", 0)).toBe(`- b: ${said.replace("failed", "failed (session 7)")}`);
    // the other ends keep their own last line (what to do), not the check sentence
    expect(workflowReportText("wf3", run, ["a", "b", "c"], "MODEL TEXT")).not.toContain(WORKFLOW_CHECK);
    expect(nodeFooter("wf3", "build", ["scan", "plan"])).toBe("[workflow wf3, node build: what you depend on is in .piayn/workflows/wf3/scan.md, .piayn/workflows/wf3/plan.md (read them first). Your final answer is saved as .piayn/workflows/wf3/build.md for the nodes after you. Notes, scripts and measurements may go in your scratch folder .piayn/workflows/wf3/build.scratch/ (always writable; the nodes after you do not read it).]");
  });
});

describe("over HTTP (stub server)", () => {
  test("a -> b and c: c at once, b after a; b reads a's file in the project's folder; one report; the files", async () => {
    const parent = await newSession(c);
    const t = await call(parent, wf("start", { name: "first", nodes: [
      { id: "a", brief: `alpha ${TAG}`, toolset: "read-only" },
      { id: "b", brief: 'STUB_TOOL:read {"path":".piayn/workflows/wf1/a.md"}', dependsOn: ["a"], toolset: "read-only" },
      { id: "c", brief: "gamma", writes: ["notes/c.md"] },
    ] }));
    expect(t.output).toStartWith('Started workflow wf1 "first": 3 nodes in 2 waves (a, c first).');
    const st = await until(parent, (s) => !s.busy && wfReports(s).length === 1 && s, 30_000);
    const [rep] = wfReports(st);
    expect(rep).toStartWith('[workflow wf1 "first" completed: 3/3 nodes] Results: .piayn/workflows/wf1/<node>.md');
    expect(rep).toEndWith(`\n${WORKFLOW_CHECK}`); // (Stage 11.9s, D600: what the parent got, as sent)
    expect(rep).toContain(`- a: stub reply: alpha ${TAG}`);
    // b started after a answered; c with a
    const a = kid(st, "wf1-a"), b = kid(st, "wf1-b"), cc = kid(st, "wf1-c");
    expect([a, b, cc].every(Boolean)).toBe(true);
    expect(b.askedAt).toBeGreaterThanOrEqual(a.answeredAt);
    expect(cc.askedAt).toBeLessThan(a.answeredAt + 1);
    // the files, and b read a's there (the read tool's result is in its answer)
    expect(readFileSync(join(folder(), ".piayn/workflows/wf1/a.md"), "utf8")).toBe(`stub reply: alpha ${TAG}`);
    expect(readFileSync(join(folder(), ".piayn/workflows/wf1/b.md"), "utf8")).toContain(`stub reply: alpha ${TAG}`);
    expect(existsSync(join(folder(), ".piayn/workflows/wf1/c.md"))).toBe(true);
    // b's message: the brief, then the server's line
    const bs = await state(b.id);
    expect(bs.items.find((x: any) => x.type === "subagent-message")?.text).toBe(`STUB_TOOL:read {"path":".piayn/workflows/wf1/a.md"}\n\n${nodeFooter("wf1", "b", ["a"])}`);
    expect(bs.subagentOf).toMatchObject({ sessionId: parent, name: "wf1-b", toolset: "read-only" });
    // status, from the parent
    const s1 = await call(parent, wf("status"));
    expect(s1.output).toBe('wf1 "first": completed, wave 2/2, 3/3 completed\nOperations: send, retry, cancel, amend (op guide has their form).');
    const s2 = await call(parent, wf("status", { run: "wf1" }));
    expect(s2.output.split("\n").slice(1)).toEqual([
      `- a: completed (session ${a.id}) -> .piayn/workflows/wf1/a.md`, `- b: completed (session ${b.id}) -> .piayn/workflows/wf1/b.md`, `- c: completed (session ${cc.id}) -> .piayn/workflows/wf1/c.md`,
      "Operations: retry, send, amend (op guide has their form).",
    ]);
    expect((await call(parent, wf("status", { run: "wf9" }))).output).toStartWith("no_such_workflow");
    // one report only, once nothing could send another
    await quiet(c, parent);
    expect(wfReports(await state(parent)).length).toBe(1);
  }, 60_000);

  test("a definition with problems starts nothing and says them all; overlapping writes run one after the other", async () => {
    const parent = await newSession(c);
    const bad = await call(parent, wf("start", { nodes: [{ id: "x", brief: "a", dependsOn: ["y"] }, { id: "y", brief: "b", dependsOn: ["x"], toolset: "read-only" }] }));
    expect(bad.isError ?? bad.status === "error").toBeTruthy();
    expect(bad.output).toContain("- writes_required: node x may change files");
    expect(bad.output).toContain("- cycle: the dependencies go round: x -> y -> x");
    expect((await call(parent, wf("status"))).output).toBe("No workflows.");
    await call(parent, wf("start", { nodes: [{ id: "p", brief: "STUB_LONG:150", writes: ["src/**"] }, { id: "q", brief: "STUB_LONG:150", writes: ["src/q.ts"] }] }));
    const st = await until(parent, (s) => !s.busy && wfReports(s).length === 1 && s, 30_000);
    const p = kid(st, "wf1-p"), q = kid(st, "wf1-q");
    expect(q.askedAt).toBeGreaterThanOrEqual(p.answeredAt);
  }, 60_000);

  test("a failed node blocks only those after it: they are skipped, the others finish, one report says so", async () => {
    const parent = await newSession(c);
    await call(parent, wf("start", { name: "breaks", nodes: [
      { id: "bad", brief: "STUB_FAIL:the build broke", toolset: "read-only" },
      { id: "after", brief: "x", dependsOn: ["bad"], toolset: "read-only" },
      { id: "fine", brief: "STUB_LONG:60", toolset: "read-only" },
    ] }));
    const st = await until(parent, (s) => !s.busy && wfReports(s).length === 1 && s, 30_000);
    const [rep] = wfReports(st);
    expect(rep.split("\n").slice(0, 4)).toEqual([
      '[workflow wf1 "breaks" ended with failures: 1 completed, 1 failed, 1 skipped] Results: .piayn/workflows/wf1/<node>.md',
      "- bad failed: the build broke", "- after skipped (needs bad)", expect.stringMatching(/^- fine: w1 w2 w3/),
    ]);
    expect(rep).toEndWith("Retry the nodes, or amend the definition.");
    expect(kid(st, "wf1-after")).toBeUndefined(); // never started
    expect(kid(st, "wf1-bad")).toMatchObject({ status: "failed", error: "the build broke" });
    await waitLog(srv, `session ${parent}: workflow wf1 node bad`);
  }, 60_000);

  test("no slots (Stage 10.9t, D552): beside two children, ten independent nodes all work at once and a spawn meanwhile starts; wf<n>- names are the workflows'", async () => {
    const parent = await newSession(c);
    const names = ["k0", "k1"];
    await send(c, parent, `STUB_CALLS:${JSON.stringify(names.map((n) => ["subagent", { action: "spawn", name: n, message: `job ${n}` }]))}`);
    await until(parent, (s) => !s.busy && (s.subagents ?? []).length === 2 && s.subagents.every((x: any) => x.status === "idle"));
    expect((await call(parent, { action: "spawn", name: "wf1-x", message: "x" })).output).toBe("Names starting wf<number>- belong to workflows' nodes: pick another name.");
    const held = gate(folder(), "no-slots");
    const ids = Array.from({ length: 10 }, (_, i) => `n${i}`);
    await call(parent, wf("start", { nodes: ids.map((id) => ({ id, brief: held.hold, toolset: "read-only" })) }));
    // every node at work together (their answers held until the checks are done): none queued
    await until(parent, (s) => ids.every((id) => kid(s, `wf1-${id}`)) && !s.busy);
    const status = (await call(parent, wf("status", { run: "wf1" }))).output;
    expect([status.includes("0/10 completed, 10 running"), status.includes("queued")]).toEqual([true, false]);
    // a spawn while they work starts (the thirteenth child)
    expect((await call(parent, { action: "spawn", name: "late", message: "x" })).output).toStartWith("Started late");
    held.open();
    const st = await until(parent, (s) => !s.busy && wfReports(s).length === 1 && s, 30_000);
    expect(wfReports(st)[0]).toStartWith("[workflow wf1 completed: 10/10 nodes");
  }, 60_000);
});

describe("Stage 5.2h: amend, retry, send, cancel; the routes and the state", () => {
  const post = (path: string, body: unknown) => c.post(path, body);
  test("amend reruns what changed and what is after it; a missing file fails the node after it (handoff_missing)", async () => {
    const parent = await newSession(c);
    const def = [{ id: "a", brief: "first", toolset: "read-only" }, { id: "b", brief: "second", dependsOn: ["a"], toolset: "read-only" }, { id: "c", brief: "third", toolset: "read-only" }];
    await call(parent, wf("start", { nodes: def }));
    let st = await until(parent, (s) => !s.busy && wfReports(s).length === 1 && s, 30_000);
    const ids = (s: any) => Object.fromEntries(["a", "b", "c"].map((n) => [n, kid(s, `wf1-${n}`)?.id]));
    const before = ids(st);
    const t = await call(parent, wf("amend", { run: "wf1", nodes: [def[0], def[1], { ...def[2], brief: "third, better" }] }));
    expect(t.output).toBe("Amended wf1: c runs again; 2 unchanged nodes keep their state. The report comes by itself; do not poll.");
    st = await until(parent, (s) => !s.busy && wfReports(s).length === 2 && s, 30_000);
    const after = ids(st);
    expect([after.a, after.b]).toEqual([before.a, before.b]);
    expect(after.c).not.toBe(before.c);
    expect(wfReports(st)[1]).toContain("- c: stub reply: third, better");
    // b's dependency file gone: amending b reruns it, and it fails before it starts
    const { rmSync } = await import("node:fs");
    rmSync(join(folder(), ".piayn/workflows/wf1/a.md"));
    await call(parent, wf("amend", { run: "wf1", nodes: [def[0], { ...def[1], brief: "second again" }, { ...def[2], brief: "third, better" }] }));
    st = await until(parent, (s) => !s.busy && wfReports(s).length === 3 && s, 30_000);
    expect(wfReports(st)[2]).toContain("- b failed: handoff_missing: .piayn/workflows/wf1/a.md is not there");
    // the state: the run as the browser gets it
    const run = st.workflows.find((r: any) => r.id === "wf1");
    expect(run).toMatchObject({ status: "failed", gen: 3, waves: { total: 2, current: 2 }, counts: { completed: 2, failed: 1, total: 3 } });
    expect(run.nodes.map((n: any) => [n.id, n.state, n.attempt, !!n.retryable])).toEqual([["a", "completed", 1, false], ["b", "failed", 2, true], ["c", "completed", 2, false]]);
  }, 90_000);

  test("a person's cancel and retry (the routes): the node is stopped, those after it skipped; the retry brings them back; the reports say who did it", async () => {
    const parent = await newSession(c);
    // (a works until the test opens its gate: before the retry, so the retried a ends at once)
    const work = gate(folder(), "again-a");
    await call(parent, wf("start", { name: "again", nodes: [{ id: "a", brief: `STUB_BASH:${work.cmd}`, writes: ["scratch/**"] }, { id: "b", brief: "after a", dependsOn: ["a"], toolset: "read-only" }] }));
    const a1 = await until(parent, (s) => kid(s, "wf1-a")?.id);
    await until(a1, (s) => s.busy);
    // the routes' refusals
    expect([(await c.get(`/api/sessions/${parent}/workflows/wf9`)).j.code, (await post(`/api/sessions/${parent}/workflows/wf1/cancel`, { nodes: ["zz"] })).j.code, (await post(`/api/sessions/${parent}/workflows/wf1/retry`, { nodes: "a" })).status]).toEqual(["no_such_workflow", "no_such_node", 400]);
    expect((await post(`/api/sessions/${parent}/workflows/wf1/retry`, { nodes: ["a"] })).j).toMatchObject({ code: "node_not_retryable" });
    const got = (await c.get(`/api/sessions/${parent}/workflows/wf1`)).j;
    expect([got.run.id, got.run.name, got.briefs]).toEqual(["wf1", "again", { a: `STUB_BASH:${work.cmd}`, b: "after a" }]);
    let r = await post(`/api/sessions/${parent}/workflows/wf1/cancel`, { nodes: ["a"] });
    expect([r.status, r.j.ok]).toEqual([200, true]);
    let st = await until(parent, (s) => !s.busy && wfReports(s).length === 1 && s, 30_000);
    expect(wfReports(st)[0].split("\n")).toEqual([
      '[workflow wf1 "again" ended with failures: 1 cancelled, 1 skipped] Results: .piayn/workflows/wf1/<node>.md',
      "- a cancelled", "- b skipped (needs a)", "(cancelled by the user: a)", "Retry the nodes, or amend the definition.",
    ]);
    expect((await state(a1)).busy).toBe(false);
    expect((await post(`/api/sessions/${parent}/workflows/wf1/cancel`, {})).j.code).toBe("workflow_ended");
    work.open();
    r = await post(`/api/sessions/${parent}/workflows/wf1/retry`, {});
    expect([r.status, r.j.ok]).toEqual([200, true]);
    st = await until(parent, (s) => !s.busy && wfReports(s).length === 2 && s, 30_000);
    expect(wfReports(st)[1]).toStartWith('[workflow wf1 "again" completed: 2/2 nodes');
    expect(wfReports(st)[1]).toContain("(retried by the user: a)");
    // a's retry ran in a new session; the old one stays
    expect(kid(st, "wf1-a").id).not.toBe(a1);
    expect((await state(a1)).subagentOf).toMatchObject({ sessionId: parent, workflow: { run: "wf1", node: "a" } });
  }, 90_000);

  test("send: steers a node at work, revives a finished one in its session, refuses one whose result is in use; cancel the whole run", async () => {
    const parent = await newSession(c);
    const work = gate(folder(), "send-a");
    await call(parent, wf("start", { nodes: [{ id: "a", brief: `STUB_BASH:${work.cmd}`, writes: ["scratch/**"] }, { id: "b", brief: "after", dependsOn: ["a"], toolset: "read-only" }, { id: "solo", brief: "alone", toolset: "read-only" }] }));
    const a = await until(parent, (s) => kid(s, "wf1-a")?.id);
    await until(a, (s) => s.busy);
    // its queue full: refused as the tool's text, its code kept (AU1 #12); the queue withdrawn
    for (let i = 0; i < 10; i++) await send(c, a, `q${i}`, { whenBusy: "followUp" });
    let t = await call(parent, wf("send", { run: "wf1", node: "a", message: "too many" }));
    expect([t.output, t.status]).toEqual(["Node a's queue of messages is full; wait for it, then send again.", "error"]);
    expect((await c.del(`/api/sessions/${a}/queue`)).j).toEqual({ withdrawn: 10 });
    t = await call(parent, wf("send", { run: "wf1", node: "a", message: "also say hi" }));
    expect(t.output).toBe("Sent to node a of wf1: it takes it at its next pause. Its answer stays the node's; the run's report comes by itself.");
    work.open();
    let st = await until(parent, (s) => !s.busy && wfReports(s).length === 1 && s, 30_000);
    expect((await state(a)).items.some((x: any) => x.type === "subagent-message" && x.text === "also say hi")).toBe(true);
    // a's result is in use by b: no revive; solo has none after it: revived in its own session
    expect((await call(parent, wf("send", { run: "wf1", node: "a", message: "again" }))).output).toStartWith("node_has_dependents");
    const solo = kid(st, "wf1-solo").id;
    t = await call(parent, wf("send", { run: "wf1", node: "solo", message: "one more thing" }));
    expect(t.output).toBe(`Node solo of wf1 starts again in its session (session ${solo}) with your message as its work. The run's report comes by itself.`);
    st = await until(parent, (s) => !s.busy && wfReports(s).length === 2 && s, 30_000);
    expect(wfReports(st)[1]).toContain("- solo: stub reply: one more thing");
    expect(kid(st, "wf1-solo").id).toBe(solo);
    // cancel all: the node at work stops, one report
    await call(parent, wf("start", { nodes: [{ id: "long", brief: `STUB_BASH:sleep 20.${TAG}`, writes: ["scratch/**"] }, { id: "then", brief: "x", dependsOn: ["long"], toolset: "read-only" }] }));
    const long = await until(parent, (s) => kid(s, "wf2-long")?.id);
    await until(long, (s) => s.busy);
    // amend refused while what it changes is at work
    expect((await call(parent, wf("amend", { run: "wf2", nodes: [{ id: "long", brief: "shorter", toolset: "read-only" }] }))).output).toStartWith("amend_running_node: long is at work");
    t = await call(parent, wf("cancel", { run: "wf2" }));
    expect(t.output).toBe("Cancelled workflow wf2; 1 node at work stopped. Finished nodes keep their results; the report comes by itself.");
    st = await until(parent, (s) => !s.busy && wfReports(s).length === 3 && s, 30_000);
    expect(wfReports(st)[2]).toStartWith("[workflow wf2 cancelled: 2 cancelled]");
    await until(long, (s) => !s.busy);
    await quiet(c, parent);
    expect(wfReports(await state(parent)).length).toBe(3);
  }, 90_000);
});

// (Stage 12.2e, D623) a person's feedback on a node: POST …/workflows/<run>/send (the feedback route's, key
// wf:<run>:<node>) — the op's send under a person's request id, followed in the parent's FeedbackDoc
describe("Stage 12.2e: a person's feedback on a workflow's node", () => {
  let n = 0;
  const fb = (parent: string, body: Record<string, unknown>) => c.post(`/api/sessions/${parent}/workflows/wf1/send`, { requestId: `wf-p${++n}`, ...body });
  const code = (r: { status: number; j: any }) => [r.status, r.j.code];
  const items = async (parent: string) => (await c.get(`/api/sessions/${parent}/feedback`)).j.items as any[];
  const ended = (parent: string, fid: number) => poll(`feedback ${fid} of ${parent} ended`, async () => (await items(parent)).find((i) => i.id === fid && i.state !== "sent" && i.state !== "held"), { ms: 30_000 });
  const node = (s: any, id: string) => s.workflows?.find((r: any) => r.id === "wf1")?.nodes.find((x: any) => x.id === id);

  test("at work: steered in, its answer followed; ended: run again in its session as a new attempt, unless a node after it used its result; the report says so; to the main agent instead", async () => {
    const parent = await newSession(c);
    const work = gate(folder(), "person-a");
    await call(parent, wf("start", { nodes: [{ id: "a", brief: `STUB_BASH:${work.cmd}`, writes: ["scratch/**"] }, { id: "b", brief: "after", dependsOn: ["a"], toolset: "read-only" }, { id: "solo", brief: "alone", toolset: "read-only" }] }));
    const a = await until(parent, (s) => kid(s, "wf1-a")?.id);
    await until(a, (s) => s.busy);
    expect(code(await fb(parent, { node: "b", text: "x" }))).toEqual([409, "feedback_node_not_started"]);
    expect(code(await fb(parent, { node: "zz", text: "x" }))).toEqual([404, "feedback_no_node"]);
    // at work: its follower steers it in (a person's request id, D332); the node's answer is the feedback's
    let r = await fb(parent, { node: "a", text: "also say hi" });
    expect([r.status, r.j.key, r.j.delivery, r.j.target]).toEqual([202, "wf:wf1:a", "steer", { kind: "workflow", name: "a", run: "wf1", sessionId: a }]);
    await until(a, (s) => s.items.some((x: any) => x.queued)); // (in its queue: noted for the report as it went, Stage 13.1p)
    work.open();
    let st = await until(parent, (s) => !s.busy && wfReports(s).length === 1 && s, 30_000);
    expect(wfReports(st)[0]).toContain("(node a was sent the user's feedback while it worked)");
    let it = await ended(parent, r.j.id);
    expect([it.state, it.target, it.answer.sessionId]).toEqual(["answered", { kind: "workflow", name: "a", run: "wf1", sessionId: a }, a]);
    expect(it.takenAfter).toBe("bash"); // (it joined the node's work, so the run's report is all the parent is told: Stage 13.2d, checked below)
    expect((await state(a)).items.filter((x: any) => x.type === "feedback").map((x: any) => [x.text, x.fromId])).toEqual([["also say hi", parent]]);
    expect(st.items.filter((x: any) => x.type === "feedback").map((x: any) => x.to)).toEqual([{ kind: "workflow", name: "a", run: "wf1", sessionId: a }]);
    // a's result is in use by b; an ended node takes feedback only to run again
    expect(code(await fb(parent, { node: "a", text: "again" }))).toEqual([409, "node_has_dependents"]);
    expect(code(await fb(parent, { node: "solo", text: "x", redo: false }))).toEqual([409, "feedback_node_redo_only"]);
    // solo ended with none after it: a new attempt in its own session, the feedback its work
    const solo = kid(st, "wf1-solo").id;
    r = await fb(parent, { node: "solo", text: "one more thing" });
    expect([r.status, r.j.delivery, r.j.reopened, r.j.target]).toEqual([202, "rerun", true, { kind: "workflow", name: "solo", run: "wf1", sessionId: solo }]);
    expect((await fb(parent, { node: "solo", text: "one more thing", requestId: `wf-p${n}` })).j).toMatchObject({ id: r.j.id, again: true });
    st = await until(parent, (s) => !s.busy && wfReports(s).length === 2 && s, 30_000);
    expect(st.items.filter((x: any) => x.type === "subagent-report" && String(x.text).includes("the user's feedback on node a of")).length).toBe(0);
    expect(wfReports(st)[1]).toContain("- solo: stub reply: [piayn] The user's feedback on the work you were given (workflow wf1 node solo): one more thing");
    expect(wfReports(st)[1]).toContain("(node solo ran again on the user's feedback)");
    expect([node(st, "solo").attempt, node(st, "solo").sessionId, kid(st, "wf1-solo").id]).toEqual([2, solo, solo]);
    it = await ended(parent, r.j.id);
    expect([it.state, it.reopened, it.answer.text.startsWith("stub reply: [piayn] The user's feedback on the work you were given (workflow wf1 node solo)")]).toEqual(["answered", true, true]);
    expect((await state(solo)).items.filter((x: any) => x.type === "feedback").map((x: any) => [x.text, x.reopened])).toEqual([["one more thing", true]]);
    // the alternative a refusal offers: this session's agent, told the node and run
    r = await c.post(`/api/sessions/${parent}/feedback`, { key: "wf:wf1:a", text: "rethink a", to: "main", requestId: "wf-main" });
    expect([r.status, r.j.target, r.j.toMain]).toEqual([202, { kind: "me", sessionId: parent }, true]);
    it = await ended(parent, r.j.id);
    expect(it.answer.text).toStartWith("stub reply: [piayn] The user's feedback on workflow wf1 node a, sent to you instead: rethink a");
  }, 90_000);

  test("(Stage 13.3c) its result file cannot be written: the run's report and op status have the answer the feedback joined, told once", async () => {
    const parent = await newSession(c);
    const work = gate(folder(), "person-stuck");
    mkdirSync(join(folder(), ".piayn/workflows/wf1/stuck.md"), { recursive: true }); // (a folder where its file goes)
    await call(parent, wf("start", { nodes: [{ id: "stuck", brief: `STUB_BASH:${work.cmd}`, writes: ["scratch/**"] }] }));
    const a = await until(parent, (s) => kid(s, "wf1-stuck")?.id);
    await until(a, (s) => s.items.some((x: any) => x.type === "tool" && x.status === "running"));
    const r = await fb(parent, { node: "stuck", text: "this too" });
    expect(r.status).toBe(202);
    await until(a, (s) => s.items.some((x: any) => x.queued));
    work.open();
    const it = await ended(parent, r.j.id);
    expect([it.state, it.takenAfter]).toEqual(["answered", "bash"]);
    await until(parent, (s) => !s.busy && wfReports(s).length === 1, 30_000);
    // (a turn later: nothing more came)
    const status = await call(parent, wf("status", { run: "wf1" }));
    const said = "handoff_write_failed: stuck.md is not a plain file; its answer, saved in no file: stub reply: [piayn] The user's feedback on the work you were given (workflow wf1 node stuck): this too\n";
    expect(status.output).toContain(`- stuck: failed (session ${a}): ${said}`);
    const told = (await state(parent)).items.filter((x: any) => x.type === "subagent-report");
    expect(told.length).toBe(1);
    expect(told[0].text).toStartWith(`[workflow wf1 ended with failures: 1 failed] Results: .piayn/workflows/wf1/<node>.md\n- stuck failed: ${said}`);
  }, 60_000);

  test("(Stage 13.2u) held by a person's Stop of the node at its tool call, sent later: its answer is told once, by itself", async () => {
    const parent = await newSession(c);
    const work = gate(folder(), "person-held");
    await call(parent, wf("start", { nodes: [{ id: "a", brief: `STUB_BASH:${work.cmd}`, writes: ["scratch/**"] }] }));
    const a = await until(parent, (s) => kid(s, "wf1-a")?.id);
    await until(a, (s) => s.items.some((x: any) => x.type === "tool" && x.status === "running"));
    const r = await fb(parent, { node: "a", text: "and this" });
    expect(r.status).toBe(202);
    await until(parent, async () => (await items(parent))[0].state === "sent" && (await state(a)).items.some((x: any) => x.queued));
    expect((await c.post(`/api/sessions/${a}/abort`, {})).status).toBe(200);
    await until(parent, (s) => !s.busy && wfReports(s).length === 1, 30_000);
    expect((await c.post(`/api/sessions/${a}/held`, { action: "send" })).j.sent).toBe(1);
    const it = await ended(parent, r.j.id);
    expect([it.state, it.takenAfter]).toEqual(["answered", "bash"]);
    const st = await until(parent, (s) => { const n = s.items.filter((x: any) => x.type === "subagent-report" && String(x.text).startsWith("[subagent wf1-a answered the user's feedback on node a of workflow wf1")); return !s.busy && n.length && { n: n.length, runs: wfReports(s).length }; });
    expect(st).toEqual({ n: 1, runs: 1 });
    work.open();
  }, 60_000);

  test("a to-do node handed to a node follows it (D614): its feedback runs that node again and reopens the step; cancelled before it starts, the feedback ends stopped", async () => {
    const parent = await newSession(c);
    await call(parent, wf("start", { nodes: [{ id: "w", brief: "write it", writes: ["scratch/**"] }] }));
    await until(parent, (s) => !s.busy && wfReports(s).length === 1, 30_000);
    await tool(c, parent, "todo", { set: [{ id: "t", title: "write", by: { workflow: "wf1", node: "w" }, state: "done" }, { id: "u", title: "whole", by: { workflow: "wf1" } }] });
    expect(code(await c.post(`/api/sessions/${parent}/feedback`, { key: "todo:u", text: "x", requestId: "td0" }))).toEqual([409, "feedback_workflow_run"]);
    // (plan mode holds a writing node: it waits, not started, until the cancel)
    expect((await c.post(`/api/sessions/${parent}/plan`, { on: true })).status).toBe(200);
    const r = await c.post(`/api/sessions/${parent}/feedback`, { key: "todo:t", text: "write it again", requestId: "td1" });
    expect([r.status, r.j.delivery, r.j.target.kind, r.j.target.name]).toEqual([202, "rerun", "workflow", "w"]);
    let st = await until(parent, (s) => node(s, "w")?.waitsFor === "plan" && s);
    expect((st.progress?.nodes ?? []).find((x: any) => x.id === "t")?.state).toBe("open");
    expect((await c.post(`/api/sessions/${parent}/workflows/wf1/cancel`, { nodes: ["w"] })).status).toBe(200);
    const it = await ended(parent, r.j.id);
    expect([it.key, it.state, it.why]).toEqual(["todo:t", "stopped", "the node was cancelled"]);
    st = await until(parent, (s) => s.feedback?.["todo:t"] && s);
    expect(st.feedback["todo:t"]).toEqual({ open: 0, answered: 0 });
    expect(code(await c.post(`/api/sessions/${parent}/feedback`, { key: "todo:t", text: "x", requestId: "td2" }))).toEqual([409, "feedback_node_cancelled"]);
  }, 60_000);
});

describe("Stage 5.2i: plan mode, the writes guard, the subagent actions and the section, deletes, a person's Stop", () => {
  test("plan mode: a writing node is refused, read-only ones start; the guard keeps write and edit inside a node's writes", async () => {
    const parent = await newSession(c);
    expect((await c.post(`/api/sessions/${parent}/plan`, { on: true })).status).toBe(200);
    let t = await call(parent, wf("start", { nodes: [{ id: "w", brief: "x", writes: ["a.txt"] }] }));
    expect(t.output).toBe("plan_mode: plan mode is on: every node must be toolset read-only, without checks, until the user approves the plan.");
    t = await call(parent, wf("start", { nodes: [{ id: "v", brief: "x", toolset: "read-only", checks: ["bun run t x"] }] })); // (Stage 12.6e, D653)
    expect(t.output).toStartWith("plan_mode: ");
    t = await call(parent, wf("start", { nodes: [{ id: "look", brief: "just look", toolset: "read-only" }] }));
    expect(t.output).toStartWith("Started workflow wf1");
    await until(parent, (s) => !s.busy && wfReports(s).length === 1, 30_000);
    expect((await c.post(`/api/sessions/${parent}/plan`, { on: false })).status).toBe(200);
    await call(parent, wf("start", { nodes: [
      { id: "out", brief: 'STUB_TOOL:write {"path":"elsewhere.txt","content":"no"}', writes: ["notes/**"] },
      { id: "in", brief: 'STUB_TOOL:write {"path":"notes/in.md","content":"yes"}', writes: ["notes/in.md"] },
    ] }));
    const st = await until(parent, (s) => !s.busy && wfReports(s).length === 2 && s, 30_000);
    expect(wfReports(st)[1]).toContain("- out: tool finished: <harness>\n".replace("\n", " ").slice(0, 30));
    expect(wfReports(st)[1]).toContain("This is node out of workflow wf2: it changes only its writes (notes/**), from its folder. elsewhere.txt is not one of them");
    expect([existsSync(join(folder(), "elsewhere.txt")), readFileSync(join(folder(), "notes/in.md"), "utf8")]).toEqual([false, "yes"]);
    await waitLog(srv, ": writes"); // (Stage 5.6j: the guard's reason, one for nodes and subagents)
  }, 60_000);

  test("message and stop refuse a node (the workflow action is its way); list names its run; the section leaves nodes out", async () => {
    const parent = await newSession(c);
    const check = `echo node > node-check-${TAG}.txt`;
    await call(parent, wf("start", { nodes: [{ id: "x", brief: "hello", toolset: "read-only", checks: [check] }] }));
    const st = await until(parent, (s) => !s.busy && wfReports(s).length === 1 && s, 30_000);
    const x = kid(st, "wf1-x").id;
    // (Stage 12.6e, D653) its checks: the exact command passes its read_only guard (a redirect: else blocked)
    await send(c, x, `STUB_BASH:${check}`);
    await poll("the node's check ran", async () => existsSync(join(folder(), `node-check-${TAG}.txt`)), { ms: 15_000, every: 50 });
    await until(x, (s) => !s.busy);
    expect((await call(parent, { action: "message", name: "wf1-x", message: "more" })).output).toBe("wf1-x is node x of workflow wf1: use the workflow action (op send to give it more, op cancel to stop it).");
    expect((await call(parent, { action: "stop", name: "wf1-x" })).output).toStartWith("wf1-x is node x of workflow wf1");
    expect((await call(parent, { action: "list", name: "all" })).output).toBe(`wf1-x (session ${x}, read-only, workflow wf1, node x): idle`);
    await send(c, parent, "STUB_SECTION:subagents");
    expect(await until(parent, (s) => !s.busy && [...s.items].reverse().find((i: any) => i.type === "assistant")?.text)).toBe("subagents=(none)");
  }, 60_000);

  test("a node's session deleted while it works fails the node; deleting the parent deletes every node session, earlier attempts too", async () => {
    const parent = await newSession(c);
    await call(parent, wf("start", { nodes: [{ id: "gone", brief: `STUB_BASH:sleep 20.${TAG}`, writes: ["scratch/**"] }, { id: "after", brief: "x", dependsOn: ["gone"], toolset: "read-only" }] }));
    const g1 = await until(parent, (s) => kid(s, "wf1-gone")?.id);
    await until(g1, (s) => s.busy);
    expect((await c.post(`/api/sessions/${g1}/delete`, {})).status).toBe(200);
    let st = await until(parent, (s) => !s.busy && wfReports(s).length === 1 && s, 30_000);
    expect(wfReports(st)[0]).toContain("- gone failed: its session was deleted");
    // a retry: a new session; the parent's delete takes it and the deleted one's place
    await call(parent, wf("amend", { run: "wf1", nodes: [{ id: "gone", brief: "quick now", toolset: "read-only" }, { id: "after", brief: "x", dependsOn: ["gone"], toolset: "read-only" }] }));
    st = await until(parent, (s) => !s.busy && wfReports(s).length === 2 && s, 30_000);
    const g2 = kid(st, "wf1-gone").id, after = kid(st, "wf1-after").id;
    expect(g2).not.toBe(g1);
    // once more: g2 is an earlier attempt now, in no record
    await call(parent, wf("amend", { run: "wf1", nodes: [{ id: "gone", brief: "quick again", toolset: "read-only" }, { id: "after", brief: "x", dependsOn: ["gone"], toolset: "read-only" }] }));
    st = await until(parent, (s) => !s.busy && wfReports(s).length === 3 && s, 30_000);
    const g3 = kid(st, "wf1-gone").id;
    expect([g3 !== g2, (await c.get(`/api/sessions/${g2}/state`)).status]).toEqual([true, 200]);
    expect((await c.post(`/api/sessions/${parent}/delete`, {})).status).toBe(200);
    for (const id of [g2, g3, after]) await poll(`${id} gone`, async () => (await c.get(`/api/sessions/${id}/state`)).status === 404, { ms: 15_000, every: 50 });
  }, 60_000);

  test("(D577) a node run 7 times: the parent's delete takes every attempt's session to the trash, those beyond the 5 kept in attempts too", async () => {
    const parent = await newSession(c);
    const ids: string[] = [];
    const node = (k: number) => ({ nodes: [{ id: "a", brief: `try ${k}`, toolset: "read-only" }] });
    await call(parent, wf("start", node(0)));
    let st = await until(parent, (s) => !s.busy && wfReports(s).length === 1 && s, 30_000);
    ids.push(kid(st, "wf1-a").id);
    for (let k = 1; k <= 6; k++) {
      await call(parent, wf("amend", { run: "wf1", ...node(k) }));
      st = await until(parent, (s) => !s.busy && wfReports(s).length === k + 1 && s, 30_000);
      ids.push(kid(st, "wf1-a").id);
    }
    expect(new Set(ids).size).toBe(7);
    expect((await c.post(`/api/sessions/${parent}/delete`, {})).status).toBe(200);
    for (const id of ids) await poll(`${id} gone`, async () => (await c.get(`/api/sessions/${id}/state`)).status === 404, { ms: 15_000, every: 50 });
    const trash = (await c.get("/api/trash")).j.items as any[];
    for (const id of ids) expect(trash.find((it) => it.id === id)?.by).toBe(parent);
  }, 120_000);

  test("(D575) an ended run kept no more takes its nodes' records along; the parent's delete still takes every attempt's session to the trash, its restore brings them back", async () => {
    const parent = await newSession(c);
    const ids = new Set<string>();
    // wf1: 32 nodes; n0 amended once, so its first session is an earlier attempt
    const def = Array.from({ length: 32 }, (_, i) => ({ id: `n${i}`, brief: `node ${i}`, toolset: "read-only" }));
    await call(parent, wf("start", { nodes: def }));
    let st = await until(parent, (s) => !s.busy && wfReports(s).length === 1 && s, 60_000);
    for (const n of def) ids.add(kid(st, `wf1-${n.id}`).id);
    await call(parent, wf("amend", { run: "wf1", nodes: [{ ...def[0]!, brief: "node 0 again" }, ...def.slice(1)] }));
    st = await until(parent, (s) => !s.busy && wfReports(s).length === 2 && s, 30_000);
    ids.add(kid(st, "wf1-n0").id);
    expect(ids.size).toBe(33);
    // wf2..wf19, one node each: wf18's start drops wf1 (17 ended runs), wf19's wf2
    const records: number[] = [];
    for (let k = 2; k <= 19; k++) {
      await call(parent, wf("start", { nodes: [{ id: "x", brief: `run ${k}`, toolset: "read-only" }] }));
      st = await until(parent, (s) => !s.busy && wfReports(s).length === k + 1 && s, 30_000);
      if (k >= 18) records.push(st.subagents.length);
    }
    expect(st.workflows.map((r: any) => r.id)).toEqual(Array.from({ length: 17 }, (_, i) => `wf${i + 3}`));
    expect(records).toEqual([17, 17]);
    expect(st.subagents.some((s: any) => s.name.startsWith("wf1-"))).toBe(false);
    // the nodes' sessions were left alone; the parent's delete takes them all, by it
    for (const id of ids) expect((await c.get(`/api/sessions/${id}/state`)).status).toBe(200);
    expect((await c.post(`/api/sessions/${parent}/delete`, {})).status).toBe(200);
    for (const id of ids) await poll(`${id} gone`, async () => (await c.get(`/api/sessions/${id}/state`)).status === 404, { ms: 15_000, every: 50 });
    const trash = (await c.get("/api/trash")).j.items as any[];
    for (const id of ids) expect(trash.find((it) => it.id === id)?.by).toBe(parent);
    const back = await c.post(`/api/trash/${parent}/restore`, {});
    expect(back.status).toBe(200);
    expect(back.j.restored).toEqual(expect.arrayContaining([parent, ...ids]));
    for (const id of ids) expect((await c.get(`/api/sessions/${id}/state`)).status).toBe(200);
  }, 180_000);

  test("a person's Stop holds a node's brief: the run pauses with one report; sent, it goes on and ends with one more", async () => {
    const parent = await newSession(c);
    await call(parent, wf("start", { nodes: [{ id: "solo", brief: "first", writes: ["scratch/**"] }] }));
    let st = await until(parent, (s) => !s.busy && wfReports(s).length === 1 && s, 30_000);
    const solo = kid(st, "wf1-solo").id;
    // a person keeps its session busy; the agent's send revives the node, whose brief waits in that queue
    await send(c, solo, `STUB_BASH:sleep 20.${TAG}`);
    await until(solo, (s) => s.busy && s.items.some((x: any) => x.type === "tool" && x.status === "running"));
    // (Stage 6.1o) the brief works on a command until the test opens its gate, so the run is seen at work again once sent
    const again = gate(folder(), "held-solo");
    await call(parent, wf("send", { run: "wf1", node: "solo", message: `STUB_BASH:${again.cmd}` }));
    let abort: any;
    await poll("a held brief", async () => (abort = (await c.post(`/api/sessions/${solo}/abort`, {})).j).held >= 1, { every: 100, last: () => abort });
    st = await until(parent, (s) => !s.busy && wfReports(s).length === 2 && s, 30_000);
    expect(wfReports(st)[1]).toStartWith("[workflow wf1 paused: the user stopped node solo; the rest waits for it; the final report comes by itself]");
    expect(st.workflows.find((r: any) => r.id === "wf1")).toMatchObject({ status: "paused", pauseWhy: "held" });
    await until(solo, (s) => !s.busy);
    expect((await c.post(`/api/sessions/${solo}/held`, { action: "send" })).j).toEqual({ sent: 1 });
    // sent: the node runs again before its brief is answered (Stage 6.1o: the held brief's Send wakes its node task)
    st = await until(parent, (s) => { const r = s.workflows?.find((x: any) => x.id === "wf1"); return r?.status === "running" && r.nodes.find((n: any) => n.id === "solo")?.state === "running" && s; });
    expect(wfReports(st).length).toBe(2);
    again.open();
    st = await until(parent, (s) => !s.busy && wfReports(s).length === 3 && s, 30_000);
    expect(wfReports(st)[2]).toStartWith("[workflow wf1 completed: 1/1 nodes");
  }, 60_000);
});

// (Stage 5.2i: a stalled node is told once per run, its parent gets one workflow report naming the node: in
// tests/stall-watch.test.ts "over HTTP (stub server)", on its server with the short stall times)

describe("Stage 5.2j: the guide on demand", () => {
  test("op guide returns the guide; a start before it is refused once (guide_first); a node cannot start a workflow", async () => {
    const { WORKFLOW_GUIDE } = await import("../src/workflow-guide.ts");
    const parent = await newSession(c);
    const def = { nodes: [{ id: "n", brief: `STUB_TOOL:subagent ${JSON.stringify(wf("guide"))}`, toolset: "read-only" }] };
    let t = await raw(parent, wf("start", def));
    expect(t.output).toBe('guide_first: read the workflow guide first (op guide), then send this again, or {op: "start", patch: []} to start what you sent (it is kept 30 minutes).');
    expect((await raw(parent, wf("status"))).output).toBe("No workflows.");
    t = await raw(parent, wf("guide"));
    expect(t.output).toBe(WORKFLOW_GUIDE);
    t = await raw(parent, wf("start", def));
    expect(t.output).toStartWith("Started workflow wf1");
    const st = await until(parent, (s) => !s.busy && wfReports(s).length === 1 && s, 30_000);
    // the node asked for the guide itself: it has no subagent tool (one level of subagents)
    expect(wfReports(st)[0]).toContain("- n: tool finished: <harness> [error] Tool subagent is not available");
    expect((await raw(parent, wf("status"))).output.split("\n")).toEqual(['wf1: completed, wave 1/1, 1/1 completed', "Operations: send, retry, cancel, amend (op guide has their form)."]);
    // a session refused once is not refused again (its first try cost one round trip)
    const other = await newSession(c);
    expect((await raw(other, wf("start", def))).output).toStartWith("guide_first");
    expect((await raw(other, wf("start", def))).output).toStartWith("Started workflow wf1");
  }, 60_000);
});

describe("Stage 12.0e (D613): check, a patch over a refused definition, common, the scratch folder", () => {
  test("check starts nothing; a refused definition is kept: a patch of the nodes to fix starts it; after the start none is kept", async () => {
    const parent = await newSession(c);
    // (guide_first keeps what it refused: a patch of nothing sends it as it was)
    const first = await raw(parent, wf("start", { nodes: [{ id: "solo", brief: "hello", toolset: "read-only" }] }));
    expect(first.output).toBe('guide_first: read the workflow guide first (op guide), then send this again, or {op: "start", patch: []} to start what you sent (it is kept 30 minutes).');
    guided.add(parent);
    await raw(parent, wf("guide"));
    expect((await raw(parent, wf("start", { patch: [] }))).output).toStartWith("Started workflow wf1: 1 nodes in 1 wave (solo first).");
    await until(parent, (s) => !s.busy && wfReports(s).length === 1, 30_000);
    // a definition with two problems: check says them, starts nothing
    const bad = { name: "perf", nodes: [
      { id: "look", brief: "look around" },
      { id: "fix", brief: "fix it", writes: [".piayn/workflows/perf/**"], dependsOn: ["look"] },
      { id: "tell", brief: "say it", toolset: "read-only", dependsOn: ["fix"] },
    ] };
    const checked = await call(parent, wf("check", bad));
    expect(checked.isError ?? checked.status === "error").toBeTruthy();
    expect(checked.output.split("\n")).toEqual([
      "The workflow would not start:",
      "- writes_required: node look may change files: name them in writes, or make it toolset read-only (its scratch folder stays writable)",
      '- bad_glob: node fix\'s write ".piayn/workflows/perf/**": .piayn/ is the server\'s; a node\'s notes and scripts go in its scratch folder (.piayn/workflows/<run>/<node>.scratch/), writable without writes',
      FIX_PATCH,
    ]);
    expect((await call(parent, wf("status"))).output.split("\n")[0]).toStartWith("wf1: completed");
    // start refuses it the same way; a patch of the two nodes (and a third problem) is checked as a whole again
    expect((await call(parent, wf("start", bad))).output.split("\n").at(-1)).toBe(FIX_PATCH);
    const again = await call(parent, wf("start", { patch: [{ id: "look", toolset: "read-only" }, { id: "fix", writes: ["notes/fix.md"], thinking: "loud" }] }));
    expect(again.output.split("\n").slice(1, -1)).toEqual([expect.stringMatching(/^- bad_thinking: node fix's thinking "loud": one of /)]);
    const t = await call(parent, wf("check", { patch: [{ id: "fix", thinking: null }] }));
    expect(t.output).toBe('ok: workflow "perf" would start: 3 nodes in 3 waves (look first). Nothing started: {op: "start", patch: []} starts it as checked (kept 30 minutes).');
    expect(t.isError).toBeFalsy();
    expect((await call(parent, wf("start", { patch: [] }))).output).toStartWith('Started workflow wf2 "perf": 3 nodes in 3 waves (look first).');
    const st = await until(parent, (s) => !s.busy && wfReports(s).length === 2 && s, 30_000);
    expect(st.workflows.find((r: any) => r.id === "wf2").nodes.map((n: any) => [n.id, n.toolset ?? "all", n.writes])).toEqual([["look", "read-only", []], ["fix", "all", ["notes/fix.md"]], ["tell", "read-only", []]]);
    // started: nothing is kept any more; nodes and patch together are refused
    const none = await call(parent, wf("start", { patch: [{ id: "look", brief: "x" }] }));
    expect([none.output, none.isError ?? none.status === "error"]).toEqual(["no_draft: no refused or checked definition is kept (one is kept 30 minutes, until a start): send the whole definition.", true]);
    expect((await call(parent, wf("check", { nodes: [ro0], patch: [] }))).output).toStartWith("bad_workflow: send nodes or patch, not both");
  }, 60_000);

  test("common goes before every node's brief; a node writes its scratch folder (a read-only one too), not another's nor outside its writes", async () => {
    const parent = await newSession(c);
    const scratch = (node: string, f: string) => `.piayn/workflows/wf1/${node}.scratch/${f}`;
    const wrote = (path: string, content: string) => `STUB_TOOL:write ${JSON.stringify({ path, content })}`;
    await call(parent, wf("start", { name: "notes", nodes: [
      { id: "look", brief: wrote(scratch("look", "m.txt"), "measured"), toolset: "read-only" },
      { id: "peek", brief: wrote("notes/peek.md", "no"), toolset: "read-only" },
      { id: "work", brief: wrote(scratch("look", "x.txt"), "no"), writes: ["notes/**"] },
      { id: "keep", brief: wrote(join(folder(), scratch("keep", "deep/k.txt")), "kept"), writes: ["notes/**"] },
    ] }));
    let st = await until(parent, (s) => !s.busy && wfReports(s).length === 1 && s, 30_000);
    const [rep] = wfReports(st);
    expect(readFileSync(join(folder(), scratch("look", "m.txt")), "utf8")).toBe("measured");
    expect(readFileSync(join(folder(), scratch("keep", "deep/k.txt")), "utf8")).toBe("kept");
    expect(rep).toContain("This session is read-only: The write tool can change things, so it is blocked.");
    expect(rep).toContain(`This is node work of workflow wf1: it changes only its writes (notes/**), from its folder. ${scratch("look", "x.txt")} is not one of them`);
    expect([existsSync(join(folder(), "notes/peek.md")), existsSync(join(folder(), scratch("look", "x.txt")))]).toEqual([false, false]);
    // every node's folder is made at its start, used or not; the footer names it
    expect(existsSync(join(folder(), ".piayn/workflows/wf1/peek.scratch"))).toBe(true);
    const peek = await state(kid(st, "wf1-peek").id);
    expect(peek.items.find((x: any) => x.type === "subagent-message")?.text).toEndWith(`\n\n${nodeFooter("wf1", "peek", [])}`);
    expect(nodeFooter("wf1", "peek", [])).toContain("your scratch folder .piayn/workflows/wf1/peek.scratch/");
    // common: before each brief, once in the definition
    await call(parent, wf("start", { common: `Shared rules ${TAG}.`, nodes: [{ id: "one", brief: "first", toolset: "read-only" }, { id: "two", brief: "second", toolset: "read-only", dependsOn: ["one"] }] }));
    st = await until(parent, (s) => !s.busy && wfReports(s).length === 2 && s, 30_000);
    for (const id of ["one", "two"]) {
      const s = await state(kid(st, `wf2-${id}`).id);
      expect(s.items.find((x: any) => x.type === "subagent-message")?.text).toBe(`Shared rules ${TAG}.\n\n${id === "one" ? "first" : "second"}\n\n${nodeFooter("wf2", id, id === "two" ? ["one"] : [])}`);
    }
    expect(readFileSync(join(folder(), ".piayn/workflows/wf2/one.md"), "utf8")).toBe(`stub reply: Shared rules ${TAG}.\n\nfirst`);
  }, 60_000);
});

describe("Stage 5.2l: Running now, the board, Priority", () => {
  test("Running now has the run's line, the board its nodes' run; a failed node needs someone only once its run is over", async () => {
    const parent = await newSession(c);
    const work = gate(folder(), "board-slow");
    await call(parent, wf("start", { name: "board run", nodes: [
      { id: "slow", brief: `STUB_BASH:${work.cmd}`, writes: ["scratch/**"] },
      { id: "bad", brief: "STUB_FAIL:it broke", toolset: "read-only" },
    ] }));
    const slow = await until(parent, (s) => kid(s, "wf1-slow")?.id);
    await until(slow, (s) => s.busy);
    await until(parent, (s) => s.workflows?.[0]?.nodes.find((n: any) => n.id === "bad")?.state === "failed");
    // under way (slow is held by its gate): Running now's line, the board's node, and no need yet for the failed node
    // (the parent's own run may be over by now: it is on both once its children's work is seen, so wait for that)
    const listedIn = (path: string) => poll(`${parent} in ${path}`, async () => (await c.get(path)).j.sessions.find((x: any) => x.id === parent));
    const rn = await listedIn("/api/running");
    expect(rn.workflows).toEqual([{ run: "wf1", name: "board run", wave: 1, waves: 1, done: 0, total: 2, running: 1, failed: 1, status: "running" }]);
    const board = await listedIn("/api/subagents/board");
    expect(board.agents.find((a: any) => a.name === "wf1-slow").workflow).toEqual({ run: "wf1", node: "slow", attempt: 1 });
    const row = async () => (await c.get("/api/sessions")).j.sessions.find((x: any) => x.id === parent);
    expect((await row()).failedAgents).toBeUndefined();
    work.open();
    // over: the failed node needs someone; a retry takes that back
    await until(parent, (s) => !s.busy && wfReports(s).length === 1, 30_000);
    let listed: any;
    await poll("wf1-bad needs someone", async () => ((listed = await row()).failedAgents ?? []).includes("wf1-bad"), { every: 50, last: () => listed });
    expect((await c.get("/api/running")).j.sessions.find((x: any) => x.id === parent)?.workflows).toBeUndefined();
    // amended so it works: it runs again, and once it completed it needs nobody
    await call(parent, wf("amend", { run: "wf1", nodes: [{ id: "slow", brief: `STUB_BASH:${work.cmd}`, writes: ["scratch/**"] }, { id: "bad", brief: "fine now", toolset: "read-only" }] }));
    await until(parent, (s) => !s.busy && wfReports(s).length === 2, 30_000);
    await poll("wf1-bad needs nobody", async () => !((await row()).failedAgents ?? []).includes("wf1-bad"), { every: 50 });
  }, 60_000);
});

describe("Stage 10.4g (D495): the scheduler sleeps between its passes; a node ending or plan mode ending wakes it", () => {
  /** The live tasks of `kind` in `parent` (the stub's debug route: state, checkpoint, wake keys, ownership). */
  const records = (kind: string, parent: string) => tasksOf(c, kind, parent);
  const asleep = (parent: string) => poll("the scheduler asleep", async () => (await records("piayn.workflow-scheduler", parent)).find((r: any) => r.status === "sleeping"), { ms: 10_000, every: 50 });

  // (Stage 10.9t, D552: no slots — a node waits here for one at work writing the same files)
  test("no invocation while it waits: sleeping on one wake key, 120 s at most, owned as before; the node it waits for ending lets it start at once", async () => {
    const parent = await newSession(c);
    const one = gate(folder(), "wake-one"), two = gate(folder(), "wake-two");
    await call(parent, wf("start", { nodes: [{ id: "one", brief: `STUB_BASH:${one.cmd}`, writes: ["scratch/**"] }, { id: "two", brief: `STUB_BASH:${two.cmd}`, writes: ["scratch/two.md"] }] }));
    await until(parent, (x) => kid(x, "wf1-one") && !x.busy);
    expect((await call(parent, wf("status", { run: "wf1" }))).output).toContain("- two: queued");
    const t0 = Date.now();
    let s = await asleep(parent);
    expect([s.checkpoint, s.signals.map((k: any) => k.signal), s.background, s.owner]).toEqual([{ phase: "admit" }, ["piayn.workflow-wake"], true, undefined]);
    expect(s.until).toBeGreaterThan(t0 - 5_000);
    expect(s.until).toBeLessThanOrEqual(Date.now() + 120_000);
    // the node's task as before: a background task of the parent, no owner (Stop and cancel stop its session)
    const node = await poll("the node's task", async () => (await records("piayn.workflow-node", parent))[0], { every: 50 });
    expect([node.background, node.owner]).toEqual([true, undefined]);
    // one ends: two starts at once (a wake, not the 120 s)
    one.open();
    await until(parent, (x) => kid(x, "wf1-two")?.id, 10_000);
    s = await asleep(parent);
    expect(s.signals.map((k: any) => k.signal)).toEqual(["piayn.workflow-wake"]);
    two.open();
    const end = await until(parent, (x) => !x.busy && wfReports(x).length === 1 && x, 30_000);
    expect(wfReports(end)[0]).toStartWith("[workflow wf1 completed: 2/2 nodes");
    await poll("no scheduler once the run is over", async () => (await records("piayn.workflow-scheduler", parent)).length === 0, { every: 50 });
  }, 90_000);

  test("plan mode going off wakes it: a writing node held for the plan starts at once", async () => {
    const parent = await newSession(c);
    const a = gate(folder(), "wake-plan-a");
    await call(parent, wf("start", { nodes: [{ id: "a", brief: a.hold, toolset: "read-only" }, { id: "b", brief: "after the plan", dependsOn: ["a"], writes: ["scratch/**"] }] }));
    await until(parent, (s) => kid(s, "wf1-a") && !s.busy);
    expect((await c.post(`/api/sessions/${parent}/plan`, { on: true })).status).toBe(200);
    a.open();
    const node = (s: any, id: string) => s.workflows?.find((r: any) => r.id === "wf1")?.nodes.find((n: any) => n.id === id);
    await until(parent, (s) => node(s, "a")?.state === "completed" && node(s, "b")?.waitsFor === "plan", 20_000);
    await asleep(parent);
    expect((await c.post(`/api/sessions/${parent}/plan`, { on: false })).status).toBe(200);
    const st = await until(parent, (s) => !s.busy && wfReports(s).length === 1 && s, 20_000);
    expect(wfReports(st)[0]).toStartWith("[workflow wf1 completed: 2/2 nodes");
  }, 60_000);

  // (Stage 10.8h) the parent deleted while its scheduler sleeps: the delete wakes it (its pass reads the parent gone and
  // ends), not WAKE_POLL_MS (120 s) later. Its children were deleted before (a child's delete wakes it too, src/features/
  // subagents.ts: with a child left, the parent's delete deleting it would wake it anyway)
  test("the parent deleted wakes it: the scheduler ends at once, not at its 120 s look", async () => {
    const parent = await newSession(c);
    const a = gate(folder(), "wake-gone-a");
    await call(parent, wf("start", { nodes: [{ id: "a", brief: a.hold, toolset: "read-only" }, { id: "b", brief: "after the plan", dependsOn: ["a"], writes: ["scratch/**"] }] }));
    await until(parent, (s) => kid(s, "wf1-a") && !s.busy);
    expect((await c.post(`/api/sessions/${parent}/plan`, { on: true })).status).toBe(200);
    a.open();
    const node = (s: any, id: string) => s.workflows?.find((r: any) => r.id === "wf1")?.nodes.find((n: any) => n.id === id);
    const st = await until(parent, (s) => node(s, "a")?.state === "completed" && node(s, "b")?.waitsFor === "plan" && s, 20_000);
    const first = await asleep(parent);
    // its one child goes first: that wakes it, it sleeps again on another key
    expect((await c.post(`/api/sessions/${kid(st, "wf1-a").id}/delete`, {})).status).toBe(200);
    await poll("asleep again", async () => { const r = (await records("piayn.workflow-scheduler", parent))[0]; return r?.status === "sleeping" && JSON.stringify(r.signals) !== JSON.stringify(first.signals); }, { ms: 10_000, every: 50 });
    const t0 = Date.now();
    expect((await c.post(`/api/sessions/${parent}/delete`, {})).status).toBe(200);
    await poll("no scheduler once its parent is deleted", async () => (await records("piayn.workflow-scheduler", parent)).length === 0, { ms: 15_000, every: 50 });
    expect(Date.now() - t0).toBeLessThan(15_000);
  }, 60_000);
});

describe("a restart while a node works", () => {
  // (Stage 13.1j) the node's session's own token limit is its send gate: the brief waits for it, the parent works on
  test("(13.1j) a node cancelled while its brief waits for a send gate never starts, a restart in between too; a retry runs", async () => {
    const h2 = join(tmp, "home-gated");
    let s2 = await startServer({ home: h2, seedProject: true, env: ENV });
    try {
      let c2 = client(s2.base);
      const parent = await newSession(c2);
      const step = async (args: unknown) => {
        const n = (await stateOf(c2, parent)).items.length;
        await c2.post(`/api/sessions/${parent}/messages`, { text: toolMsg(args) });
        await pollState(c2, parent, (s) => !s.busy && s.items.length > n && s.items.filter((x: any) => x.type === "tool").at(-1)?.status === "done", { ms: 20_000, what: "the call" });
      };
      const node = (s: any) => s.workflows?.find((r: any) => r.id === "wf1")?.nodes[0];
      const ended = () => poll("no node task left", async () => (await tasksOf(c2, "piayn.workflow-node", parent)).length === 0, { ms: 20_000, every: 50 });
      await step(wf("guide"));
      await step(wf("start", { nodes: [{ id: "a", brief: "first", toolset: "read-only" }] }));
      const one = (await pollState(c2, parent, (s) => node(s)?.state === "completed" && node(s), { ms: 20_000 })).sessionId;
      const limit = async (n: number | null) => expect((await c2.post(`/api/sessions/${one}/spend`, { limit: n })).status).toBe(200);
      const briefs = async () => (await stateOf(c2, one)).items.filter((x: any) => x.type === "subagent-message").length;
      expect(await briefs()).toBe(1);
      await limit(1);
      await step(wf("send", { run: "wf1", node: "a", message: "more of it" }));
      await pollState(c2, parent, (s) => node(s)?.state === "running", { ms: 20_000 });
      expect((await c2.post(`/api/sessions/${parent}/workflows/wf1/cancel`, {})).status).toBe(200);
      await s2.stop();
      s2 = await startServer({ home: h2, env: ENV });
      c2 = client(s2.base);
      await limit(null);
      await ended();
      expect([await briefs(), node(await stateOf(c2, parent)).state]).toEqual([1, "cancelled"]);
      expect((await c2.post(`/api/sessions/${parent}/workflows/wf1/retry`, {})).status).toBe(200);
      const two = await pollState(c2, parent, (s) => node(s)?.state === "completed" && node(s), { ms: 20_000 });
      expect(two.sessionId).not.toBe(one);
      await quiet(c2, parent);
    } finally { await s2.stop(); }
  }, 90_000);

  test("the run goes on after the restart: each node once, one report", async () => {
    const h2 = join(tmp, "home-restart");
    // (its node works until the server is back: the gate opens after the restart)
    const work = gate(join(h2, "workspace"), "restart-slow");
    let s2 = await startServer({ home: h2, seedProject: true, env: ENV });
    try {
      const c2 = client(s2.base);
      const parent = await newSession(c2);
      await c2.post(`/api/sessions/${parent}/messages`, { text: toolMsg(wf("guide")) });
      await pollState(c2, parent, (g) => !g.busy && g.items.some((x: any) => x.type === "tool" && x.status === "done"), { ms: 20_000, what: "the guide" });
      await c2.post(`/api/sessions/${parent}/messages`, { text: toolMsg(wf("start", { nodes: [{ id: "slow", brief: `STUB_BASH:${work.cmd}`, writes: ["scratch/**"] }, { id: "next", brief: "after", dependsOn: ["slow"], toolset: "read-only" }] })) });
      const slow = await pollState(c2, parent, (s) => kid(s, "wf1-slow")?.id, { ms: 20_000, what: "the node" });
      // its command runs when the server stops
      await pollState(c2, slow, (s) => s.items?.some((x: any) => x.type === "tool" && x.status === "running"), { ms: 20_000, what: "the node at work" });
      await s2.stop();
      s2 = await startServer({ home: h2, env: ENV });
      work.open();
      const c3 = client(s2.base);
      await pollState(c3, parent, (s) => !s.busy && wfReports(s).length >= 1, { ms: 30_000, every: 50 });
      await quiet(c3, parent);
      const st = await stateOf(c3, parent);
      expect(wfReports(st).length).toBe(1);
      expect(wfReports(st)[0]).toStartWith("[workflow wf1 completed: 2/2 nodes");
      expect(st.subagents.map((s: any) => s.name).sort()).toEqual(["wf1-next", "wf1-slow"]);
    } finally { await s2.stop(); }
  }, 90_000);
});
