// A workflow node's own worktree (Stage 12.0g, D615; brief-dagfix DF3): a node {worktree: true} works in a git
// worktree of its own made from the session folder's HEAD (its uncommitted changes stay there), on branch
// piayn/<its session>; worktree nodes run at once whatever their writes; their writes are from the worktree, their result
// files stay in the session folder; the nodes after one are told its branch and last commit; a retry's new session takes
// the earlier one's worktree over; the node session's delete takes the folder (and the branch with no commit of its
// own). A read-only node with a worktree, and a project that cannot have worktrees, are refused (check too). The pure
// parts first, then over HTTP with the stub model. Run: bun run t tests/workflows-worktree.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as A from "../src/agent.ts";
import { taskGraphOnce } from "../src/durable-views.ts";
import { compileWorkflow, nodeFingerprint, writesOverlap } from "../src/workflow-graph.ts";
import { blockedWrite, dependsBranchesLine, nodeFooter, nodeLine, scheduleRuns, scratchWrite, workflowsView, worktreeLine, WorkflowDoc, type WorkflowRun } from "../src/workflows.ts";
import { summarizedState } from "./helpers/agent-state.ts";
import { FeedbackDoc } from "../src/feedback-doc.ts";
import { refuse } from "../src/refusal.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { gate } from "./helpers/gate.ts";
import { hostGitFor } from "./helpers/git.ts";
import { client, pollState, send, stateOf, type Client } from "./helpers/http.ts";
import { poll } from "./helpers/poll.ts";
import { startServer, TEST_PROJECT, type Srv } from "./helpers/server.ts";

const LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh"];

