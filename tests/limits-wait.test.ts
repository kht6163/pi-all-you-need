// Waiting out provider limits over HTTP (Stage 3.9u, D179): the stub model answers "STUB_LIMIT:<json>" with a 429 and a
// retry-after until json.until (src/models.ts). A run that meets it waits (pi-durable's durable poll sleep, the gate's
// waits shortened by PIAYN_LIMIT_TUNING) and continues by itself; /state shows the wait, the list row is limited, a
// long wait is told once (event: limit); Retry now (once per 30 s), Stop (last: a stopped wait leaves its gate closed); a weekly window fails at once with its reset;
// the wait survives a restart (the harness clock moved past the reset with PIAYN_CLOCK_OFFSET_MS); the setting.
// Stage 3.9y (D183): the answer after the wait streams (live partial text before the run ends), also after a restart
// (the request rebuilt from the conversation: no note, no generation retry); Retry now goes within a slice.
// Stage 3.9u2 (D188): a simulated limit armed with POST /api/limits/simulate (the stub not asked), its observation in
// GET /api/limits/seen, limits.json and the log.
//   bun test tests/limits-wait.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, waitReply, type Client } from "./helpers/http.ts";
import { startServer, TEST_PROJECT, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-limits-");
const home = join(tmp, "home");
// (PIAYN_STUB_TPS: the stub streams slowly enough that a waited answer's words are seen while it streams)
const ENV = { PIAYN_LIMIT_TUNING: JSON.stringify({ resetJitterMs: [0, 0], minWaitMs: 200, sliceMs: 300, followMs: [50, 100], refuseMs: 300 }), PIAYN_STUB_TPS: "150" };
let s: Srv, c: Client;

async function session(): Promise<string> {
  const r = await c.post("/api/sessions", { projectId: TEST_PROJECT });
  expect(r.status).toBe(201);
  return String(r.j.id);
}
const limitMsg = (o: Record<string, unknown>) => `STUB_LIMIT:${JSON.stringify(o)}`;
async function until<T>(f: () => Promise<T | undefined | false>, ms = 10_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await f();
    if (v) return v;
    if (Date.now() > end) throw new Error("timed out");
    await Bun.sleep(20);
  }
}
const stateOf = async (id: string) => (await c.get(`/api/sessions/${id}/state`)).j;
/**
 * Watch a session until its run ends: whether a part of the answer `want` showed live (a partial, the run still busy)
 * before it ended, and whether a generation retry (an error handed to pi-durable's own retry) ever showed.
 */
async function watchAnswer(id: string, want: string, ms = 20_000): Promise<{ partial: string | undefined; retried: boolean; state: any }> {
  let partial: string | undefined, retried = false;
  const end = Date.now() + ms;
  for (;;) {
    const st = await stateOf(id);
    if (st.live?.retry) retried = true;
    const live = (st.items ?? []).find((x: any) => x.type === "assistant" && x.live && String(x.text).startsWith("stub reply: limit cleared"));
    if (st.busy && live && partial === undefined && String(live.text).length < want.length) partial = String(live.text);
    const last = [...(st.items ?? [])].reverse().find((x: any) => x.type === "assistant" || x.type === "note");
    if (!st.busy && last?.text === want) return { partial, retried, state: st };
    if (Date.now() > end) throw new Error(`no answer: ${JSON.stringify(st).slice(-400)}`);
    await Bun.sleep(15);
  }
}
const words = (n: number) => `stub reply: limit cleared${Array.from({ length: n }, (_, i) => ` w${i + 1}`).join("")}`;

beforeAll(async () => {
  s = await startServer({ home, env: ENV, seedProject: true });
  c = client(s.base);
}, 40_000);
afterAll(async () => { await s?.stop(); });

