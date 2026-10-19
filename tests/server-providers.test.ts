// Built-in providers wired into the server (no network): /api/providers*, sign-in flows over HTTP, /api/models*,
// per-session models, the send gate, provider.json migration, --model / --thinking parsing, import-pi-auth.
// Servers run with PIAYN_STUB=1 PIAYN_STUB_PROVIDERS=1 (stub model + stub-key / stub-oauth / ...). Run:
//   bun test tests/server-providers.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createModels } from "@earendil-works/pi-ai/models";
import { MAX_FAVORITES, parseModelPin, ProviderStore, readFavorites } from "../src/provider.ts";
import { createStubProviders } from "../src/registry.ts";

// Environment independence (as tests/unit.test.ts): piayn settings exported in the caller's shell never leak in.
for (const k of Object.keys(process.env)) if (k.startsWith("PIAYN_") && k !== "PIAYN_TEST_NET" && k !== "PIAYN_TEST_PORT" && k !== "PIAYN_BWRAP") delete process.env[k];
// Provider credentials in the caller's environment (pi-ai's env-api-keys names, AWS/Google/Azure ambient auth) would mark
// built-in providers configured in every spawned server and CLI; CLIProxyAPI's own variables are managed by the tests.
const AMBIENT_CREDENTIAL = /(_API_KEY|_TOKEN|_TOKEN_FILE|_SECRET|_SECRET_ACCESS_KEY|_KEY_ID)$|^(AWS|AZURE|GOOGLE|GCLOUD|CLOUDFLARE|OPENAI|ANTHROPIC|GEMINI|XAI|GROQ|MISTRAL|OPENROUTER|COPILOT|VERTEX|BEDROCK)_/;
for (const k of Object.keys(process.env)) if (AMBIENT_CREDENTIAL.test(k) && !/^(PIAYN|CLIPROXYAPI)_/.test(k)) delete process.env[k];

const ROOT = join(import.meta.dir, "..");
const BUN = process.execPath;
const tmp = realpathSync(mkdtempSync(join(tmpdir(), "piayn-prov-")));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const mode = (p: string) => (statSync(p).mode & 0o777).toString(8);
const freePort = () => { const l = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } }); const p = l.port; l.stop(true); return p; };
// HOME is a fresh directory (no ~/.aws, gcloud ADC or ~/.pi of the developer); a test may still pass its own HOME.
const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });
const baseEnv = (env: Record<string, string | undefined>) => {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...process.env, HOME: testHome, ...env })) if (v !== undefined) e[k] = v;
  return e;
};
const cli = (args: string[], env: Record<string, string | undefined> = {}) => {
  const r = Bun.spawnSync([BUN, join(ROOT, "bin/piayn.ts"), ...args], { env: baseEnv(env), cwd: tmp });
  return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() };
};
type Srv = { base: string; stop: () => Promise<void>; log: () => string };
// There is no default project: each server home gets one project (TEST_PROJECT = <home>/workspace, seeded in
// data/projects.json unless the test wrote its own) and sessions are created in it (PJ).
const TEST_PROJECT = "ptestproj01";
const PJ = { projectId: TEST_PROJECT };
function seedTestProject(home: string) {
  const file = join(home, "data", "projects.json");
  if (existsSync(file)) return;
  mkdirSync(join(home, "data"), { recursive: true, mode: 0o700 });
  mkdirSync(join(home, "workspace"), { recursive: true });
  writeFileSync(file, JSON.stringify({ v: 1, projects: [{ id: TEST_PROJECT, path: realpathSync(join(home, "workspace")), name: "", color: null, createdAt: 1, lastUsed: 1 }] }), { mode: 0o600 });
}
async function startServer(home: string, args: string[] = [], env: Record<string, string | undefined> = {}): Promise<Srv> {
  seedTestProject(home);
  const port = freePort();
  const p = Bun.spawn([BUN, join(ROOT, "bin/piayn.ts"), "serve", "--home", home, "--host", "127.0.0.1", "--port", String(port), ...args],
    { env: baseEnv({ PIAYN_STUB: "1", PIAYN_STUB_PROVIDERS: "1", ...env }), stdout: "pipe", stderr: "pipe" });
  let out = "";
  const dec = new TextDecoder();
  const reader = (p.stdout as ReadableStream<Uint8Array>).getReader();
  const until = Date.now() + 30000;
  // one read at a time: a read left pending when the timer wins gets the next chunk, so it is awaited again,
  // never replaced (a new read() would drop that chunk: the "listening" line lost, the server alive but unseen)
  let pending: Promise<any> | undefined;
  while (!out.includes("piayn listening") && Date.now() < until) {
    const got = await Promise.race([(pending ??= reader.read()), Bun.sleep(500).then(() => null)]) as any;
    if (got === null) continue;
    pending = undefined;
    const { value, done } = got;
    if (done) break;
    if (value) out += dec.decode(value);
  }
  (async () => { try { for (;;) { const { value, done } = await (pending ?? reader.read()); pending = undefined; if (done) break; out += dec.decode(value); } } catch {} })();
  if (!out.includes("piayn listening")) { p.kill("SIGKILL"); await p.exited; throw new Error(`server did not start: ${out.slice(-400)} ${(await new Response(p.stderr as any).text()).slice(0, 400)}`); }
  return { base: `http://127.0.0.1:${port}`, log: () => out, stop: async () => { p.kill("SIGTERM"); await p.exited; } };
}
const J = { "content-type": "application/json" };

