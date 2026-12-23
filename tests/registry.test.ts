// Built-in provider registry, masking choke points, credential validation, provider directory. No network: every
// registry gets a fake auth context (no process.env, no files) and no OAuth credential of a real provider is stored.
// Run: bun test tests/registry.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFauxCore, createProvider, envApiKeyAuth, InMemoryCredentialStore } from "@earendil-works/pi-ai";
import type { AuthInteraction, AuthPrompt } from "@earendil-works/pi-ai";
import { FileCredentialStore } from "../src/credentials.ts";
import { containsKnownSecret } from "../src/mask.ts";
import { ModelsError } from "@earendil-works/pi-ai/models";
import { buildRegistry, DIRECTORY_CACHE_MS, directoryCacheMs, isSignInRefusal, maskingAuthContext, preferredDefault, ProviderDirectory, registerRequestSecrets, resolveThinking, validateCredential, wrapProvider } from "../src/registry.ts";
import { createStubProviders } from "../src/stub-models.ts";
import { registerCredentialSecrets } from "../src/credentials.ts";
import { cleanEnv } from "./helpers/env.ts";
import { maskingOn } from "./helpers/masking.ts";

cleanEnv();

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
function tmp() { const d = mkdtempSync(join(tmpdir(), "piayn-reg-")); dirs.push(d); return d; }
const rnd = (tag: string) => `${tag}-${crypto.randomUUID().replace(/-/g, "")}`;
const fakeCtx = (env: Record<string, string> = {}, files: string[] = []) => ({
  env: async (n: string) => env[n],
  fileExists: async (p: string) => files.includes(p),
});
/** An interaction that answers prompts from a script (by prompt type), recording what it was asked. */
function scripted(answers: string[]) {
  const asked: AuthPrompt[] = [];
  const it: AuthInteraction = {
    prompt: async (p) => { asked.push(p); if (!answers.length) throw new Error("no scripted answer"); return answers.shift()!; },
    notify: () => {},
  };
  return { it, asked };
}

describe("buildRegistry", () => {
  test("built-ins minus typesafe and radius, every provider wrapped", () => {
    const m = buildRegistry({ store: new InMemoryCredentialStore(), authContext: fakeCtx() });
    const ids = m.getProviders().map((p) => p.id);
    expect(ids).not.toContain("typesafe");
    expect(ids).not.toContain("radius");
    expect(ids).toContain("anthropic");
    expect(ids).toContain("azure");
    // not an exact count: each Pi release may add built-in providers (1.5.1: qwen-token-plan-individual-cn)
    expect(ids.length).toBeGreaterThanOrEqual(40);
    expect(new Set(ids).size).toBe(ids.length);
    expect(m.getModels().length).toBeGreaterThan(1000);
  });

  test("an env key from the auth context shows as source env and is registered for masking", async () => {
    maskingOn();
    const key = rnd("gsk_env"), project = rnd("my-gcp-project-config");
    const m = buildRegistry({ store: new InMemoryCredentialStore(), authContext: fakeCtx({ GROQ_API_KEY: key, GOOGLE_CLOUD_PROJECT: project }) });
    expect(containsKnownSecret(key)).toBe(false);
    const d = new ProviderDirectory({ models: m, store: new InMemoryCredentialStore() });
    const row = (await d.list()).find((r) => r.id === "groq")!;
    expect(row).toMatchObject({ configured: true, source: "env", sourceLabel: "GROQ_API_KEY", authType: "api_key", kind: "builtin" });
    expect(containsKnownSecret(`x${key}x`)).toBe(true);
    expect(JSON.stringify(await d.list())).not.toContain(key);
    expect(containsKnownSecret(project)).toBe(false); // config read by checkAuth, not a secret
  });

  test("api-key login goes through the file store, validated; a key with whitespace is refused (bad_answer)", async () => {
    maskingOn();
    const store = new FileCredentialStore(join(tmp(), "credentials.json"));
    const m = buildRegistry({ store, authContext: fakeCtx() });
    const key = rnd("gsk_login");
    await m.login("groq", "api_key", scripted([key]).it);
    expect(await store.read("groq")).toEqual({ type: "api_key", key });
    expect(containsKnownSecret(key)).toBe(true);
    await expect(m.login("mistral", "api_key", scripted(["has space inside the key"]).it)).rejects.toMatchObject({ code: "bad_answer" });
    expect(await store.read("mistral")).toBeUndefined();
  });
});