describe("waiting out a limit", () => {
  test("a 429 with retry-after waits (shown in /state and the list), then continues by itself", async () => {
    const id = await session();
    const r = await c.post(`/api/sessions/${id}/messages`, { text: limitMsg({ until: Date.now() + 1200 }) });
    expect(r.status).toBe(202);
    const st = await until(async () => { const x = await stateOf(id); return x.limit ? x : undefined; });
    expect(st.busy).toBe(true);
    expect(st.limit).toMatchObject({ provider: "piayn-stub", name: "piayn-stub", what: "rate", kind: "reset", scope: "model", modelId: "stub" });
    expect(st.limit.until).toBeGreaterThan(st.limit.since);
    const row = (await c.get(`/api/sessions?projectId=${TEST_PROJECT}`)).j;
    const rows = Array.isArray(row) ? row : row.sessions ?? [];
    expect(rows.find((x: any) => String(x.id) === id)?.limited).toBe(true);
    const done = await waitReply(c, id, "stub reply: limit cleared", 15_000);
    expect(done.state.limit).toBeUndefined();
    // one request seen by the session: no error notes from the wait
    expect(done.state.items.filter((x: any) => x.type === "note" && x.code === "model_error")).toEqual([]);
    expect(JSON.parse(readFileSync(join(home, "data", "limits.json"), "utf8")).waiters).toEqual([]);
  }, 30_000);

  test("a simulated limit (Stage 3.9u2): the session's next request is not sent, waits until the simulated reset, then answers; the observation is listed", async () => {
    const id = await session();
    expect((await c.post("/api/limits/simulate", { kind: "nope" })).j.code).toBe("bad_limit_simulate");
    expect((await c.post("/api/limits/simulate", { kind: "rate", session: "987654" })).status).toBe(400);
    expect((await c.get("/api/limits/simulate")).status).toBe(405);
    const armed = await c.post("/api/limits/simulate", { kind: "rate", seconds: 1, session: Number(id) });
    expect(armed.status).toBe(200);
    expect(armed.j.simulations).toMatchObject([{ kind: "rate", seconds: 1, conv: id }]);
    const sent = Date.now();
    expect((await c.post(`/api/sessions/${id}/messages`, { text: "after a simulated limit" })).status).toBe(202);
    // the stub answers this text at once: a wait means the first request never reached it
    const st = await until(async () => { const x = await stateOf(id); return x.limit ? x : undefined; });
    expect(st.limit).toMatchObject({ provider: "piayn-stub", what: "rate", kind: "reset", scope: "model", modelId: "stub" });
    expect(st.limit.resetAt).toBeGreaterThanOrEqual(sent + 900);
    const done = await waitReply(c, id, "stub reply: after a simulated limit", 15_000);
    expect(done.state.items.filter((x: any) => x.type === "note")).toEqual([]);
    expect(done.state.items.filter((x: any) => x.type === "assistant").length).toBe(1);
    const seen = (await c.get("/api/limits/seen")).j;
    expect(seen.simulations).toEqual([]);
    expect(seen.kinds).toEqual(["rate", "5h", "7d", "codex", "overloaded"]);
    expect(seen.seen[0]).toMatchObject({ simulated: "rate", provider: "piayn-stub", modelId: "stub", api: expect.stringMatching(/^faux/), status: 429, decision: "wait", what: "rate", scope: "model" });
    expect(seen.seen[0].headers).toContain("anthropic-ratelimit-requests-reset");
    expect(Math.abs(seen.seen[0].resets.find((r: any) => r.name === "retry-after").at - seen.seen[0].resetAt)).toBeLessThan(50);
    expect(JSON.parse(readFileSync(join(home, "data", "limits.json"), "utf8")).seen.at(-1).simulated).toBe("rate");
    const log = s.log();
    expect(log).toContain(`limits: simulated limit armed: rate, 1 s, for session ${id}'s next request`);
    expect(log).toContain(`limits: simulated limit fired: rate for piayn-stub/stub (session ${id}); the provider was not asked`);
    expect(log).toMatch(/limits: seen piayn-stub\/stub \(faux[^)]*\): HTTP 429, headers \[.*retry-after=\S+Z.*\] -> wait until \S+Z: piayn-stub's rate limit \(the model\), reset from the response headers \(simulated rate\)/);
    // armed and disarmed
    expect((await c.post("/api/limits/simulate", { kind: "overloaded" })).j.simulations.length).toBe(1);
    expect((await c.post("/api/limits/simulate", { kind: "off" })).j).toEqual({ cleared: 1, simulations: [] });
  }, 30_000);

  test("the answer after the wait streams (partial text live before the run ends), with no note", async () => {
    const id = await session();
    await c.post(`/api/sessions/${id}/messages`, { text: limitMsg({ until: Date.now() + 600, words: 120 }) });
    await until(async () => (await stateOf(id)).limit);
    const got = await watchAnswer(id, words(120));
    expect(got.partial).toBeDefined(); // seen while it streamed
    expect(got.partial!.length).toBeGreaterThan("stub reply: limit cleared".length - 10);
    expect(got.retried).toBe(false);
    expect(got.state.items.filter((x: any) => x.type === "note")).toEqual([]);
    expect(got.state.items.filter((x: any) => x.type === "assistant").length).toBe(1);
  }, 30_000);

  test("Retry now: the waiting run sends within a slice (not at the gate's time)", async () => {
    const id = await session();
    // the provider says 20 minutes, but it clears after 300 ms: only Retry now finds out early
    await c.post(`/api/sessions/${id}/messages`, { text: limitMsg({ until: Date.now() + 300, headers: { "retry-after": "1200" } }) });
    await until(async () => (await stateOf(id)).limit);
    await Bun.sleep(350);
    const at = Date.now();
    expect((await c.post(`/api/sessions/${id}/limit`, {})).status).toBe(200);
    await waitReply(c, id, "stub reply: limit cleared", 10_000);
    // within the slice (300 ms here, 15 s by default) and the answer's streaming, not 20 minutes
    expect(Date.now() - at).toBeLessThan(5_000);
  }, 20_000);

  test("a weekly window fails at once, with its reset time; nothing waits", async () => {
    const id = await session();
    const reset = Math.floor(Date.now() / 1000) + 3 * 86400;
    await c.post(`/api/sessions/${id}/messages`, { text: limitMsg({ until: Date.now() + 3 * 86_400_000, headers: { "anthropic-ratelimit-unified-7d-status": "rejected", "anthropic-ratelimit-unified-7d-reset": String(reset) } }) });
    const st = await until(async () => { const x = await stateOf(id); return !x.busy && x.items.some((i: any) => i.type === "note") ? x : undefined; });
    const note = st.items.find((i: any) => i.type === "note");
    expect(note.text).toContain("Not waiting: it resets in");
    expect(note.text).toContain("a limit of days");
    expect(st.items.filter((i: any) => i.type === "note").length).toBe(1); // not retried by pi-durable
    await Bun.sleep(400); // the refusal (refuseMs) ends: the next tests reach the stub again
  }, 20_000);

  test("Wait for a limit: read, set, refused, kept", async () => {
    expect((await c.get("/api/limits")).j).toEqual({ hours: 6, choices: [0, 1, 6, 12, 24] });
    expect((await c.post("/api/limits", { hours: 5 })).status).toBe(400);
    expect((await c.post("/api/limits", { hours: 12 })).j).toEqual({ hours: 12 });
    expect(JSON.parse(readFileSync(join(home, "data", "limits.json"), "utf8")).hours).toBe(12);
  });

  test("a restart during a wait keeps it; once the harness clock passes the reset the run continues, streamed, with no note and no retry", async () => {
    const id = await session();
    await c.post(`/api/sessions/${id}/messages`, { text: limitMsg({ until: Date.now() + 60_000, words: 120 }) });
    await until(async () => (await stateOf(id)).limit);
    await s.stop();
    expect(existsSync(join(home, "data", "limits.json"))).toBe(true);
    s = await startServer({ home, env: { ...ENV, PIAYN_CLOCK_OFFSET_MS: "75000" } });
    c = client(s.base);
    expect((await c.get("/api/limits")).j.hours).toBe(12);
    const got = await watchAnswer(id, words(120));
    expect(got.partial).toBeDefined();
    expect(got.retried).toBe(false); // the request was rebuilt from the conversation, not handed to pi-durable's retry
    expect(got.state.items.filter((x: any) => x.type === "note")).toEqual([]);
    expect(got.state.items.filter((x: any) => x.type === "assistant").length).toBe(1);
    expect((await stateOf(id)).limit).toBeUndefined();
  }, 60_000);
  test("Retry now sends at once (once per 30 s), a long wait is told once, Stop ends the wait", async () => {
    const id = await session();
    const ac = new AbortController();
    let events = "";
    const reading = (async () => {
      try {
        const res = await fetch(`${s.base}/api/sessions/${id}/events`, { signal: ac.signal });
        const reader = (res.body as ReadableStream<Uint8Array>).getReader();
        const dec = new TextDecoder();
        for (;;) { const { value, done } = await reader.read(); if (done) break; events += dec.decode(value); }
      } catch { /* aborted */ }
    })();
    await until(async () => events.includes("event:"));
    expect((await c.post(`/api/sessions/${id}/limit`, {})).status).toBe(409);
    await c.post(`/api/sessions/${id}/messages`, { text: limitMsg({ until: Date.now() + 20 * 60_000 }) });
    const first = (await until(async () => { const x = await stateOf(id); return x.limit ? x : undefined; })).limit;
    expect(first.until - Date.now()).toBeGreaterThan(15 * 60_000);
    await until(async () => events.includes("event: limit"));
    const told = events.split("event: limit\ndata: ")[1]!.split("\n")[0]!;
    expect(JSON.parse(told)).toMatchObject({ id, provider: "piayn-stub", what: "rate" });
    const retry = await c.post(`/api/sessions/${id}/limit`, {});
    expect(retry.status).toBe(200);
    expect(retry.j.limit.retryAt).toBeGreaterThan(Date.now() + 20_000);
    const soon = await c.post(`/api/sessions/${id}/limit`, {});
    expect(soon.status).toBe(429);
    expect(soon.j.code).toBe("limit_soon");
    // the try went out (within a slice), met the limit again: the wait goes on, the manual try counted toward no cap
    const after = await until(async () => { const x = (await stateOf(id)).limit; return x && x.until - Date.now() > 15 * 60_000 && x.since === first.since ? x : undefined; });
    expect(after.tries).toBe(first.tries);
    expect(events.split("event: limit\n").length).toBe(2); // told once
    expect((await c.post(`/api/sessions/${id}/abort`, {})).status).toBeLessThan(300);
    const stopped = await until(async () => { const x = await stateOf(id); return !x.busy ? x : undefined; });
    expect(stopped.limit).toBeUndefined();
    ac.abort();
    await reading;
  }, 30_000);
});