describe("the pure parts", () => {
  test("worktree: true only on a node that changes files; part of its fingerprint (none: as before)", () => {
    const ok = compileWorkflow({ nodes: [{ id: "a", brief: "x", writes: ["src/**"], worktree: true }, { id: "b", brief: "x", writes: ["src/**"], worktree: false }] }, { levels: LEVELS });
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    expect(ok.graph.nodes).toEqual([{ id: "a", brief: "x", writes: ["src/**"], worktree: true }, { id: "b", brief: "x", writes: ["src/**"] }]);
    // (none: the canonical form as before 12.0g, so a run started before keeps its fingerprints)
    const old = JSON.stringify({ id: "b", brief: "x", dependsOn: [], writes: ["src/**"], toolset: "all", model: null, thinking: null });
    expect(ok.graph.fp.b).toBe(createHash("sha256").update(old).digest("hex"));
    expect(nodeFingerprint({ id: "a", brief: "x", writes: ["src/**"], worktree: true })).not.toBe(nodeFingerprint({ id: "a", brief: "x", writes: ["src/**"] }));
    const bad = compileWorkflow({ nodes: [{ id: "r", brief: "x", toolset: "read-only", worktree: true }, { id: "y", brief: "x", writes: ["a"], worktree: "yes" }] }, { levels: LEVELS });
    expect(bad.ok).toBe(false);
    if (bad.ok) return;
    expect(bad.errors.map((e) => [e.code, e.node])).toEqual([["bad_worktree", "r"], ["bad_worktree", "y"]]);
    expect(bad.errors[0]!.message).toBe("node r is read-only: a worktree is for a node that changes files (a read-only node reads your folder)");
  });

  test("scheduling: worktree nodes run at once whatever their writes, and keep no folder node waiting; folder nodes wait for each other as before", () => {
    const defs: any = { wf1: { def: { nodes: [
      { id: "a", brief: "x", writes: ["src/**"], worktree: true }, { id: "b", brief: "x", writes: ["src/**"], worktree: true },
      { id: "c", brief: "x", writes: ["src/c.ts"] }, { id: "d", brief: "x", writes: ["src/**"] },
    ] } } };
    const runs: Record<string, WorkflowRun> = { wf1: { gen: 1, round: 1, status: "running", createdAt: 1, waves: 1, nodes: Object.fromEntries(["a", "b", "c", "d"].map((id) => [id, { state: "pending", wave: 1, attempt: 1 }])) as any } };
    expect(scheduleRuns(runs, defs, { planOn: false, now: 5, overlap: writesOverlap })).toEqual([{ run: "wf1", node: "a" }, { run: "wf1", node: "b" }, { run: "wf1", node: "c" }]);
    expect(runs.wf1!.nodes.d).toMatchObject({ state: "queued", waitsFor: "scope", scopeWith: "c" });
  });

  test("the lines: the footer's paths from the session folder, the worktree line, the branches of those it depends on, op status, the view", () => {
    expect(nodeFooter("wf1", "a", ["p"], (rel) => `/s/${rel}`)).toBe("[workflow wf1, node a: what you depend on is in /s/.piayn/workflows/wf1/p.md (read them first). Your final answer is saved as /s/.piayn/workflows/wf1/a.md for the nodes after you. Notes, scripts and measurements may go in your scratch folder /s/.piayn/workflows/wf1/a.scratch/ (always writable; the nodes after you do not read it).]");
    expect(worktreeLine({ path: "/s/.piayn/worktrees/7", branch: "piayn/7", from: { branch: "topic", head: "abc1234", changes: 2 } })).toBe("[You work in a git worktree of your own: /s/.piayn/worktrees/7, branch piayn/7 from the session folder's branch topic at abc1234 (its 2 uncommitted changes are not in it). Your writes are from there. Commit your work on that branch and name the branch and the commit in your final answer; nothing merges it by itself.]");
    expect(dependsBranchesLine([{ node: "a", branch: "piayn/7", tip: "def5678" }, { node: "b", branch: "piayn/8" }])).toBe("[a worked on branch piayn/7 (at def5678); b worked on branch piayn/8: that work is not in your folder; merge or cherry-pick what you need with git.]");
    expect(nodeLine("a", { state: "running", wave: 1, attempt: 2, sessionId: "7", startedAt: 1000, branch: "piayn/5" }, { id: "a", brief: "x" }, "wf1", 3000)).toBe("- a: running (session 7, attempt 2, worktree piayn/5), 2 s");
    const doc: any = { next: 1, tick: 0, runs: { wf1: { gen: 1, round: 1, status: "running", createdAt: 1, waves: 1, nodes: { a: { state: "running", wave: 1, attempt: 1, sessionId: "7", branch: "piayn/7" } } } } };
    expect(workflowsView(doc, { runs: { wf1: { gen: 1, def: { nodes: [{ id: "a", brief: "x", writes: ["src/**"], worktree: true }] }, fp: {}, models: {} } } } as any)[0]!.nodes[0]!.branch).toBe("piayn/7");
  });

  test("the guards: a worktree node's writes from its worktree (root), its scratch folder in the session folder (home), by its full path only", () => {
    const meta = { workflow: { run: "wf1", node: "a", writes: ["src/**"], root: "/p/.piayn/worktrees/7", home: "/p" } };
    expect(blockedWrite("write", { path: "src/x.ts" }, meta)).toBeUndefined();
    expect(blockedWrite("write", { path: "/p/.piayn/worktrees/7/src/x.ts" }, meta)).toBeUndefined();
    expect(blockedWrite("write", { path: "/p/src/x.ts" }, meta)).toStartWith("This is node a of workflow wf1");
    expect(scratchWrite("write", { path: "/p/.piayn/workflows/wf1/a.scratch/n.md" }, meta)).toBe(true);
    expect(blockedWrite("write", { path: "/p/.piayn/workflows/wf1/a.scratch/n.md" }, meta)).toBeUndefined();
    expect(scratchWrite("write", { path: ".piayn/workflows/wf1/a.scratch/n.md" }, meta)).toBe(false);
  });
});

cleanEnv();
const tmp = tmpHome("piayn-wf-wt-");
const fakeHome = join(tmp, "fake-home");
mkdirSync(fakeHome, { recursive: true });
const ENV = { HOME: fakeHome, PIAYN_SUBAGENT_GATHER_MS: "60", PIAYN_STALL_LOOK_MS: "3600000" };
const hostGit = hostGitFor(fakeHome, { trim: true });
let srv: Srv, c: Client;
beforeAll(async () => {
  srv = await startServer({ home: join(tmp, "home"), seedProject: true, env: ENV });
  c = client(srv.base);
}, 40_000);
afterAll(async () => { await srv?.stop(); });

