// A message a task follows by pi-durable 1.6's notify (Stage 6.1m, D343; src/durable-wait.ts): a send carries the
// follower (SendOptions.notify) into its submission; where the message goes on under a new request id its follower goes
// with it under that id (a Stop's hold: the held item and the submission a person's Send admits; an Interrupt's move:
// the moved message and the others queued again), and the settle of the first one says where it went ({held} /
// {moved, by}); a held one dropped or edited signals its follower (no submission to settle; a follower that is gone
// fails nothing); a followed message left queued in a session gone idle is taken back (withdrawStranded: settled
// {withdrawn: "idle"}), a person's own queued message stays. In-process with the stub model; reporters that use it:
// tests/subagents.test.ts, teams, pip, workflows. Run: bun test tests/durable-notify.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { gate } from "./helpers/gate.ts";
import { poll } from "./helpers/poll.ts";

cleanEnv();
const tmp = tmpHome("piayn-notify-");
const dir = join(tmp, "ws");
mkdirSync(dir, { recursive: true });
/** A follower that does not exist: deliveries to it are not_found, which fails nothing. */
const T = 987_654_321;
let agent: any, h: any, A: any, summarizedState: any;
beforeAll(async () => {
  A = await import("../src/agent.ts");
  ({ summarizedState } = await import("./helpers/agent-state.ts"));
  agent = await A.openAgent({ stub: true, dbPath: join(tmp, "n.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log() {} });
  h = agent.harness;
  h.resume();
});
afterAll(async () => { await h?.close(A.context).catch(() => {}); });

const rec = async (id: unknown) => (await h.submission(Number(id), A.context))?.status(A.context);
const byRequest = async (conv: any, rid: string) => conv.commit((tx: any) => tx.submissionByRequest(conv.id, rid), A.context);
const view = async (conv: any) => summarizedState(conv, { stopped: await A.stoppedTasks(agent, conv) });
const until = (what: string, f: () => Promise<unknown>) => poll(what, f);
const live = (conv: any) => until("a live answer", async () => (await view(conv)).items.some((x: any) => x.type === "assistant" && x.live));
const send = (conv: any, text: string, requestId: string, whenBusy = "followUp", notify?: unknown) => A.sendMessage(conv, text, { requestId, whenBusy, ...(notify ? { notify } : {}) });

// (D266, D343) the reporters' durable contract: a stored task goes on in its phase after an update, so the name, the
// version and every phase a stored one may be in stay; a new one starts at the phase that follows by notify (the team
// reporter's: tests/teams.test.ts)
describe("the reporters' tasks", () => {
  test("name, version, first checkpoint and phases: the subagent reporter and the workflow node", async () => {
    const { createSubagents } = await import("../src/subagents.ts");
    const { createWorkflows } = await import("../src/workflows.ts");
    const deps: any = { meta: {}, projectOf: () => "", log: () => {}, levels: ["off"], clampThinking: (_r: unknown, l: string) => l, send: async () => undefined, stop: async () => {}, harness: () => undefined, enabled: () => true, removeTools: () => [] };
    const r: any = (createSubagents(deps).Reporter as any).definition;
    expect([r.name, r.version, r.initial({}), Object.keys(r.phases)]).toEqual(["piayn.subagent-reporter", 1, { phase: "send" }, ["send", "settle", "moved", "deliver", "follow"]]);
    // (Stage 12.5k, D648) one that follows a relayed background task's message starts asleep on it, in an existing phase
    expect(r.initial({ name: "c", sessionId: "2", message: "", requestId: "background:bgx1", relay: true })).toEqual({ phase: "settle", key: "background:bgx1" });
    const n: any = (createWorkflows({ ...deps, subagentsDoc: {}, models: {}, messageKind: "k", childInstructions: () => "", onChange: () => {} }).NodeTask as any).definition;
    expect([n.name, n.version, n.initial({}), Object.keys(n.phases)]).toEqual(["piayn.workflow-node", 1, { phase: "send" }, ["send", "settle", "held", "moved", "deliver", "follow"]]);
  });
  test("PiP's follow: a follow of PiP's message starts at call, one of a session's work (no message) at wait, as before", async () => {
    const { createPip } = await import("../src/pip.ts");
    const f: any = (createPip({ meta: {}, log: () => {}, harness: () => undefined, enabled: () => true, now: () => 1, send: async () => undefined } as any).Follow as any).definition;
    expect([f.name, f.version, f.initial({ key: "pip:1", sessionId: "2", title: "", requestId: "pip-send:1" }), f.initial({ key: "pip:1", sessionId: "2", title: "" }), f.initial({ key: "pip:1", sessionId: "2", title: "", submissionId: "3" })])
      .toEqual(["piayn.pip-follow", 1, { phase: "call" }, { phase: "wait" }, { phase: "wait" }]);
    expect(Object.keys(f.phases)).toEqual(["call", "sent", "settle", "moved", "wait", "follow"]);
  });
});

// (Stage 11.4y, D577) an error while a reporter settles its message or follows a move: reported failed (the team
// reporter as the subagent one; PiP's follow and the workflow node also when it comes out of afterMove), thrown only
// while the harness closes. The phases called with a stand-in runtime: `read` answers readSignal (MessageGone:
// nothing), `commits` each commit in turn (an Error: thrown; else run with the stand-in tx); `run` judges the phase as
// pi-durable's scheduler does (Stage 11.6u, D582: its rule 6 — a phase that ends running on the checkpoint it began
// with made no durable progress, and the task faults; a sleep or a wait is not that).
describe("an error while a reporter settles or follows a move", () => {
  const MOVED = { status: "unanswered", reason: "aborted", detail: { moved: "k2", by: 5 } };
  const runtime = (read: (def: any, key: string) => any, commits: (Error | undefined)[], tx: any = {}, closing = false) => {
    const ac = new AbortController();
    if (closing) ac.abort();
    const done: any[] = [];
    const rt = {
      conversationId: 7, taskId: 9, signal: ac.signal, done,
      readSignal: async (def: any, key: string) => def.name === "piayn.message-gone" ? undefined : read(def, key),
      commit: async (fn: any) => { const c = commits.shift(); if (c) throw c; const r = await fn(tx); done.push(r); return r; },
      sleepUntil: async (until: number, checkpoint: unknown) => { done.push({ status: "sleeping", until, checkpoint }); },
      now: () => 1_000,
      snapshot: async () => ({ createdAt: 1 }),
    };
    return rt;
  };
  /** Phase `task.state.checkpoint.phase` of definition `d` run on `rt`; a phase that made no durable progress: the fault. */
  const run = async (d: any, task: any, rt: any) => {
    const from = task.state.checkpoint;
    await d.phases[from.phase](task, rt, {});
    const end = [...rt.done].reverse().find((r: any) => r?.status !== undefined) ?? { status: "running", checkpoint: from };
    if (end.status === "running" && JSON.stringify(end.checkpoint) === JSON.stringify(from)) throw new Error(`Task phase ${from.phase} returned without durable progress`);
  };
  const settledAs = (value: unknown) => () => ({ kind: "value", value });
  /** A harness whose session 3 has no submission under any request id (`fail`: reading it throws). */
  const harness = (fail?: Error) => ({ conversation: async () => { if (fail) throw fail; return { id: 3, commit: (fn: any) => fn({ submissionByRequest: async () => undefined }) }; }, waitForTask: async () => {} });
  const base: any = { meta: {}, projectOf: () => "", log: () => {}, levels: ["off"], clampThinking: (_r: unknown, l: string) => l, send: async () => undefined, stop: async () => {}, enabled: () => true, removeTools: () => [] };

  test("the team reporter: settle and moved tell the lead it failed (teamAnswerText's failed form); closing: thrown", async () => {
    const { createTeams, teamAnswerText } = await import("../src/teams.ts");
    const failed = (key: string) => ({ note: "failed", key, text: teamAnswerText({ name: "m", sessionId: "3", note: "failed", body: "boom" }) });
    const d: any = (createTeams({ ...base, harness: () => harness(new Error("boom")) }).TeamReporter as any).definition;
    const task = (key: string, phase: string) => ({ input: { name: "m", memberId: "3", requestId: "team:1" }, state: { checkpoint: { phase, key } } });
    // settle: reading what woke it throws
    let rt = runtime(() => { throw new Error("boom"); }, []);
    await run(d, task("k", "settle"), rt);
    expect(rt.done).toEqual([{ status: "running", checkpoint: { phase: "tell", report: failed("ek") } }]);
    // moved: the moved message's submission cannot be read
    rt = runtime(() => undefined, []);
    await run(d, task("k2", "moved"), rt);
    expect(rt.done).toEqual([{ status: "running", checkpoint: { phase: "tell", report: failed("ek2") } }]);
    // settle woken by a move, then that read throws (afterMove, awaited inside settle's try)
    rt = runtime(settledAs(MOVED), [new Error("no wait")]);
    await run(d, task("k", "settle"), rt);
    expect(rt.done).toEqual([{ status: "running", checkpoint: { phase: "tell", report: failed("ek2") } }]);
    // the harness closes: thrown (the phase runs again after the restart), nothing told
    rt = runtime(() => { throw new Error("boom"); }, [], {}, true);
    await expect(run(d, task("k", "settle"), rt)).rejects.toThrow("boom");
    expect(rt.done).toEqual([]);
  });

  // (Stage 11.4z, D577) the same for "sent"'s read of its submission and the old phases' one read (wait, follow)
  test("the team reporter: sent, wait and follow tell the lead it failed; closing: thrown", async () => {
    const { createTeams, teamAnswerText } = await import("../src/teams.ts");
    const failed = (key: string) => ({ note: "failed", key, text: teamAnswerText({ name: "m", sessionId: "3", note: "failed", body: "boom" }) });
    const told = (key: string) => [{ status: "running", checkpoint: { phase: "tell", report: failed(key) } }];
    const task = (phase: string, request?: string) => ({ input: { name: "m", memberId: "3", requestId: "team:1" }, state: { checkpoint: { phase, ...(request ? { key: "k", request } : {}) } } });
    // sent: the submission cannot be read
    let d: any = (createTeams({ ...base, harness: () => harness(new Error("boom")) }).TeamReporter as any).definition;
    let rt = runtime(() => undefined, []);
    await run(d, task("sent"), rt);
    expect(rt.done).toEqual(told("eteam:1"));
    rt = runtime(() => undefined, [], {}, true);
    await expect(run(d, task("sent"), rt)).rejects.toThrow("boom");
    expect(rt.done).toEqual([]);
    // wait and follow: the message was answered, its answer cannot be read
    const answered = {
      conversation: async () => ({ id: 3, commit: (fn: any) => fn({ submissionByRequest: async () => ({ id: 20 }) }), entries: async () => { throw new Error("boom"); } }),
      submission: async () => ({ status: async () => ({ id: 20, conversationId: 3, status: "done", answer: 5 }) }),
    };
    d = (createTeams({ ...base, harness: () => answered }).TeamReporter as any).definition;
    rt = runtime(() => undefined, []);
    await run(d, task("wait"), rt);
    expect(rt.done).toEqual(told("eteam:1"));
    rt = runtime(() => undefined, []);
    await run(d, task("follow", "r1"), rt);
    expect(rt.done).toEqual(told("er1"));
    rt = runtime(() => undefined, [], {}, true);
    await expect(run(d, task("wait"), rt)).rejects.toThrow("boom");
    expect(rt.done).toEqual([]);
  });

  // (Stage 11.6u; Stage 11.6a, RV4 #1) a refused send (a full queue) looks again in a moment: a sleep on the same
  // checkpoint, not a commit of it (that one faulted the task and the answer was lost)
  test("the team reporter's send: a refused send sleeps on its checkpoint", async () => {
    const { createTeams } = await import("../src/teams.ts");
    const d: any = (createTeams({ ...base, harness: () => harness(), send: async () => { throw new Error("queue full"); } }).TeamReporter as any).definition;
    const report = { key: "k", text: "done", note: "answered" };
    const rt = runtime(() => undefined, []);
    await run(d, { input: { name: "m", memberId: "3", requestId: "team:1" }, state: { checkpoint: { phase: "send", report } } }, rt);
    expect(rt.done).toEqual([{ status: "sleeping", until: 6_000, checkpoint: { phase: "send", report } }]);
  });

  test("PiP's follow: what afterMove throws goes into a failed report (couldNot)", async () => {
    const { createPip, PipDoc } = await import("../src/pip.ts");
    const meta = {};
    const state: any = { follows: {}, outbox: [] };
    const tx = { doc: async (tok: any) => (tok === PipDoc ? state : tok === meta ? { createdAt: 1 } : {}), createTask: async () => 11, task: async () => undefined };
    const f: any = (createPip({ meta, log: () => {}, harness: () => harness(), enabled: () => true, now: () => 1, send: async () => undefined } as any).Follow as any).definition;
    // the move's wait refused (it goes on in this invocation); the "stopped" report's commit throws once
    const rt = runtime(settledAs(MOVED), [new Error("no wait"), new Error("boom")], tx);
    await run(f, { input: { key: "pip:1", sessionId: "3", title: "t", requestId: "k" }, state: { checkpoint: { phase: "settle", key: "k" } } }, rt);
    expect(state.outbox.map((o: any) => o.status)).toEqual(["failed"]);
    expect(state.outbox[0].text).toContain("could not follow it: boom");
  });

  test("the workflow node: what afterMove throws is recorded failed (errorOutcome)", async () => {
    const { createWorkflows, WorkflowDoc } = await import("../src/workflows.ts");
    const meta = {}, saDoc = {};
    const doc: any = { tick: 0, runs: { wf1: { nodes: { a: { attempt: 1, sessionId: "3", state: "running" } } } } };
    const tx = { doc: async (tok: any) => (tok === WorkflowDoc ? doc : tok === saDoc ? { agents: {} } : tok === meta ? { createdAt: 1 } : {}) };
    const n: any = (createWorkflows({ ...base, meta, harness: () => ({ ...harness(), snapshot: async () => ({ createdAt: 1 }) }), subagentsDoc: saDoc, models: {}, messageKind: "k", childInstructions: () => "", onChange: () => {}, errorOutcome: (e: any) => ({ status: "failed", why: String(e?.message) }) }).NodeTask as any).definition;
    const rt = runtime(settledAs(MOVED), [new Error("no wait"), new Error("boom")], tx);
    await run(n, { input: { run: "wf1", node: "a", attempt: 1, sessionId: "3", name: "wf1-a", text: "", requestId: "k", deps: [] }, state: { checkpoint: { phase: "settle", key: "k" } } }, rt);
    expect([doc.runs.wf1.nodes.a.state, doc.runs.wf1.nodes.a.error]).toEqual(["failed", "boom"]);
  });
});

describe("a followed message (notify)", () => {
  test("a send carries its follower; a Stop's hold keeps it under the held request id and a Send admits it so; a drop signals (nothing fails)", async () => {
    const conv = await A.createSession(agent, dir);
    await send(conv, gate(tmp, "h-long").hold, "h-0", "steer");
    await live(conv);
    const z = await send(conv, "followed", "h-z", "followUp", { taskId: T, key: "h-z" });
    const p = await send(conv, "a person's", "h-p");
    const z2 = await send(conv, "followed too", "h-z2", "followUp", { taskId: T, key: "h-z2" });
    expect([(await rec(z.id))?.notify, (await rec(p.id))?.notify]).toEqual([{ taskId: T, key: "h-z" }, undefined]);
    expect(await agent.held.hold(conv)).toBe(3);
    await conv.abort(A.context);
    const items = (await h.snapshot((await import("../src/held.ts")).HeldDoc, conv.id, A.context)).items;
    const zr = `h-z~${z.id}`, z2r = `h-z2~${z2.id}`;
    expect(items.map((it: any) => [it.requestId, it.notify])).toEqual([[zr, { taskId: T, key: zr }], [`h-p~${p.id}`, undefined], [z2r, { taskId: T, key: z2r }]]);
    // the first submission says where it went (the held request id)
    expect([(await rec(z.id))?.reason, (await rec(z.id))?.detail]).toEqual(["aborted", { held: zr }]);
    // sent: admitted with its follower under that id; dropped: no submission, nothing fails
    expect(await agent.held.send(conv, String(z.id))).toBe(1);
    expect((await rec((await byRequest(conv, zr)).id))?.notify).toEqual({ taskId: T, key: zr });
    expect(await agent.held.drop(conv, String(z2.id))).toBe(true);
    expect(await byRequest(conv, z2r)).toBeUndefined();
    await conv.waitForIdle(A.context);
  }, 30_000);

  test("an Interrupt's move: the follower goes with the moved message and the others under their new request ids; the first settles {moved, by}", async () => {
    const conv = await A.createSession(agent, dir);
    await send(conv, gate(tmp, "m-long").hold, "m-0", "steer");
    await live(conv);
    const z = await send(conv, "followed", "m-z", "followUp", { taskId: T, key: "m-z" });
    const y = await send(conv, "moved itself", "m-y", "followUp", { taskId: T, key: "m-y" });
    const p = await send(conv, "a person's", "m-p");
    expect(await agent.moveQueued(conv, Number(y.id), "interrupt")).toBe("moved");
    const zr = `m-z~${y.id}`, yr = `m-y~${y.id}`;
    const [dz, dy] = [(await rec(z.id))?.detail, (await rec(y.id))?.detail];
    expect([dz.moved, dy.moved, dz.by, Number.isSafeInteger(dz.by)]).toEqual([zr, yr, dy.by, true]);
    await h.waitForTask(dz.by, A.context);
    expect([(await rec((await byRequest(conv, zr)).id))?.notify, (await rec((await byRequest(conv, yr)).id))?.notify, (await rec((await byRequest(conv, `m-p~${y.id}`)).id))?.notify])
      .toEqual([{ taskId: T, key: zr }, { taskId: T, key: yr }, undefined]);
    expect((await rec(p.id))?.detail).toEqual({ moved: `m-p~${y.id}`, by: dz.by });
    await conv.waitForIdle(A.context);
  }, 30_000);

  test("a followed message left queued in a session gone idle (a failed run keeps its queue) is taken back; a person's, and one whose follower ended, stay; a busy session's are not", async () => {
    const { withdrawStranded, IDLE_SETTLEMENT } = await import("../src/durable-wait.ts");
    const { InboxDoc, LiveDoc } = await import("@earendil-works/pi-durable");
    // a live task to follow with (another session's held run; deliveries to it change nothing it reads)
    const other = await A.createSession(agent, dir);
    await send(other, gate(tmp, "s-other").hold, "o-0", "steer");
    await live(other);
    const L = Number((await h.snapshot(LiveDoc, other.id, A.context)).run.taskId);
    const conv = await A.createSession(agent, dir);
    const g = gate(dir, "s-cmd");
    await send(conv, `STUB_BASH:${g.cmd}`, "s-0", "steer");
    await until("the command runs", async () => (await view(conv)).items.some((x: any) => x.type === "tool" && x.status === "running"));
    await send(conv, "STUB_FAIL:the model fails", "s-f", "steer"); // (placed after the call: its request fails, the run with it)
    const z = await send(conv, "followed", "s-z", "followUp", { taskId: L, key: "s-z" });
    const p = await send(conv, "a person's", "s-p");
    const e = await send(conv, "its follower ended", "s-e", "followUp", { taskId: T, key: "s-e" });
    expect(await withdrawStranded(h, Number(conv.id), A.context)).toBe(0); // (at work)
    g.open();
    await conv.waitForIdle(A.context);
    const queued = async () => ((await h.snapshot(InboxDoc, conv.id, A.context))?.items ?? []).map((it: any) => Number(it.id));
    expect(await queued()).toEqual([Number(z.id), Number(p.id), Number(e.id)]);
    expect(await withdrawStranded(h, Number(conv.id), A.context)).toBe(1);
    const r = await rec(z.id);
    expect([r?.status, r?.reason, r?.detail]).toEqual(["unanswered", IDLE_SETTLEMENT.reason, IDLE_SETTLEMENT.detail]);
    expect(await queued()).toEqual([Number(p.id), Number(e.id)]);
    expect([(await rec(p.id))?.status, (await rec(e.id))?.status, await withdrawStranded(h, Number(conv.id), A.context)]).toEqual(["queued", "queued", 0]);
    await other.abort(A.context);
  }, 30_000);
});
