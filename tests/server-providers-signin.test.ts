// Built-in providers wired into the server, sign-in (Stage 3.0q: split out of server-providers.test.ts; no network):
// /api/providers*, sign-in flows over HTTP, /api/models*, per-session models, the send gate, an expired sign-in found
// by a run, 401 under --auth token, no secret in any response or log. Servers run with PIAYN_STUB=1
// PIAYN_STUB_PROVIDERS=1 (stub model + stub-key / stub-oauth / ...). Run:
//   bun test tests/server-providers-signin.test.ts
import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, J, waitReply } from "./helpers/http.ts";
import { piaynCli, startServer, TEST_PROJECT } from "./helpers/server.ts";

// Environment independence (as the unit-*.test.ts files): piayn settings exported in the caller's shell never leak in.
cleanEnv();

const tmp = tmpHome("piayn-prov-sign-");
const mode = (p: string) => (statSync(p).mode & 0o777).toString(8);
// HOME is a fresh directory (no ~/.aws, gcloud ADC or ~/.pi of the developer); a test may still pass its own HOME.
const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });
const cli = (args: string[], env: Record<string, string | undefined> = {}) => piaynCli(args, { HOME: testHome, ...env }, tmp);
// There is no default project: each server home gets TEST_PROJECT (startServer's seedProject) and sessions are
// created in it (PJ).
const PJ = { projectId: TEST_PROJECT };
const SERVER_ENV = { HOME: testHome, PIAYN_STUB_PROVIDERS: "1" };

/** Drives a sign-in flow: answers each prompt with answer(prompt) until the flow ends. */
async function runFlow(c: ReturnType<typeof client>, provider: string, type: "api_key" | "oauth", answer: (p: any) => string) {
  const started = await c.post(`/api/providers/${provider}/login`, { type });
  expect([started.status, typeof started.j.flowId]).toEqual([202, "string"]);
  const flowId = started.j.flowId;
  let after = 0;
  const events: any[] = [];
  for (let i = 0; i < 50; i++) {
    const s = (await c.get(`/api/providers/login/${flowId}?after=${after}`)).j;
    events.push(...(s.events ?? []));
    if (s.events?.length) after = Math.max(...s.events.map((e: any) => e.seq));
    if (s.state !== "running") return { flowId, snap: s, events };
    if (s.pending) {
      const p = events.find((e) => e.kind === "prompt" && e.promptId === s.pending);
      const r = await c.post(`/api/providers/login/${flowId}/answer`, { promptId: s.pending, value: answer(p) });
      expect(r.status).toBe(200);
    }
  }
  throw new Error("flow did not end");
}