/** A JSON client that keeps every response body (for the leak sweep). */
function client(base: string, extra: Record<string, string> = {}) {
  const bodies: string[] = [];
  const call = async (path: string, init: RequestInit = {}) => {
    const r = await fetch(`${base}${path}`, init);
    const t = await r.text();
    bodies.push(t);
    let j: any = {};
    try { j = JSON.parse(t); } catch {}
    return { status: r.status, j };
  };
  const get = (path: string) => call(path, { headers: extra });
  const post = (path: string, body: unknown, headers: Record<string, string> = { origin: base, ...J, ...extra }) =>
    call(path, { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) });
  return { bodies, call, get, post };
}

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

async function waitReply(c: ReturnType<typeof client>, id: string, want: string) {
  let st: any = {};
  for (let i = 0; i < 100; i++) {
    st = (await c.get(`/api/sessions/${id}/state`)).j;
    const last = [...(st.items ?? [])].reverse().find((x: any) => x.type === "assistant" || x.type === "note");
    if (!st.busy && last && String(last.text ?? JSON.stringify(last)).includes(want)) return { text: String(last.text), state: st };
    await Bun.sleep(100);
  }
  throw new Error(`no reply containing ${want}: ${JSON.stringify(st).slice(-500)}`);
}

describe("provider.json default model and --model parsing", () => {
  test("legacy model string reads as cliproxyapi/<id>; a CLIProxyAPI default keeps writing it, another provider's writes null", async () => {
    const dir = join(tmp, "legacy");
    mkdirSync(join(dir, "data"), { recursive: true, mode: 0o700 });
    const ENV = "PIAYN_PROV_TEST_KEY";
    process.env[ENV] = "dummy-cliproxy-key-0123456789";
    try {
      writeFileSync(join(dir, "models.json"), JSON.stringify({ providers: { cliproxyapi: { baseUrl: "http://127.0.0.1:9/v1", api: "openai-completions", apiKey: `$${ENV}`, models: [{ id: "x" }, { id: "y" }] } } }), { mode: 0o600 });
      writeFileSync(join(dir, "data", "provider.json"), JSON.stringify({ v: 1, model: "x" }), { mode: 0o600 });
      const st = new ProviderStore({ dataDir: join(dir, "data"), modelsJson: join(dir, "models.json"), log: () => {}, managedExternally: false });
      expect(st.load().fatal).toBeUndefined();
      const reg = createModels();
      const [stubKey] = createStubProviders();
      reg.setProvider(stubKey as any);
      st.attach(reg as any);
      expect([st.modelRef(), st.modelSource(), st.settings.defaultModel]).toEqual([{ provider: "cliproxyapi", modelId: "x" }, "saved", { provider: "cliproxyapi", modelId: "x" }]);
      await st.setModel("y");
      const f1 = JSON.parse(readFileSync(join(dir, "data", "provider.json"), "utf8"));
      expect([f1.model, f1.defaultModel]).toEqual(["y", { provider: "cliproxyapi", modelId: "y" }]);
      const r = await st.setDefault({ provider: "stub-key", modelId: "stub-key-model", thinkingLevel: "xhigh" }, async () => true);
      // stub-key-model reasons without xhigh: clamped to high
      expect(r.default).toEqual({ provider: "stub-key", modelId: "stub-key-model", thinkingLevel: "high" });
      const f2 = JSON.parse(readFileSync(join(dir, "data", "provider.json"), "utf8"));
      expect([f2.model, f2.defaultModel]).toEqual([null, { provider: "stub-key", modelId: "stub-key-model", thinkingLevel: "high" }]);
      expect(mode(join(dir, "data", "provider.json"))).toBe("600");
      // refusals
      const code = async (p: Promise<unknown>) => { try { await p; return "ok"; } catch (e: any) { return `${e.code}/${e.status}`; } };
      expect(await code(st.setDefault({ provider: "stub-key", modelId: "nope" }, async () => true))).toBe("unknown_model/400");
      expect(await code(st.setDefault({ provider: "stub-key", modelId: "stub-key-model", thinkingLevel: "huge" }, async () => true))).toBe("bad_thinking/400");
      expect(await code(st.setDefault({ provider: "stub-key", modelId: "stub-key-model" }, async () => false))).toBe("provider_unconfigured/409");
      // the saved default disappears from the registry: back to the automatic CLIProxyAPI choice, the record stays
      reg.deleteProvider("stub-key");
      expect([st.modelRef(), st.modelSource()]).toEqual([{ provider: "cliproxyapi", modelId: "x" }, "default"]);
      expect(st.hasSavedDefault()).toBe(true);
      // pinned: every change refused
      const pinned = new ProviderStore({ dataDir: join(dir, "data"), modelsJson: join(dir, "models.json"), log: () => {}, managedExternally: false, pinned: "x" });
      expect(await code(pinned.setDefault(null, async () => true))).toBe("model_pinned/409");
    } finally { delete process.env[ENV]; }
  });

  test("parseModelPin: provider/model splits only on a registry provider; anything else is a CLIProxyAPI id", () => {
    const isProvider = (id: string) => ["anthropic", "openai"].includes(id);
    expect(parseModelPin("anthropic/claude-x", isProvider)).toEqual({ provider: "anthropic", modelId: "claude-x" });
    expect(parseModelPin("foo/bar", isProvider)).toEqual({ provider: "cliproxyapi", modelId: "foo/bar" });
    expect(parseModelPin("gpt-5", isProvider)).toEqual({ provider: "cliproxyapi", modelId: "gpt-5" });
    expect(parseModelPin("openai/gpt-5/x", isProvider)).toEqual({ provider: "openai", modelId: "gpt-5/x" });
    expect(parseModelPin("cliproxyapi/a/b", isProvider)).toEqual({ provider: "cliproxyapi", modelId: "a/b" });
    expect(parseModelPin("/lead", isProvider)).toEqual({ provider: "cliproxyapi", modelId: "/lead" });
  });
});

