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
}, 40_000);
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
      ["PUT", "state"], ["GET", "abort"], ["POST", "state"], ["GET", "queue"], ["GET", "schedules/5"], ["DELETE", "schedules"],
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

// Stage 3.0v: the global routes (providers, projects, settings) moved from fetch()'s inline blocks to a path table that
// src/features/{providers,projects,settings}.ts register (src/features/route.ts routeTable). Pins what the table keeps:
// 413 -> 415 -> auth ahead of any route, each route's own 404 / 405 and codes, and 404 "not found" for a path nobody
// registered (also one next to a registered one).
describe("global routes by path (Stage 3.0v)", () => {
  const P = TEST_PROJECT;
  test("413 (declared body size) before 415 (content type) before auth, for registered and unknown paths", async () => {
    const big = "x".repeat(MiB + 1);
    const paths = ["/api/providers", "/api/providers/check", "/api/providers/x/login", "/api/models/default", "/api/provider", "/api/provider/model",
      "/api/settings/codemode", "/api/settings/favorites", "/api/projects", `/api/projects/${P}/rename`, `/api/projects/${P}/remove`, "/api/fs/mkdir", "/api/settings/nosuch", "/api/nosuch", "/api/providersx",
      "/api/version", "/api/me", "/api/restart", "/api/debug/streams", "/api/debug/tasks"];
    for (const p of paths) {
      const a = await call("POST", p, { type: "text/plain", body: big });
      expect([p, a.status, a.j?.code]).toEqual([p, 413, "too_large"]);
      expect([p, (await call("POST", p, { type: "text/plain", body: "x" })).status]).toEqual([p, 415]);
      expect([p, (await call("POST", p, { body: "{}" })).status]).toEqual([p, 401]);
      expect([p, (await call("GET", p)).status]).toEqual([p, 401]);
    }
  });

  test("a method the path does not take: 405 method not allowed (each route's own check, before its body is read)", async () => {
    const cases: [string, string][] = [
      ["POST", "/api/providers"], ["GET", "/api/providers/check"], ["GET", "/api/providers/x/login"], ["DELETE", "/api/providers/x/logout"],
      ["POST", "/api/models"], ["GET", "/api/models/default"], ["DELETE", "/api/provider"], ["GET", "/api/provider/refresh"], ["PUT", "/api/provider/model"],
      ["GET", "/api/settings/codemode"], ["GET", "/api/settings/titles"], ["DELETE", "/api/settings/favorites"],
      ["PUT", "/api/projects"], [`GET`, `/api/projects/${P}/rename`], ["POST", `/api/projects/${P}/commands`], ["DELETE", `/api/projects/${P}/remove`],
      ["POST", "/api/fs"], ["GET", "/api/fs/mkdir"],
    ];
    for (const [method, path] of cases) {
      const r = await call(method, path, { auth: true, ...(method === "GET" ? {} : { body: "{}" }) });
      expect([method, path, r.status, r.j?.error]).toEqual([method, path, 405, "method not allowed"]);
    }
  });

  test("a path no route takes: 404 not found; a route's own 404 codes; the routes still answer", async () => {
    for (const path of ["/api/settings", "/api/settings/nosuch", "/api/settings/codemode/x", "/api/settings/codemode/", "/api/providers/", "/api/providers/x",
      "/api/providers/x/y/login", "/api/providersx", "/api/provider/", "/api/provider/x", "/api/models/x", "/api/modelsx", `/api/projects/${P}`, `/api/projects/${P}/nosuch`,
      "/api/projectsx", "/api/fs/x", "/api/fsx", "/api/nosuch", "/api/nosuch/x", "/api", "/api/"]) {
      for (const method of ["GET", "POST"]) {
        const r = await call(method, path, { auth: true, ...(method === "POST" ? { body: "{}" } : {}) });
        expect([method, path, r.status, r.j?.error]).toEqual([method, path, 404, "not found"]);
      }
    }
    expect(await call("GET", "/api/providers/login/x")).toEqual({ status: 401, j: { error: "unauthorized" } });
    expect((await call("GET", "/api/providers/login/x", { auth: true })).j?.code).toBe("flow_gone");
    expect((await call("POST", "/api/providers/no-such/login", { auth: true, body: '{"type":"api_key"}' })).j).toEqual({ error: "Unknown provider", code: "unknown_provider" });
    expect((await call("GET", "/api/projects/BAD!/commands", { auth: true })).j).toEqual({ error: "no such project", code: "no_such_project" });
    // coded errors (codedError / the provider page's own) and a body over the route's own cap
    expect(await call("POST", "/api/settings/codemode", { auth: true, body: '{"mode":"nope"}' })).toEqual({ status: 400, j: { error: "unknown code mode", code: "bad_code_mode" } });
    expect(await call("POST", "/api/settings/titles", { auth: true, body: "x".repeat(300) })).toEqual({ status: 413, j: { error: "request too large", code: "too_large" } });
    expect(await call("POST", "/api/settings/titles", { auth: true, body: "{" })).toEqual({ status: 400, j: { error: "invalid JSON", code: "bad_json_body" } });
    expect((await call("POST", "/api/provider/model", { auth: true, body: "{}" })).j).toEqual({ error: "model is required", code: "unknown_model" });
    for (const path of ["/api/providers", "/api/models", "/api/provider", "/api/projects", "/api/projects?counts=1", `/api/projects/${P}/commands`]) {
      expect([path, (await call("GET", path, { auth: true })).status]).toEqual([path, 200]);
    }
    expect((await call("POST", "/api/settings/titles", { auth: true, body: '{"on":true}' })).j).toEqual({ ok: true, autoTitles: true });
  });

  // Stage 3.4d: /api/version, /api/me and /api/restart moved from fetch()'s inline blocks to src/features/about.ts
  // (route). Written before the move and run against the inline blocks: the same answers, also for a wrong method
  // (/api/me's non-GET stays 404 "not found", as when the inline block let it fall through) and a path next to them.
  test("version, me and restart answer as before (Stage 3.4d)", async () => {
    const v = await call("GET", "/api/version", { auth: true });
    expect(v.status).toBe(200);
    expect(Object.keys(v.j).filter((k) => k !== "commit")).toEqual(["version", "bun", "install"]); // install: Stage 10.9s
    expect(typeof v.j.version).toBe("string");
    for (const method of ["POST", "PUT", "DELETE"]) {
      expect([method, await call(method, "/api/version", { auth: true, body: "{}" })]).toEqual([method, { status: 405, j: { error: "method not allowed" } }]);
    }
    const me = await call("GET", "/api/me", { auth: true });
    expect(me.status).toBe(200);
    expect(Object.keys(me.j)).toEqual(["ok", "auth", "supervised", "service", "boot", "model", "thinking", "vision", "uploadMax", "provider", "providers", "cache", "webBuild", "web"]);
    expect(me.j.webBuild).toEqual({ ok: true }); // (Stage 8.1b, D414)
    expect(me.j.web).toMatch(/^main-[0-9a-z]+\.js$/); // (Stage 11.9i, D593) the bundle's entry a tab compares with its own
    expect(Object.keys(me.j.provider)).toEqual(["configured", "status", "modelAvailable", "modelState", "pinned", "modelSource", "default"]);
    expect(Object.keys(me.j.providers)).toEqual(["configured", "needsSignIn"]);
    expect([me.j.ok, me.j.auth, me.j.supervised, me.j.service, typeof me.j.boot, typeof me.j.uploadMax]).toEqual([true, "token", false, false, "string", "number"]);
    expect((await call("GET", "/api/me", { auth: true })).j.boot).toBe(me.j.boot); // one per process
    for (const method of ["POST", "PUT", "DELETE"]) {
      expect([method, await call(method, "/api/me", { auth: true, body: "{}" })]).toEqual([method, { status: 404, j: { error: "not found" } }]);
    }
    for (const method of ["GET", "PUT", "DELETE"]) {
      expect([method, await call(method, "/api/restart", { auth: true, ...(method === "GET" ? {} : { body: "{}" }) })]).toEqual([method, { status: 405, j: { error: "method not allowed" } }]);
    }
    // startServer runs with --no-supervise (Stage 10.9l): nothing would start it again
    expect(await call("POST", "/api/restart", { auth: true, body: "{}" })).toEqual({ status: 409, j: { error: "not supervised (started with --no-supervise); restart the server by hand", code: "not_supervised" } });
    // (Stage 11.8z) an idle server is idle to [Restart] "when idle": the background count read a name the service has not
    // (`background.running`), the read threw, and the drain counted that as a skill job at work (every wait ran to its limit)
    expect((await call("GET", "/api/drain", { auth: true })).j).toEqual({ counts: { sessions: 0, background: 0, skills: 0 } });
    for (const path of ["/api/version/", "/api/version/x", "/api/versionx", "/api/me/", "/api/me/x", "/api/mex", "/api/restart/", "/api/restart/x", "/api/restartx"]) {
      for (const method of ["GET", "POST"]) {
        const r = await call(method, path, { auth: true, ...(method === "POST" ? { body: "{}" } : {}) });
        expect([method, path, r.status, r.j?.error]).toEqual([method, path, 404, "not found"]);
      }
    }
  });

  // Stage 3.4e: /api/debug/streams and /api/debug/sandboxes moved from fetch()'s inline lines to src/features/debug.ts
  // (route). Written before the move and run against the inline lines: GET on the stub server answers; any other
  // method, and a path next to them, is 404 "not found" (the inline lines let it fall through). A server without
  // PIAYN_STUB answers 404 to them too (tests/features.test.ts calls the handlers without a server).
  test("debug streams and tasks answer as before (Stage 3.4e); sandboxes is gone (Stage 6.4e)", async () => {
    const st = await call("GET", "/api/debug/streams", { auth: true });
    expect([st.status, Object.keys(st.j)]).toEqual([200, ["streams", "hubs"]]);
    expect([typeof st.j.streams, typeof st.j.hubs]).toEqual(["number", "number"]);
    // (Stage 6.1m) the live durable tasks by kind and state; (Stage 10.4f, D494) the reporters left in an old phase, not waits
    const tk = await call("GET", "/api/debug/tasks", { auth: true });
    expect([tk.status, Object.keys(tk.j), tk.j.oldPhases]).toEqual([200, ["tasks", "oldPhases"], {}]);
    for (const path of ["/api/debug/streams", "/api/debug/tasks"]) {
      for (const method of ["POST", "PUT", "DELETE"]) {
        expect([method, path, await call(method, path, { auth: true, body: "{}" })]).toEqual([method, path, { status: 404, j: { error: "not found" } }]);
      }
    }
    for (const path of ["/api/debug", "/api/debug/", "/api/debug/x", "/api/debug/streams/", "/api/debug/streams/x", "/api/debug/streamsx", "/api/debug/sandboxes", "/api/debug/sandboxes/", "/api/debugx"]) {
      for (const method of ["GET", "POST"]) {
        const r = await call(method, path, { auth: true, ...(method === "POST" ? { body: "{}" } : {}) });
        expect([method, path, r.status, r.j?.error]).toEqual([method, path, 404, "not found"]);
      }
    }
  });
});