const until = <T>(id: string, pick: (st: any) => T, ms = 20_000) => pollState(c, id, pick, { ms });
const tools = (st: any) => (st.items ?? []).filter((x: any) => x.type === "tool");
const guided = new Set<string>();
/** One subagent tool call in `parent` (a start, check or amend reads the guide first); its card once done. */
async function call(parent: string, args: any) {
  if (["start", "check", "amend"].includes(args?.workflow?.op) && !guided.has(parent)) { guided.add(parent); await call(parent, wf("guide")); }
  const before = tools(await stateOf(c, parent)).length;
  await send(c, parent, `STUB_TOOL:subagent ${JSON.stringify(args)}`);
  return until(parent, (st) => { const t = tools(st); return !st.busy && t.length > before && t[t.length - 1].status !== "pending" && t[t.length - 1].status !== "running" ? t[t.length - 1] : undefined; });
}
const wf = (op: string, extra: Record<string, unknown> = {}) => ({ action: "workflow", workflow: { op, ...extra } });
const nodesOf = (st: any, run = "wf1"): Record<string, any> => Object.fromEntries((st.workflows ?? []).find((r: any) => r.id === run)?.nodes.map((n: any) => [n.id, n]) ?? []);
/** A git project of its own (src/a.txt committed, on branch `topic`), registered; [its id, its real path]. */
async function gitProject(name: string): Promise<[string, string]> {
  const proj = join(tmp, name);
  mkdirSync(join(proj, "src"), { recursive: true });
  writeFileSync(join(proj, "src", "a.txt"), "a\n");
  hostGit(proj, ["init"]);
  hostGit(proj, ["checkout", "-b", "topic"]);
  hostGit(proj, ["add", "."]);
  hostGit(proj, ["commit", "-m", "init"]);
  const pr = await c.post("/api/projects", { path: proj });
  expect(pr.status).toBe(201);
  return [String(pr.j.id), realpathSync(proj)];
}
const sessionIn = async (pid: string) => String((await c.post("/api/sessions", { projectId: pid })).j.id);
const firstMessage = async (sid: string) => until(sid, (s) => s.items.find((x: any) => x.type === "subagent-message")?.text as string | undefined);