describe("stream hook (choke point 3)", () => {
  function recorder() {
    const seen: any[] = [];
    const core = createFauxCore({ provider: "rec", api: "rec-api", models: [{ id: "rec-model" }] });
    const p = createProvider({
      id: "rec", name: "Recorder", auth: { apiKey: envApiKeyAuth("Recorder key", ["REC_KEY"]) }, models: core.models,
      api: {
        stream: (mo: any, c: any, o: any) => { seen.push(o); core.appendResponses([{ ...({} as any) }]); return core.stream(mo, c, o); },
        streamSimple: (mo: any, c: any, o: any) => { seen.push(o); return core.streamSimple(mo, c, o); },
      } as any,
    });
    return { p, seen, core };
  }

  test("registers the request apiKey, secret-looking header values (with and without scheme) and secret-named env values", async () => {
    maskingOn();
    const { p, seen } = recorder();
    const w = wrapProvider(p as any);
    const apiKey = rnd("reqkey"), hdr = rnd("hdrtok"), envSecret = rnd("envtok"), plain = rnd("acct");
    w.streamSimple(p.getModels()[0]!, { messages: [] } as any, { apiKey, headers: { "cf-aig-authorization": `Bearer ${hdr}`, "X-Title": "piayn", Authorization: null as any }, env: { SOME_TOKEN: envSecret, CLOUDFLARE_ACCOUNT_ID: plain } } as any);
    expect(seen.length).toBe(1);
    for (const v of [apiKey, hdr, `Bearer ${hdr}`, envSecret]) expect(containsKnownSecret(v)).toBe(true);
    expect(containsKnownSecret(plain)).toBe(false);
  });

  test("through the registry: an explicit request apiKey reaches the hook (never the store) and is registered", async () => {
    maskingOn();
    const { p, seen } = recorder();
    const m = buildRegistry({ store: new InMemoryCredentialStore(), authContext: fakeCtx(), extraProviders: [p as any] });
    const apiKey = rnd("override");
    expect(containsKnownSecret(apiKey)).toBe(false);
    const s = m.streamSimple(m.getModel("rec", "rec-model")!, { messages: [{ role: "user", content: "hi", timestamp: 1 }] } as any, { apiKey });
    await s.result();
    expect(seen[0]?.apiKey).toBe(apiKey);
    expect(containsKnownSecret(apiKey)).toBe(true);
  });
});