// Stage 3.2g (D93): every /hook/ path is answered by src/features/webhooks.ts from ONE branch of fetch(), after the Host
// and peer-address checks and ahead of Origin (403), 413, 415 and auth (401): another service's post carries no Origin,
// no JSON content type and no login. Pinned in token mode: a post with none of them gets through to its hook (202), a
// wrong one is 404 (never 403 / 413 / 415 / 401), and the same request to an /api path still meets every check.
describe("webhook posts ahead of the browser checks (Stage 3.2g)", () => {
  test("/hook/ in token mode: no Origin, no JSON, no token -> the hook's own answer; /api still 403 / 415 / 401", async () => {
    expect((await call("POST", "/api/extensions", { auth: true, body: '{"id":"webhooks","on":true}' })).status).toBe(200);
    const made = await call("POST", "/api/webhooks", { auth: true, body: JSON.stringify({ name: "front", session: sid, kind: "generic", instructions: "front check" }) });
    expect(made.status).toBe(201);
    const post = async (path: string, headers: Record<string, string>, body = '{"x":1}') => (await fetch(s.base + path, { method: "POST", headers, body })).status;
    // a service's post: no Origin, a form content type, no token
    expect(await post(made.j.path, { "content-type": "application/x-www-form-urlencoded" }, "payload=%7B%7D")).toBe(202);
    // a wrong secret, a foreign Origin, a declared length past the global cap, GET: the hook's 404, not the front's answers
    const wrong = `/hook/${made.j.hook.id}/${"B".repeat(32)}`;
    expect([await post(wrong, { "content-type": "text/plain" }), await post(wrong, { origin: "http://evil.example", "content-type": "application/json" }),
      await post(wrong, { "content-type": "text/plain" }, "x".repeat(MiB + 1)), (await fetch(s.base + made.j.path)).status]).toEqual([404, 404, 404, 404]);
    // the same requests to an /api path: Origin required (403), then 415, then 401
    expect([await post("/api/webhooks", { "content-type": "text/plain" }), await post("/api/webhooks", { origin: s.base, "content-type": "text/plain" }),
      await post("/api/webhooks", { origin: s.base, "content-type": "application/json" })]).toEqual([403, 415, 401]);
    // switched off: the right address is 404 too
    expect((await call("POST", "/api/extensions", { auth: true, body: '{"id":"webhooks","on":false}' })).status).toBe(200);
    expect(await post(made.j.path, { "content-type": "application/json" })).toBe(404);
  });
});
