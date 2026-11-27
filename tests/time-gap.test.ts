// The time-gap note (Stage 6.0t, D337; after pi-pocket (MIT) 0.30 #366 / #368, its turn notes 34ebebb6 and the example
// docs/examples/time-gap.ts): a person's message placed at once in a session quiet for 3 hours or more gets a short
// "[note] About N hours have passed ..." for the model right after it, in the same commit, once; the system prompt stays.
// None for a queued message, an Interrupt, PiP's conversation, a message no person sent, a retry, a gap under 3 hours,
// or with the "time-gap" switch off. The transcript shows it as a note. The stub model answers STUB_NOTES with the
// "[note] " messages of its context; the harness clock moves ahead (AgentOptions.now; over HTTP PIAYN_CLOCK_OFFSET_MS
// and a restart). Run: bun test tests/time-gap.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import * as A from "../src/agent.ts";
import { personRequest } from "../src/mcp/tools.ts";
import { TIME_GAP_MIN_MS, timeGapNote, timeGapOf } from "../src/time-gap.ts";
import { viewState } from "../src/durable-views.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, newSession, pollState } from "./helpers/http.ts";
import { poll } from "./helpers/poll.ts";
import { startServer, type Srv } from "./helpers/server.ts";

cleanEnv();
const ctx = A.context;
const tmp = tmpHome("piayn-time-gap-");
const HOUR = 3_600_000;
const NOTE4 = "[note] About 4 hours have passed since the previous message in this session.";

describe("the note's words", () => {
  test("from 3 hours: hours below 36, then days; nothing under 3 hours", () => {
    expect(TIME_GAP_MIN_MS).toBe(3 * HOUR);
    expect([timeGapOf(3 * HOUR - 1), timeGapOf(3 * HOUR), timeGapOf(35.4 * HOUR), timeGapOf(36 * HOUR), timeGapOf(50 * HOUR), timeGapOf(NaN)])
      .toEqual([undefined, { unit: "hours", count: 3 }, { unit: "hours", count: 35 }, { unit: "days", count: 2 }, { unit: "days", count: 2 }, undefined]);
    expect([timeGapNote(4 * HOUR), timeGapNote(30 * 24 * HOUR), timeGapNote(HOUR)]).toEqual([NOTE4, "[note] About 30 days have passed since the previous message in this session.", undefined]);
  });
});