describe("code mode setting (provider.json codeMode, tool_mode, /api/settings/codemode)", () => {
  test("mapCatalog keeps tool_mode code_mode / code_mode_only only; codeMode survives a model refresh; toolMode reaches the registry", async () => {
    const { mapCatalog } = await import("../src/provider.ts");
    const plain = { data: [{ id: "a", owned_by: "openai" }, { id: "b", owned_by: "openai" }, { id: "c", owned_by: "openai" }] };
    const rich = { models: [{ slug: "a", tool_mode: "code_mode_only" }, { slug: "b", tool_mode: "code_mode" }, { slug: "c", tool_mode: "freeform" }] };
    const m = mapCatalog(plain, rich, "http://h:1", "@piayn/stored-key").json.providers.cliproxyapi.models;
    expect(m.map((x: any) => [x.id, x.toolMode])).toEqual([["a", "code_mode_only"], ["b", "code_mode"], ["c", undefined]]);
    // a fake CLIProxyAPI: save, set the code mode, refresh (rewrites provider.json through readSettings)
    const srv = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(req) {
      const u = new URL(req.url);
      if (u.pathname !== "/v1/models") return new Response("nope", { status: 404 });
      return u.searchParams.get("client_version") === "pi" ? Response.json(rich) : Response.json({ object: "list", data: plain.data });
    } });
    const dir = join(tmp, "cm-refresh");
    mkdirSync(join(dir, "data"), { recursive: true, mode: 0o700 });
    try {
      const st = new ProviderStore({ dataDir: join(dir, "data"), modelsJson: join(dir, "models.json"), log: () => {}, managedExternally: false });
      st.load();
      const reg = createModels();
      st.attach(reg as any);
      await st.save({ baseUrl: `http://127.0.0.1:${srv.port}`, apiKey: "dummy-cliproxy-key-codemode-0123456789" });
      expect(st.codeMode()).toBe("off");
      const code = (f: () => unknown) => { try { f(); return "ok"; } catch (e: any) { return `${e.code}/${e.status}`; } };
      expect(code(() => st.setCodeMode("sometimes"))).toBe("bad_code_mode/400");
      expect(st.setCodeMode("only")).toBe("only");
      await st.refresh();
      const file = JSON.parse(readFileSync(join(dir, "data", "provider.json"), "utf8"));
      expect([file.codeMode, file.v, mode(join(dir, "data", "provider.json"))]).toEqual(["only", 1, "600"]);
      expect((reg as any).getModel("cliproxyapi", "a")?.toolMode).toBe("code_mode_only");
      expect(st.publicStatus().models.map((x: any) => x.toolMode)).toEqual(["code_mode_only", "code_mode", undefined]);
      // off is stored as absent; a junk value reads as off
      st.setCodeMode("off");
      expect("codeMode" in JSON.parse(readFileSync(join(dir, "data", "provider.json"), "utf8"))).toBe(false);
      writeFileSync(join(dir, "data", "provider.json"), JSON.stringify({ ...file, codeMode: "always" }));
      st.load();
      expect(st.codeMode()).toBe("off");
      // a --code-mode pin wins and refuses changes
      const pinned = new ProviderStore({ dataDir: join(dir, "data"), modelsJson: join(dir, "models.json"), log: () => {}, managedExternally: false, codeModePinned: "on" });
      pinned.load();
      expect([pinned.codeMode(), pinned.codeModePinned, code(() => pinned.setCodeMode("off"))]).toEqual(["on", true, "code_mode_pinned/409"]);
    } finally { srv.stop(true); }
  });

  test("HTTP: GET /api/models carries codeMode; POST persists across a restart; 400 / 413 / 415 / 405; --code-mode pins (409)", async () => {
    const h = join(tmp, "cm-http");
    let s = await startServer(h);
    try {
      let c = client(s.base);
      expect((await c.get("/api/models")).j).toMatchObject({ codeMode: "off", codeModePinned: false });
      expect(await c.post("/api/settings/codemode", { mode: "on" })).toEqual({ status: 200, j: { ok: true, codeMode: "on" } });
      expect((await c.post("/api/settings/codemode", { mode: "always" })).j).toMatchObject({ code: "bad_code_mode" });
      expect((await c.post("/api/settings/codemode", {})).status).toBe(400);
      expect((await c.post("/api/settings/codemode", { mode: "on", pad: "x".repeat(300) })).status).toBe(413);
      expect((await c.post("/api/settings/codemode", JSON.stringify({ mode: "on" }), { origin: s.base, "content-type": "text/plain" })).status).toBe(415);
      expect((await c.post("/api/settings/codemode", { mode: "on" }, { ...J })).status).toBe(403); // no Origin
      expect((await c.get("/api/settings/codemode")).status).toBe(405);
      await s.stop();
      expect(JSON.parse(readFileSync(join(h, "data", "provider.json"), "utf8")).codeMode).toBe("on");
      s = await startServer(h);
      c = client(s.base);
      expect((await c.get("/api/models")).j.codeMode).toBe("on");
      // a session's next message runs with it (GET /api/sessions/:id/model)
      const id = (await c.post("/api/sessions", PJ)).j.id;
      expect((await c.get(`/api/sessions/${id}/model`)).j.codeMode).toBe("on");
      await s.stop();
      s = await startServer(h, ["--code-mode", "only"]);
      c = client(s.base);
      expect((await c.get("/api/models")).j).toMatchObject({ codeMode: "only", codeModePinned: true });
      expect((await c.post("/api/settings/codemode", { mode: "off" })).j).toMatchObject({ code: "code_mode_pinned" });
      expect((await c.post("/api/settings/codemode", { mode: "off" })).status).toBe(409);
    } finally { await s.stop(); }
    expect(cli(["serve", "--home", h, "--code-mode", "sometimes"]).code).toBe(2);
  }, 90000);
});