describe("server: providers, sign-in, models, per-session models", () => {
  const STUB_KEY = `stub-env-key-${crypto.randomUUID().replace(/-/g, "")}`;

  test("routes, flows, defaults, per-session models, send gate, no secret in any response or log", async () => {
    const h = join(tmp, "srv");
    const s = await startServer({ home: h, seedProject: true, env: { ...SERVER_ENV, PIAYN_STUB_KEY: STUB_KEY } });
    const c = client(s.base);
    try {
      expect(s.log()).toMatch(/providers: \d+ configured \(.*stub-key.*\), 0 need sign-in/);
      expect(s.log()).not.toContain(STUB_KEY);

      // ---- route guards (Host 421, Origin 403, 415, 413, 405, 404)
      expect((await c.call("/api/providers", { headers: { host: "evil.example" } })).status).toBe(421);
      expect((await c.call("/api/models", { headers: { origin: "http://evil.example" } })).status).toBe(403);
      expect((await c.post("/api/providers/check", {}, J)).status).toBe(403); // no Origin
      expect((await c.post("/api/providers/stub-key/login", { type: "api_key" }, { origin: s.base, "content-type": "text/plain" })).status).toBe(415);
      expect((await c.post("/api/providers/stub-key/login", { type: "api_key", pad: "x".repeat(2000) })).status).toBe(413);
      expect((await c.post("/api/models/default", { provider: "x", modelId: "y".repeat(1100) })).status).toBe(413);
      expect((await c.post("/api/providers/check", { pad: "x".repeat(2000) })).status).toBe(413);
      expect((await c.post(`/api/providers/login/${"a".repeat(32)}/answer`, { promptId: "p", value: "v".repeat(9000) })).status).toBe(413);
      expect((await c.call("/api/providers", { method: "PUT", headers: { origin: s.base, ...J }, body: "{}" })).status).toBe(405);
      expect((await c.post("/api/providers/NOT_AN_ID/login", { type: "api_key" })).j.code).toBe("unknown_provider");
      expect((await c.post("/api/providers/typesafe/login", { type: "api_key" })).j.code).toBe("unknown_provider");
      expect((await c.post("/api/providers/stub-key/login", { type: "password" })).j.code).toBe("login_unsupported");
      expect((await c.post("/api/providers/stub-key/login", { type: "oauth" })).j.code).toBe("login_unsupported");
      expect((await c.get("/api/providers/login/zz")).j.code).toBe("flow_gone");
      expect((await c.get(`/api/providers/login/${"0".repeat(32)}`)).status).toBe(404);

      // ---- provider rows: CLIProxyAPI first (custom); stub-key from the env (source env, label = var NAME only)
      const g0 = (await c.get("/api/providers")).j;
      expect(g0.providers[0]).toMatchObject({ id: "cliproxyapi", kind: "custom", configured: false });
      const sk = g0.providers.find((r: any) => r.id === "stub-key");
      expect(sk).toMatchObject({ configured: true, source: "env", sourceLabel: "PIAYN_STUB_KEY", apiKeyLogin: true });
      expect(g0.providers.some((r: any) => r.id === "anthropic" && r.oauth && r.apiKeyLogin)).toBe(true);
      expect(g0.providers.some((r: any) => r.id === "typesafe" || r.id === "radius")).toBe(false);
      expect(typeof g0.anyConfigured).toBe("boolean");
      // logout of an env-backed provider: 409; nothing stored anywhere: 404
      const lo = await c.post("/api/providers/stub-key/logout", {});
      expect([lo.status, lo.j.code]).toEqual([409, "env_managed"]);
      expect((await c.post("/api/providers/stub-device/logout", {})).j.code).toBe("not_stored");

      // ---- the stub default (nothing saved): sends work on the stub model
      const me0 = (await c.get("/api/me")).j;
      expect([me0.model, me0.provider.configured, me0.provider.modelAvailable, me0.providers.needsSignIn]).toEqual(["piayn-stub/stub", true, true, 0]);
      const old = (await c.post("/api/sessions", PJ)).j.id; // an "old" session: never picks a model, follows the default
      expect((await c.post(`/api/sessions/${old}/messages`, { text: "first" })).status).toBe(202);
      expect((await waitReply(c, old, "stub reply: first")).text).toBe("stub reply: first");

      // ---- an OAuth sign-in over HTTP: select (headless recommended) -> auth_url + manual_code -> done; first default set
      const answers: string[] = [];
      const f = await runFlow(c, "stub-oauth", "oauth", (p) => {
        if (p.type === "select") { expect(p.recommended).toBe("headless"); return p.recommended; }
        const v = `code${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
        answers.push(v);
        return v;
      });
      expect([f.snap.state, f.snap.defaultSet, f.snap.default?.provider, f.snap.default?.modelId]).toEqual(["done", true, "stub-oauth", "stub-oauth-model"]);
      const au = f.events.find((e) => e.type === "auth_url");
      expect(au.url).toMatch(/^https:\/\/example\.invalid\/oauth\/authorize\?client_id=stub&response_type=code&code_challenge=[0-9a-f]+&state=[0-9a-f]+$/); // query intact
      expect(mode(join(h, "data", "credentials.json"))).toBe("600");
      const creds = JSON.parse(readFileSync(join(h, "data", "credentials.json"), "utf8"));
      const oauthTokens = [creds["stub-oauth"].access, creds["stub-oauth"].refresh];
      expect(oauthTokens.every((t: string) => typeof t === "string" && t.length > 16)).toBe(true);
      // a finished flow: answer -> prompt_gone; a second flow while one runs -> login_busy; cancel ends it
      expect((await c.post(`/api/providers/login/${f.flowId}/answer`, { promptId: "x", value: "y" })).j.code).toBe("prompt_gone");
      const port = await c.post("/api/providers/stub-port/login", { type: "oauth" });
      expect(port.status).toBe(202);
      expect((await c.post("/api/providers/stub-oauth/login", { type: "oauth" })).j.code).toBe("login_busy");
      expect((await c.post(`/api/providers/login/${port.j.flowId}/cancel`, {})).status).toBe(200);
      let pc: any = {};
      for (const end = Date.now() + 1500; pc.state !== "failed"; ) { pc = (await c.get(`/api/providers/login/${port.j.flowId}?after=0`)).j; if (pc.state === "failed" || Date.now() > end) break; await Bun.sleep(20); }
      expect([pc.state, pc.error?.code]).toEqual(["failed", "login_cancelled"]);

      // ---- models: only configured providers; the default follows the first sign-in
      const ms = (await c.get("/api/models")).j;
      const ids = ms.models.map((m: any) => `${m.provider}/${m.id}`);
      expect(ids).toContain("stub-oauth/stub-oauth-model");
      expect(ids).toContain("stub-key/stub-key-model");
      expect(ids.some((x: string) => x.startsWith("anthropic/"))).toBe(false);
      expect(ms.default).toEqual({ provider: "stub-oauth", modelId: "stub-oauth-model", thinkingLevel: "off" });
      expect([ms.pinned, ms.thinkingDefault]).toEqual([false, "off"]);
      const row = ms.models.find((m: any) => m.provider === "stub-oauth");
      expect(row.thinkingLevels).toEqual(["off", "minimal", "low", "medium", "high"]);

      // the old session follows the new default on its next send
      expect((await c.post(`/api/sessions/${old}/messages`, { text: "second" })).status).toBe(202);
      expect((await waitReply(c, old, "stub-oauth reply")).text).toBe("stub-oauth reply: second");

      // ---- a session with its own model: kept across sends and default changes; follow restores the default
      const own = (await c.post("/api/sessions", PJ)).j.id;
      expect((await c.get(`/api/sessions/${own}/model`)).j).toMatchObject({ model: { provider: "stub-oauth", modelId: "stub-oauth-model" }, modelSet: false, available: true });
      expect((await c.post(`/api/sessions/${own}/model`, { provider: "stub-key", modelId: "nope" })).j.code).toBe("unknown_model");
      expect((await c.post(`/api/sessions/${own}/model`, { provider: "stub-key", modelId: "stub-key-model", thinkingLevel: "huge" })).j.code).toBe("bad_thinking");
      expect((await c.post(`/api/sessions/${own}/model`, { provider: "stub-device", modelId: "stub-device-model" })).j.code).toBe("provider_unconfigured");
      const set = await c.post(`/api/sessions/${own}/model`, { provider: "stub-key", modelId: "stub-key-model", thinkingLevel: "max" });
      expect([set.status, set.j.modelSet, set.j.thinkingLevel, set.j.model]).toEqual([200, true, "high", { provider: "stub-key", modelId: "stub-key-model" }]);
      expect((await c.post(`/api/sessions/${own}/messages`, { text: "mine" })).status).toBe(202);
      const r1 = await waitReply(c, own, "stub-key reply");
      expect([r1.text, r1.state.model, r1.state.thinking]).toEqual(["stub-key reply: mine", "stub-key/stub-key-model", "high"]);
      // a new default changes the old session, not this one
      const d2 = await c.post("/api/models/default", { provider: "piayn-stub", modelId: "stub", thinkingLevel: "low" });
      expect([d2.status, d2.j.default]).toEqual([200, { provider: "piayn-stub", modelId: "stub", thinkingLevel: "low" }]);
      expect((await c.post("/api/models/default", { provider: "stub-device", modelId: "stub-device-model" })).j.code).toBe("provider_unconfigured");
      expect((await c.post("/api/models/default", { provider: "stub-key", modelId: "x" })).j.code).toBe("unknown_model");
      expect((await c.post(`/api/sessions/${own}/messages`, { text: "still mine" })).status).toBe(202);
      expect((await waitReply(c, own, "still mine")).text).toBe("stub-key reply: still mine");
      expect((await c.post(`/api/sessions/${old}/messages`, { text: "STUB_REASONING" })).status).toBe(202);
      expect((await waitReply(c, old, "reasoning=")).text).toBe("reasoning=low");
      // follow: the default again (model and level)
      const fol = await c.post(`/api/sessions/${own}/model`, { follow: true });
      expect([fol.status, fol.j.modelSet, fol.j.model, fol.j.thinkingLevel]).toEqual([200, false, { provider: "piayn-stub", modelId: "stub" }, "low"]);
      expect((await c.post(`/api/sessions/${own}/messages`, { text: "back" })).status).toBe(202);
      expect((await waitReply(c, own, "stub reply: back")).text).toBe("stub reply: back");
      expect((await c.get(`/api/sessions/999999/model`)).status).toBe(404);

      // ---- an expired sign-in: the check marks it, the send gate refuses with needs_sign_in
      const rf = await runFlow(c, "stub-refresh-fail", "oauth", () => "x");
      expect([rf.snap.state, rf.snap.defaultSet]).toEqual(["done", undefined]); // a default exists already
      let marked = false;
      for (const end = Date.now() + 5000; !marked; ) {
        marked = (await c.get("/api/providers")).j.providers.some((r: any) => r.id === "stub-refresh-fail" && r.needsSignIn);
        if (marked || Date.now() > end) break;
        await Bun.sleep(20);
      }
      expect(marked).toBe(true);
      expect((await c.get("/api/me")).j.providers.needsSignIn).toBe(1);
      expect((await c.post(`/api/sessions/${own}/model`, { provider: "stub-refresh-fail", modelId: "stub-refresh-fail-model" })).j.code).toBe("needs_sign_in");
      expect((await c.post("/api/models/default", { provider: "stub-refresh-fail", modelId: "stub-refresh-fail-model" })).status).toBe(200);
      const refused = await c.post(`/api/sessions/${old}/messages`, { text: "blocked" });
      expect([refused.status, refused.j.code, refused.j.params?.provider]).toEqual([409, "needs_sign_in", "stub-refresh-fail"]);
      expect((await c.get("/api/me")).j.provider.modelState).toBe("needs_sign_in");
      // check route: a sweep with its status
      const chk = await c.post("/api/providers/check", {});
      expect([chk.status, typeof chk.j.sweep.at, chk.j.providers.find((r: any) => r.id === "stub-refresh-fail").needsSignIn]).toEqual([200, "number", true]);
      // logout of a stored sign-in: gone, the send gate now says provider_unconfigured
      const lout = await c.post("/api/providers/stub-refresh-fail/logout", {});
      expect([lout.status, lout.j.ok]).toEqual([200, true]);
      expect(JSON.parse(readFileSync(join(h, "data", "credentials.json"), "utf8"))["stub-refresh-fail"]).toBeUndefined();
      expect((await c.post(`/api/sessions/${old}/messages`, { text: "blocked" })).j.code).toBe("provider_unconfigured");
      expect((await c.post("/api/models/default", { model: null })).j.default).toEqual({ provider: "piayn-stub", modelId: "stub", thinkingLevel: "off" });

      // ---- an api-key sign-in with a typed key: stored, masked, never echoed; a short key warns
      const typed = `typed-key-${crypto.randomUUID().replace(/-/g, "")}`;
      const kf = await runFlow(c, "stub-key", "api_key", (p) => { expect(p.type).toBe("secret"); return typed; });
      expect([kf.snap.state, kf.snap.warnings]).toEqual(["done", undefined]);
      const lo2 = await c.post("/api/providers/stub-key/logout", {});
      expect([lo2.status, lo2.j.warnings]).toEqual([200, ["env_fallback"]]); // the env key is used instead
      // a bad answer: refused, flow still running, then cancelled
      const bad = await c.post("/api/providers/stub-key/login", { type: "api_key" });
      let bs: any = {};
      for (let i = 0; i < 20 && !bs.pending; i++) bs = (await c.get(`/api/providers/login/${bad.j.flowId}?after=0`)).j;
      expect((await c.post(`/api/providers/login/${bad.j.flowId}/answer`, { promptId: bs.pending, value: "" })).j.code).toBe("empty_answer");
      expect((await c.post(`/api/providers/login/${bad.j.flowId}/answer`, { promptId: bs.pending, value: "has space" })).j.code).toBe("bad_answer");
      expect((await c.post(`/api/providers/login/${bad.j.flowId}/answer`, { promptId: "nope", value: "x" })).j.code).toBe("prompt_gone");
      expect((await c.post(`/api/providers/login/${bad.j.flowId}/cancel`, {})).status).toBe(200);

      // ---- leak sweep: responses and the log never hold a key, a token or a typed answer
      await c.get("/api/providers"); await c.get("/api/models"); await c.get("/api/me");
      for (const secret of [STUB_KEY, typed, ...oauthTokens, ...answers]) {
        expect([secret.slice(0, 12), c.bodies.some((b) => b.includes(secret))]).toEqual([secret.slice(0, 12), false]);
        expect([secret.slice(0, 12), s.log().includes(secret)]).toEqual([secret.slice(0, 12), false]);
      }
      expect(s.log()).toContain("login done stub-oauth oauth");
    } finally { await s.stop(); }
  }, 120000);

  test("a run that fails on an expired sign-in marks its provider: event: providers on every stream, /api/me, the gate; logout clears it", async () => {
    const h = join(tmp, "runexp");
    const s = await startServer({ home: h, seedProject: true, env: SERVER_ENV });
    const c = client(s.base);
    const ac = new AbortController();
    const got: { ev: string; data: any }[] = [];
    try {
      // the list's own feed (no session open): every `providers` event
      void (async () => {
        const r = await fetch(`${s.base}/api/sessions/events`, { signal: ac.signal });
        const reader = (r.body as ReadableStream<Uint8Array>).getReader();
        const dec = new TextDecoder();
        let buf = "";
        try {
          for (;;) {
            const { value, done } = await reader.read();
            if (done) return;
            buf += dec.decode(value, { stream: true });
            const parts = buf.split("\n\n");
            buf = parts.pop() ?? "";
            for (const p of parts) { const e = /^event: (\w+)$/m.exec(p)?.[1]; const d = /^data: (.*)$/m.exec(p)?.[1]; if (e === "providers" && d) got.push({ ev: e, data: JSON.parse(d) }); }
          }
        } catch {}
      })();
      // the startup sweep is done before the sign-in exists (else it, not the run, would mark it)
      for (const end = Date.now() + 5000; (await c.get("/api/providers")).j.sweep?.at == null && Date.now() < end; ) await Bun.sleep(20);
      // a stored sign-in whose refresh the provider refuses (expires 0: every request renews it), written by hand
      const creds = join(h, "data", "credentials.json");
      writeFileSync(creds, JSON.stringify({ "stub-refresh-fail": { type: "oauth", access: `acc-${crypto.randomUUID()}`, refresh: `ref-${crypto.randomUUID()}`, expires: 0 } }), { mode: 0o600 });
      const id = (await c.post("/api/sessions", PJ)).j.id;
      // the configured check is cached for a few seconds: until it sees the new sign-in
      let set: any = {};
      for (const end = Date.now() + 10000; ; ) {
        set = await c.post(`/api/sessions/${id}/model`, { provider: "stub-refresh-fail", modelId: "stub-refresh-fail-model" });
        if (set.status === 200 || Date.now() > end) break;
        await Bun.sleep(20);
      }
      expect([set.status, (await c.get("/api/providers")).j.providers.find((r: any) => r.id === "stub-refresh-fail").needsSignIn]).toEqual([200, false]);
      expect((await c.post(`/api/sessions/${id}/messages`, { text: "hello" })).status).toBe(202);
      expect((await waitReply(c, id, "OAuth refresh failed for stub-refresh-fail")).text).toContain("Model error");
      for (const end = Date.now() + 5000; !got.length && Date.now() < end; ) await Bun.sleep(20);
      expect(got.map((g) => g.data)).toEqual([{ provider: { id: "stub-refresh-fail", name: "Stub Refresh Fail" }, needsSignIn: true, count: 1 }]);
      expect((await c.get("/api/me")).j.providers.needsSignIn).toBe(1);
      expect((await c.get(`/api/sessions/${id}/model`)).j.state).toBe("needs_sign_in");
      const refused = await c.post(`/api/sessions/${id}/messages`, { text: "again" });
      expect([refused.status, refused.j.code]).toEqual([409, "needs_sign_in"]);
      expect(s.log()).toContain("provider stub-refresh-fail: sign-in expired (needs sign-in)");
      // logout: the mark goes, with its own event
      expect((await c.post("/api/providers/stub-refresh-fail/logout", {})).status).toBe(200);
      for (const end = Date.now() + 5000; got.length < 2 && Date.now() < end; ) await Bun.sleep(20);
      expect(got[1]?.data).toEqual({ provider: { id: "stub-refresh-fail", name: "Stub Refresh Fail" }, needsSignIn: false, count: 0 });
      expect((await c.get("/api/me")).j.providers.needsSignIn).toBe(0);
      for (const b of [...c.bodies, s.log()]) expect(b).not.toMatch(/acc-[0-9a-f-]{36}|ref-[0-9a-f-]{36}/);
    } finally { ac.abort(); await s.stop(); }
  }, 60000);

  test("--auth token: every new route answers 401 without the token", async () => {
    const h = join(tmp, "tok");
    expect(cli(["token", "--home", h]).code).toBe(0);
    const s = await startServer({ home: h, seedProject: true, env: SERVER_ENV, args: ["--auth", "token"] });
    try {
      const c = client(s.base);
      for (const p of ["/api/providers", "/api/models", `/api/providers/login/${"a".repeat(32)}`, "/api/sessions/1/model"]) expect([p, (await c.get(p)).status]).toEqual([p, 401]);
      for (const p of ["/api/providers/check", "/api/providers/stub-key/login", "/api/providers/stub-key/logout", "/api/models/default", `/api/providers/login/${"a".repeat(32)}/cancel`, "/api/settings/codemode"]) expect([p, (await c.post(p, {})).status]).toEqual([p, 401]);
    } finally { await s.stop(); }
  }, 60000);
});