describe("in the agent (harness clock moved ahead)", () => {
  let offset = 0;
  async function state(c: any) { const v = await viewState(c, ctx); const s = A.summarize(v.value); v.dispose?.(); return s; }
  /** Idle with nothing queued, after `n` answers to STUB_NOTES ("notes=…"; 0: any answer). */
  const answered = (c: any, n: number) => poll(`${n} notes answers`, async () => { const x = await state(c); const a = x.items.filter((i: any) => i.type === "assistant"); return !x.busy && !x.items.some((i: any) => i.queued) && a.length > 0 && a.filter((i: any) => String(i.text).startsWith("notes=")).length === n ? x : undefined; });
  const notes = (s: any) => s.items.filter((i: any) => i.type === "note" && String(i.code).startsWith("time_gap"));
  const lastAnswer = (s: any) => String(s.items.filter((i: any) => i.type === "assistant").at(-1)?.text ?? "");

  test("a person's message after 4 quiet hours: one note right after it, which the model reads; its retry and the next message add none", async () => {
    const dir = join(tmp, "agent");
    mkdirSync(dir, { recursive: true });
    const agent = await A.openAgent({ stub: true, dbPath: join(dir, "a.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", now: () => Date.now() + offset });
    agent.harness.resume();
    try {
      const c: any = await A.createSession(agent, dir);
      const send = (text: string, rid: string, o: Record<string, unknown> = {}) => A.sendMessage(c, text, { requestId: rid, choose: agent.chooseNext, timeGap: agent.timeGap(String(c.id)), ...o });
      await send("hello", personRequest("t1"));
      await answered(c, 0);
      offset = 4 * HOUR;
      const first = await send("STUB_NOTES", personRequest("t2"));
      let st = await answered(c, 1);
      expect(lastAnswer(st)).toBe(`notes=${NOTE4}`);
      const at = st.items.findIndex((i: any) => i.type === "note" && i.code === "time_gap_hours");
      expect(st.items[at]).toMatchObject({ type: "note", code: "time_gap_hours", params: { count: 4 } });
      expect([st.items[at - 1].type, st.items[at - 1].text, st.items[at + 1].type]).toEqual(["user", "STUB_NOTES", "assistant"]);
      // a retry of the request is the same submission: no second note
      expect((await send("STUB_NOTES", personRequest("t2"))).id).toBe(first.id);
      await send("STUB_NOTES", personRequest("t3"));
      st = await answered(c, 2);
      expect(lastAnswer(st)).toBe(`notes=${NOTE4}`);
      expect(notes(st).length).toBe(1);
      // under 3 hours: none
      offset += 3 * HOUR - 60_000;
      await send("STUB_NOTES", personRequest("t4"));
      st = await answered(c, 3);
      expect(notes(st).length).toBe(1);
      // queued behind a run (placed later, not with the message): none
      offset += 4 * HOUR;
      await A.sendMessage(c, "STUB_BASH:sleep 1", { requestId: "hook-busy", choose: agent.chooseNext });
      await poll("busy", async () => (await state(c)).busy);
      await send("STUB_NOTES", personRequest("t5"), { whenBusy: "followUp" });
      st = await answered(c, 4);
      expect(notes(st).length).toBe(1);
      // a message no person sent (a webhook's, say), even with the option: none
      offset += 4 * HOUR;
      await send("STUB_NOTES", "hook-1");
      st = await answered(c, 5);
      expect(notes(st).length).toBe(1);
      // PiP's conversation: none
      await c.commit(async (tx: any) => { (await tx.doc(A.SessionMeta, c.id)).pip = true; }, ctx);
      offset += 4 * HOUR;
      await send("STUB_NOTES", personRequest("t6"));
      st = await answered(c, 6);
      expect(notes(st).length).toBe(1);
    } finally {
      await agent.harness.close(ctx).catch(() => {});
      await agent.codemode.close().catch(() => {});
    }
  }, 40000);
});

describe("over HTTP (a restart moves the clock)", () => {
  const home = join(tmp, "home");
  let s: Srv | undefined;
  afterAll(async () => { await s?.stop(); });
  const at = async (hours: number) => {
    await s?.stop();
    s = await startServer({ home, seedProject: true, env: { PIAYN_CLOCK_OFFSET_MS: String(hours * HOUR) } });
    return client(s.base);
  };
  const reply = (c: any, id: string, n: number) => pollState(c, id, (st: any) => { const a = (st.items ?? []).filter((i: any) => i.type === "assistant"); return !st.busy && a.length === n ? String(a.at(-1).text) : undefined; }, { what: `answer ${n}` });

  test("the composer's message gets it; an Interrupt does not; nor anything with the switch off", async () => {
    let c = await at(0);
    const id = await newSession(c);
    expect((await c.post(`/api/sessions/${id}/messages`, { text: "hello" })).status).toBe(202);
    await reply(c, id, 1);
    c = await at(4);
    expect((await c.post(`/api/sessions/${id}/messages`, { text: "STUB_NOTES" })).status).toBe(202);
    expect(await reply(c, id, 2)).toBe(`notes=${NOTE4}`);
    expect(((await c.get(`/api/sessions/${id}/state`)).j.items as any[]).filter((i) => i.code === "time_gap_hours").map((i) => i.params)).toEqual([{ count: 4 }]);
    // an Interrupt (here into an idle session) gets none
    c = await at(8);
    expect((await c.post(`/api/sessions/${id}/messages`, { text: "STUB_NOTES", whenBusy: "interrupt" })).status).toBe(202);
    expect(await reply(c, id, 3)).toBe(`notes=${NOTE4}`);
    // the switch off: none
    expect((await c.post("/api/extensions", { id: "time-gap", on: false })).status).toBe(200);
    c = await at(12);
    expect((await c.post(`/api/sessions/${id}/messages`, { text: "STUB_NOTES" })).status).toBe(202);
    expect(await reply(c, id, 4)).toBe(`notes=${NOTE4}`);
  }, 60000);
});