describe("server: providers, sign-in, models, per-session models", () => {
  const STUB_KEY = `stub-env-key-${crypto.randomUUID().replace(/-/g, "")}`;

  test("routes, flows, defaults, per-session models, send gate, no secret in any response or log", async () => {
    const h = join(tmp, "srv");
    const s = await startServer(h, [], { PIAYN_STUB_KEY: STUB_KEY });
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
      for (let i = 0; i < 30 && pc.state !== "failed"; i++) { pc = (await c.get(`/api/providers/login/${port.j.flowId}?after=0`)).j; if (pc.state !== "failed") await Bun.sleep(50); }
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
      for (let i = 0; i < 50 && !marked; i++) {
        marked = (await c.get("/api/providers")).j.providers.some((r: any) => r.id === "stub-refresh-fail" && r.needsSignIn);
        if (!marked) await Bun.sleep(100);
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

  test("--model pins (provider split), --thinking xhigh is accepted and clamped, the pin refuses model changes", async () => {
    const h = join(tmp, "pin");
    const s = await startServer(h, ["--model", "stub-key/stub-key-model", "--thinking", "xhigh"], { PIAYN_STUB_KEY: STUB_KEY });
    const c = client(s.base);
    try {
      const me = (await c.get("/api/me")).j;
      expect([me.model, me.thinking, me.provider.pinned, me.provider.modelSource, me.provider.modelAvailable]).toEqual(["stub-key/stub-key-model", "xhigh", true, "flag", true]);
      const id = (await c.post("/api/sessions", PJ)).j.id;
      const sm = (await c.get(`/api/sessions/${id}/model`)).j;
      expect([sm.model, sm.thinkingLevel, sm.pinned]).toEqual([{ provider: "stub-key", modelId: "stub-key-model" }, "high", true]);
      expect((await c.post(`/api/sessions/${id}/model`, { provider: "piayn-stub", modelId: "stub" })).j.code).toBe("model_pinned");
      expect((await c.post("/api/models/default", { provider: "piayn-stub", modelId: "stub" })).j.code).toBe("model_pinned");
      expect((await c.post(`/api/sessions/${id}/messages`, { text: "pinned" })).status).toBe(202);
      expect((await waitReply(c, id, "stub-key reply")).text).toBe("stub-key reply: pinned");
    } finally { await s.stop(); }
    // not a provider id: the whole string is a CLIProxyAPI model id (not configured here -> the send gate says so)
    const s2 = await startServer(join(tmp, "pin2"), ["--model", "foo/bar"]);
    const c2 = client(s2.base);
    try {
      const me = (await c2.get("/api/me")).j;
      expect([me.model, me.provider.modelAvailable, me.provider.modelState]).toEqual(["cliproxyapi/foo/bar", false, "model_unavailable"]);
      const id = (await c2.post("/api/sessions", PJ)).j.id;
      const r = await c2.post(`/api/sessions/${id}/messages`, { text: "x" });
      expect([r.status, r.j.code, r.j.params?.model]).toEqual([409, "model_unavailable", "foo/bar"]);
    } finally { await s2.stop(); }
  }, 90000);

  test("a pin never replaces a session's own model: after the pin is removed the session has its model and level back", async () => {
    const h = join(tmp, "pin-own");
    const env = { PIAYN_STUB_KEY: STUB_KEY };
    let id = "";
    const s1 = await startServer(h, [], env);
    try {
      const c = client(s1.base);
      id = (await c.post("/api/sessions", PJ)).j.id;
      const set = await c.post(`/api/sessions/${id}/model`, { provider: "stub-key", modelId: "stub-key-model", thinkingLevel: "high" });
      expect([set.status, set.j.model, set.j.thinkingLevel, set.j.modelSet]).toEqual([200, { provider: "stub-key", modelId: "stub-key-model" }, "high", true]);
      expect(set.j.vision).toBe(true); // stub-key-model takes images
      const plain = await c.post("/api/sessions", PJ);
      const ps = await c.post(`/api/sessions/${plain.j.id}/model`, { provider: "stub-key", modelId: "stub-key-text" });
      expect([ps.status, ps.j.vision]).toEqual([200, false]); // a text-only model
    } finally { await s1.stop(); }
    const s2 = await startServer(h, ["--model", "piayn-stub/stub"], env);
    try {
      const c = client(s2.base);
      const sm = (await c.get(`/api/sessions/${id}/model`)).j;
      expect([sm.model, sm.thinkingLevel, sm.modelSet, sm.pinned]).toEqual([{ provider: "piayn-stub", modelId: "stub" }, "high", true, true]);
      expect((await c.post(`/api/sessions/${id}/messages`, { text: "under the pin" })).status).toBe(202);
      expect((await waitReply(c, id, "under the pin")).text).toContain("under the pin");
      // follow under a pin is refused like any other change (it would drop the session's own pick)
      const fol = await c.post(`/api/sessions/${id}/model`, { follow: true });
      expect([fol.status, fol.j.code]).toEqual([409, "model_pinned"]);
    } finally { await s2.stop(); }
    const s3 = await startServer(h, [], env);
    try {
      const c = client(s3.base);
      const sm = (await c.get(`/api/sessions/${id}/model`)).j;
      expect([sm.model, sm.thinkingLevel, sm.modelSet, sm.pinned]).toEqual([{ provider: "stub-key", modelId: "stub-key-model" }, "high", true, false]);
      expect((await c.post(`/api/sessions/${id}/messages`, { text: "after" })).status).toBe(202);
      expect((await waitReply(c, id, "stub-key reply: after")).text).toBe("stub-key reply: after");
      const st = (await c.get(`/api/sessions/${id}/state`)).j;
      expect([st.model, st.thinking]).toEqual(["stub-key/stub-key-model", "high"]);
    } finally { await s3.stop(); }
  }, 120000);

  test("a run that fails on an expired sign-in marks its provider: event: providers on every stream, /api/me, the gate; logout clears it", async () => {
    const h = join(tmp, "runexp");
    const s = await startServer(h);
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
      for (let i = 0; i < 100 && (await c.get("/api/providers")).j.sweep?.at == null; i++) await Bun.sleep(50);
      // a stored sign-in whose refresh the provider refuses (expires 0: every request renews it), written by hand
      const creds = join(h, "data", "credentials.json");
      writeFileSync(creds, JSON.stringify({ "stub-refresh-fail": { type: "oauth", access: `acc-${crypto.randomUUID()}`, refresh: `ref-${crypto.randomUUID()}`, expires: 0 } }), { mode: 0o600 });
      const id = (await c.post("/api/sessions", PJ)).j.id;
      // the configured check is cached for a few seconds: until it sees the new sign-in
      let set: any = {};
      for (let i = 0; i < 100; i++) {
        set = await c.post(`/api/sessions/${id}/model`, { provider: "stub-refresh-fail", modelId: "stub-refresh-fail-model" });
        if (set.status === 200) break;
        await Bun.sleep(100);
      }
      expect([set.status, (await c.get("/api/providers")).j.providers.find((r: any) => r.id === "stub-refresh-fail").needsSignIn]).toEqual([200, false]);
      expect((await c.post(`/api/sessions/${id}/messages`, { text: "hello" })).status).toBe(202);
      expect((await waitReply(c, id, "OAuth refresh failed for stub-refresh-fail")).text).toContain("Model error");
      for (let i = 0; i < 100 && !got.length; i++) await Bun.sleep(50);
      expect(got.map((g) => g.data)).toEqual([{ provider: { id: "stub-refresh-fail", name: "Stub Refresh Fail" }, needsSignIn: true, count: 1 }]);
      expect((await c.get("/api/me")).j.providers.needsSignIn).toBe(1);
      expect((await c.get(`/api/sessions/${id}/model`)).j.state).toBe("needs_sign_in");
      const refused = await c.post(`/api/sessions/${id}/messages`, { text: "again" });
      expect([refused.status, refused.j.code]).toEqual([409, "needs_sign_in"]);
      expect(s.log()).toContain("provider stub-refresh-fail: sign-in expired (needs sign-in)");
      // logout: the mark goes, with its own event
      expect((await c.post("/api/providers/stub-refresh-fail/logout", {})).status).toBe(200);
      for (let i = 0; i < 100 && got.length < 2; i++) await Bun.sleep(50);
      expect(got[1]?.data).toEqual({ provider: { id: "stub-refresh-fail", name: "Stub Refresh Fail" }, needsSignIn: false, count: 0 });
      expect((await c.get("/api/me")).j.providers.needsSignIn).toBe(0);
      for (const b of [...c.bodies, s.log()]) expect(b).not.toMatch(/acc-[0-9a-f-]{36}|ref-[0-9a-f-]{36}/);
    } finally { ac.abort(); await s.stop(); }
  }, 60000);

  test("--auth token: every new route answers 401 without the token", async () => {
    const h = join(tmp, "tok");
    expect(cli(["token", "--home", h]).code).toBe(0);
    const s = await startServer(h, ["--auth", "token"]);
    try {
      const c = client(s.base);
      for (const p of ["/api/providers", "/api/models", `/api/providers/login/${"a".repeat(32)}`, "/api/sessions/1/model"]) expect([p, (await c.get(p)).status]).toEqual([p, 401]);
      for (const p of ["/api/providers/check", "/api/providers/stub-key/login", "/api/providers/stub-key/logout", "/api/models/default", `/api/providers/login/${"a".repeat(32)}/cancel`, "/api/settings/codemode"]) expect([p, (await c.post(p, {})).status]).toEqual([p, 401]);
    } finally { await s.stop(); }
  }, 60000);
});

describe("piayn import-pi-auth", () => {
  test("copies built-in entries only (no values printed), OAuth only with --include-oauth, keeps existing unless --force, refuses while the server runs", async () => {
    const fakeHome = join(tmp, "fake-user");
    mkdirSync(join(fakeHome, ".pi", "agent"), { recursive: true });
    const k1 = `sk-test-${crypto.randomUUID().replace(/-/g, "")}`, k2 = `gsk-test-${crypto.randomUUID().replace(/-/g, "")}`;
    const access = `acc-${crypto.randomUUID()}`, refresh = `ref-${crypto.randomUUID()}`;
    writeFileSync(join(fakeHome, ".pi", "agent", "auth.json"), JSON.stringify({
      anthropic: { type: "api_key", key: k1 },
      groq: { type: "api_key", key: k2 },
      openai: { type: "oauth", access, refresh, expires: Date.now() + 3600_000 },
      cliproxyapi: { type: "api_key", key: "zzz-not-copied-0123456789" },
      "made-up": { type: "api_key", key: "zzz-not-copied-0123456789" },
      mistral: { type: "weird" },
    }));
    const h = join(tmp, "imp");
    const env = { HOME: fakeHome };
    const r1 = cli(["import-pi-auth", "--home", h], env);
    expect(r1.code).toBe(0);
    expect(r1.out).toContain("imported: anthropic (api_key), groq (api_key)");
    expect(r1.out).toContain("openai (oauth: needs --include-oauth)");
    expect(r1.out).toContain("cliproxyapi (not a built-in provider)");
    expect(r1.out).toContain("made-up (not a built-in provider)");
    expect(r1.out).toContain("mistral (unknown type)");
    const file = join(h, "data", "credentials.json");
    expect(mode(file)).toBe("600");
    expect(Object.keys(JSON.parse(readFileSync(file, "utf8"))).sort()).toEqual(["anthropic", "groq"]);
    const r2 = cli(["import-pi-auth", "--home", h, "--include-oauth", "--providers", "openai,anthropic"], env);
    expect(r2.code).toBe(0);
    expect(r2.out).toContain("imported: openai (oauth)");
    expect(r2.out).toContain("anthropic (already stored; --force replaces it)");
    expect(r2.out).toContain("share their refresh token with Pi");
    const r3 = cli(["import-pi-auth", "--home", h, "--force", "--providers", "anthropic"], env);
    expect(r3.out).toContain("imported: anthropic (api_key)");
    for (const out of [r1.out, r2.out, r3.out]) for (const v of [k1, k2, access, refresh]) expect(out.includes(v)).toBe(false);
    const saved = JSON.parse(readFileSync(file, "utf8"));
    expect([saved.anthropic.key, saved.openai.refresh]).toEqual([k1, refresh]);
    // the server holds the lock: exit 3, nothing written
    const s = await startServer(h, []);
    try {
      const before = readFileSync(file, "utf8");
      const r4 = cli(["import-pi-auth", "--home", h, "--force"], env);
      expect(r4.code).toBe(3);
      expect(readFileSync(file, "utf8")).toBe(before);
      // the imported providers show as stored sign-ins; nothing secret in the rows
      const rows = await (await fetch(`${s.base}/api/providers`)).text();
      const j = JSON.parse(rows);
      expect(j.providers.find((r: any) => r.id === "anthropic")).toMatchObject({ configured: true, source: "stored", authType: "api_key" });
      for (const v of [k1, k2, access, refresh]) expect(rows.includes(v)).toBe(false);
    } finally { await s.stop(); }
    expect(existsSync(join(fakeHome, ".pi", "agent", "auth.json"))).toBe(true); // never touched
  }, 90000);
  test("Pi key references ($VAR, ${VAR}, $$ escapes, !command) are skipped with the reason, never stored, run or expanded", () => {
    const fakeHome = join(tmp, "fake-user-refs");
    mkdirSync(join(fakeHome, ".pi", "agent"), { recursive: true });
    const marker = join(tmp, "cmd-ran");
    writeFileSync(join(fakeHome, ".pi", "agent", "auth.json"), JSON.stringify({
      anthropic: { type: "api_key", key: "$ANTHROPIC_API_KEY" },
      openai: { type: "api_key", key: "${OPENAI_API_KEY}" },
      groq: { type: "api_key", key: `!touch-${marker}` },
      mistral: { type: "api_key", key: "!op read op://vault/mistral" },
      xai: { type: "api_key", key: "abc$$def0123456789" },
    }));
    const h = join(tmp, "imp-refs");
    const r = cli(["import-pi-auth", "--home", h], { HOME: fakeHome, ANTHROPIC_API_KEY: "real-env-value-0123456789", OPENAI_API_KEY: "real-env-value-9876543210" });
    expect(r.code).toBe(0);
    expect(r.out).toContain("imported: (none)");
    for (const x of ["anthropic (env_reference)", "openai (env_reference)", "groq (command_reference)", "mistral (command_reference)", "xai (env_reference)"]) expect(r.out).toContain(x);
    expect(r.out).toContain("Pi resolves those keys from a command or an environment variable");
    expect(r.out.includes("real-env-value")).toBe(false);
    expect(existsSync(marker)).toBe(false);
    const file = join(h, "data", "credentials.json");
    expect(existsSync(file) ? Object.keys(JSON.parse(readFileSync(file, "utf8") || "{}")) : []).toEqual([]);
  });
});

describe("model favorites (Stage 2.5s: provider.json favorites, /api/settings/favorites)", () => {
  test("readFavorites: shape only, deduplicated, capped; the store keeps favorites across other settings writes and a refresh", async () => {
    expect(readFavorites(["openai/gpt-5", "openai/gpt-5", "cliproxyapi/vendor/m:free", "Bad/x", "nope", "/x", "openai/", "openai/a b", 3, null])).toEqual(["openai/gpt-5", "cliproxyapi/vendor/m:free"]);
    for (const v of [undefined, null, "openai/gpt-5", {}, 1]) expect(readFavorites(v)).toEqual([]);
    expect(readFavorites(Array.from({ length: MAX_FAVORITES + 5 }, (_, i) => `p/m${i}`)).length).toBe(MAX_FAVORITES);
    // a fake CLIProxyAPI: a refresh rewrites provider.json through readSettings (the field must survive it)
    const srv = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(req) {
      const u = new URL(req.url);
      return u.pathname === "/v1/models" ? Response.json({ object: "list", data: [{ id: "a", owned_by: "openai" }] }) : new Response("nope", { status: 404 });
    } });
    const dir = join(tmp, "fav-store");
    mkdirSync(join(dir, "data"), { recursive: true, mode: 0o700 });
    const file = () => JSON.parse(readFileSync(join(dir, "data", "provider.json"), "utf8"));
    try {
      const st = new ProviderStore({ dataDir: join(dir, "data"), modelsJson: join(dir, "models.json"), log: () => {}, managedExternally: false });
      st.load();
      st.attach(createModels() as any);
      await st.save({ baseUrl: `http://127.0.0.1:${srv.port}`, apiKey: "dummy-cliproxy-key-favorites-0123456789" });
      expect(st.favorites()).toEqual([]);
      const code = (f: () => unknown) => { try { f(); return "ok"; } catch (e: any) { return `${e.code}/${e.status}`; } };
      for (const bad of [undefined, null, {}, { favorites: "openai/gpt-5" }, { favorites: ["openai/gpt-5", 1] }, { favorites: ["nope"] }, { model: "openai/gpt-5" }, { model: "x", on: true }, { model: "openai/gpt-5", on: "yes" },
        { favorites: Array.from({ length: MAX_FAVORITES + 1 }, (_, i) => `p/m${i}`) }]) expect(code(() => st.setFavorites(bad))).toBe("bad_favorites/400");
      // stars: a model need not be in the registry; on appends, off removes, on again moves it last
      expect(st.setFavorites({ model: "cliproxyapi/a", on: true })).toEqual(["cliproxyapi/a"]);
      expect(st.setFavorites({ model: "openai/gpt-5", on: true })).toEqual(["cliproxyapi/a", "openai/gpt-5"]);
      expect(st.setFavorites({ model: "cliproxyapi/a", on: true })).toEqual(["openai/gpt-5", "cliproxyapi/a"]);
      expect(st.setFavorites({ model: "nobody/x", on: false })).toEqual(["openai/gpt-5", "cliproxyapi/a"]);
      expect([file().favorites, mode(join(dir, "data", "provider.json"))]).toEqual([["openai/gpt-5", "cliproxyapi/a"], "600"]);
      // other settings writes and a model refresh keep the list (every write spreads readSettings)
      st.setCodeMode("on");
      st.setAutoTitles(true);
      await st.refresh();
      expect(file().favorites).toEqual(["openai/gpt-5", "cliproxyapi/a"]);
      st.load();
      expect(st.favorites()).toEqual(["openai/gpt-5", "cliproxyapi/a"]);
      // the whole list at once (deduplicated); empty is stored as absent; junk in the file reads as none
      expect(st.setFavorites({ favorites: ["x/1", "x/1", "y/2"] })).toEqual(["x/1", "y/2"]);
      expect(st.setFavorites({ favorites: [] })).toEqual([]);
      expect("favorites" in file()).toBe(false);
      writeFileSync(join(dir, "data", "provider.json"), JSON.stringify({ ...file(), favorites: "x/1" }));
      st.load();
      expect(st.favorites()).toEqual([]);
    } finally { srv.stop(true); }
  });

  test("HTTP: GET /api/models carries favorites; POST toggles / replaces, persists across a restart; 400 / 413 / 415 / 405 / 403", async () => {
    const h = join(tmp, "fav-http");
    let s = await startServer(h);
    try {
      let c = client(s.base);
      expect((await c.get("/api/models")).j.favorites).toEqual([]);
      expect(await c.post("/api/settings/favorites", { model: "piayn-stub/stub-model", on: true })).toEqual({ status: 200, j: { ok: true, favorites: ["piayn-stub/stub-model"] } });
      expect(await c.post("/api/settings/favorites", { model: "openai/gpt-5", on: true })).toEqual({ status: 200, j: { ok: true, favorites: ["piayn-stub/stub-model", "openai/gpt-5"] } });
      expect((await c.post("/api/settings/favorites", { model: "openai/gpt-5", on: false })).j.favorites).toEqual(["piayn-stub/stub-model"]);
      expect((await c.post("/api/settings/favorites", { favorites: ["bad"] })).j).toMatchObject({ code: "bad_favorites" });
      expect((await c.post("/api/settings/favorites", {})).status).toBe(400);
      expect((await c.post("/api/settings/favorites", { favorites: [], pad: "x".repeat(70 * 1024) })).status).toBe(413);
      expect((await c.post("/api/settings/favorites", JSON.stringify({ favorites: [] }), { origin: s.base, "content-type": "text/plain" })).status).toBe(415);
      expect((await c.post("/api/settings/favorites", { favorites: [] }, { ...J })).status).toBe(403); // no Origin
      expect((await c.get("/api/settings/favorites")).status).toBe(405);
      expect((await c.get("/api/models")).j.favorites).toEqual(["piayn-stub/stub-model"]);
      await s.stop();
      expect(JSON.parse(readFileSync(join(h, "data", "provider.json"), "utf8")).favorites).toEqual(["piayn-stub/stub-model"]);
      s = await startServer(h);
      c = client(s.base);
      expect((await c.get("/api/models")).j.favorites).toEqual(["piayn-stub/stub-model"]);
    } finally { await s.stop(); }
  }, 90000);
});
