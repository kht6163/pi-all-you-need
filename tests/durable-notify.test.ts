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
import { viewState } from "../src/durable-views.ts";

cleanEnv();
const tmp = tmpHome("piayn-notify-");
const dir = join(tmp, "ws");
mkdirSync(dir, { recursive: true });
/** A follower that does not exist: deliveries to it are not_found, which fails nothing. */
const T = 987_654_321;
let agent: any, h: any, A: any;
beforeAll(async () => {
  A = await import("../src/agent.ts");
  agent = await A.openAgent({ stub: true, dbPath: join(tmp, "n.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log() {} });
  h = agent.harness;
  h.resume();
});
afterAll(async () => { await h?.close(A.context).catch(() => {}); });

const rec = async (id: unknown) => (await h.submission(Number(id), A.context))?.status(A.context);
const byRequest = async (conv: any, rid: string) => conv.commit((tx: any) => tx.submissionByRequest(conv.id, rid), A.context);
const view = async (conv: any) => { const v = await viewState(conv, A.context); const r = A.summarize(v.value, { stopped: await A.stoppedTasks(agent, conv) }); v.dispose?.(); return r; };
const until = async (what: string, f: () => Promise<unknown>) => { for (let i = 0; i < 400; i++) { if (await f()) return; await Bun.sleep(20); } throw new Error(what); };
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
    const n: any = (createWorkflows({ ...deps, subagentsDoc: {}, models: {}, maxChildren: 8, messageKind: "k", childInstructions: () => "", onChange: () => {} }).NodeTask as any).definition;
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