describe("(Stage 13.1j) a node cancelled while its worktree is made", () => {
  test("its brief never goes: nothing in its session, the node stays cancelled; a retry runs", async () => {
    const dir = join(tmp, "in-process");
    mkdirSync(dir, { recursive: true });
    const making = Promise.withResolvers<string>(), go = Promise.withResolvers<void>();
    const agent: any = await A.openAgent({
      stub: true, dbPath: join(dir, "a.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log() {}, subagents: true,
      workflowWorktree: {
        check: async () => undefined, take: async () => undefined, tip: async () => undefined,
        make: async (o) => { making.resolve(o.sessionId); await go.promise; return { path: dir, branch: `piayn/${o.sessionId}`, from: { head: "abc1234", changes: 0 } }; },
      },
    });
    try {
      agent.harness.resume();
      const conv = await A.createSession(agent, { id: "p1", path: dir });
      const say = async (w: unknown) => { const { id } = await A.sendMessage(conv, `STUB_TOOL:subagent ${JSON.stringify(w)}`); await (await agent.harness.submission(Number(id), A.context)).wait(A.context); };
      await say(wf("guide"));
      await say(wf("start", { nodes: [{ id: "a", brief: "do it", writes: ["src/**"], worktree: true }] }));
      const sid = await making.promise;
      const node = async () => ((await agent.harness.snapshot(WorkflowDoc, conv.id, A.context)) as any).runs.wf1.nodes.a;
      const inputs = async (id: string) => (await summarizedState(await agent.harness.conversation(Number(id), A.context))).items.filter((x: any) => x.type === "subagent-message").length;
      expect((await node()).state).toBe("running");
      expect((await agent.workflows.cancel(conv, "wf1", undefined)).ok).toBe(true);
      const tasks = async () => Object.values((await taskGraphOnce(agent.harness, A.context))?.tasks ?? {}).filter((t: any) => t?.kind === "piayn.workflow-node").length;
      go.resolve();
      await poll("the node's task ended", async () => (await tasks()) === 0);
      expect([(await node()).state, await inputs(sid)]).toEqual(["cancelled", 0]);
      expect((await agent.workflows.retry(conv, "wf1", undefined)).ok).toBe(true);
      const n = await poll("the retry done", node, { ok: (x: any) => x.state === "completed" });
      expect([n.attempt, n.sessionId === sid, await inputs(n.sessionId)]).toEqual([2, false, 1]);
    } finally { go.resolve(); await agent.harness.close(A.context).catch(() => {}); await agent.codemode.close().catch(() => {}); }
  }, 60_000);
});

describe("(Stage 13.1o) a message to a node at work that a send gate holds as the node is cancelled", () => {
  /**
   * Node a at work (its answer held), `say` sends it "one" and a gate holds that; the node cancelled, the gate opened:
   * "one" never goes. Retried: "two", held by a gate too and nothing cancelled, goes once.
   */
  const run = async (name: string, say: (x: { agent: any; conv: any; text: string }) => Promise<unknown>, blocked: (x: { agent: any; conv: any; said: unknown }) => Promise<void>, noted?: string) => {
    const dir = join(tmp, name);
    mkdirSync(dir, { recursive: true });
    const agent: any = await A.openAgent({ stub: true, dbPath: join(dir, "a.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log() {}, subagents: true });
    const work = gate(dir, "work");
    const offs: (() => void)[] = [];
    /** A send gate on session `id`: `asked` once a send came to it; `release` opens it. */
    const holdSends = (id: string) => {
      const asked = Promise.withResolvers<void>(), until = Promise.withResolvers<void>();
      const off = A.registerSendGate((cid) => { if (cid !== id) return undefined; asked.resolve(); return refuse(A.SendRefused, "shell_running", "a command runs", { status: 409, extra: { until: until.promise } }); });
      const release = () => { off(); until.resolve(); };
      offs.push(release);
      return { asked: asked.promise, release };
    };
    try {
      agent.harness.resume();
      const conv = await A.createSession(agent, { id: "p1", path: dir });
      const st = async (id: unknown) => summarizedState(await agent.harness.conversation(Number(id), A.context));
      const tell = async (w: unknown) => { const { id } = await A.sendMessage(conv, `STUB_TOOL:subagent ${JSON.stringify(w)}`); await (await agent.harness.submission(Number(id), A.context)).wait(A.context); };
      const node = async () => ((await agent.harness.snapshot(WorkflowDoc, conv.id, A.context)) as any).runs.wf1.nodes.a;
      const atWork = async (attempt: number): Promise<string> => { const n = await poll("the node running", node, { ok: (x: any) => x.state === "running" && x.attempt === attempt }); await poll("its answer on", async () => (await st(n.sessionId)).busy); return n.sessionId; };
      const got = async (id: string, text: string) => (await st(id)).items.filter((x: any) => (x.type === "subagent-message" || x.type === "feedback") && x.text === text).length;
      await tell(wf("guide"));
      await tell(wf("start", { nodes: [{ id: "a", brief: work.hold, toolset: "read-only" }] }));
      const one = await atWork(1);
      let g = holdSends(one);
      let said = say({ agent, conv, text: "one" });
      await g.asked;
      expect((await agent.workflows.cancel(conv, "wf1", undefined)).ok).toBe(true);
      g.release();
      await blocked({ agent, conv, said: await said });
      expect([(await node()).state, await got(one, "one"), (await st(one)).busy]).toEqual(["cancelled", 0, false]);
      const reports = async () => { const s = await st(conv.id); return s.busy ? [] : s.items.filter((x: any) => x.type === "subagent-report").map((x: any) => String(x.text)); };
      const first = await poll("the parent told", reports, { ok: (r: string[]) => r.length === 1 });
      expect(first[0]).not.toContain("feedback"); // (Stage 13.1p: it never went)
      expect((await agent.workflows.retry(conv, "wf1", undefined)).ok).toBe(true);
      const two = await atWork(2);
      expect(two).not.toBe(one);
      g = holdSends(two);
      said = say({ agent, conv, text: "two" });
      await g.asked;
      g.release();
      await said;
      // (Stage 13.1p) noted for the run's report once it went
      const notes = async () => ((await agent.harness.snapshot(WorkflowDoc, conv.id, A.context)) as any).runs.wf1.notes ?? [];
      if (noted) await poll("its note", notes, { ok: (n: any) => n.includes(noted) });
      // (Stage 13.2d) "three", still held as the node ends and the run's report goes
      const late = noted ? holdSends(two) : undefined;
      if (late) { said = say({ agent, conv, text: "three" }); await late.asked; }
      work.open();
      await poll("the node done", node, { ok: (x: any) => x.state === "completed" });
      await poll("it took the message", async () => { const s = await st(two); return !s.busy && (await got(two, "two")) === 1; });
      expect(await got(two, "one")).toBe(0);
      if (!noted) return;
      const told = async () => (await reports()).join("\n\n").split("\n\n[").map((x) => x.replace(/^\[/, ""));
      const wfs = (all: string[]) => all.filter((x) => x.startsWith("workflow wf1 completed"));
      expect(wfs(await poll("the run's report", told, { ok: (x: string[]) => wfs(x).length === 1 }))[0]).toContain(noted);
      // (Stage 13.2d) "two" waited in the node's queue as it answered (no tool round to join): its own answer, told
      const answers = (all: string[], text: string) => all.filter((x) => x.startsWith("subagent wf1-a answered the user's feedback on node a of workflow wf1") && x.includes(`The user wrote: "${text}"`)).length;
      await poll("two's answer told", told, { ok: (x: string[]) => answers(x, "two") === 1 });
      late!.release();
      await said;
      await poll("three's answer told", told, { ok: (x: string[]) => answers(x, "three") === 1 });
      expect([await got(two, "three"), (await notes()).length, wfs(await told()).length, answers(await told(), "two")]).toEqual([1, 0, 1, 1]); // (no note for a later report either)
    } finally { work.open(); for (const off of offs) off(); await agent.harness.close(A.context).catch(() => {}); await agent.codemode.close().catch(() => {}); }
  };

  test("the agent's op send: refused once the node is cancelled; one to the retried node goes", async () => {
    await run("gated-send",
      async ({ agent, conv, text }) => { const { id } = await A.sendMessage(conv, `STUB_TOOL:subagent ${JSON.stringify(wf("send", { run: "wf1", node: "a", message: text }))}`); await (await agent.harness.submission(Number(id), A.context)).wait(A.context); },
      async ({ conv }) => { const t = (await summarizedState(conv)).items.filter((x: any) => x.type === "tool").at(-1); expect([t.status, t.output]).toEqual(["error", "The message to node a did not go: the node was cancelled."]); });
  }, 60_000);

  test("a person's feedback: ends stopped, saying the node was cancelled; one to the retried node goes", async () => {
    const items = async (agent: any, conv: any) => ((await agent.harness.snapshot(FeedbackDoc, conv.id, A.context)) as any).items as any[];
    await run("gated-feedback",
      async ({ agent, conv, text }) => {
        const r = await agent.workflows.send(conv, "wf1", "a", { ask: { key: "wf:wf1:a", text, when: "pause", tellParent: true, redo: true, requestId: text, mark: `fb-${text}` }, redo: true, steer: async (ask: any) => ({ ok: true, item: (await agent.feedback.start(conv, ask)).item }) });
        expect(r.made.delivery).toBe("steer");
      },
      async ({ agent, conv }) => {
        const it = await poll("the feedback ended", async () => (await items(agent, conv))[0], { ok: (x: any) => x.state !== "sent" && x.state !== "held" });
        expect([it.state, it.why]).toEqual(["stopped", "the node was cancelled"]);
      }, "node a was sent the user's feedback while it worked");
  }, 60_000);
});

describe("(Stage 13.2u) a feedback to a node at work, by whose answer took it", () => {
  test("the brief's (after a tool round; an old record without the note's mark too): the run's report only; a later run's, a restart in between: told by itself, once", async () => {
    const dir = join(tmp, "whose-answer");
    mkdirSync(dir, { recursive: true });
    const open = async (): Promise<any> => { const x: any = await A.openAgent({ stub: true, dbPath: join(dir, "a.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log() {}, subagents: true }); x.harness.resume(); return x; };
    const shut = async (x: any) => { await x.harness.close(A.context).catch(() => {}); await x.codemode.close().catch(() => {}); };
    const g1 = gate(dir, "joined"), g2 = gate(dir, "answering");
    let agent = await open();
    try {
      let conv: any = await A.createSession(agent, { id: "p1", path: dir });
      const st = async (id: unknown) => summarizedState(await agent.harness.conversation(Number(id), A.context));
      const tell = async (w: unknown) => { const { id } = await A.sendMessage(conv, `STUB_TOOL:subagent ${JSON.stringify(w)}`) as any; await (await agent.harness.submission(Number(id), A.context)).wait(A.context); };
      const snap = (doc: any) => agent.harness.snapshot(doc, conv.id, A.context) as Promise<any>;
      const working = async (run: string, busy: (s: any) => unknown) => { const n = await poll(`${run} running`, async () => (await snap(WorkflowDoc)).runs[run].nodes.a, { ok: (x: any) => x.state === "running" }); await poll(`${run} at work`, async () => busy(await st(n.sessionId))); return String(n.sessionId); };
      const item = async (text: string) => (await snap(FeedbackDoc))?.items.find((i: any) => i.text === text);
      const say = async (run: string, text: string) => {
        const r = await agent.workflows.send(conv, run, "a", { ask: { key: `wf:${run}:a`, text, when: "pause", tellParent: true, redo: false, requestId: text, mark: `fb-${text}` }, redo: false, steer: async (ask: any) => ({ ok: true, item: (await agent.feedback.start(conv, ask)).item }) });
        expect(r.made.delivery).toBe("steer");
        await poll(`${text} noted`, async () => (await snap(WorkflowDoc)).runs[run].notes?.length);
      };
      const told = async () => { const s = await st(conv.id); return s.busy ? [] : s.items.filter((x: any) => x.type === "subagent-report").map((x: any) => String(x.text)).join("\n\n").split("\n\n[").map((x: string) => x.replace(/^\[/, "")) as string[]; };
      const about = (all: string[], text: string) => all.filter((x) => x.includes(" the user's feedback on node a of ") && x.includes(`The user wrote: "${text}"`)).length;
      await tell(wf("guide"));
      // it joins the brief's work after its tool call; its record as one from before 13.2d
      await tell(wf("start", { nodes: [{ id: "a", brief: `STUB_BASH:${g1.cmd}`, writes: ["x/**"] }] }));
      await working("wf1", (s) => tools(s).some((t: any) => t.status === "running"));
      await say("wf1", "joined");
      await conv.commit(async (tx: any) => { delete (await tx.doc(FeedbackDoc, conv.id)).items[0].noted; }, A.context);
      g1.open();
      expect((await poll("wf1's report", told, { ok: (x) => x.some((r) => r.startsWith("workflow wf1 completed")) })).find((r) => r.startsWith("workflow wf1 completed"))).toContain("(workflow wf1 node a): joined");
      await poll("joined answered", async () => (await item("joined")).state === "answered");
      // the agent's message, then the feedback, wait as the node writes its last answer; the message's run calls a tool
      await tell(wf("start", { nodes: [{ id: "a", brief: g2.hold, writes: ["y/**"] }] }));
      const kid = await working("wf2", (s) => s.busy);
      await tell(wf("send", { run: "wf2", node: "a", message: "STUB_BASH:echo m" }));
      await say("wf2", "later");
      await shut(agent);
      agent = await open();
      conv = await agent.harness.conversation(conv.id, A.context);
      g2.open();
      const it = await poll("later answered", () => item("later"), { ok: (i: any) => i.state === "answered" });
      expect(it.takenAfter).toBe("bash");
      expect(it.answer.sessionId).toBe(kid);
      const all = await poll("its answer told", told, { ok: (x) => about(x, "later") > 0 && x.some((r) => r.startsWith("workflow wf2 completed")) });
      expect(all.find((r) => r.startsWith("workflow wf2 completed"))).not.toContain("later");
      expect([about(all, "later"), about(all, "joined")]).toEqual([1, 0]);
    } finally { g1.open(); g2.open(); await shut(agent); }
  }, 60_000);
});

describe("worktree nodes over HTTP (Stage 12.0g, D615)", () => {
  test("worktree nodes with overlapping writes run at once, each in its own worktree from the folder's HEAD; results in the session folder; the node after is told the branch; the delete takes folder and branch", async () => {
    if (!Bun.which("git")) return;
    const [pid, proj] = await gitProject("wtrun");
    const head = hostGit(proj, ["rev-parse", "--short", "HEAD"]);
    writeFileSync(join(proj, "src", "a.txt"), "changed in the folder\n"); // (uncommitted: stays in the session folder)
    const parent = await sessionIn(pid);
    const g = gate(tmp, "wt-both");
    const started = await call(parent, wf("start", { name: "wt", nodes: [
      { id: "a", brief: `STUB_BASH:${g.cmd}`, writes: ["src/**"], worktree: true },
      { id: "b", brief: `STUB_BASH:${g.cmd}`, writes: ["src/**"], worktree: true },
      { id: "w", brief: 'STUB_TOOL:write {"path":"src/w.txt","content":"w"}', writes: ["src/**"], worktree: true },
      { id: "c", brief: "after a", dependsOn: ["a"], toolset: "read-only" },
    ] }));
    expect(started.status).toBe("done");
    // a and b at work together (same writes), each on its own branch
    const at = await until(parent, (st) => { const n = nodesOf(st); return n.a?.state === "running" && n.b?.state === "running" && n.a.branch && n.b.branch ? n : undefined; });
    const [sa, sb] = [at.a.sessionId, at.b.sessionId];
    expect([at.a.branch, at.b.branch]).toEqual([`piayn/${sa}`, `piayn/${sb}`]);
    expect(existsSync(join(proj, ".piayn", "worktrees", sa))).toBe(true);
    expect(readFileSync(join(proj, ".piayn", "worktrees", sa, "src", "a.txt"), "utf8")).toBe("a\n");
    expect(await firstMessage(sa)).toEndWith(`[You work in a git worktree of your own: ${proj}/.piayn/worktrees/${sa}, branch piayn/${sa} from the session folder's branch topic at ${head} (its 1 uncommitted change is not in it). Your writes are from there. Commit your work on that branch and name the branch and the commit in your final answer; nothing merges it by itself.]`);
    expect(await firstMessage(sa)).toContain(`saved as ${proj}/.piayn/workflows/wf1/a.md`);
    g.open();
    const end = await until(parent, (st) => { const n = nodesOf(st); return Object.values(n).length === 4 && Object.values(n).every((x: any) => x.state === "completed") ? n : undefined; }, 30_000);
    // w's write went into its worktree, not the session folder; the results are in the session folder
    expect(readFileSync(join(proj, ".piayn", "worktrees", end.w.sessionId, "src", "w.txt"), "utf8")).toBe("w");
    expect(existsSync(join(proj, "src", "w.txt"))).toBe(false);
    for (const n of ["a", "b", "w", "c"]) expect(existsSync(join(proj, ".piayn", "workflows", "wf1", `${n}.md`))).toBe(true);
    expect(readFileSync(join(proj, "src", "a.txt"), "utf8")).toBe("changed in the folder\n");
    // c (read-only, in the session folder) is told a's branch and its last commit
    expect(await firstMessage(end.c.sessionId)).toEndWith(`[a worked on branch piayn/${sa} (at ${head}): that work is not in your folder; merge or cherry-pick what you need with git.]`);
    expect(end.c.branch).toBeUndefined();
    const status = await call(parent, wf("status", { run: "wf1" }));
    expect(String(status.output)).toContain(`- a: completed (session ${sa}, worktree piayn/${sa}) -> .piayn/workflows/wf1/a.md`);
    // the node session's delete (the trash) and its purge take its folder and its branch (no commit of its own)
    const sw = end.w.sessionId, wPath = join(proj, ".piayn", "worktrees", sw);
    expect((await c.post(`/api/sessions/${sw}/delete`, {})).status).toBe(200);
    expect((await c.post(`/api/trash/${sw}/purge`, {})).status).toBe(200);
    for (let i = 0; i < 100 && existsSync(wPath); i++) await Bun.sleep(50);
    expect(existsSync(wPath)).toBe(false);
    expect(hostGit(proj, ["branch", "--list", `piayn/${sw}`])).toBe("");
  }, 90_000);

  test("a retry's new session takes over the earlier attempt's worktree (what it left stays)", async () => {
    if (!Bun.which("git")) return;
    const [pid, proj] = await gitProject("wtretry");
    const parent = await sessionIn(pid);
    await call(parent, wf("start", { nodes: [{ id: "f", brief: "STUB_FAIL:the build broke", writes: ["src/**"], worktree: true }] }));
    const one = await until(parent, (st) => { const n = nodesOf(st).f; return n?.state === "failed" && n.branch ? n : undefined; });
    const wPath = join(proj, ".piayn", "worktrees", one.sessionId);
    writeFileSync(join(wPath, "src", "left.txt"), "left by attempt 1\n");
    const r = await call(parent, wf("retry", { run: "wf1" }));
    expect(r.status).toBe("done");
    const two = await until(parent, (st) => { const n = nodesOf(st).f; return n?.attempt === 2 && n.state === "failed" && n.branch ? n : undefined; });
    expect(two.sessionId).not.toBe(one.sessionId);
    expect(two.branch).toBe(one.branch);
    expect((await until(two.sessionId, (s) => s.worktree?.branch && s)).worktree).toEqual({ branch: one.branch });
    expect((await stateOf(c, one.sessionId)).worktree).toBeUndefined();
    expect(readFileSync(join(wPath, "src", "left.txt"), "utf8")).toBe("left by attempt 1\n");
    expect(await firstMessage(two.sessionId)).toContain(`[You work in a git worktree of your own: ${wPath}, branch ${one.branch}. Your writes`);
  }, 60_000);

  test("(DF3 7) a git project with no worktree: a workflow's files under .piayn/ are not in git status (/.piayn/ in .git/info/exclude)", async () => {
    if (!Bun.which("git")) return;
    const [pid, proj] = await gitProject("wtnone");
    const parent = await sessionIn(pid);
    await call(parent, wf("start", { nodes: [{ id: "look", brief: "look", toolset: "read-only" }] }));
    await until(parent, (st) => nodesOf(st).look?.state === "completed");
    expect(existsSync(join(proj, ".piayn", "workflows", "wf1", "look.md"))).toBe(true);
    expect(hostGit(proj, ["status", "--short"])).toBe("");
    expect(readFileSync(join(proj, ".git", "info", "exclude"), "utf8").split("\n").filter((l) => l === "/.piayn/")).toEqual(["/.piayn/"]);
  }, 40_000);

  test("refused before anything starts: a project that cannot have worktrees (start and check), a read-only node with one", async () => {
    const parent = await sessionIn(TEST_PROJECT);
    const def = { nodes: [{ id: "n", brief: "x", writes: ["src/**"], worktree: true }] };
    for (const op of ["check", "start"]) {
      const t = await call(parent, wf(op, def));
      expect(t.status).toBe("error");
      expect(String(t.output)).toMatch(/\n- bad_worktree: n: this project cannot have worktrees \(.+\); leave worktree out\n/);
    }
    expect((await stateOf(c, parent)).workflows ?? []).toEqual([]);
    const ro = await call(parent, wf("check", { nodes: [{ id: "r", brief: "x", toolset: "read-only", worktree: true }] }));
    expect(String(ro.output)).toContain("- bad_worktree: node r is read-only: a worktree is for a node that changes files");
  }, 40_000);
});
