// The composer's Interrupt (Stage 3.8b, D145; adapted from pi-pocket (MIT) 0.20.0 1923035 / c40be26; Stage 5.0a, D262
// after a60b9594): POST /messages with whenBusy "interrupt" stops the running answer (the goal dropped, "Stopped."),
// the message goes first and the queued messages stay queued behind it in their order and modes; a retried requestId
// (also two POSTs at the same moment) stops nothing more and sends once; a refused message stops nothing; an idle
// session gets a plain send. A run that has to stream meanwhile is a held stub answer (Stage 5.4a, STUB_HOLD: until its
// gate opens, tests/helpers/gate.ts; before, a slow PIAYN_STUB_TPS 20 and a wall-clock bound). The report batch and the
// origin prefixes: tests/queue-move.test.ts (in-process). Run: bun test tests/interrupt.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { gate, HOLD_HEAD, HOLD_TEXT } from "./helpers/gate.ts";
import { client, waitReply, type Client } from "./helpers/http.ts";
import { startServer, TEST_PROJECT, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-interrupt-");
let s: Srv, c: Client;
beforeAll(async () => {
  s = await startServer({ home: tmp, host: "127.0.0.1", seedProject: true });
  c = client(s.base);
});
afterAll(async () => { await s?.stop(); });

const newSession = async () => String((await c.post("/api/sessions", { projectId: TEST_PROJECT })).j.id);
const state = async (id: string) => (await c.get(`/api/sessions/${id}/state`)).j;
const send = (id: string, text: string, whenBusy?: string, requestId?: string, extra: Record<string, unknown> = {}) =>
  c.post(`/api/sessions/${id}/messages`, { text, ...(whenBusy ? { whenBusy } : {}), ...(requestId ? { requestId } : {}), ...extra });
/** Waits until `pred(state)`; returns that state. */
async function until(id: string, pred: (st: any) => unknown, what: string, ms = 10_000) {
  const end = Date.now() + ms;
  for (;;) {
    const st = await state(id);
    if (pred(st)) return st;
    if (Date.now() > end) throw new Error(`${what}: ${JSON.stringify(st).slice(-600)}`);
    await Bun.sleep(20);
  }
}
const streaming = (st: any) => st.busy && st.items.some((i: any) => i.type === "assistant" && i.live);
const notes = (st: any) => st.items.filter((i: any) => i.type === "note").map((i: any) => i.code);
const userTexts = (st: any) => st.items.filter((i: any) => i.type === "user" && !i.queued).map((i: any) => i.text);
const answers = (st: any) => st.items.filter((i: any) => i.type === "assistant").map((i: any) => i.text);
/** A held stub answer (never opened unless the test does: a run that streams until something stops it). */
const held = (name: string) => gate(tmp, name);
/** A held answer stopped while it waited: what of its head had shown (the masker holds the rest back), never released. */
const cutShort = (t: string) => t.startsWith("stub hold:") && HOLD_HEAD.startsWith(t);

describe("Interrupt (whenBusy interrupt)", () => {
  test("stops a streaming run at once and drops the goal; the message goes first, the queued ones stay behind it in order", async () => {
    const id = await newSession();
    // the first answer is never let go: only the Interrupt ends it; the Interrupt's own answer is held until the queue
    // behind it is read
    const [long, next] = [held("i-long"), held("i-next")];
    expect((await c.post(`/api/sessions/${id}/goal`, { command: "false" })).status).toBe(200);
    expect((await send(id, long.hold, undefined, "i-1")).status).toBe(202);
    await until(id, streaming, "the long answer streams");
    expect((await send(id, "steered one", "steer", "i-2")).status).toBe(202);
    expect((await send(id, "queued one", "followUp", "i-3")).status).toBe(202);
    const r = await send(id, next.hold, "interrupt", "i-4");
    expect(r.status).toBe(202);
    // the answer comes once the message went: the others are queued again behind it, with their modes
    const mid = await state(id);
    expect(mid.items.filter((i: any) => i.queued).map((i: any) => `${i.text}:${i.mode}`)).toEqual(["steered one:steer", "queued one:followUp"]);
    expect(userTexts(mid)).toEqual([long.hold, next.hold]);
    next.open();
    const st = await until(id, (x) => !x.busy && userTexts(x).includes("queued one"), "the others answered", 20_000);
    expect(userTexts(st)).toEqual([long.hold, next.hold, "steered one", "queued one"]);
    // the first answer was stopped where it was (its gate never opened); the Interrupt's own came in full
    expect([cutShort(answers(st)[0]), answers(st)[1]]).toEqual([true, HOLD_TEXT]);
    expect(notes(st).filter((n: string) => n === "aborted")).toEqual(["aborted"]); // "Stopped." as after Stop, once
    expect(notes(st)).toContain("goal_dropped");
    expect(st.goal).toBeUndefined(); // the goal loop ended as Stop ends it
    expect(s.log()).toContain(`session ${id} interrupted by a message`);
  }, 40_000);

  test("two POSTs of one request at the same moment stop the run once and send the message once", async () => {
    const id = await newSession();
    const long = held("d-long");
    expect((await send(id, long.hold, undefined, "d-1")).status).toBe(202);
    await until(id, streaming, "the run streams");
    expect((await send(id, "kept", "followUp", "d-2")).status).toBe(202);
    const [a, b] = await Promise.all([send(id, "now this", "interrupt", "d-3"), send(id, "now this", "interrupt", "d-3")]);
    expect([a.status, b.status, a.j.id]).toEqual([202, 202, b.j.id]);
    const st = await until(id, (x) => !x.busy && userTexts(x).includes("kept"), "both answered", 15_000);
    expect(userTexts(st)).toEqual([long.hold, "now this", "kept"]);
    expect(notes(st)).toEqual(["aborted"]);
    expect(s.log().split(`session ${id} interrupted by a message`).length - 1).toBe(1);
  }, 30_000);

  test("a retried request id does not stop the run that its first submission started", async () => {
    const id = await newSession();
    const [long, second] = [held("r-long"), held("r-second")];
    expect((await send(id, long.hold, undefined, "r-1")).status).toBe(202);
    await until(id, streaming, "the first run");
    const first = await send(id, second.hold, "interrupt", "r-2");
    expect(first.status).toBe(202);
    await until(id, (st) => streaming(st) && userTexts(st).includes(second.hold), "the second run streams");
    // a proxy or the client sends the same POST again after a network drop (the second run still streams: held)
    const again = await send(id, second.hold, "interrupt", "r-2");
    expect([again.status, again.j.id]).toEqual([202, first.j.id]);
    second.open();
    const st = await until(id, (x) => !x.busy, "the second run ends", 15_000);
    expect(notes(st)).toEqual(["aborted"]); // only the first run was stopped: the second answered in full
    expect(userTexts(st)).toEqual([long.hold, second.hold]);
    expect([answers(st).length, cutShort(answers(st)[0]), answers(st)[1]]).toEqual([2, true, HOLD_TEXT]);
  }, 30_000);

  test("a refused message stops nothing; an idle session gets a plain send", async () => {
    const id = await newSession();
    expect((await send(id, held("f-long").hold, undefined, "f-1")).status).toBe(202);
    await until(id, streaming, "the run streams");
    expect((await send(id, "kept", "followUp", "f-2")).status).toBe(202);
    // an attachment that was never uploaded: refused up front (uploads), before any stop
    const bad = await send(id, "with a file", "interrupt", "f-3", { attachments: [{ name: "nope.txt" }] });
    expect(bad.status).toBeGreaterThanOrEqual(400);
    expect((await send(id, "", "interrupt", "f-4")).status).toBe(400); // text_required
    expect((await send(id, "x", "now", "f-5")).status).toBe(400); // an unknown mode
    const st = await state(id);
    expect([st.busy, st.items.filter((i: any) => i.queued).map((i: any) => i.text), notes(st)]).toEqual([true, ["kept"], []]);
    await c.post(`/api/sessions/${id}/abort`, {});
    await until(id, (x) => !x.busy, "stopped");
    // idle: a plain send, no second "Stopped."
    expect((await send(id, "hello", "interrupt", "f-6")).status).toBe(202);
    const done = await waitReply(c, id, "stub reply: hello");
    expect(notes(done.state)).toEqual(["aborted"]);
  }, 30_000);
});