describe("validateCredential and extra fields", () => {
  test("azure login asks for the endpoint and an optional deployment map, then validates them", async () => {
    const store = new InMemoryCredentialStore();
    const m = buildRegistry({ store, authContext: fakeCtx() });
    const key = rnd("azkey");
    const ok = scripted([key, "resource", "my-res", "gpt-4o=prod-4o,gpt-5=g5"]);
    await m.login("azure", "api_key", ok.it);
    expect(ok.asked.map((p) => p.type)).toEqual(["secret", "select", "text", "text"]);
    expect(await store.read("azure")).toEqual({ type: "api_key", key, env: { AZURE_OPENAI_RESOURCE_NAME: "my-res", AZURE_OPENAI_DEPLOYMENT_NAME_MAP: "gpt-4o=prod-4o,gpt-5=g5" } });
    const auth = await m.getAuth("azure");
    expect(auth?.env).toEqual({ AZURE_OPENAI_RESOURCE_NAME: "my-res", AZURE_OPENAI_DEPLOYMENT_NAME_MAP: "gpt-4o=prod-4o,gpt-5=g5" });

    const url = scripted([rnd("azkey2"), "base-url", "https://x.openai.azure.com/openai/v1", ""]);
    await m.login("azure", "api_key", url.it);
    expect((await store.read("azure") as any).env).toEqual({ AZURE_OPENAI_BASE_URL: "https://x.openai.azure.com/openai/v1" });

    for (const [how, value, map] of [
      ["resource", "Bad_Name", ""], ["base-url", "http://x.example.com", ""], ["base-url", "https://x.example.com/?api-key=1", ""],
      ["base-url", "https://user:pw@x.example.com", ""], ["base-url", "https://x.example.com/#f", ""], ["resource", "my-res", "not a map"],
    ]) {
      await expect(m.login("azure", "api_key", scripted([rnd("azbad"), how!, value!, map!]).it)).rejects.toMatchObject({ code: "bad_field" });
    }
    expect((await store.read("azure") as any).env).toEqual({ AZURE_OPENAI_BASE_URL: "https://x.openai.azure.com/openai/v1" }); // unchanged
  });

  test("cloudflare ids, bedrock profile, text control characters", () => {
    const k = rnd("cf");
    expect(() => validateCredential("cloudflare-workers-ai", { type: "api_key", key: k, env: { CLOUDFLARE_ACCOUNT_ID: "abc123" } })).not.toThrow();
    expect(() => validateCredential("cloudflare-workers-ai", { type: "api_key", key: k, env: { CLOUDFLARE_ACCOUNT_ID: "a/b" } })).toThrow(expect.objectContaining({ code: "bad_field" }));
    expect(() => validateCredential("cloudflare-ai-gateway", { type: "api_key", key: k, env: { CLOUDFLARE_ACCOUNT_ID: "abc", CLOUDFLARE_GATEWAY_ID: "x".repeat(65) } })).toThrow(expect.objectContaining({ code: "bad_field" }));
    expect(() => validateCredential("amazon-bedrock", { type: "api_key", env: { AWS_PROFILE: "dev.profile_1" } })).not.toThrow();
    expect(() => validateCredential("amazon-bedrock", { type: "api_key", env: { AWS_PROFILE: "bad profile" } })).toThrow(expect.objectContaining({ code: "bad_field" }));
    expect(() => validateCredential("amazon-bedrock", { type: "api_key" })).not.toThrow(); // credential chain
    expect(() => validateCredential("amazon-bedrock", { type: "api_key", env: { AWS_REGION: "us\x07east" } })).toThrow(expect.objectContaining({ code: "bad_answer" }));
    expect(() => validateCredential("groq", { type: "api_key", key: "" })).toThrow(expect.objectContaining({ code: "bad_answer" }));
    expect(() => validateCredential("groq", { type: "api_key", key: "x".repeat(8193) })).toThrow(expect.objectContaining({ code: "bad_answer" }));
    expect(() => validateCredential("groq", { type: "api_key", key: "héllo-key-value-123" })).toThrow(expect.objectContaining({ code: "bad_answer" }));
  });

  test("a Vertex service-account file may be anywhere (no path rules: inside a project or piayn's data too); relative, missing and directory paths are refused", async () => {
    const root = tmp();
    const ws = join(root, "workspace"), data = join(root, "data"), outside = join(root, "keys");
    for (const d of [ws, data, outside]) mkdirSync(d);
    for (const f of [join(ws, "sa.json"), join(data, "sa.json"), join(outside, "sa.json")]) writeFileSync(f, "{}");
    const cred = (path: string) => ({ type: "api_key" as const, env: { GOOGLE_CLOUD_PROJECT: "my-project", GOOGLE_CLOUD_LOCATION: "us-central1", GOOGLE_APPLICATION_CREDENTIALS: path } });
    expect(() => validateCredential("google-vertex", cred(join(outside, "sa.json")))).not.toThrow();
    expect(() => validateCredential("google-vertex", cred(join(ws, "sa.json")))).not.toThrow(); // (was path_in_workspace)
    expect(() => validateCredential("google-vertex", cred(join(data, "sa.json")))).not.toThrow(); // (was refused by the masks)
    expect(() => validateCredential("google-vertex", cred("sa.json"))).toThrow(expect.objectContaining({ code: "bad_field" }));
    expect(() => validateCredential("google-vertex", cred(join(outside, "missing.json")))).toThrow(expect.objectContaining({ code: "bad_field" }));
    expect(() => validateCredential("google-vertex", cred(outside))).toThrow(expect.objectContaining({ code: "bad_field" })); // a directory
    expect(() => validateCredential("google-vertex", { type: "api_key", env: { GOOGLE_CLOUD_PROJECT: "X", GOOGLE_CLOUD_LOCATION: "us-central1" } })).toThrow(expect.objectContaining({ code: "bad_field" }));

    // through the real Vertex login (select -> project -> location -> path)
    const store = new InMemoryCredentialStore();
    const m = buildRegistry({ store, authContext: fakeCtx() });
    await m.login("google-vertex", "api_key", scripted(["service-account", "my-project", "us-central1", join(ws, "sa.json")]).it);
    expect((await store.read("google-vertex") as any).env.GOOGLE_APPLICATION_CREDENTIALS).toBe(join(ws, "sa.json"));
  });
});

