// Moving a queued message (Stage 3.8c, D146; adapted from pi-pocket (MIT) 0.20.0 4f91a23 / 367f91c / f5700c9):
// POST /api/sessions/:id/queue/<submission id> {mode} moves a queued steer to the queue (followUp) and back, or sends it
// now as an Interrupt: the run stops ("Stopped."), the message is answered first, the other queued messages come after
// it in their order with their modes. A message that already went refuses (409); a rerun of the task (what a restart
// does) sends nothing twice and stops no other run. A run that has to stream meanwhile is a held stub answer (Stage
// 5.4a, STUB_HOLD: until its gate opens, tests/helpers/gate.ts; before, a slow PIAYN_STUB_TPS 20 and a wall-clock bound).
// Run: bun test tests/queue-move.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { LiveDoc } from "@earendil-works/pi-durable";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { gate, HOLD_TEXT } from "./helpers/gate.ts";
import { client, newSession, pollState, stateOf, type Client } from "./helpers/http.ts";
import { maskingOn } from "./helpers/masking.ts";
import { startServer, waitLog, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-qmove-");
let s: Srv, c: Client;
beforeAll(async () => {
  s = await startServer({ home: join(tmp, "srv"), host: "127.0.0.1", seedProject: true });
  c = client(s.base);
}, 40_000);
afterAll(async () => { await s?.stop(); });

const state = (id: string) => stateOf(c, id);
const send = async (id: string, text: string, whenBusy = "steer") => {
  const r = await c.post(`/api/sessions/${id}/messages`, { text, whenBusy, requestId: `rq-${id}-${text}` });
  expect(r.status).toBe(202);
  return String(r.j.id);
};
const move = (id: string, sid: string, mode: unknown) => c.post(`/api/sessions/${id}/queue/${sid}`, { mode });
const until = (id: string, pred: (st: any) => unknown, what: string, ms = 10_000) => pollState(c, id, (st) => pred(st) && st, { what, ms });
const streaming = (st: any) => st.busy && st.items.some((i: any) => i.type === "assistant" && i.live);
const queued = (st: any) => st.items.filter((i: any) => i.queued).map((i: any) => `${i.text}:${i.mode}`);
const placed = (st: any) => st.items.filter((i: any) => i.type === "user" && !i.queued).map((i: any) => i.text);
const notes = (st: any) => st.items.filter((i: any) => i.type === "note").map((i: any) => i.code);
const answers = (st: any) => st.items.filter((i: any) => i.type === "assistant").map((i: any) => i.text).filter((t: string) => t.startsWith("stub reply"));
/** A held stub answer: it streams until its gate opens or something stops it (these tests never open the first run's). */
const held = (name: string) => gate(tmp, name);

describe("POST /queue/<id>", () => {
  test("steer -> queue -> steer in place; bad requests 400; a message gone 409", async () => {
    const id = await newSession(c);
    await send(id, held("m-long").hold);
    await until(id, streaming, "the run streams");
    const a = await send(id, "first", "steer");
    const b = await send(id, "second", "followUp");
    expect((await move(id, a, "followUp")).j).toEqual({ moved: true });
    expect(queued(await state(id))).toEqual(["first:followUp", "second:followUp"]);
    expect((await move(id, b, "steer")).status).toBe(200);
    expect((await move(id, a, "steer")).status).toBe(200);
    expect(queued(await state(id))).toEqual(["first:steer", "second:steer"]);
    const bad = await Promise.all([move(id, a, "now"), move(id, a, undefined), c.post(`/api/sessions/${id}/queue/0`, { mode: "steer" }), c.post(`/api/sessions/${id}/queue`, { mode: "steer" })]);
    expect(bad.map((r) => [r.status, r.j.code])).toEqual([[400, "bad_queue_move"], [400, "bad_queue_move"], [400, "bad_queue_move"], [400, "bad_queue_move"]]);
    expect((await c.call(`/api/sessions/${id}/queue/${a}`, { method: "DELETE", headers: { origin: s.base, "content-type": "application/json" } })).j).toEqual({ withdrawn: 1 });
    const gone = await move(id, a, "interrupt");
    expect([gone.status, gone.j.code]).toEqual([409, "queue_already_sent"]);
    expect((await move(id, "99999", "followUp")).j.code).toBe("queue_already_sent");
    expect(queued(await state(id))).toEqual(["second:steer"]); // nothing else changed
    await c.post(`/api/sessions/${id}/abort`, {});
  }, 30_000);

  test("Interrupt from the queue: the run stops, the message goes first, the others follow in order with their modes", async () => {
    const id = await newSession(c);
    // (the first answer's gate never opens: only the Interrupt can end that run)
    const long = held("i-long");
    await send(id, long.hold);
    await until(id, streaming, "the run streams");
    await send(id, "q1", "steer");
    const q2 = await send(id, "q2", "followUp");
    await send(id, "q3", "followUp");
    expect((await move(id, q2, "interrupt")).j).toEqual({ moved: true });
    const st = await until(id, (x) => !x.busy && placed(x).includes("q3"), "q2, q1 and q3 placed and answered", 10_000);
    // q2 first; q1 steers (pi-durable places it with q3 at the end of q2's answer, which runs no tool), q3 after it
    expect(placed(st)).toEqual([long.hold, "q2", "q1", "q3"]);
    expect([answers(st)[0], answers(st).at(-1)]).toEqual(["stub reply: q2", "stub reply: q3"]);
    expect(queued(st)).toEqual([]);
    expect(notes(st)).toEqual(["aborted"]); // "Stopped." under the stopped answer, as after Stop
    await waitLog(s, `session ${id} queued message ${q2} sent as an Interrupt`);
  }, 30_000);
});

describe("POST /queue/<id> {mode: \"edit\"} (Stage 4.1g, D195)", () => {
  test("gives back the words and files and leaves the queue in one go; a message gone or a report 409; a masked one stays queued", async () => {
    await maskingOn(s);
    const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const id = await newSession(c);
    expect((await c.post(`/api/sessions/${id}/uploads`, { name: "shot.png", data: PNG })).status).toBe(201);
    const long = held("e-long");
    await send(id, long.hold);
    await until(id, streaming, "the run streams");
    const a = await send(id, "first words", "followUp");
    const r0 = await c.post(`/api/sessions/${id}/messages`, { text: "with a file", whenBusy: "followUp", requestId: `rq-${id}-file`, attachments: [{ name: "shot.png", display: "shot.png" }] });
    expect(r0.status).toBe(202);
    const b = String(r0.j.id);
    const secret = `ghp_${"A1b2C3d4E5".repeat(4)}`;
    const m = await send(id, `use ${secret} here`, "followUp");
    const e1 = await move(id, a, "edit");
    expect([e1.status, e1.j]).toEqual([200, { text: "first words", attachments: [] }]);
    const e2 = await move(id, b, "edit");
    expect(e2.status).toBe(200);
    expect(e2.j.text).toBe("with a file");
    expect(e2.j.attachments).toEqual([{ name: "shot.png", display: "shot.png", size: expect.any(Number), mime: "image/png", image: true }]);
    const e3 = await move(id, m, "edit");
    expect([e3.status, e3.j.code]).toEqual([409, "queue_text_masked"]);
    expect(queued(await state(id)).length).toBe(1); // the masked one is still queued, the others left
    const gone = await move(id, a, "edit");
    expect([gone.status, gone.j.code]).toEqual([409, "queue_already_sent"]);
    expect((await move(id, "99999", "edit")).j.code).toBe("queue_already_sent");
    await c.post(`/api/sessions/${id}/abort`, {});
    const st = await until(id, (x) => !x.busy, "stopped");
    expect(placed(st)).toEqual([long.hold]); // none of them was sent
  }, 30_000);
});

describe("the interrupt task (in-process)", () => {
  test("its rerun (what a restart does) sends each message once and stops a later run no more", async () => {
    const { openAgent, createSession, sendMessage, summarize, stoppedTasks, context, SessionMeta } = await import("../src/agent.ts");
    const { summarizedState } = await import("./helpers/agent-state.ts");
    const { InboxDoc } = await import("@earendil-works/pi-durable");
    const dir = join(tmp, "inproc");
    mkdirSync(dir, { recursive: true });
    const agent = await openAgent({ stub: true, dbPath: join(dir, "q.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log() {} });
    const h: any = agent.harness;
    h.resume();
    const view = async (conv: any) => summarizedState(conv, { stopped: await stoppedTasks(agent, conv) });
    // the first run's answer never ends by itself; the later run's is held until the reruns are done
    const [long, later] = [held("t-long"), held("t-later")];
    try {
      const conv: any = await createSession(agent, dir);
      await sendMessage(conv, long.hold, { requestId: "a-0" });
      for (let i = 0; i < 200 && !(await view(conv)).items.some((x: any) => x.type === "assistant" && x.live); i++) await Bun.sleep(20);
      await sendMessage(conv, "x1", { requestId: "a-1", whenBusy: "followUp" });
      const x2 = await sendMessage(conv, "x2", { requestId: "a-2", whenBusy: "steer" });
      // the MCP unattended gate waits for x1 (as if a team had sent it): after the move it waits for its new request id
      await conv.commit(async (tx: any) => { (await tx.doc(SessionMeta, conv.id)).mcpGate = { source: "team", at: 1, pending: ["a-1"] }; }, context);
      expect(await agent.moveQueued(conv, Number(x2.id), "interrupt")).toBe("moved");
      expect((await h.snapshot(SessionMeta, conv.id, context)).mcpGate.pending).toEqual([`a-1~${x2.id}`]);
      // the commit took both out of the queue and made the task
      expect(((await h.snapshot(InboxDoc, conv.id, context))?.items ?? []).length).toBeLessThanOrEqual(1);
      const users = async () => (await view(conv)).items.filter((i: any) => i.type === "user" && !i.queued).map((i: any) => i.text);
      for (let i = 0; i < 300 && !(await users()).includes("x1"); i++) await Bun.sleep(20);
      await conv.waitForIdle(context);
      let st = await view(conv);
      expect(st.items.filter((i: any) => i.type === "user").map((i: any) => i.text)).toEqual([long.hold, "x2", "x1"]);
      // the request ids it went out with: the first ones, then ~<moved id>
      const rec = async (rid: string) => conv.commit((tx: any) => tx.submissionByRequest(conv.id, rid), context);
      expect([(await rec(`a-2~${x2.id}`))?.status, (await rec(`a-1~${x2.id}`))?.status]).toEqual(["done", "done"]);
      const stopped = [...(await stoppedTasks(agent, conv))];
      expect(stopped.length).toBe(1);
      // a later run, then the same task again (a restart reruns its phase from the start): nothing is sent twice, and
      // the later run is not the one it was made for, so it is not stopped
      await sendMessage(conv, later.hold, { requestId: "a-3" });
      for (let i = 0; i < 200 && !(await view(conv)).items.some((x: any) => x.type === "assistant" && x.live); i++) await Bun.sleep(20);
      const input = { content: "x2", requestId: `a-2~${x2.id}`, run: stopped[0], others: [{ content: "x1", mode: "followUp", requestId: `a-1~${x2.id}` }] };
      // and one made for the same old run whose message was never sent: it goes, into the later run, which goes on
      const fresh = { content: "x9", requestId: "a-9", run: stopped[0], others: [] };
      for (const inp of [input, fresh]) {
        const t = await conv.commit((tx: any) => tx.createTask(agent.queueInterruptTask, inp, { ownership: { kind: "conversation" }, background: true, conversationId: conv.id }), context);
        for (let i = 0; i < 300 && (await h.getTask(t, context))?.state?.status !== "terminal"; i++) await Bun.sleep(20);
        expect((await h.getTask(t, context))?.state?.outcome?.status).toBe("completed");
      }
      // (the later run still streams: both ran while it worked) now it may end
      expect((await view(conv)).items.some((x: any) => x.type === "assistant" && x.live)).toBe(true);
      later.open();
      for (let i = 0; i < 300 && !(await view(conv)).items.some((x: any) => x.type === "assistant" && x.text === HOLD_TEXT); i++) await Bun.sleep(20);
      await conv.waitForIdle(context);
      st = await view(conv);
      expect(st.items.filter((i: any) => i.type === "user").map((i: any) => i.text)).toEqual([long.hold, "x2", "x1", later.hold, "x9"]);
      expect(st.items.some((i: any) => i.type === "assistant" && i.text === HOLD_TEXT)).toBe(true); // the later run answered in full
      expect(st.items.filter((i: any) => i.type === "note").map((i: any) => i.code)).toEqual(["aborted"]);
    } finally { await h.close(context).catch(() => {}); }
  }, 30_000);

  test("the composer's Interrupt (Stage 5.0a): a report batch, a webhook's and a schedule's message stay behind it with their origins; a moved one keeps a report too; a handoff that sent nothing leaves no receipt", async () => {
    const { openAgent, createSession, sendMessage, summarize, stoppedTasks, context, SessionMeta } = await import("../src/agent.ts");
    const { summarizedState } = await import("./helpers/agent-state.ts");
    const { REPORT_ENTRY_KIND } = await import("../src/subagents.ts");
    const { InterruptsDoc } = await import("../src/queue-move.ts");
    const { mcpOrigin, personRequest } = await import("../src/mcp/tools.ts");
    const dir = join(tmp, "inproc-composer");
    mkdirSync(dir, { recursive: true });
    const agent = await openAgent({ stub: true, dbPath: join(dir, "q.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log() {} });
    const h: any = agent.harness;
    h.resume();
    const view = async (conv: any) => summarizedState(conv, { stopped: await stoppedTasks(agent, conv) });
    // (each first run's answer never ends by itself: an Interrupt stops it)
    const long = held("c-long");
    const live = async (conv: any) => { for (let i = 0; i < 200 && !(await view(conv)).items.some((x: any) => x.type === "assistant" && x.live); i++) await Bun.sleep(20); };
    const placedOf = (st: any) => st.items.filter((i: any) => (i.type === "user" || i.type === "subagent-report") && !i.queued).map((i: any) => i.type === "subagent-report" ? `report:${i.reports.map((r: any) => r.name).join(",")}` : i.text);
    const rec = async (conv: any, rid: string) => conv.commit((tx: any) => tx.submissionByRequest(conv.id, rid), context);
    const report = (name: string) => ({ kind: REPORT_ENTRY_KIND, data: { reports: [{ name, sessionId: "99", status: "answered" }] } });
    const how = { interrupt: agent.interrupter };
    try {
      // the composer's Interrupt with a report batch, a webhook's and a schedule's message queued
      const conv: any = await createSession(agent, dir);
      await sendMessage(conv, long.hold, { requestId: personRequest("c-0") }); // (a person's: Stage 6.0g, D332)
      await live(conv);
      const rep = await sendMessage(conv, "[subagent kid] done", { requestId: "subagent-reports:7:1", whenBusy: "followUp", entry: report("kid") });
      const hook = await sendMessage(conv, "from a webhook", { requestId: "hook-w1", whenBusy: "followUp" });
      const sch = await sendMessage(conv, "scheduled one", { requestId: "schedule:3:1", whenBusy: "followUp" });
      // the unattended gate waits for the webhook's message (set by its send): it follows the new request id
      expect((await h.snapshot(SessionMeta, conv.id, context)).mcpGate.pending).toEqual(["subagent-reports:7:1", "hook-w1", "schedule:3:1"]);
      const sent = await sendMessage(conv, "now this", { requestId: personRequest("c-1"), whenBusy: "steer", ...how });
      expect(typeof sent.id).toBe("string");
      expect((await rec(conv, personRequest("c-1")))?.id).toBe(Number(sent.id));
      expect((await h.snapshot(InterruptsDoc, conv.id, context))?.pending ?? {}).toEqual({}); // the receipt went with the send
      const rids = [`subagent-reports:7:1~${rep.id}`, `hook-w1~${hook.id}`, `schedule:3:1~${sch.id}`];
      expect(rids.map((r) => mcpOrigin(r))).toEqual(["subagent", "webhook", "schedule"]);
      for (const r of rids) expect((await rec(conv, r))?.status).toBeDefined();
      expect((await h.snapshot(SessionMeta, conv.id, context)).mcpGate.pending).toEqual(rids);
      for (let i = 0; i < 300 && !placedOf(await view(conv)).includes("scheduled one"); i++) await Bun.sleep(20);
      await conv.waitForIdle(context);
      const st = await view(conv);
      // the report reached the parent (before 5.0a: withdrawn by the stop and dropped by its courier)
      expect(placedOf(st)).toEqual([long.hold, "now this", "report:kid", "from a webhook", "scheduled one"]);
      expect(st.items.filter((i: any) => i.type === "note").map((i: any) => i.code)).toEqual(["aborted"]);

      // a queued message's Interrupt keeps a report batch too
      const c2: any = await createSession(agent, dir);
      await sendMessage(c2, long.hold, { requestId: "m-0" });
      await live(c2);
      await sendMessage(c2, "[subagent pal] done", { requestId: "subagent-reports:8:1", whenBusy: "followUp", entry: report("pal") });
      const mv = await sendMessage(c2, "moved one", { requestId: "m-1", whenBusy: "followUp" });
      expect(await agent.moveQueued(c2, Number(mv.id), "interrupt")).toBe("moved");
      for (let i = 0; i < 300 && !placedOf(await view(c2)).includes("report:pal"); i++) await Bun.sleep(20);
      await c2.waitForIdle(context);
      expect(placedOf(await view(c2))).toEqual([long.hold, "moved one", "report:pal"]);

      // a handoff whose message could not be sent leaves no receipt (pi-pocket 5da1c7e1): a retry of it is sent
      const c3: any = await createSession(agent, dir);
      await sendMessage(c3, long.hold, { requestId: "z-0" });
      await live(c3);
      // (sent nothing: the session looked deleted when it ran; it is back after)
      const t = await c3.commit(async (tx: any) => {
        const receipts = await tx.doc(InterruptsDoc, c3.id);
        const meta = await tx.doc(SessionMeta, c3.id);
        const task = await tx.createTask(agent.queueInterruptTask, { content: "lost", requestId: "z-1", others: [] }, { ownership: { kind: "conversation" }, background: true, conversationId: c3.id });
        receipts.pending["z-1"] = Number(task);
        meta.deletedAt = 1;
        return task;
      }, context);
      for (let i = 0; i < 300 && (await h.getTask(t, context))?.state?.status !== "terminal"; i++) await Bun.sleep(20);
      await c3.commit(async (tx: any) => { delete (await tx.doc(SessionMeta, c3.id)).deletedAt; }, context);
      expect(await rec(c3, "z-1")).toBeUndefined();
      expect((await h.snapshot(InterruptsDoc, c3.id, context))?.pending ?? {}).toEqual({});
      const again = await sendMessage(c3, "sent at last", { requestId: "z-1", whenBusy: "steer", ...how });
      expect((await rec(c3, "z-1"))?.id).toBe(Number(again.id));
      await c3.waitForIdle(context);
      expect(placedOf(await view(c3))).toEqual([long.hold, "sent at last"]);
    } finally { await h.close(context).catch(() => {}); }
  }, 60_000);

  // (Stage 11.6a, RV2 #1) the task is a background one: the delete's conversation abort passes it by (pi-durable
  // abortConversation), so its send reads the session again in the commit that admits
  test("a session deleted while its Interrupt stops the run gets nothing: neither the message nor the others go", async () => {
    const { openAgent, createSession, sendMessage, deleteSession, InterruptNotSent, context } = await import("../src/agent.ts");
    const dir = join(tmp, "inproc-deleted");
    mkdirSync(dir, { recursive: true });
    let stopping!: () => void, release!: () => void;
    const asked = new Promise<void>((r) => { stopping = r; }), hold = new Promise<void>((r) => { release = r; });
    // the stop takes as long as the test wants (a run's tools ending)
    const agent = await openAgent({ stub: true, dbPath: join(dir, "q.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log() {}, stopRun: async () => { stopping(); await hold; } });
    const h: any = agent.harness;
    h.resume();
    const long = held("d-long");
    try {
      const conv: any = await createSession(agent, dir);
      await sendMessage(conv, long.hold, { requestId: "d-0" });
      for (let i = 0; i < 200 && !(await h.snapshot(LiveDoc, conv.id, context))?.run; i++) await Bun.sleep(20);
      const q = await sendMessage(conv, "queued one", { requestId: "d-1", whenBusy: "followUp" });
      const sent = sendMessage(conv, "now this", { requestId: "d-2", whenBusy: "steer", interrupt: agent.interrupter }).then(() => "sent", (e) => (e instanceof InterruptNotSent ? "not sent" : String(e)));
      await asked;
      await deleteSession(conv);
      release();
      expect(await sent).toBe("not sent");
      const rec = async (rid: string) => conv.commit((tx: any) => tx.submissionByRequest(conv.id, rid), context);
      expect([await rec("d-2"), await rec(`d-1~${q.id}`)]).toEqual([undefined, undefined]);
    } finally { await h.close(context).catch(() => {}); }
  }, 30_000);

  // (Stage 11.6u, D582) the others too: each goes in a commit that reads the session again. The task run again after
  // its message went (a restart), the session deleted between its first read and the others (marked: a delete's abort
  // would pass the task by)
  test("a session deleted after the Interrupt's message went gets none of the others", async () => {
    const { openAgent, createSession, sendMessage, context, SessionMeta } = await import("../src/agent.ts");
    const dir = join(tmp, "inproc-others");
    mkdirSync(dir, { recursive: true });
    const agent = await openAgent({ stub: true, dbPath: join(dir, "q.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log() {} });
    const h: any = agent.harness;
    h.resume();
    const conversation = h.conversation;
    try {
      const conv: any = await createSession(agent, dir);
      await sendMessage(conv, "went", { requestId: "o-1" });
      await conv.waitForIdle(context);
      // the task's look-up of the session (after its first read): the session is deleted then
      h.conversation = async (id: any, ctx: any) => {
        if (Number(id) === Number(conv.id)) await conv.commit(async (tx: any) => { (await tx.doc(SessionMeta, conv.id)).deletedAt = Date.now(); }, context);
        return conversation.call(h, id, ctx);
      };
      const t = await conv.commit((tx: any) => tx.createTask(agent.queueInterruptTask, { content: "went", requestId: "o-1", others: [{ content: "other", mode: "followUp", requestId: "o-2" }] }, { ownership: { kind: "conversation" }, background: true, conversationId: conv.id }), context);
      for (let i = 0; i < 300 && (await h.getTask(t, context))?.state?.status !== "terminal"; i++) await Bun.sleep(20);
      expect((await h.getTask(t, context))?.state?.outcome?.status).toBe("completed");
      expect(await conv.commit((tx: any) => tx.submissionByRequest(conv.id, "o-2"), context)).toBeUndefined();
    } finally {
      h.conversation = conversation;
      await h.close(context).catch(() => {});
    }
  }, 30_000);
});
