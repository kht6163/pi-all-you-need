// Stage 3.0f: /api/sessions/<id>/<verb>[/<sub>] dispatched by a verb table (src/server.ts sessionRoute). Pins what the
// table must keep from the old verb regex: the 413 (body size) -> 415 (content type) -> auth order ahead of any route,
// 404 "not found" for an unknown verb or a trailing segment the verb does not take (before the session is looked up),
// 404 "no such session" for a known verb, 405 for a method the verb does not take.
// Run: bun test tests/session-routes.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { cleanEnv, ROOT, tmpHome } from "./helpers/env.ts";
import { startServer, TEST_PROJECT, type Srv } from "./helpers/server.ts";

cleanEnv();

const tmp = tmpHome("piayn-routes-");
const home = join(tmp, "home");
const MiB = 1024 * 1024;
let s: Srv;
let token = "";
let sid = "";

beforeAll(async () => {
  // token mode: the only mode where auth can come after 413 / 415 (auth off lets every request through)
  const r = Bun.spawnSync([process.execPath, join(ROOT, "bin/piayn.ts"), "token", "--home", home], { env: { ...process.env, PIAYN_STUB: "1" } as Record<string, string> });
  token = r.stdout.toString().trim();
  expect(token.length).toBeGreaterThan(10);
  s = await startServer({ home, seedProject: true, args: ["--auth", "token"], port: process.env.PIAYN_TEST_PORT ? Number(process.env.PIAYN_TEST_PORT) : undefined });
  const made = await call("POST", "/api/sessions", { auth: true, body: JSON.stringify({ projectId: TEST_PROJECT }) });
  expect(made.status).toBe(201);
  sid = made.j.id;
});
afterAll(async () => { await s?.stop(); });

/** A request with our Origin; auth: the Bearer token; type: the content type (JSON unless given). */
async function call(method: string, path: string, o: { auth?: boolean; type?: string; body?: string } = {}) {
  const headers: Record<string, string> = { origin: s.base, "content-type": o.type ?? "application/json" };
  if (o.auth) headers.authorization = `Bearer ${token}`;
  const r = await fetch(s.base + path, { method, headers, ...(o.body !== undefined ? { body: o.body } : {}) });
  const text = await r.text();
  let j: any;
  try { j = JSON.parse(text); } catch {}
  return { status: r.status, j };
}

describe("session routes by verb (Stage 3.0f)", () => {
  test("413 (declared body size) before 415 (content type) before auth, for known and unknown verbs", async () => {
    const big = "x".repeat(MiB + 1), small = "x";
    const paths = [`/api/sessions/${sid}/messages`, `/api/sessions/${sid}/abort`, `/api/sessions/${sid}/nosuchverb`, "/api/sessions/999999/abort"];
    for (const p of paths) {
      // no token, wrong content type, over 1 MiB: 413 (a message POST says message_too_large)
      const a = await call("POST", p, { type: "text/plain", body: big });
      expect([p, a.status, a.j?.code]).toEqual([p, 413, p.endsWith("/messages") ? "message_too_large" : "too_large"]);
      // no token, wrong content type, small: 415
      expect([p, (await call("POST", p, { type: "text/plain", body: small })).status]).toEqual([p, 415]);
      // no token, JSON: 401, before any route is looked up (an unknown verb or session tells nothing before login)
      expect([p, (await call("POST", p, { body: "{}" })).status]).toEqual([p, 401]);
    }
    // an upload's cap is 14 MiB: past 1 MiB it is not 413 but still 415, then 401
    const up = `/api/sessions/${sid}/uploads`;
    expect((await call("POST", up, { type: "text/plain", body: "x".repeat(MiB + 1) })).status).toBe(415);
    expect((await call("POST", up, { body: "{}" })).status).toBe(401);
  });

  test("unknown verb or a trailing segment the verb does not take: 404 not found, before the session lookup", async () => {
    for (const sess of [sid, "999999"]) {
      for (const tail of ["nosuchverb", "State", "state/1", "state/", "abort/diff", "queue/abc", "queue/1/2", "queue/1234567890123456", "changes/123", "changes/diff/x", "entry", "schedules/x", "uploads/.x", "image/1"]) {
        const r = await call("GET", `/api/sessions/${sess}/${tail}`, { auth: true });
        expect([sess, tail, r.status, r.j?.error]).toEqual([sess, tail, 404, "not found"]);
      }
    }
    expect((await call("GET", `/api/sessions/x/state`, { auth: true })).j?.error).toBe("not found");
  });

  test("every verb of the old regex is registered: on a missing session 404 no such session", async () => {
    const verbs: [string, string][] = [
      ["GET", "events"], ["POST", "messages"], ["POST", "abort"], ["GET", "state"], ["DELETE", "queue"], ["DELETE", "queue/7"],
      ["POST", "rename"], ["POST", "archive"], ["POST", "delete"], ["GET", "model"], ["POST", "compact"], ["POST", "reset"],
      ["GET", "instructions"], ["GET", "export"], ["DELETE", "worktree"], ["GET", "history"], ["GET", "search"], ["GET", "entry/1"],
      ["POST", "fork"], ["POST", "resend"], ["GET", "view"], ["GET", "raw"], ["GET", "files"], ["GET", "changes"], ["GET", "changes/diff"],
      ["POST", "changes/revert"], ["GET", "commands"], ["POST", "plan"], ["POST", "goal"], ["POST", "schedules"], ["DELETE", "schedules/3"],
    ];
    for (const [method, tail] of verbs) {
      const r = await call(method, `/api/sessions/999999/${tail}`, { auth: true, ...(method === "POST" ? { body: "{}" } : {}) });
      expect([method, tail, r.status, r.j?.error]).toEqual([method, tail, 404, "no such session"]);
    }
  });

  test("a method (or method and segment) the verb does not take: 405; the ones it takes still answer", async () => {
    const cases: [string, string][] = [
      ["PUT", "state"], ["GET", "abort"], ["POST", "state"], ["GET", "queue"], ["POST", "schedules/5"], ["DELETE", "schedules"],
      ["GET", "changes/revert"], ["POST", "changes"], ["POST", "changes/diff"], ["DELETE", "model"], ["GET", "compact"], ["DELETE", "instructions"],
      ["GET", "rename"], ["POST", "entry/1"], ["POST", "view"], ["GET", "fork"],
    ];
    for (const [method, tail] of cases) {
      const r = await call(method, `/api/sessions/${sid}/${tail}`, { auth: true, ...(method === "POST" || method === "PUT" ? { body: "{}" } : {}) });
      expect([method, tail, r.status, r.j?.error]).toEqual([method, tail, 405, "method not allowed"]);
    }
    // the verbs themselves: the state, a queue withdraw by id, an entry that is not a tool result, instructions
    const st = await call("GET", `/api/sessions/${sid}/state`, { auth: true });
    expect([st.status, Array.isArray(st.j?.items)]).toEqual([200, true]);
    expect(await call("DELETE", `/api/sessions/${sid}/queue/5`, { auth: true })).toEqual({ status: 200, j: { withdrawn: 0 } });
    expect(await call("GET", `/api/sessions/${sid}/entry/999`, { auth: true })).toEqual({ status: 404, j: { error: "no such tool result" } });
    expect((await call("GET", `/api/sessions/${sid}/instructions`, { auth: true })).status).toBe(200);
    // a session id as the URL spells it ("0<id>" opens the same session)
    expect((await call("GET", `/api/sessions/0${sid}/state`, { auth: true })).status).toBe(200);
  });
});
