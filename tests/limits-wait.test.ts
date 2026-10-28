// Waiting out provider limits over HTTP (Stage 3.9u, D179): the stub model answers "STUB_LIMIT:<json>" with a 429 and a
// retry-after until json.until (src/models.ts). A run that meets it waits (pi-durable's durable poll sleep, the gate's
// waits shortened by PIAYN_LIMIT_TUNING) and continues by itself; /state shows the wait, the list row is limited, a
// long wait is told once (event: limit); Retry now (once per 30 s), Stop (last: a stopped wait leaves its gate closed); a weekly window fails at once with its reset;
// the wait survives a restart (the harness clock moved past the reset with PIAYN_CLOCK_OFFSET_MS); the setting.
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
const ENV = { PIAYN_LIMIT_TUNING: JSON.stringify({ resetJitterMs: [0, 0], minWaitMs: 200, sliceMs: 300, followMs: [50, 100], refuseMs: 300 }) };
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

  test("a restart during a wait keeps it; once the harness clock passes the reset the run continues", async () => {
    const id = await session();
    await c.post(`/api/sessions/${id}/messages`, { text: limitMsg({ until: Date.now() + 60_000 }) });
    await until(async () => (await stateOf(id)).limit);
    await s.stop();
    expect(existsSync(join(home, "data", "limits.json"))).toBe(true);
    s = await startServer({ home, env: { ...ENV, PIAYN_CLOCK_OFFSET_MS: "75000" } });
    c = client(s.base);
    expect((await c.get("/api/limits")).j.hours).toBe(12);
    await waitReply(c, id, "stub reply: limit cleared", 20_000);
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
