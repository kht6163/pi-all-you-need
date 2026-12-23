// Sign-in flows over stub providers (no network; OAuth URLs point at example.invalid). Run: bun test tests/login-flow.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFauxCore, createProvider, InMemoryCredentialStore } from "@earendil-works/pi-ai";
import type { Provider } from "@earendil-works/pi-ai";
import { FileCredentialStore } from "../src/credentials.ts";
import { LoginFlows, type FlowSnapshot } from "../src/login-flow.ts";
import { registerSecret } from "../src/mask.ts";
import { maskingModels, type ModelResult, observingModels } from "../src/models.ts";
import { buildRegistry, ProviderDirectory, renewalFailedFor } from "../src/registry.ts";
import { createStubProviders } from "../src/stub-models.ts";
import { cleanEnv } from "./helpers/env.ts";
import { maskingOn } from "./helpers/masking.ts";

cleanEnv();

const dirs: string[] = [];
const all: LoginFlows[] = [];
afterAll(() => { for (const f of all) f.close(); for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const rnd = (tag: string) => `${tag}-${crypto.randomUUID().replace(/-/g, "")}`;
const fakeCtx = () => ({ env: async () => undefined, fileExists: async () => false });

/** An OAuth provider whose login runs `body` (test-only behaviours). */
function adhoc(id: string, body: (i: any) => Promise<any>): Provider {
  const core = createFauxCore({ provider: id, api: `${id}-api`, models: [{ id: `${id}-model` }] });
  return createProvider({ id, name: id, models: core.models, api: { stream: core.stream, streamSimple: core.streamSimple } as any,
    auth: { oauth: { name: id, login: body, refresh: async (c: any) => c, toAuth: async (c: any) => ({ apiKey: c.access }) } } }) as any;
}

function setup(o: { store?: any; extra?: Provider[]; flowMs?: number; idleMs?: number; keepMs?: number; onSuccess?: any } = {}) {
  const store = o.store ?? new InMemoryCredentialStore();
  const models = buildRegistry({ store, authContext: fakeCtx(), extraProviders: [...createStubProviders(), ...(o.extra ?? [])] });
  const directory = new ProviderDirectory({ models, store });
  const logs: string[] = [];
  const flows = new LoginFlows({ models, directory, log: (...a) => logs.push(a.map(String).join(" ")), getDeviceId: () => "dev-1", flowMs: o.flowMs, idleMs: o.idleMs, keepMs: o.keepMs, onSuccess: o.onSuccess });
  all.push(flows);
  return { store, models, directory, flows, logs };
}
/** Polls until a predicate on the snapshot holds (all events from the start). */
async function until(flows: LoginFlows, id: string, pred: (s: FlowSnapshot) => boolean, ms = 3000): Promise<FlowSnapshot> {
  const end = Date.now() + ms;
  let s = flows.snapshot(id, 0);
  while (!pred(s)) {
    if (Date.now() > end) throw new Error(`timed out; state=${s.state} events=${JSON.stringify(s.events)}`);
    await flows.wait(id, s.seq, 50);
    s = flows.snapshot(id, 0);
  }
  return s;
}
const lastPrompt = (s: FlowSnapshot) => [...s.events].reverse().find((e) => e.kind === "prompt") as any;
const portOf = (s: FlowSnapshot) => Number(/callback port (\d+)/.exec(JSON.stringify(s.events))?.[1]);
async function refused(port: number): Promise<boolean> {
  try {
    const sock = await Bun.connect({ hostname: "127.0.0.1", port, socket: { data() {} } });
    sock.end();
    return false;
  } catch { return true; }
}

describe("LoginFlows", () => {
  test("stub-oauth: select (headless recommended), auth_url with its query intact, manual_code, done, stored", async () => {
    let calls = 0;
    const { flows, store, directory, logs } = setup({ onSuccess: async () => { calls++; return { defaultSet: true }; } });
    const { flowId } = flows.start("stub-oauth", "oauth");
    expect(flowId).toMatch(/^[0-9a-f]{32}$/);
    let s = await until(flows, flowId, (x) => !!x.pending);
    const sel = lastPrompt(s);
    expect(sel).toMatchObject({ kind: "prompt", type: "select", recommended: "headless" });
    expect(sel.options.map((o: any) => o.id)).toEqual(["browser", "headless"]);
    expect(s.pending).toBe(sel.promptId);
    flows.answer(flowId, sel.promptId, "headless");
    s = await until(flows, flowId, (x) => !!x.pending && x.pending !== sel.promptId);
    const url = s.events.find((e: any) => e.type === "auth_url") as any;
    expect(url.url).toMatch(/^https:\/\/example\.invalid\/oauth\/authorize\?client_id=stub&response_type=code&code_challenge=[0-9a-f]{32}&state=[0-9a-f]{32}$/);
    const code = lastPrompt(s);
    expect(code.type).toBe("manual_code");
    flows.answer(flowId, code.promptId, "abc123#state456");
    s = await until(flows, flowId, (x) => x.state !== "running");
    expect(s).toMatchObject({ state: "done", provider: "stub-oauth", type: "oauth", defaultSet: true });
    expect(calls).toBe(1);
    expect((await store.read("stub-oauth"))?.type).toBe("oauth");
    expect((await directory.list()).find((r) => r.id === "stub-oauth")).toMatchObject({ configured: true, source: "stored", sourceLabel: "OAuth" });
    expect(logs).toEqual(["login start stub-oauth oauth", "login done stub-oauth oauth"]);
    // after only the events past `after`
    expect(flows.snapshot(flowId, s.seq).events).toEqual([]);
  });

  test("start: unknown_provider, login_unsupported, then one flow at a time (login_busy)", async () => {
    const { flows } = setup();
    for (const id of ["nope", "radius", "typesafe"]) expect(() => flows.start(id, "oauth")).toThrow(expect.objectContaining({ code: "unknown_provider" }));
    expect(() => flows.start("openai-codex", "api_key")).toThrow(expect.objectContaining({ code: "login_unsupported" }));
    expect(() => flows.start("groq", "oauth")).toThrow(expect.objectContaining({ code: "login_unsupported" }));
    expect(() => flows.start("groq", "password")).toThrow(expect.objectContaining({ code: "login_unsupported" }));
    const { flowId } = flows.start("stub-port", "oauth");
    expect(() => flows.start("stub-oauth", "oauth")).toThrow(expect.objectContaining({ code: "login_busy" }));
    expect(flows.running()).toBe(flowId);
    flows.cancel(flowId);
    await until(flows, flowId, (x) => x.state !== "running");
    expect(() => flows.start("stub-device", "oauth")).not.toThrow();
  });

  test("answer validation: empty_answer, unoffered select id, prompt_gone, flow_gone, secret shape", async () => {
    const { flows } = setup();
    const { flowId } = flows.start("stub-oauth", "oauth");
    const s = await until(flows, flowId, (x) => !!x.pending);
    const p = lastPrompt(s);
    expect(() => flows.answer(flowId, p.promptId, "")).toThrow(expect.objectContaining({ code: "empty_answer" }));
    expect(() => flows.answer(flowId, p.promptId, "other")).toThrow(expect.objectContaining({ code: "bad_answer" }));
    expect(() => flows.answer(flowId, p.promptId, 42)).toThrow(expect.objectContaining({ code: "bad_answer" }));
    expect(() => flows.answer(flowId, "0123456789abcdef", "browser")).toThrow(expect.objectContaining({ code: "prompt_gone" }));
    expect(() => flows.answer("f".repeat(32), p.promptId, "browser")).toThrow(expect.objectContaining({ code: "flow_gone" }));
    expect(() => flows.answer("../etc", p.promptId, "browser")).toThrow(expect.objectContaining({ code: "flow_gone" }));
    flows.answer(flowId, p.promptId, "browser");
    expect(() => flows.answer(flowId, p.promptId, "browser")).toThrow(expect.objectContaining({ code: "prompt_gone" }));
    const s2 = await until(flows, flowId, (x) => !!x.pending && x.pending !== p.promptId);
    const code = lastPrompt(s2);
    expect(() => flows.answer(flowId, code.promptId, "x".repeat(4097))).toThrow(expect.objectContaining({ code: "bad_answer" }));
    expect(() => flows.answer(flowId, code.promptId, "a\u0000b")).toThrow(expect.objectContaining({ code: "bad_answer" }));
    flows.cancel(flowId);
    const done = await until(flows, flowId, (x) => x.state !== "running");
    expect(done.error?.code).toBe("login_cancelled");

    const k = flows.start("stub-key", "api_key");
    const ks = await until(flows, k.flowId, (x) => !!x.pending);
    const kp = lastPrompt(ks);
    expect(kp.type).toBe("secret");
    expect(() => flows.answer(k.flowId, kp.promptId, "")).toThrow(expect.objectContaining({ code: "empty_answer" }));
    expect(() => flows.answer(k.flowId, kp.promptId, "has a space-1234567")).toThrow(expect.objectContaining({ code: "bad_answer" }));
    expect(() => flows.answer(k.flowId, kp.promptId, "x".repeat(8193))).toThrow(expect.objectContaining({ code: "bad_answer" }));
    flows.cancel(k.flowId);
  });

  test("cancel closes the callback port (connect refused)", async () => {
    const { flows, logs } = setup();
    const { flowId } = flows.start("stub-port", "oauth");
    const s = await until(flows, flowId, (x) => /callback port \d+/.test(JSON.stringify(x.events)));
    const port = portOf(s);
    expect(port).toBeGreaterThan(0);
    expect(await refused(port)).toBe(false);
    flows.cancel(flowId);
    const done = await until(flows, flowId, (x) => x.state !== "running");
    expect(done.error).toMatchObject({ code: "login_cancelled" });
    await Bun.sleep(20);
    expect(await refused(port)).toBe(true);
    expect(logs).toEqual(["login start stub-port oauth", "login failed stub-port login_cancelled"]);
  });

  test("a flow nobody polls is cancelled (idle), the whole-flow cap times out, a finished flow is removed after keepMs", async () => {
    const { flows } = setup({ idleMs: 120, keepMs: 500 });
    const { flowId } = flows.start("stub-port", "oauth");
    const port = portOf(await until(flows, flowId, (x) => /callback port/.test(JSON.stringify(x.events))));
    await Bun.sleep(300); // no polls
    const s = flows.snapshot(flowId);
    expect(s.state).toBe("failed");
    expect(s.error?.code).toBe("login_cancelled");
    expect(await refused(port)).toBe(true);
    await Bun.sleep(600);
    expect(() => flows.snapshot(flowId)).toThrow(expect.objectContaining({ code: "flow_gone" }));

    const t = setup({ flowMs: 100 });
    const f2 = t.flows.start("stub-port", "oauth");
    const done = await until(t.flows, f2.flowId, (x) => x.state !== "running");
    expect(done.error?.code).toBe("login_timeout");
  });

  test("the secret answer never appears in events, logs or errors", async () => {
    const { flows, logs } = setup();
    const key = rnd("stub-secret-key");
    const { flowId } = flows.start("stub-key", "api_key");
    const p = lastPrompt(await until(flows, flowId, (x) => !!x.pending));
    flows.answer(flowId, p.promptId, key);
    const s = await until(flows, flowId, (x) => x.state !== "running");
    expect(s.state).toBe("done");
    expect(JSON.stringify(s)).not.toContain(key);
    expect(logs.join("\n")).not.toContain(key);

    // a failing flow after the key was typed (azure: bad resource name)
    const f = flows.start("azure", "api_key");
    const azKey = rnd("azure-secret-key");
    const answers: Record<string, string> = { secret: azKey, select: "resource", text: "Bad_Name" };
    let st = flows.snapshot(f.flowId);
    const answered = new Set<string>();
    while (st.state === "running") {
      st = await flows.wait(f.flowId, st.seq, 100);
      const q = lastPrompt(flows.snapshot(f.flowId));
      if (st.pending && q && !answered.has(q.promptId)) {
        answered.add(q.promptId);
        flows.answer(f.flowId, q.promptId, answers[q.type] ?? "");
        if (q.type === "text") answers.text = ""; // the optional deployment map
      }
      st = flows.snapshot(f.flowId);
    }
    expect(st.error?.code).toBe("bad_field");
    expect(JSON.stringify(flows.snapshot(f.flowId))).not.toContain(azKey);
    expect(logs.join("\n")).not.toContain(azKey);
    expect(logs.at(-1)).toBe("login failed azure bad_field");
  });

  test("a short key finishes with the short_key warning", async () => {
    maskingOn();
    const { flows } = setup();
    const { flowId } = flows.start("stub-key", "api_key");
    flows.answer(flowId, lastPrompt(await until(flows, flowId, (x) => !!x.pending)).promptId, "short-key");
    const s = await until(flows, flowId, (x) => x.state !== "running");
    expect(s).toMatchObject({ state: "done", warnings: ["short_key"] });
  });

  test("stub-device shows the device code; event URLs that hold a known secret or are not https are dropped", async () => {
    maskingOn();
    const secret = rnd("known-secret-value");
    registerSecret(secret, "test");
    const leaky = adhoc("stub-leaky", async (i) => {
      i.notify({ type: "auth_url", url: `https://example.invalid/a?token=${secret}` });
      i.notify({ type: "auth_url", url: "http://evil.example/a" });
      i.notify({ type: "auth_url", url: "javascript:alert(1)" });
      i.notify({ type: "info", message: `note ${secret}`, links: [{ url: "http://127.0.0.1:1455/x", label: "loopback" }] });
      i.notify({ type: "info", message: "bad link", links: [{ url: "ftp://x" }] });
      i.notify({ type: "progress", message: "ok" });
      return { type: "oauth", access: rnd("acc"), refresh: rnd("ref"), expires: Date.now() + 1e6 };
    });
    const { flows, logs } = setup({ extra: [leaky] });
    const d = flows.start("stub-device", "oauth");
    const ds = await until(flows, d.flowId, (x) => x.state !== "running");
    expect(ds.state).toBe("done");
    expect(ds.events).toEqual([{ seq: 1, kind: "event", type: "device_code", userCode: "STUB-0000", verificationUri: "https://example.invalid/device", intervalSeconds: 1, expiresInSeconds: 600 }]);

    const l = flows.start("stub-leaky", "oauth");
    const ls = await until(flows, l.flowId, (x) => x.state !== "running");
    expect(ls.events.map((e: any) => e.type)).toEqual(["info", "progress"]);
    expect(JSON.stringify(ls)).not.toContain(secret);
    expect((ls.events[0] as any).links).toEqual([{ url: "http://127.0.0.1:1455/x", label: "loopback" }]);
    expect(logs.filter((x) => x.startsWith("login bad_event"))).toEqual(["login bad_event stub-leaky auth_url", "login bad_event stub-leaky auth_url", "login bad_event stub-leaky auth_url", "login bad_event stub-leaky info"]);
  });

  test("error codes: oauth_port_in_use, login_failed with masked detail, credentials_corrupt", async () => {
    maskingOn();
    const secret = rnd("detail-secret-0000");
    registerSecret(secret, "test");
    const busy = adhoc("stub-busy", async () => { throw new Error("listen EADDRINUSE: address already in use 127.0.0.1:1455"); });
    const boom = adhoc("stub-boom", async () => { throw new Error(`token exchange failed: ${secret} ${"x".repeat(500)}`); });
    // pi-ai's openai-chatgpt rewrites EADDRINUSE into this text (no code, no cause)
    const busy2 = adhoc("stub-busy2", async () => { throw new Error("Port 1455 is in use, probably by an unfinished login in another pi session or by the Codex CLI. Cancel that login and try again."); });
    const busy3 = adhoc("stub-busy3", async () => { throw new Error("listen failed", { cause: Object.assign(new Error("listen"), { code: "EADDRINUSE" }) }); });
    const { flows } = setup({ extra: [busy, busy2, busy3, boom] });
    for (const id of ["stub-busy", "stub-busy2", "stub-busy3"]) {
      const a = flows.start(id, "oauth");
      expect((await until(flows, a.flowId, (x) => x.state !== "running")).error?.code).toBe("oauth_port_in_use");
    }
    const b = flows.start("stub-boom", "oauth");
    const bs = await until(flows, b.flowId, (x) => x.state !== "running");
    expect(bs.error?.code).toBe("login_failed");
    expect(bs.error!.detail.length).toBeLessThanOrEqual(300);
    expect(bs.error!.detail).not.toContain(secret);

    const dir = mkdtempSync(join(tmpdir(), "piayn-flow-")); dirs.push(dir);
    writeFileSync(join(dir, "credentials.json"), "{broken", { mode: 0o600 });
    const c = setup({ store: new FileCredentialStore(join(dir, "credentials.json")) });
    const f = c.flows.start("stub-device", "oauth");
    const cs = await until(c.flows, f.flowId, (x) => x.state !== "running");
    expect(cs.error?.code).toBe("credentials_corrupt");
  });
});

describe("event text cut", () => {
  test("a known secret crossing the length cut is masked, never shown in part", async () => {
    maskingOn();
    const secret = `Zq9vLmX2pR${rnd("cut")}`;
    registerSecret(secret, "test");
    const lp = adhoc("stub-cut", async (i: any) => {
      i.notify({ type: "progress", message: `${"x".repeat(1990)}${secret}` });
      i.notify({ type: "info", message: `${"y".repeat(1984)}${secret}` });
      throw new Error("done");
    });
    const { flows } = setup({ extra: [lp] });
    const { flowId } = flows.start("stub-cut", "oauth");
    const s = await until(flows, flowId, (x) => x.state !== "running");
    const msgs = s.events.map((e: any) => e.message).filter(Boolean) as string[];
    expect(msgs.length).toBe(2);
    for (const m of msgs) { expect(m.length).toBeLessThanOrEqual(2000); expect(m).not.toContain(secret.slice(0, 6)); }
  });
});

describe("sign-in sweep", () => {
  const expired = (extra: Record<string, unknown> = {}) => async () => ({ type: "oauth" as const, access: rnd("acc"), refresh: rnd("ref"), expires: 0, ...extra });

  test("a refused refresh marks needsSignIn; a network error does not; a later success clears it", async () => {
    const { store, directory, models } = setup();
    await store.modify("stub-refresh-fail", expired());
    const st = await directory.sweep();
    expect(st.running).toBe(false);
    expect(st.at).not.toBeNull();
    expect(directory.needsSignIn("stub-refresh-fail")).toBe(true);
    const rows = await directory.list();
    expect(rows[1]).toMatchObject({ id: "stub-refresh-fail", needsSignIn: true }); // right after CLIProxyAPI
    expect((await directory.availableModels()).find((m) => m.provider === "stub-refresh-fail")?.needsSignIn).toBe(true);

    await store.modify("stub-refresh-fail", expired({ failWith: "network" }));
    await directory.checkOne("stub-refresh-fail");
    expect(directory.needsSignIn("stub-refresh-fail")).toBe(true); // unchanged by a network error
    const fresh = setup();
    await fresh.store.modify("stub-refresh-fail", expired({ failWith: "network" }));
    await fresh.directory.sweep();
    expect(fresh.directory.needsSignIn("stub-refresh-fail")).toBe(false);

    await store.modify("stub-refresh-fail", expired({ failWith: "none" }));
    await directory.checkOne("stub-refresh-fail");
    expect(directory.needsSignIn("stub-refresh-fail")).toBe(false);
    expect(models.getProvider("stub-refresh-fail")).toBeDefined();
  });

  test("the generation counter stops a slow, stale check from overwriting a fresh sign-in", async () => {
    const { store, directory } = setup();
    await store.modify("stub-refresh-fail", expired({ delayMs: 150 }));
    const slow = directory.checkOne("stub-refresh-fail");
    await Bun.sleep(30);
    directory.markSignedIn("stub-refresh-fail"); // a login just succeeded
    await slow;
    expect(directory.needsSignIn("stub-refresh-fail")).toBe(false);
  });

  test("sweep budget returns timedOut while the sweep continues; maybeSweep only when stale", async () => {
    let now = 1_000_000;
    const { store, models } = setup();
    const directory = new ProviderDirectory({ models, store, now: () => now, staleSweepMs: 1000 });
    await store.modify("stub-refresh-fail", expired({ delayMs: 200 }));
    const r = await directory.sweep({ budgetMs: 20 });
    expect(r).toMatchObject({ running: true, timedOut: true });
    await directory.sweep();
    expect(directory.needsSignIn("stub-refresh-fail")).toBe(true);
    expect(directory.sweepStatus()).toEqual({ at: now, running: false });
    directory.maybeSweep();
    expect(directory.sweepStatus().running).toBe(false);
    now += 2000;
    directory.maybeSweep();
    expect(directory.sweepStatus().running).toBe(true);
    await directory.sweep();
  });

  test("a refresh failing on an expired TLS certificate does not mark needsSignIn", async () => {
    const tls = createProvider({ id: "stub-tls", name: "stub-tls", models: createFauxCore({ provider: "stub-tls", api: "stub-tls-api", models: [{ id: "m" }] }).models,
      api: { stream: () => { throw new Error("no"); }, streamSimple: () => { throw new Error("no"); } } as any,
      auth: { oauth: { name: "stub-tls", login: async () => { throw new Error("no"); },
        refresh: async () => { throw Object.assign(new Error("certificate has expired"), { code: "CERT_HAS_EXPIRED" }); },
        toAuth: async (c: any) => ({ apiKey: c.access }) } } }) as any;
    const { store, directory } = setup({ extra: [tls] });
    await store.modify("stub-tls", expired());
    await directory.sweep();
    expect(directory.needsSignIn("stub-tls")).toBe(false);
    await store.modify("stub-refresh-fail", expired());
    await directory.sweep();
    expect(directory.needsSignIn("stub-refresh-fail")).toBe(true);
  });
});

describe("expired sign-in found by a run (Stage 2.5l)", () => {
  const expired = (extra: Record<string, unknown> = {}) => async () => ({ type: "oauth" as const, access: rnd("acc"), refresh: rnd("ref"), expires: 0, ...extra });
  const changes = (d: ProviderDirectory) => { const seen: any[] = []; d.onSignInChange((c) => seen.push(c)); return seen; };

  test("renewalFailedFor: both pi-ai phrasings; other errors name no provider", () => {
    expect(renewalFailedFor("OAuth refresh failed for stub-refresh-fail")).toBe("stub-refresh-fail");
    expect(renewalFailedFor("OAuth auth derivation failed for google-gemini-cli: bad token")).toBe("google-gemini-cli");
    expect(renewalFailedFor("500 Internal Server Error")).toBeUndefined();
    expect(renewalFailedFor("API key auth failed for provider openai")).toBeUndefined();
    expect(renewalFailedFor(undefined)).toBeUndefined();
  });

  test("runFailed asks the provider: a refusal marks it once (one change), repeats and unknown ids change nothing", async () => {
    const { store, directory } = setup();
    const seen = changes(directory);
    await store.modify("stub-refresh-fail", expired());
    expect(directory.runFailed("500 Internal Server Error")).toBeUndefined();
    expect(directory.runFailed("OAuth refresh failed for no-such-provider")).toBeUndefined();
    // two runs failing at once: one check
    const a = directory.runFailed("OAuth refresh failed for stub-refresh-fail"), b = directory.runFailed("OAuth refresh failed for stub-refresh-fail");
    expect(a).toBe(b!);
    await a;
    expect(directory.needsSignIn("stub-refresh-fail")).toBe(true);
    await directory.runFailed("OAuth refresh failed for stub-refresh-fail");
    expect(seen).toEqual([{ providerId: "stub-refresh-fail", name: "Stub Refresh Fail", needsSignIn: true, count: 1 }]);
  });

  test("a network failure on the check marks nothing; runAnswered asks only a marked provider and clears a stale mark", async () => {
    const { store, directory } = setup();
    const seen = changes(directory);
    await store.modify("stub-refresh-fail", expired({ failWith: "network" }));
    await directory.runFailed("OAuth refresh failed for stub-refresh-fail");
    expect([directory.needsSignIn("stub-refresh-fail"), seen.length]).toEqual([false, 0]);
    expect(directory.runAnswered("stub-refresh-fail")).toBeUndefined(); // not marked: no check
    await store.modify("stub-refresh-fail", expired());
    await directory.runFailed("OAuth refresh failed for stub-refresh-fail");
    expect(directory.needsSignIn("stub-refresh-fail")).toBe(true);
    await store.modify("stub-refresh-fail", expired({ failWith: "none" })); // signed in again elsewhere
    await directory.runAnswered("stub-refresh-fail");
    expect(directory.needsSignIn("stub-refresh-fail")).toBe(false);
    // a sign-in clears a mark with a change too
    await store.modify("stub-refresh-fail", expired());
    await directory.runFailed("OAuth refresh failed for stub-refresh-fail");
    directory.markSignedIn("stub-refresh-fail");
    directory.markSignedIn("stub-refresh-fail"); // nothing left to clear: no change
    expect(seen.map((c) => [c.needsSignIn, c.count])).toEqual([[true, 1], [false, 0], [true, 1], [false, 0]]);
  });

  test("observingModels reports a request's end: an expired sign-in's error names the provider, the stream is untouched", async () => {
    const { store, models, directory } = setup();
    await store.modify("stub-refresh-fail", expired());
    const results: ModelResult[] = [];
    const watched = observingModels(maskingModels(models), (r) => { results.push(r); if (r.stopReason === "error") void directory.runFailed(r.errorMessage); });
    const model = models.getModel("stub-refresh-fail", "stub-refresh-fail-model")!;
    const msg = await watched.streamSimple(model, { messages: [{ role: "user", content: "hi", timestamp: 1 }] } as any).result();
    expect(msg.stopReason).toBe("error");
    for (let i = 0; i < 50 && !directory.needsSignIn("stub-refresh-fail"); i++) await Bun.sleep(10);
    expect(results[0]).toMatchObject({ provider: "stub-refresh-fail", stopReason: "error" });
    expect(results[0]!.errorMessage).toStartWith("OAuth refresh failed for stub-refresh-fail");
    expect(directory.needsSignIn("stub-refresh-fail")).toBe(true);
    // an answered request: its provider and stopReason
    await store.modify("stub-oauth", async () => ({ type: "oauth" as const, access: rnd("acc"), refresh: rnd("ref"), expires: Date.now() + 3600_000 }));
    const ok = await watched.streamSimple(models.getModel("stub-oauth", "stub-oauth-model")!, { messages: [{ role: "user", content: "hi", timestamp: 1 }] } as any).result();
    expect(ok.stopReason).toBe("stop");
    await Bun.sleep(10);
    expect(results[1]).toEqual({ provider: "stub-oauth", stopReason: "stop" });
  });
});