describe("thinking levels and default preference", () => {
  test("resolveThinking clamps with clampThinkingLevel (default and per-session models use it)", () => {
    const m = buildRegistry({ store: new InMemoryCredentialStore(), authContext: fakeCtx() });
    const ref = { provider: "anthropic", modelId: "claude-haiku-4-5" }; // (Stage 9.6b: pi-ai 1.8.0 lists no Sonnet 4.5; Haiku 4.5 has the same levels)
    expect(resolveThinking(m, ref, "medium")).toBe("medium");
    expect(resolveThinking(m, ref, "max")).toBe("high");
    expect(resolveThinking(m, ref, "bogus")).toBe("off");
    const plain = m.getModels("openai").find((x) => !x.reasoning)!;
    expect(resolveThinking(m, { provider: "openai", modelId: plain.id }, "high")).toBe("off");
    expect(resolveThinking(m, { provider: "anthropic", modelId: "nope" }, "high")).toBeUndefined();
  });

  test("resolveThinking (Stage 3.6j): \"off\" on a model without it runs at its defaultThinking; else clamped as before", () => {
    const base = { reasoning: true, thinkingLevelMap: { off: null, minimal: null, xhigh: "xhigh" } };
    const models = { getModel: (_p: string, id: string) => (id === "d" ? { ...base, defaultThinking: "medium" } : id === "n" ? { ...base } : id === "bad" ? { ...base, defaultThinking: "minimal" } : id === "on" ? { reasoning: true, defaultThinking: "high" } : undefined) };
    const at = (id: string, level: string) => resolveThinking(models, { provider: "cliproxyapi", modelId: id }, level);
    expect([at("d", "off"), at("d", "bogus"), at("d", "high"), at("d", "minimal")]).toEqual(["medium", "medium", "high", "low"]);
    expect(at("n", "off")).toBe("low"); // (no default: clamped up from off)
    expect(at("bad", "off")).toBe("low"); // (a default the model does not take: clamped)
    expect(at("on", "off")).toBe("off"); // (a model with "off": off)
  });

  test("preferredDefault: newest Sonnet for anthropic, newest plain GPT for openai, else the first available", async () => {
    const store = new InMemoryCredentialStore();
    const m = buildRegistry({ store, authContext: fakeCtx() });
    expect(await preferredDefault(m, "anthropic")).toBeUndefined(); // not configured
    for (const id of ["anthropic", "openai", "groq"]) await store.modify(id, async () => ({ type: "api_key", key: rnd(id) }));
    const a = await preferredDefault(m, "anthropic");
    expect(a?.modelId).toMatch(/^claude-sonnet-\d+(-\d{1,2})?$/);
    const sonnets = m.getModels("anthropic").map((x) => x.id).filter((x) => /^claude-sonnet-\d+(-\d{1,2})?$/.test(x));
    const ver = (id: string) => id.replace("claude-sonnet-", "").split("-").map(Number);
    for (const s of sonnets) { const [x, y] = ver(s), [p, q] = ver(a!.modelId); expect(x! * 100 + (y ?? 0)).toBeLessThanOrEqual(p! * 100 + (q ?? 0)); }
    expect((await preferredDefault(m, "openai"))?.modelId).toMatch(/^gpt-\d+(\.\d+)?$/);
    expect((await preferredDefault(m, "groq"))?.modelId).toBe((await m.getAvailable("groq"))[0]!.id);
  });
});

