// Workflows (Stage 5.2g, D276; src/workflows.ts, src/subagents.ts' workflow action), end to end over HTTP with the stub
// model: nodes start once their dependencies completed (independent ones at once), each one's answer goes to
// <folder>/.piayn/workflows/<run>/<node>.md and the nodes after it read it there (in the sandbox), overlapping writes run
// one after the other, a failed node blocks only those after it (skipped once the run is quiet), the parent hears ONE
// report per run, the slots are shared with the session's other children (and a spawn is refused while they are full),
// wf<n>- names are the workflows', and a restart while a node works finishes the run once. A node that has to be at
// work while the test looks waits for a gate the test opens (Stage 5.4c, tests/helpers/gate.ts: a command, or a held
// stub answer for a read-only node), not for a sleep of seconds or a long STUB_LONG. Run:
//   bun test tests/workflows.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { activeNodes, nodeFooter, scheduleRuns, workflowReportText, type WorkflowRun } from "../src/workflows.ts";
import { writesOverlap } from "../src/workflow-graph.ts";
import { cleanEnv, TAG, tmpHome } from "./helpers/env.ts";
import { gate } from "./helpers/gate.ts";
import { client, type Client } from "./helpers/http.ts";
import { startServer, TEST_PROJECT, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-workflows-");
const fakeHome = join(tmp, "fake-home");
mkdirSync(fakeHome, { recursive: true });
// (Stage 5.4c) the stub's answers here echo long texts (the workflow guide each start reads first, a run's report): at
// the default 400 tokens a second each took a second or more, most of the file's time; no test here needs a paced
// answer (a node at work waits for a gate)
const ENV = { HOME: fakeHome, PIAYN_SUBAGENT_GATHER_MS: "60", PIAYN_STALL_LOOK_MS: "3600000", PIAYN_STUB_TPS: "4000" };
const home = join(tmp, "home");
let srv: Srv, c: Client;
beforeAll(async () => {
  srv = await startServer({ home, seedProject: true, env: ENV });
  c = client(srv.base);
}, 30_000);
afterAll(async () => { await srv?.stop(); });

const state = async (id: string) => (await c.get(`/api/sessions/${id}/state`)).j;
async function until<T>(id: string, pick: (st: any) => T, ms = 20_000): Promise<T> {
  const end = Date.now() + ms;
  let st: any;
  for (;;) {
    st = await state(id);
    const v = pick(st);
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out: ${JSON.stringify(st).slice(-1500)}`);
    await Bun.sleep(25);
  }
}
const newSession = async () => {
  const r = await c.post("/api/sessions", { projectId: TEST_PROJECT });
  expect(r.status).toBe(201);
  return String(r.j.id);
};
const send = async (id: string, text: string) => { const r = await c.post(`/api/sessions/${id}/messages`, { text }); expect([r.status, r.j.code]).toEqual([202, undefined]); };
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
  await send(parent, toolMsg(args));
  return until(parent, (st) => { const t = st.items.filter((x: any) => x.type === "tool"); return !st.busy && t.length > before && t[t.length - 1].status !== "pending" && t[t.length - 1].status !== "running" ? t[t.length - 1] : undefined; });
}
const wf = (op: string, extra: Record<string, unknown> = {}) => ({ action: "workflow", workflow: { op, ...extra } });
const wfReports = (st: any) => (st.items ?? []).filter((x: any) => x.type === "subagent-report").flatMap((r: any) => String(r.text ?? "").split("\n\n").filter((t: string) => t.startsWith("[workflow ")));
const kid = (st: any, name: string) => (st.subagents ?? []).find((s: any) => s.name === name);
const folder = () => realpathSync(join(home, "workspace"));

describe("the pure parts", () => {
  test("scheduling: dependencies, slots, overlapping writes, plan mode, the skip cascade only when quiet, the run's status", () => {
    const defs: any = { wf1: { def: { nodes: [{ id: "a", brief: "x", writes: ["src/**"] }, { id: "b", brief: "x", dependsOn: ["a"], toolset: "read-only" }, { id: "c", brief: "x", writes: ["src/c.ts"] }, { id: "d", brief: "x", toolset: "read-only" }] } } };
    const fresh = (): Record<string, WorkflowRun> => ({ wf1: { gen: 1, round: 1, status: "running", createdAt: 1, waves: 2, nodes: { a: { state: "pending", wave: 1, attempt: 1 }, b: { state: "pending", wave: 2, attempt: 1 }, c: { state: "pending", wave: 1, attempt: 1 }, d: { state: "pending", wave: 1, attempt: 1 } } } });
    let runs = fresh();
    // a starts; c writes under a's src/**: it waits for a; d starts (read-only); b waits for a
    expect(scheduleRuns(runs, defs, { slots: 8, planOn: false, now: 5, overlap: writesOverlap })).toEqual([{ run: "wf1", node: "a" }, { run: "wf1", node: "d" }]);
    expect(runs.wf1!.nodes.c).toMatchObject({ state: "queued", waitsFor: "scope", scopeWith: "a", queuedAt: 5 });
    expect(runs.wf1!.nodes.b).toMatchObject({ state: "pending" });
    // one slot only: the first in order
    runs = fresh();
    expect(scheduleRuns(runs, defs, { slots: 1, planOn: false, now: 5, overlap: writesOverlap })).toEqual([{ run: "wf1", node: "a" }]);
    expect(runs.wf1!.nodes.d).toMatchObject({ state: "queued", waitsFor: "slot" });
    // plan mode: writing nodes wait, read-only ones start
    runs = fresh();
    expect(scheduleRuns(runs, defs, { slots: 8, planOn: true, now: 5, overlap: writesOverlap })).toEqual([{ run: "wf1", node: "d" }]);
    expect(runs.wf1!.nodes.a).toMatchObject({ state: "queued", waitsFor: "plan" });
    // a fails while d still runs: b is not skipped yet (quiet only); once d ended, b is skipped and the run failed
    runs = fresh();
    runs.wf1!.nodes.a!.state = "failed"; runs.wf1!.nodes.c!.state = "completed"; runs.wf1!.nodes.d!.state = "running";
    expect(scheduleRuns(runs, defs, { slots: 8, planOn: false, now: 6, overlap: writesOverlap })).toEqual([]);
    expect([runs.wf1!.nodes.b!.state, runs.wf1!.status]).toEqual(["pending", "running"]);
    runs.wf1!.nodes.d!.state = "completed";
    scheduleRuns(runs, defs, { slots: 8, planOn: false, now: 7, overlap: writesOverlap });
    expect([runs.wf1!.nodes.b, runs.wf1!.status, runs.wf1!.endedAt]).toEqual([{ state: "skipped", wave: 2, attempt: 1, skippedFor: "a", endedAt: 7 }, "failed", 7]);
    // all completed: completed; a held node with nothing else to do: paused
    runs = fresh();
    for (const n of Object.values(runs.wf1!.nodes)) n.state = "completed";
    scheduleRuns(runs, defs, { slots: 8, planOn: false, now: 8, overlap: writesOverlap });
    expect(runs.wf1!.status).toBe("completed");
    runs = fresh();
    runs.wf1!.nodes.a!.state = "held"; runs.wf1!.nodes.c!.state = "completed"; runs.wf1!.nodes.d!.state = "completed";
    scheduleRuns(runs, defs, { slots: 8, planOn: false, now: 9, overlap: writesOverlap });
    expect([runs.wf1!.status, runs.wf1!.pauseWhy, activeNodes({ runs })]).toEqual(["paused", "held", 1]);
  });

  test("the report: one message, failures first, cut to its size; the footer names the files", () => {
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
    expect(text).toStartWith("[workflow wf1 completed: 32/32 nodes, no reply needed]");
    expect(text).toMatch(/- … \d+ more \(see their files and op status\)$/);
    expect(nodeFooter("wf3", "build", ["scan", "plan"])).toBe("[workflow wf3, node build: what you depend on is in .piayn/workflows/wf3/scan.md, .piayn/workflows/wf3/plan.md (read them first). Your final answer is saved as .piayn/workflows/wf3/build.md for the nodes after you.]");
  });
});

describe("over HTTP (stub server)", () => {
  test("a -> b and c: c at once, b after a; b reads a's file in its sandbox; one report; the files", async () => {
    const parent = await newSession();
    const t = await call(parent, wf("start", { name: "first", nodes: [
      { id: "a", brief: `alpha ${TAG}`, toolset: "read-only" },
      { id: "b", brief: 'STUB_TOOL:read {"path":".piayn/workflows/wf1/a.md"}', dependsOn: ["a"], toolset: "read-only" },
      { id: "c", brief: "gamma", writes: ["notes/c.md"] },
    ] }));
    expect(t.output).toStartWith('Started workflow wf1 "first": 3 nodes in 2 waves (a, c first).');
    const st = await until(parent, (s) => !s.busy && wfReports(s).length === 1 && s, 30_000);
    const [rep] = wfReports(st);
    expect(rep).toStartWith('[workflow wf1 "first" completed: 3/3 nodes, no reply needed] Results: .piayn/workflows/wf1/<node>.md');
    expect(rep).toContain(`- a: stub reply: alpha ${TAG}`);
    // b started after a answered; c with a
    const a = kid(st, "wf1-a"), b = kid(st, "wf1-b"), cc = kid(st, "wf1-c");
    expect([a, b, cc].every(Boolean)).toBe(true);
    expect(b.askedAt).toBeGreaterThanOrEqual(a.answeredAt);
    expect(cc.askedAt).toBeLessThan(a.answeredAt + 1);
    // the files, and b read a's in its sandbox (the read tool's result is in its answer)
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
    // one report only, a while later
    await Bun.sleep(300);
    expect(wfReports(await state(parent)).length).toBe(1);
  }, 60_000);

  test("a definition with problems starts nothing and says them all; overlapping writes run one after the other", async () => {
    const parent = await newSession();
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
    const parent = await newSession();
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
    expect(srv.log()).toContain(`session ${parent}: workflow wf1 node bad`);
  }, 60_000);

  test("the slots are shared: seven children leave one for the nodes, and a spawn is refused while a node works; wf<n>- names are the workflows'", async () => {
    const parent = await newSession();
    const names = Array.from({ length: 7 }, (_, i) => `k${i}`);
    await send(parent, `STUB_CALLS:${JSON.stringify(names.map((n) => ["subagent", { action: "spawn", name: n, message: `job ${n}` }]))}`);
    await until(parent, (s) => !s.busy && (s.subagents ?? []).length === 7 && s.subagents.every((x: any) => x.status === "idle"));
    expect((await call(parent, { action: "spawn", name: "wf1-x", message: "x" })).output).toBe("Names starting wf<number>- belong to workflows' nodes: pick another name.");
    const one = gate(folder(), "slot-one");
    await call(parent, wf("start", { nodes: [{ id: "one", brief: one.hold, toolset: "read-only" }, { id: "two", brief: "STUB_LONG:150", toolset: "read-only" }] }));
    await until(parent, (s) => kid(s, "wf1-one") && !s.busy);
    // one at work (the eighth slot, its answer held until the checks are done): two waits for it; a spawn now is refused
    expect((await call(parent, wf("status", { run: "wf1" }))).output).toContain("- two: queued");
    expect((await call(parent, { action: "spawn", name: "late", message: "x" })).output).toStartWith("You have 8 subagents already");
    one.open();
    const st = await until(parent, (s) => !s.busy && wfReports(s).length === 1 && s, 30_000);
    expect(kid(st, "wf1-two").askedAt).toBeGreaterThanOrEqual(kid(st, "wf1-one").answeredAt);
    // the run is over: its idle nodes hold no slot
    expect((await call(parent, { action: "spawn", name: "late", message: "x" })).output).toStartWith("Started late");
  }, 60_000);
});

describe("Stage 5.2h: amend, retry, send, cancel; the routes and the state", () => {
  const post = (path: string, body: unknown) => c.post(path, body);
  test("amend reruns what changed and what is after it; a missing file fails the node after it (handoff_missing)", async () => {
    const parent = await newSession();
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
    const parent = await newSession();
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
    const parent = await newSession();
    const work = gate(folder(), "send-a");
    await call(parent, wf("start", { nodes: [{ id: "a", brief: `STUB_BASH:${work.cmd}`, writes: ["scratch/**"] }, { id: "b", brief: "after", dependsOn: ["a"], toolset: "read-only" }, { id: "solo", brief: "alone", toolset: "read-only" }] }));
    const a = await until(parent, (s) => kid(s, "wf1-a")?.id);
    await until(a, (s) => s.busy);
    let t = await call(parent, wf("send", { run: "wf1", node: "a", message: "also say hi" }));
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
    await Bun.sleep(300);
    expect(wfReports(await state(parent)).length).toBe(3);
  }, 90_000);
});

describe("Stage 5.2i: plan mode, the writes guard, the subagent actions and the section, deletes, a person's Stop", () => {
  test("plan mode: a writing node is refused, read-only ones start; the guard keeps write and edit inside a node's writes", async () => {
    const parent = await newSession();
    expect((await c.post(`/api/sessions/${parent}/plan`, { on: true })).status).toBe(200);
    let t = await call(parent, wf("start", { nodes: [{ id: "w", brief: "x", writes: ["a.txt"] }] }));
    expect(t.output).toBe("plan_mode: plan mode is on: every node must be toolset read-only until the user approves the plan.");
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
    expect(srv.log()).toContain(": workflow writes");
  }, 60_000);

  test("message and stop refuse a node (the workflow action is its way); list names its run; the section leaves nodes out", async () => {
    const parent = await newSession();
    await call(parent, wf("start", { nodes: [{ id: "x", brief: "hello", toolset: "read-only" }] }));
    const st = await until(parent, (s) => !s.busy && wfReports(s).length === 1 && s, 30_000);
    const x = kid(st, "wf1-x").id;
    expect((await call(parent, { action: "message", name: "wf1-x", message: "more" })).output).toBe("wf1-x is node x of workflow wf1: use the workflow action (op send to give it more, op cancel to stop it).");
    expect((await call(parent, { action: "stop", name: "wf1-x" })).output).toStartWith("wf1-x is node x of workflow wf1");
    expect((await call(parent, { action: "list", name: "all" })).output).toBe(`wf1-x (session ${x}, read-only, workflow wf1, node x): idle`);
    await send(parent, "STUB_SECTION:subagents");
    expect(await until(parent, (s) => !s.busy && [...s.items].reverse().find((i: any) => i.type === "assistant")?.text)).toBe("subagents=(none)");
  }, 60_000);

  test("a node's session deleted while it works fails the node; deleting the parent deletes every node session, earlier attempts too", async () => {
    const parent = await newSession();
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
    for (const id of [g2, g3, after]) for (const end = Date.now() + 15_000; (await c.get(`/api/sessions/${id}/state`)).status !== 404; ) { if (Date.now() > end) throw new Error(`${id} still there`); await Bun.sleep(50); }
  }, 60_000);

  test("a person's Stop holds a node's brief: the run pauses with one report; sent, it goes on and ends with one more", async () => {
    const parent = await newSession();
    await call(parent, wf("start", { nodes: [{ id: "solo", brief: "first", writes: ["scratch/**"] }] }));
    let st = await until(parent, (s) => !s.busy && wfReports(s).length === 1 && s, 30_000);
    const solo = kid(st, "wf1-solo").id;
    // a person keeps its session busy; the agent's send revives the node, whose brief waits in that queue
    await send(solo, `STUB_BASH:sleep 20.${TAG}`);
    await until(solo, (s) => s.busy && s.items.some((x: any) => x.type === "tool" && x.status === "running"));
    await call(parent, wf("send", { run: "wf1", node: "solo", message: "after your work" }));
    for (const end = Date.now() + 10_000; ; ) {
      const r = await c.post(`/api/sessions/${solo}/abort`, {});
      if (r.j.held >= 1) break;
      if (Date.now() > end) throw new Error(`nothing held: ${JSON.stringify(r.j)}`);
      await Bun.sleep(100);
    }
    st = await until(parent, (s) => !s.busy && wfReports(s).length === 2 && s, 30_000);
    expect(wfReports(st)[1]).toStartWith("[workflow wf1 paused: the user stopped node solo; the rest waits for it; the final report comes by itself]");
    expect(st.workflows.find((r: any) => r.id === "wf1")).toMatchObject({ status: "paused", pauseWhy: "held" });
    await until(solo, (s) => !s.busy);
    expect((await c.post(`/api/sessions/${solo}/held`, { action: "send" })).j).toEqual({ sent: 1 });
    st = await until(parent, (s) => !s.busy && wfReports(s).length === 3 && s, 30_000);
    expect(wfReports(st)[2]).toContain("- solo: stub reply: after your work");
  }, 60_000);
});

describe("Stage 5.2i: a stalled node is told once per run", () => {
  test("its parent gets one workflow report naming the node, not a subagent's", async () => {
    const h = join(tmp, "home-stall");
    const s3 = await startServer({ home: h, seedProject: true, env: { ...ENV, PIAYN_SUBAGENT_STALLED_MS: "1500", PIAYN_STALL_LOOK_MS: "300" } });
    try {
      const c3 = client(s3.base);
      const st3 = async (id: string) => (await c3.get(`/api/sessions/${id}/state`)).j;
      const parent = String((await c3.post("/api/sessions", { projectId: TEST_PROJECT })).j.id);
      await c3.post(`/api/sessions/${parent}/messages`, { text: toolMsg(wf("guide")) });
      for (const end = Date.now() + 20_000; ; ) { const g = (await c3.get(`/api/sessions/${parent}/state`)).j; if (!g.busy && g.items.some((x: any) => x.type === "tool" && x.status === "done")) break; if (Date.now() > end) throw new Error("no guide"); await Bun.sleep(25); }
      await c3.post(`/api/sessions/${parent}/messages`, { text: toolMsg(wf("start", { nodes: [{ id: "slow", brief: `STUB_CALLS:${JSON.stringify([["bash", { command: `sleep 6.${TAG}` }]])}`, writes: ["scratch/**"] }] })) });
      const all = (st: any) => (st.items ?? []).filter((x: any) => x.type === "subagent-report").map((r: any) => String(r.text ?? ""));
      let st: any;
      for (const end = Date.now() + 30_000; ; ) {
        st = await st3(parent);
        if (all(st).some((t: string) => t.startsWith("[workflow wf1: node slow stalled"))) break;
        if (Date.now() > end) throw new Error(JSON.stringify(all(st)));
        await Bun.sleep(100);
      }
      expect(all(st).find((t: string) => t.startsWith("[workflow wf1: node slow stalled"))).toMatch(/^\[workflow wf1: node slow stalled: no progress for \d+ s, waiting on .+ since \d\d:\d\d UTC\. Nothing was stopped and the run's report still comes by itself: wait, send the node more \(op send\), or cancel it\]/);
      expect(all(st).some((t: string) => t.startsWith("[subagent wf1-slow"))).toBe(false);
      await c3.post(`/api/sessions/${parent}/workflows/wf1/cancel`, {});
    } finally { await s3.stop(); }
  }, 60_000);
});

describe("Stage 5.2j: the guide on demand", () => {
  test("op guide returns the guide; a start before it is refused once (guide_first); a node cannot start a workflow", async () => {
    const { WORKFLOW_GUIDE } = await import("../src/workflow-guide.ts");
    const parent = await newSession();
    const def = { nodes: [{ id: "n", brief: `STUB_TOOL:subagent ${JSON.stringify(wf("guide"))}`, toolset: "read-only" }] };
    let t = await raw(parent, wf("start", def));
    expect(t.output).toBe("guide_first: read the workflow guide first (op guide), then send this again.");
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
    const other = await newSession();
    expect((await raw(other, wf("start", def))).output).toStartWith("guide_first");
    expect((await raw(other, wf("start", def))).output).toStartWith("Started workflow wf1");
  }, 60_000);
});

describe("Stage 5.2l: Running now, the board, Priority", () => {
  test("Running now has the run's line, the board its nodes' run; a failed node needs someone only once its run is over", async () => {
    const parent = await newSession();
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
    const listedIn = async (path: string) => {
      for (const end = Date.now() + 10_000; ; await Bun.sleep(25)) {
        const got = (await c.get(path)).j.sessions.find((x: any) => x.id === parent);
        if (got) return got;
        if (Date.now() > end) throw new Error(`${parent} not in ${path}`);
      }
    };
    const rn = await listedIn("/api/running");
    expect(rn.workflows).toEqual([{ run: "wf1", name: "board run", wave: 1, waves: 1, done: 0, total: 2, running: 1, failed: 1, status: "running" }]);
    const board = await listedIn("/api/subagents/board");
    expect(board.agents.find((a: any) => a.name === "wf1-slow").workflow).toEqual({ run: "wf1", node: "slow", attempt: 1 });
    const row = async () => (await c.get("/api/sessions")).j.sessions.find((x: any) => x.id === parent);
    expect((await row()).failedAgents).toBeUndefined();
    work.open();
    // over: the failed node needs someone; a retry takes that back
    await until(parent, (s) => !s.busy && wfReports(s).length === 1, 30_000);
    for (const end = Date.now() + 10_000; !((await row()).failedAgents ?? []).includes("wf1-bad"); ) { if (Date.now() > end) throw new Error(JSON.stringify(await row())); await Bun.sleep(50); }
    expect((await c.get("/api/running")).j.sessions.find((x: any) => x.id === parent)?.workflows).toBeUndefined();
    // amended so it works: it runs again, and once it completed it needs nobody
    await call(parent, wf("amend", { run: "wf1", nodes: [{ id: "slow", brief: `STUB_BASH:${work.cmd}`, writes: ["scratch/**"] }, { id: "bad", brief: "fine now", toolset: "read-only" }] }));
    await until(parent, (s) => !s.busy && wfReports(s).length === 2, 30_000);
    for (const end = Date.now() + 10_000; ((await row()).failedAgents ?? []).includes("wf1-bad"); ) { if (Date.now() > end) throw new Error("still needed"); await Bun.sleep(50); }
  }, 60_000);
});

describe("a restart while a node works", () => {
  test("the run goes on after the restart: each node once, one report", async () => {
    const h2 = join(tmp, "home-restart");
    // (its node works until the server is back: the gate opens after the restart)
    const work = gate(join(h2, "workspace"), "restart-slow");
    let s2 = await startServer({ home: h2, seedProject: true, env: ENV });
    try {
      const c2 = client(s2.base);
      const st2 = async (id: string) => (await c2.get(`/api/sessions/${id}/state`)).j;
      const r = await c2.post("/api/sessions", { projectId: TEST_PROJECT });
      const parent = String(r.j.id);
      await c2.post(`/api/sessions/${parent}/messages`, { text: toolMsg(wf("guide")) });
      for (const end = Date.now() + 20_000; ; ) { const g = (await c2.get(`/api/sessions/${parent}/state`)).j; if (!g.busy && g.items.some((x: any) => x.type === "tool" && x.status === "done")) break; if (Date.now() > end) throw new Error("no guide"); await Bun.sleep(25); }
      await c2.post(`/api/sessions/${parent}/messages`, { text: toolMsg(wf("start", { nodes: [{ id: "slow", brief: `STUB_BASH:${work.cmd}`, writes: ["scratch/**"] }, { id: "next", brief: "after", dependsOn: ["slow"], toolset: "read-only" }] })) });
      let slow: string | undefined;
      for (const end = Date.now() + 20_000; !(slow = kid(await st2(parent), "wf1-slow")?.id); ) { if (Date.now() > end) throw new Error("no node"); await Bun.sleep(25); }
      // its command runs when the server stops
      for (const end = Date.now() + 20_000; !(await st2(slow!)).items?.some((x: any) => x.type === "tool" && x.status === "running"); ) { if (Date.now() > end) throw new Error("not at work"); await Bun.sleep(25); }
      await s2.stop();
      s2 = await startServer({ home: h2, env: ENV });
      work.open();
      const c3 = client(s2.base);
      let st: any;
      for (const end = Date.now() + 30_000; ; ) {
        st = (await c3.get(`/api/sessions/${parent}/state`)).j;
        if (!st.busy && wfReports(st).length >= 1) break;
        if (Date.now() > end) throw new Error(JSON.stringify(st).slice(-1500));
        await Bun.sleep(50);
      }
      await Bun.sleep(400);
      st = (await c3.get(`/api/sessions/${parent}/state`)).j;
      expect(wfReports(st).length).toBe(1);
      expect(wfReports(st)[0]).toStartWith("[workflow wf1 completed: 2/2 nodes");
      expect(st.subagents.map((s: any) => s.name).sort()).toEqual(["wf1-next", "wf1-slow"]);
    } finally { await s2.stop(); }
  }, 90_000);
});
