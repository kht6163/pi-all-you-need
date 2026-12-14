// Waiting out provider limits over HTTP (Stage 3.9u, D179): the stub model answers "STUB_LIMIT:<json>" with a 429 and a
// retry-after until json.until (src/models.ts). A run that meets it waits (pi-durable's durable poll sleep, the gate's
// waits shortened by PIAYN_LIMIT_TUNING) and continues by itself; /state shows the wait, the list row is limited, a
// long wait is told once (event: limit); Retry now (once per 30 s), Stop (last: a stopped wait leaves its gate closed); a weekly window fails at once with its reset;
// the wait survives a restart (the harness clock moved past the reset with PIAYN_CLOCK_OFFSET_MS); the setting.
// Stage 3.9y (D183): the answer after the wait streams (live partial text before the run ends), also after a restart
// (the request rebuilt from the conversation: no note, no generation retry); Retry now goes within a slice.
// Stage 3.9u2 (D188): a simulated limit armed with POST /api/limits/simulate (the stub not asked), its observation in
// GET /api/limits/seen, limits.json and the log.
// Stage 9.3f: the streamed answer after a wait is held by a gate (STUB_LIMIT's json.hold) until the test saw it partial,
// instead of a paced stub answer the test's poll had to catch (0.8 s at 150 tokens a second).
// Stage 12.3p: a limit that has to clear is cleared by a gate (STUB_LIMIT's json.clear) the test opens once it saw the wait,
// not by a json.until 300 ms (1200 ms) ahead: on a slow runner (CI macOS) the first request reached the stub after that
// time, was answered at once, and the wait the test polled for never came.
//   bun test tests/limits-wait.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { gate, type Gate } from "./helpers/gate.ts";
import { poll } from "./helpers/poll.ts";
import { client, newSession, pollState, sseEvents, stateOf, waitReply, type Client } from "./helpers/http.ts";
import { startServer, TEST_PROJECT, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-limits-");
const home = join(tmp, "home");
const ENV = { PIAYN_LIMIT_TUNING: JSON.stringify({ resetJitterMs: [0, 0], minWaitMs: 200, sliceMs: 300, followMs: [50, 100], refuseMs: 300 }) };
let s: Srv, c: Client;

const limitMsg = (o: Record<string, unknown>) => `STUB_LIMIT:${JSON.stringify(o)}`;
/**
 * Watch a session until its run ends: whether a part of the answer `want` showed live (a partial, the run still busy)
 * before it ended, and whether a generation retry (an error handed to pi-durable's own retry) ever showed. The answer
 * is held by `g` (its STUB_LIMIT's json.hold): opened once the partial was seen.
 */
async function watchAnswer(id: string, want: string, g: Gate, ms = 20_000): Promise<{ partial: string | undefined; retried: boolean; state: any }> {
  let partial: string | undefined, retried = false;
  const state = await pollState(c, id, (st) => {
    if (st.live?.retry) retried = true;
    const live = (st.items ?? []).find((x: any) => x.type === "assistant" && x.live && String(x.text).startsWith("stub reply: limit cleared"));
    if (st.busy && live && partial === undefined && String(live.text).length < want.length) { partial = String(live.text); g.open(); }
    const last = [...(st.items ?? [])].reverse().find((x: any) => x.type === "assistant" || x.type === "note");
    return !st.busy && last?.text === want && st;
  }, { ms, every: 15, what: "the answer" });
  return { partial, retried, state };
}
const words = (n: number) => `stub reply: limit cleared${Array.from({ length: n }, (_, i) => ` w${i + 1}`).join("")}`;

beforeAll(async () => {
  s = await startServer({ home, env: ENV, seedProject: true });
  c = client(s.base);
}, 40_000);
afterAll(async () => { await s?.stop(); });

describe("waiting out a limit", () => {
  test("a simulated limit (Stage 3.9u2): the session's next request is not sent, waits until the simulated reset, then answers; the observation is listed", async () => {
    const id = await newSession(c);
    expect((await c.post("/api/limits/simulate", { kind: "nope" })).j.code).toBe("bad_limit_simulate");
    expect((await c.post("/api/limits/simulate", { kind: "rate", session: "987654" })).status).toBe(400);
    expect((await c.get("/api/limits/simulate")).status).toBe(405);
    const armed = await c.post("/api/limits/simulate", { kind: "rate", seconds: 1, session: Number(id) });
    expect(armed.status).toBe(200);
    expect(armed.j.simulations).toMatchObject([{ kind: "rate", seconds: 1, conv: id }]);
    const sent = Date.now();
    expect((await c.post(`/api/sessions/${id}/messages`, { text: "after a simulated limit" })).status).toBe(202);
    // the stub answers this text at once: a wait means the first request never reached it
    const st = await poll("the condition", async () => { const x = await stateOf(c, id); return x.limit ? x : undefined; });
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

  // (Stage 11.7q: one wait for both — "a 429 with retry-after waits (shown in /state and the list), then continues by
  // itself" was its own session and wait)
  test("a 429 with retry-after waits (shown in /state and the list), then continues by itself; the answer after the wait streams (partial text live before the run ends), with no note", async () => {
    const id = await newSession(c);
    const g = gate(tmp, "after-wait"), cleared = gate(tmp, "after-wait-clear");
    // the provider says a second; the limit is on until the test saw the wait (cleared), the gate's next try goes through
    const r = await c.post(`/api/sessions/${id}/messages`, { text: limitMsg({ until: Date.now() + 10 * 60_000, clear: cleared.flag, headers: { "retry-after": "1" }, words: 120, hold: g.flag }) });
    expect(r.status).toBe(202);
    const st = await poll("the wait", async () => { const x = await stateOf(c, id); return x.limit ? x : undefined; });
    expect(st.busy).toBe(true);
    expect(st.limit).toMatchObject({ provider: "piayn-stub", name: "piayn-stub", what: "rate", kind: "reset", scope: "model", modelId: "stub" });
    expect(st.limit.until).toBeGreaterThan(st.limit.since);
    const row = (await c.get(`/api/sessions?projectId=${TEST_PROJECT}`)).j;
    const rows = Array.isArray(row) ? row : row.sessions ?? [];
    expect(rows.find((x: any) => String(x.id) === id)?.limited).toBe(true);
    cleared.open();
    const got = await watchAnswer(id, words(120), g);
    expect(got.state.limit).toBeUndefined();
    expect(JSON.parse(readFileSync(join(home, "data", "limits.json"), "utf8")).waiters).toEqual([]);
    expect(got.partial).toBeDefined(); // seen while it streamed
    expect(got.partial!.length).toBeGreaterThan("stub reply: limit cleared".length - 10);
    expect(got.retried).toBe(false);
    expect(got.state.items.filter((x: any) => x.type === "note")).toEqual([]);
    expect(got.state.items.filter((x: any) => x.type === "assistant").length).toBe(1);
  }, 30_000);

  test("Retry now: the waiting run sends within a slice (not at the gate's time)", async () => {
    const id = await newSession(c);
    const cleared = gate(tmp, "retry-now-clear");
    // the provider says 20 minutes, but it clears once the test saw the wait: only Retry now finds out early
    await c.post(`/api/sessions/${id}/messages`, { text: limitMsg({ until: Date.now() + 20 * 60_000, clear: cleared.flag, headers: { "retry-after": "1200" } }) });
    const first = await poll("the wait", async () => (await stateOf(c, id)).limit);
    expect(first.until - Date.now()).toBeGreaterThan(15 * 60_000); // the gate's time is the provider's 20 minutes
    cleared.open();
    const at = Date.now();
    expect((await c.post(`/api/sessions/${id}/limit`, {})).status).toBe(200);
    await waitReply(c, id, "stub reply: limit cleared", 10_000);
    // within the slice (300 ms here, 15 s by default) and the answer's streaming, not 20 minutes
    expect(Date.now() - at).toBeLessThan(5_000);
  }, 20_000);

  test("a weekly window fails at once, with its reset time; nothing waits", async () => {
    const id = await newSession(c);
    const reset = Math.floor(Date.now() / 1000) + 3 * 86400;
    await c.post(`/api/sessions/${id}/messages`, { text: limitMsg({ until: Date.now() + 3 * 86_400_000, headers: { "anthropic-ratelimit-unified-7d-status": "rejected", "anthropic-ratelimit-unified-7d-reset": String(reset) } }) });
    const st = await poll("the condition", async () => { const x = await stateOf(c, id); return !x.busy && x.items.some((i: any) => i.type === "note") ? x : undefined; });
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
    const id = await newSession(c);
    const g = gate(tmp, "after-restart");
    await c.post(`/api/sessions/${id}/messages`, { text: limitMsg({ until: Date.now() + 60_000, words: 120, hold: g.flag }) });
    await poll("the condition", async () => (await stateOf(c, id)).limit);
    await s.stop();
    expect(existsSync(join(home, "data", "limits.json"))).toBe(true);
    s = await startServer({ home, env: { ...ENV, PIAYN_CLOCK_OFFSET_MS: "75000" } });
    c = client(s.base);
    expect((await c.get("/api/limits")).j.hours).toBe(12);
    const got = await watchAnswer(id, words(120), g);
    expect(got.partial).toBeDefined();
    expect(got.retried).toBe(false); // the request was rebuilt from the conversation, not handed to pi-durable's retry
    expect(got.state.items.filter((x: any) => x.type === "note")).toEqual([]);
    expect(got.state.items.filter((x: any) => x.type === "assistant").length).toBe(1);
    expect((await stateOf(c, id)).limit).toBeUndefined();
  }, 60_000);
  test("Retry now sends at once (once per 30 s), a long wait is told once, Stop ends the wait", async () => {
    const id = await newSession(c);
    const sse = await sseEvents(`${s.base}/api/sessions/${id}/events`);
    await sse.until("the stream's first event", (_, text) => text.includes("event:"));
    expect((await c.post(`/api/sessions/${id}/limit`, {})).status).toBe(409);
    await c.post(`/api/sessions/${id}/messages`, { text: limitMsg({ until: Date.now() + 20 * 60_000 }) });
    const first = (await poll("the condition", async () => { const x = await stateOf(c, id); return x.limit ? x : undefined; })).limit;
    expect(first.until - Date.now()).toBeGreaterThan(15 * 60_000);
    const told = (await sse.until("event: limit", (ev) => ev.find((e) => e.event === "limit"))).data;
    expect(JSON.parse(told)).toMatchObject({ id, provider: "piayn-stub", what: "rate" });
    const retry = await c.post(`/api/sessions/${id}/limit`, {});
    expect(retry.status).toBe(200);
    expect(retry.j.limit.retryAt).toBeGreaterThan(Date.now() + 20_000);
    const soon = await c.post(`/api/sessions/${id}/limit`, {});
    expect(soon.status).toBe(429);
    expect(soon.j.code).toBe("limit_soon");
    // the try went out (within a slice), met the limit again: the wait goes on, the manual try counted toward no cap
    const after = await poll("the condition", async () => { const x = (await stateOf(c, id)).limit; return x && x.until - Date.now() > 15 * 60_000 && x.since === first.since ? x : undefined; });
    expect(after.tries).toBe(first.tries);
    expect(sse.events.filter((e) => e.event === "limit").length).toBe(1); // told once
    expect((await c.post(`/api/sessions/${id}/abort`, {})).status).toBeLessThan(300);
    const stopped = await poll("the condition", async () => { const x = await stateOf(c, id); return !x.busy ? x : undefined; });
    expect(stopped.limit).toBeUndefined();
    sse.close();
  }, 30_000);
});