describe("ProviderDirectory", () => {
  test("rows: CLIProxyAPI first, needs-sign-in, configured, then by name; stored/env/ambient sources; no values", async () => {
    const store = new InMemoryCredentialStore();
    const m = buildRegistry({ store, authContext: fakeCtx({ XAI_API_KEY: rnd("xai"), AWS_ACCESS_KEY_ID: rnd("AKIA"), AWS_SECRET_ACCESS_KEY: rnd("awssec") }), extraProviders: createStubProviders() });
    const groqKey = rnd("gsk");
    await store.modify("groq", async () => ({ type: "api_key", key: groqKey }));
    const d = new ProviderDirectory({ models: m, store });
    const rows = await d.list();
    expect(rows[0]).toMatchObject({ id: "cliproxyapi", kind: "custom", configured: false });
    const by = Object.fromEntries(rows.map((r) => [r.id, r]));
    expect(by.groq).toMatchObject({ configured: true, source: "stored", sourceLabel: "stored credential", authType: "api_key", apiKeyLogin: true });
    expect(by.xai).toMatchObject({ configured: true, source: "env", sourceLabel: "XAI_API_KEY" });
    expect(by["amazon-bedrock"]).toMatchObject({ configured: true, source: "ambient", sourceLabel: "AWS access keys", extra: "bedrock" });
    expect(by.anthropic).toMatchObject({ configured: false, source: null, oauth: { label: "Anthropic (Claude Pro/Max)", subscription: true } });
    expect(by.openai.oauth).toEqual({ label: "Sign in with ChatGPT", subscription: true });
    expect(by["openai-codex"]).toMatchObject({ legacy: true, apiKeyLogin: false });
    expect(by.azure.extra).toBe("azure");
    expect(by["cloudflare-ai-gateway"].extra).toBe("cloudflare");
    expect(by["google-vertex"].extra).toBe("vertex");
    expect(by.anthropic.modelCount).toBeGreaterThan(5);
    const configured = rows.slice(1).filter((r) => r.configured).map((r) => r.id);
    expect(rows.slice(1, 1 + configured.length).every((r) => r.configured)).toBe(true);
    const names = rows.slice(1 + configured.length).map((r) => r.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
    expect(JSON.stringify(rows)).not.toContain(groqKey);
    const sum = await d.summary();
    expect(sum.configured).toBe(3);
    expect(sum.names.sort()).toEqual(["amazon-bedrock", "groq", "xai"]);
  });

  test("the custom CLIProxyAPI row reflects the registry; checkAuth is cached until invalidate()", async () => {
    const store = new InMemoryCredentialStore();
    const m = buildRegistry({ store, authContext: fakeCtx(), extraProviders: createStubProviders() });
    const custom = createProvider({ id: "cliproxyapi", name: "CLIProxyAPI", auth: { apiKey: { name: "x", resolve: async () => ({ auth: { apiKey: rnd("cp") } }) } }, models: [], api: { stream: () => null as any, streamSimple: () => null as any } });
    m.setProvider(custom as any);
    const d = new ProviderDirectory({ models: m, store });
    expect((await d.list())[0]).toMatchObject({ id: "cliproxyapi", configured: true, kind: "custom" });
    expect((await d.list()).find((r) => r.id === "stub-key")!.configured).toBe(false);
    await store.modify("stub-key", async () => ({ type: "api_key", key: rnd("stubk") }));
    expect((await d.list()).find((r) => r.id === "stub-key")!.configured).toBe(false); // cached
    d.invalidate("stub-key");
    expect((await d.list()).find((r) => r.id === "stub-key")!).toMatchObject({ configured: true, source: "stored" });
  });

  test("(10.6ay) the cache time: DIRECTORY_CACHE_MS, PIAYN_DIRECTORY_CACHE_MS only under PIAYN_STUB=1 (a whole number of ms)", async () => {
    expect(DIRECTORY_CACHE_MS).toBe(5000);
    expect([directoryCacheMs({}), directoryCacheMs({ PIAYN_DIRECTORY_CACHE_MS: "50" }), directoryCacheMs({ PIAYN_DIRECTORY_CACHE_MS: "50", PIAYN_STUB: "true" })]).toEqual([5000, 5000, 5000]); // a real server never reads it
    expect(["50", "0", "-1", "2.5", "x", ""].map((v) => directoryCacheMs({ PIAYN_DIRECTORY_CACHE_MS: v, PIAYN_STUB: "1" }))).toEqual([50, 5000, 5000, 5000, 5000, 5000]);
    // a directory made under the variable caches that long (the server's makes no cacheMs of its own)
    const [stub, ms] = [process.env.PIAYN_STUB, process.env.PIAYN_DIRECTORY_CACHE_MS];
    let t = 0;
    try {
      Object.assign(process.env, { PIAYN_STUB: "1", PIAYN_DIRECTORY_CACHE_MS: "50" });
      const store = new InMemoryCredentialStore();
      const d = new ProviderDirectory({ models: buildRegistry({ store, authContext: fakeCtx(), extraProviders: createStubProviders() }), store, now: () => t });
      expect((await d.list()).find((r) => r.id === "stub-key")!.configured).toBe(false);
      await store.modify("stub-key", async () => ({ type: "api_key", key: rnd("stubk") }));
      t = 49;
      expect((await d.list()).find((r) => r.id === "stub-key")!.configured).toBe(false); // cached
      t = 50;
      expect((await d.list()).find((r) => r.id === "stub-key")!.configured).toBe(true);
    } finally {
      if (stub === undefined) delete process.env.PIAYN_STUB; else process.env.PIAYN_STUB = stub;
      if (ms === undefined) delete process.env.PIAYN_DIRECTORY_CACHE_MS; else process.env.PIAYN_DIRECTORY_CACHE_MS = ms;
    }
  });

  test("availableModels: only configured providers, with thinking levels and vision", async () => {
    const store = new InMemoryCredentialStore();
    const m = buildRegistry({ store, authContext: fakeCtx() });
    await store.modify("anthropic", async () => ({ type: "api_key", key: rnd("ant") }));
    const d = new ProviderDirectory({ models: m, store });
    const rows = await d.availableModels();
    expect(new Set(rows.map((r) => r.provider))).toEqual(new Set(["anthropic"]));
    const s = rows.find((r) => r.id === "claude-haiku-4-5")!;
    expect(s).toMatchObject({ providerName: "Anthropic", reasoning: true, vision: true, needsSignIn: false });
    expect(s.thinkingLevels).toEqual(["off", "minimal", "low", "medium", "high"]);
  });
});

describe("secret-named config values and refusal classification", () => {
  test("*_TOKEN_FILE / *_KEY_PATH values are paths, never registered; real token values still are", async () => {
    maskingOn();
    const webId = `/var/run/secrets/${rnd("eks")}/token`, fed = `/etc/${rnd("fed")}/identity token`, keyPath = `/opt/${rnd("kp")}/key.pem`;
    const tok = rnd("sesstok"), reqTok = rnd("reqtok"), credTok = rnd("credtok");
    const ctx = maskingAuthContext(fakeCtx({ AWS_WEB_IDENTITY_TOKEN_FILE: webId, AWS_SESSION_TOKEN: tok, SOME_KEY_PATH: keyPath }));
    for (const n of ["AWS_WEB_IDENTITY_TOKEN_FILE", "AWS_SESSION_TOKEN", "SOME_KEY_PATH"]) await ctx.env(n);
    registerRequestSecrets({ env: { ANTHROPIC_IDENTITY_TOKEN_FILE: fed, ANTHROPIC_IDENTITY_TOKEN: reqTok } });
    registerCredentialSecrets("amazon-bedrock", { type: "api_key", env: { AWS_WEB_IDENTITY_TOKEN_FILE: webId, AWS_SECRET_ACCESS_KEY: credTok } });
    for (const v of [webId, fed, keyPath]) expect(containsKnownSecret(`cat ${v}`)).toBe(false);
    for (const v of [tok, reqTok, credTok]) expect(containsKnownSecret(v)).toBe(true);
    // a stored path with a space is a text value, not a malformed secret
    expect(() => validateCredential("amazon-bedrock", { type: "api_key", env: { AWS_WEB_IDENTITY_TOKEN_FILE: fed } })).not.toThrow();
    expect(() => validateCredential("amazon-bedrock", { type: "api_key", env: { AWS_SESSION_TOKEN: "has a space" } })).toThrow(expect.objectContaining({ code: "bad_answer" }));
  });

  test("isSignInRefusal: refusals yes; TLS, network and timeout errors never (also when embedded in a message)", () => {
    const oauth = (cause: unknown) => new ModelsError("oauth", "OAuth refresh failed for p", { cause });
    const err = (m: string, extra: Record<string, unknown> = {}) => Object.assign(new Error(m), extra);
    expect(isSignInRefusal(oauth(err('token endpoint 400: {"error":"invalid_grant"}')))).toBe(true);
    expect(isSignInRefusal(oauth(err("refresh token has expired")))).toBe(true);
    expect(isSignInRefusal(oauth(err("Unauthorized")))).toBe(true);
    expect(isSignInRefusal(oauth(err("Bad Request", { status: 400 })))).toBe(true);
    expect(isSignInRefusal(oauth(err("certificate has expired", { code: "CERT_HAS_EXPIRED" })))).toBe(false);
    expect(isSignInRefusal(oauth(err("certificate has expired")))).toBe(false);
    expect(isSignInRefusal(oauth(err("Anthropic token refresh request failed. url=https://x/token; details=TypeError: fetch failed; cause=Error: certificate has expired; code=CERT_HAS_EXPIRED")))).toBe(false);
    expect(isSignInRefusal(oauth(err("fetch failed", { cause: err("self signed certificate in certificate chain", { code: "SELF_SIGNED_CERT_IN_CHAIN" }) })))).toBe(false);
    expect(isSignInRefusal(oauth(err("The operation timed out.", { name: "TimeoutError" })))).toBe(false);
    expect(isSignInRefusal(oauth(err("connect ECONNREFUSED 127.0.0.1:443")))).toBe(false);
    expect(isSignInRefusal(oauth(err("boom; stack=Error: boom\n    at refresh (/x/oauth.js:400:12)\n    at run (/x/a.js:401:3)")))).toBe(false);
    expect(isSignInRefusal(new ModelsError("auth", "x", { cause: err("invalid_grant") }))).toBe(false);
  });
});

