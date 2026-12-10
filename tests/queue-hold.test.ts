// Stop holds the queue (Stage 5.0d, D263; after pi-pocket (MIT) 53f1a942): a person's Stop (POST /abort) takes the
// queued messages out of the queue before it aborts, into the session's held list (src/queue-hold.ts, src/held.ts); the
// model never sees them until a person sends them (all in their order, or one), edits one back (their own words) or
// drops one. Kept across a restart; each goes once (its request id; a retry of the first request id adds nothing); a
// webhook's, a schedule's and a subagent report keep their origin (the MCP gate's class) and cannot be edited. The run
// a Stop stops is a held stub answer (Stage 5.4a, STUB_HOLD, tests/helpers/gate.ts: it streams until stopped; before, a
// slow PIAYN_STUB_TPS 20). Run: bun test tests/queue-hold.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { gate } from "./helpers/gate.ts";
import { client, newSession, pollState, stateOf, type Client } from "./helpers/http.ts";
import { startServer, waitLog, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-qhold-");
const HOME = join(tmp, "srv");
let s: Srv, c: Client;
beforeAll(async () => {
  s = await startServer({ home: HOME, host: "127.0.0.1", seedProject: true });
  c = client(s.base);
}, 30_000);
afterAll(async () => { await s?.stop(); });

const state = (id: string) => stateOf(c, id);
const send = async (id: string, text: string, whenBusy = "steer", rid = `rq-${id}-${text}`, extra: Record<string, unknown> = {}) => {
  const r = await c.post(`/api/sessions/${id}/messages`, { text, whenBusy, requestId: rid, ...extra });
  expect(r.status).toBe(202);
  return String(r.j.id);
};
const until = (id: string, pred: (st: any) => unknown, what: string, ms = 15_000) => pollState(c, id, (st) => pred(st) && st, { what, ms });
const streaming = (st: any) => st.busy && st.items.some((i: any) => i.type === "assistant" && i.live);
const queued = (st: any) => st.items.filter((i: any) => i.queued).map((i: any) => i.text);
const placed = (st: any) => st.items.filter((i: any) => i.type === "user" && !i.queued).map((i: any) => i.text);
const held = (st: any) => (st.held ?? []).map((h: any) => `${h.text}:${h.mode}:${h.from}:${h.editable}`);
const del = (path: string) => c.call(path, { method: "DELETE", headers: { origin: s.base, "content-type": "application/json" } });
/** A run that streams until it is stopped: a held stub answer whose gate never opens. */
const LONG = gate(tmp, "long").hold;

describe("POST /abort holds the queue; POST/DELETE /held", () => {
  test("Stop holds both in order with their modes, the model never sees them; the first request id again adds nothing; Send all sends each once", async () => {
    const id = await newSession(c);
    await send(id, LONG);
    await until(id, streaming, "the run streams");
    await send(id, "first", "steer", "h-1");
    await send(id, "second", "followUp", "h-2");
    const stop = await c.post(`/api/sessions/${id}/abort`, {});
    expect(stop.j).toEqual({ ok: true, held: 2 });
    let st = await until(id, (x) => !x.busy, "stopped");
    expect([queued(st), held(st), placed(st)]).toEqual([[], ["first:steer:person:true", "second:followUp:person:true"], [LONG]]);
    await waitLog(s, `session ${id}: 2 queued messages held by a Stop`);
    // a client retrying the first POST of a held message finds that submission: nothing new is queued
    const again = await c.post(`/api/sessions/${id}/messages`, { text: "first", requestId: "h-1" });
    expect(again.status).toBe(202);
    st = await state(id);
    expect([queued(st), held(st).length]).toEqual([[], 2]);
    const sent = await c.post(`/api/sessions/${id}/held`, { action: "send" });
    expect(sent.j).toEqual({ sent: 2 });
    st = await until(id, (x) => !x.busy && placed(x).includes("second"), "both answered");
    expect(placed(st)).toEqual([LONG, "first", "second"]);
    expect(st.held).toBeUndefined();
    expect((await c.post(`/api/sessions/${id}/held`, { action: "send" })).j.code).toBe("held_gone");
  }, 40_000);

  test("one edited back with its file, one dropped; bad requests; Send all sends what fits the queue cap, past it nothing", async () => {
    const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const id = await newSession(c);
    expect((await c.post(`/api/sessions/${id}/uploads`, { name: "shot.png", data: PNG })).status).toBe(201);
    await send(id, LONG);
    await until(id, streaming, "the run streams");
    const a = await send(id, "to send", "followUp");
    const b = await send(id, "with a file", "followUp", `rq-${id}-file`, { attachments: [{ name: "shot.png", display: "shot.png" }] });
    const d = await send(id, "to drop", "followUp");
    await send(id, "also held", "followUp");
    const y = await send(id, "plain words", "followUp");
    expect((await c.post(`/api/sessions/${id}/abort`, {})).j.held).toBe(5);
    await until(id, (x) => !x.busy, "stopped");
    expect((await c.post(`/api/sessions/${id}/held`, { action: "nope" })).j.code).toBe("bad_held_action");
    expect((await c.post(`/api/sessions/${id}/held/${a}`, { mode: "nope" })).j.code).toBe("bad_held_action");
    expect((await del(`/api/sessions/${id}/held/99999`)).j.code).toBe("held_gone");
    const e = await c.post(`/api/sessions/${id}/held/${b}`, { mode: "edit" });
    expect([e.status, e.j.text, e.j.attachments]).toEqual([200, "with a file", [{ name: "shot.png", display: "shot.png", size: expect.any(Number), mime: "image/png", image: true }]]);
    expect((await del(`/api/sessions/${id}/held/${d}`)).j).toEqual({ dropped: true });
    // a plain message (no entry) comes back too
    expect((await c.post(`/api/sessions/${id}/held/${y}`, { mode: "edit" })).j).toEqual({ text: "plain words", attachments: [] });
    expect(held(await state(id))).toEqual(["to send:followUp:person:true", "also held:followUp:person:true"]);
    // a new run with nine queued: Send all sends what fits (the first), the other stays held (AU1 #9: two Stops' worth
    // was refused whole for good); then the queue is full: refused, nothing sent, one by one too
    await send(id, LONG, "steer", `rq-${id}-long2`);
    await until(id, streaming, "the second run");
    for (let i = 0; i < 9; i++) await send(id, `q${i}`, "followUp");
    expect((await c.post(`/api/sessions/${id}/held`, { action: "send" })).j).toEqual({ sent: 1 });
    let st = await state(id);
    expect([queued(st).length, queued(st).at(-1), held(st)]).toEqual([10, "to send", ["also held:followUp:person:true"]]);
    const full = await c.post(`/api/sessions/${id}/held`, { action: "send" });
    expect([full.status, full.j.code, full.j.params]).toEqual([409, "held_queue_full", { max: 10 }]);
    const one = (await state(id)).held[0].key;
    expect((await c.post(`/api/sessions/${id}/held/${one}`, { mode: "send" })).j.code).toBe("held_queue_full");
    st = await state(id);
    expect([queued(st).length, held(st)]).toEqual([10, ["also held:followUp:person:true"]]);
    await c.post(`/api/sessions/${id}/abort`, {});
  }, 60_000);

  test("held messages stay held across a restart, and go after it", async () => {
    const id = await newSession(c);
    await send(id, LONG);
    await until(id, streaming, "the run streams");
    await send(id, "after the restart", "followUp");
    expect((await c.post(`/api/sessions/${id}/abort`, {})).j.held).toBe(1);
    await until(id, (x) => !x.busy, "stopped");
    await s.stop();
    s = await startServer({ home: HOME, host: "127.0.0.1", seedProject: true });
    c = client(s.base);
    expect(held(await state(id))).toEqual(["after the restart:followUp:person:true"]);
    expect((await c.post(`/api/sessions/${id}/held`, { action: "send" })).j).toEqual({ sent: 1 });
    const st = await until(id, (x) => !x.busy && placed(x).includes("after the restart"), "answered");
    expect(st.items.some((i: any) => i.type === "assistant" && i.text === "stub reply: after the restart")).toBe(true);
  }, 60_000);
});

describe("hold in-process: origins, reports, editing", () => {
  test("a webhook's message and a report batch are held as theirs (origin, entry), not editable, and go under their prefixes", async () => {
    const A = await import("../src/agent.ts");
    const { summarizedState } = await import("./helpers/agent-state.ts");
    const { REPORT_ENTRY_KIND } = await import("../src/subagents.ts");
    const { mcpOrigin, personRequest } = await import("../src/mcp/tools.ts");
    const dir = join(tmp, "inproc");
    mkdirSync(dir, { recursive: true });
    const agent = await A.openAgent({ stub: true, dbPath: join(dir, "h.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log() {} });
    const h: any = agent.harness;
    h.resume();
    const view = (conv: any) => summarizedState(conv);
    try {
      const conv: any = await A.createSession(agent, dir);
      await A.sendMessage(conv, LONG, { requestId: personRequest("p-0") }); // (a person's: Stage 6.0g, D332)
      for (let i = 0; i < 200 && !(await view(conv)).items.some((x: any) => x.type === "assistant" && x.live); i++) await Bun.sleep(20);
      const hook = await A.sendMessage(conv, "from a webhook", { requestId: "hook-w9", whenBusy: "followUp" });
      const rep = await A.sendMessage(conv, "[subagent kid] done", { requestId: "subagent-reports:3:1", whenBusy: "followUp", entry: { kind: REPORT_ENTRY_KIND, data: { reports: [{ name: "kid", sessionId: "9", status: "answered" }] } } });
      const mine = await A.sendMessage(conv, "my own", { requestId: personRequest("p-1"), whenBusy: "steer" });
      // (Stage 6.0g, D332) one no route marked a person's (as one held from before 6.0g): unknown, not editable
      const bare = await A.sendMessage(conv, "an old one", { requestId: "p-2", whenBusy: "followUp" });
      expect(await agent.held.hold(conv)).toBe(4);
      await A.stopSession(conv);
      await conv.waitForIdle(A.context);
      const v = await agent.held.view(h, conv.id);
      expect(v.map((x: any) => [x.key, x.from, x.editable, x.mode])).toEqual([[hook.id, "webhook", false, "followUp"], [rep.id, "subagent", false, "followUp"], [mine.id, "person", true, "steer"], [bare.id, "unknown", false, "followUp"]]);
      expect(await agent.held.edit(conv, hook.id)).toBe("not_editable");
      expect(await agent.held.edit(conv, rep.id)).toBe("not_editable");
      expect(await agent.held.edit(conv, bare.id)).toBe("not_editable");
      expect(await A.sendHeld(agent, conv, undefined)).toBe(4);
      await conv.waitForIdle(A.context);
      for (let i = 0; i < 300 && !(await view(conv)).items.some((x: any) => x.type === "user" && !x.queued && x.text === "from a webhook"); i++) await Bun.sleep(20);
      await conv.waitForIdle(A.context);
      const rec = async (rid: string) => conv.commit((tx: any) => tx.submissionByRequest(conv.id, rid), A.context);
      for (const [rid, origin] of [[`hook-w9~${hook.id}`, "webhook"], [`subagent-reports:3:1~${rep.id}`, "subagent"], [`person:p-1~${mine.id}`, "person"], [`p-2~${bare.id}`, "unknown"]] as const) {
        expect((await rec(rid))?.status).toBeDefined();
        expect(mcpOrigin(rid)).toBe(origin);
      }
      // the webhook's message set the unattended gate again as it went (its own origin, not the Send's)
      expect((await h.snapshot(A.SessionMeta, conv.id, A.context))?.mcpGate?.source).toBeDefined();
      expect((await view(conv)).items.some((x: any) => x.type === "subagent-report")).toBe(true);
      // PiP's own conversation is never held
      const pip: any = await A.createSession(agent, dir);
      await pip.commit(async (tx: any) => { (await tx.doc(A.SessionMeta, pip.id)).pip = true; }, A.context);
      await A.sendMessage(pip, LONG, { requestId: "pp-0" });
      for (let i = 0; i < 200 && !(await view(pip)).items.some((x: any) => x.type === "assistant" && x.live); i++) await Bun.sleep(20);
      await A.sendMessage(pip, "queued in pip", { requestId: "pp-1", whenBusy: "followUp" });
      expect(await agent.held.hold(pip)).toBe(0);
      await A.stopSession(pip);
    } finally { await h.close(A.context).catch(() => {}); }
  }, 60_000);
});
