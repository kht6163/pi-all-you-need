// Stage 2.2: the provider page (src/provider.ts) against a local fake CLIProxyAPI; the key is a dummy.
// Run: bun test tests/unit-provider.test.ts (split out of unit.test.ts in Stage 3.0b; every unit-*.test.ts file
// builds its own temp root, ports and project runner).
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { maskAll } from "../src/mask.ts";
import { I18N_LOCALES } from "../src/static.ts";
import { cleanEnv, ROOT, tmpHome } from "./helpers/env.ts";
import { sseEvents } from "./helpers/http.ts";
import { maskingOn } from "./helpers/masking.ts";
import { piaynCli, startServer, TEST_PROJECT, waitLog } from "./helpers/server.ts";
import { poll } from "./helpers/poll.ts";
import { loadLib } from "./helpers/source.ts";

// Environment independence (tests/helpers/env.ts cleanEnv): only PIAYN_TEST_PORT is taken from the caller; ambient provider credentials are removed.
cleanEnv();

// Port for the `cli(["serve", ...])` checks that are refused before they serve: PIAYN_TEST_PORT if set, else 0, which
// probes no port (a picked one could be taken by a parallel test worker, and the refusal would turn into exit 4).
const TEST_PORT = Number(process.env.PIAYN_TEST_PORT) || 0;
// Port for startServer: PIAYN_TEST_PORT pins it (scripts/qa.sh); otherwise none, so startServer picks a free port and
// picks again when another process takes it first (exit 4). A running server's port is s.port.
const SRV_PORT = process.env.PIAYN_TEST_PORT ? TEST_PORT : undefined;
const tmp = tmpHome("piayn-qa-");
const mode = (p: string) => (statSync(p).mode & 0o777).toString(8);
const cli = (args: string[], env: Record<string, string | undefined> = {}) => piaynCli(args, env, tmp);
// the i18n runtime and its dictionaries first (as index.html loads them): lib.js looks texts up through PiaynI18n
for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("./helpers/i18n.ts");
const UI = loadLib();
// Every server test home gets TEST_PROJECT (startServer seedProject) and sessions are created in it (PJ).
const J = { "content-type": "application/json" };

// ---------------------------------------------------------------------------------------------------------------------
// Stage 2.2: provider page (src/provider.ts). A local fake CLIProxyAPI serves both list endpoints and a minimal OpenAI
// chat stream. The key is a dummy; the real key is never used here.
describe("Stage 2.2 provider", () => {
  const DUMMY = "DUMMY-NOT-REAL-cliproxy-0123456789abcdef";
  const DUMMY2 = "DUMMY-NOT-REAL-second-key-9876543210zyxw";
  type Hit = { path: string; auth: string | null; body?: string };
  // (Stage 10.6ay, wave 10.6 SW W7) `openSlow`: a SLOW_REPLY answer streams its first word, then waits until the test
  // calls it (was 31 words 100 ms apart, 3.1 s of clock): the answer is still streaming whatever the test does meanwhile
  type Fake = { url: string; hits: Hit[]; cancels: number; mode: string; models: { id: string; owned_by: string }[]; rich?: any; listDelayMs: number; tag: string; stop: () => void; slowOpen: Promise<void>; openSlow: () => void };
  const fake = (tag: string, models: { id: string; owned_by: string }[] = []): Fake => {
    const gate = Promise.withResolvers<void>();
    const f: Fake = { url: "", hits: [], cancels: 0, mode: "normal", models, rich: undefined, listDelayMs: 0, tag, stop: () => {}, slowOpen: gate.promise, openSlow: gate.resolve };
    const srv = Bun.serve({
      hostname: "127.0.0.1", port: 0, idleTimeout: 30,
      async fetch(req) {
        const u = new URL(req.url);
        const body = req.method === "POST" ? await req.text() : undefined;
        f.hits.push({ path: u.pathname + u.search, auth: req.headers.get("authorization"), body });
        if (u.pathname === "/v1/models") {
          if (f.listDelayMs) await Bun.sleep(f.listDelayMs);
          const rich = u.searchParams.get("client_version") === "pi";
          if (f.mode === "401") return new Response(`{"error":"bad key ${req.headers.get("authorization")}"}`, { status: 401 });
          if (f.mode === "html") return new Response("<html>login</html>", { headers: { "content-type": "text/html" } });
          if (f.mode === "hang") { await new Promise(() => {}); }
          if (f.mode === "redirect") return new Response("", { status: 302, headers: { location: (f as any).target } });
          if (f.mode === "big-declared") return new Response("x".repeat(2 << 20), { headers: { "content-type": "application/json" } });
          if (f.mode === "big-chunked") {
            let n = 0;
            const chunk = new TextEncoder().encode("[" + "1,".repeat(32 * 1024));
            return new Response(new ReadableStream({ pull(c) { if (n++ > 200) c.close(); else c.enqueue(chunk); }, cancel() { f.cancels++; } }), { headers: { "content-type": "application/json" } });
          }
          if (rich) {
            if (f.mode === "rich-hang") { await new Promise(() => {}); }
            if (f.mode === "rich-404" || !f.rich) return new Response("nope", { status: 404 });
            return Response.json(f.rich);
          }
          return Response.json({ object: "list", data: f.models.map((m) => ({ ...m, object: "model" })) });
        }
        if (u.pathname === "/v1/chat/completions") {
          const b = JSON.parse(body || "{}");
          const last = JSON.stringify(b.messages?.[b.messages.length - 1] ?? "");
          const parts: string[] = [`${f.tag}:model:${b.model} `];
          if (last.includes("ECHO_KEY")) parts.push(`the key is ${req.headers.get("authorization")?.slice(7)} ok `);
          const slow = last.includes("SLOW_REPLY");
          if (slow) for (let i = 0; i < 30; i++) parts.push(`w${i} `);
          parts.push("end-of-reply");
          const enc = new TextEncoder();
          const chunk = (o: unknown) => enc.encode(`data: ${JSON.stringify(o)}\n\n`);
          return new Response(new ReadableStream({
            async start(c) {
              for (const [i, p] of parts.entries()) {
                c.enqueue(chunk({ id: "c1", object: "chat.completion.chunk", created: 1, model: b.model, choices: [{ index: 0, delta: { role: "assistant", content: p }, finish_reason: null }] }));
                if (slow && i === 0) await f.slowOpen;
              }
              c.enqueue(chunk({ id: "c1", object: "chat.completion.chunk", created: 1, model: b.model, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 } }));
              c.enqueue(enc.encode("data: [DONE]\n\n"));
              c.close();
            },
          }), { headers: { "content-type": "text/event-stream" } });
        }
        return new Response("not found", { status: 404 });
      },
    });
    f.url = `http://127.0.0.1:${srv.port}`;
    f.stop = () => srv.stop(true);
    return f;
  };
  // Optional: a directory holding models-plain.json / models-pi.json saved from a real CLIProxyAPI (no key inside).
  const samples = process.env.CLIPROXY_SAMPLES_DIR ?? "";

  test("normalizeBaseUrl (server and lib.js agree): forms accepted and stripped; bad schemes, userinfo, query, hash refused", async () => {
    const { normalizeBaseUrl } = await import("../src/provider.ts");
    const ok: [string, string][] = [
      [" http://127.0.0.1:8317/v1/ ", "http://127.0.0.1:8317"], ["http://127.0.0.1:8317", "http://127.0.0.1:8317"], ["https://proxy.example/api/v1", "https://proxy.example/api"],
      ["http://[::1]:8317/", "http://[::1]:8317"], ["HTTP://Host:80/v1", "http://host"],
    ];
    for (const [i, o] of ok) { expect(normalizeBaseUrl(i)).toBe(o); expect(UI.normalizeBaseUrl(i)).toEqual({ ok: true, url: o }); }
    for (const bad of ["", "ftp://x", "javascript:alert(1)", "http://u:p@h", "http://h/?a=1", "http://h/#x", "http://h /v1", "x".repeat(10), `http://h/${"a".repeat(2050)}`, "file:///etc/passwd"]) {
      expect(() => normalizeBaseUrl(bad)).toThrow();
      expect(UI.normalizeBaseUrl(bad).ok).toBe(false);
    }
    expect(() => normalizeBaseUrl(42)).toThrow();
  });

  test("mapCatalog: all models kept, api/baseUrl per owner or claude prefix, defaults, clamps, thinking map, no large fields", async () => {
    const { mapCatalog } = await import("../src/provider.ts");
    const plain = { data: [
      { id: "claude-x", owned_by: "anthropic" }, { id: "devin/claude-y", owned_by: "anthropic" }, { id: "claude-opus-5-5-high", owned_by: "antigravity" },
      { id: "gpt-z", owned_by: "openai" }, { id: "img-1", owned_by: "openai" }, { id: "plain-only", owned_by: "xai" }, { id: "bad id with space", owned_by: "x" },
      { id: "gpt-z", owned_by: "openai" }, { id: "<script>", owned_by: "x" }, { id: "grok-big", owned_by: "y".repeat(80) },
    ] };
    const rich = { models: [
      { slug: "gpt-z", display_name: "GPT Z", context_window: 272000, max_tokens: 128000, input_modalities: ["text", "image"], supported_reasoning_levels: [{ effort: "low" }, { effort: "high" }, { effort: "xhigh" }], base_instructions: "HUGE-INSTRUCTIONS", model_messages: { a: "HUGE" } },
      { slug: "img-1", context_window: 500000, max_tokens: null, supported_reasoning_levels: [{ effort: "minimal" }], visibility: "hide" },
      { slug: "grok-big", context_window: 500000, max_tokens: 500000, supported_reasoning_levels: [{ effort: "none" }] },
      { slug: "claude-x", context_window: 200000, max_tokens: 64000, supported_reasoning_levels: [{ effort: "low" }, { effort: "medium" }, { effort: "high" }, { effort: "xhigh" }, { effort: "max" }, { effort: "ultra" }], default_reasoning_level: "medium" },
      { slug: "devin/claude-y", supported_reasoning_levels: [{ effort: "none" }, { effort: "high" }], default_reasoning_level: "ultra" },
      { slug: "not-in-plain", display_name: "ghost" },
    ] };
    const r = mapCatalog(plain, rich, "http://h:1", "@piayn/stored-key");
    const ms: any[] = (r.json as any).providers.cliproxyapi.models;
    const by = (id: string) => ms.find((m) => m.id === id);
    expect([r.count, r.skipped, r.metadata, ms.map((m) => m.id).includes("not-in-plain")]).toEqual([7, 2, "rich", false]);
    expect([by("claude-x").api, by("claude-x").baseUrl, by("devin/claude-y").api, by("claude-opus-5-5-high").api, by("gpt-z").api, by("gpt-z").baseUrl])
      .toEqual(["anthropic-messages", "http://h:1", "anthropic-messages", "anthropic-messages", "openai-completions", "http://h:1/v1"]);
    expect(by("gpt-z")).toMatchObject({ name: "GPT Z", contextWindow: 272000, maxTokens: 128000, input: ["text", "image"], reasoning: true, thinkingLevelMap: { off: null, minimal: null, medium: null, xhigh: "xhigh" }, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } });
    expect(by("gpt-z").thinkingLevelMap.max).toBeUndefined();
    expect([by("gpt-z").defaultThinking, by("gpt-z").compat]).toEqual([undefined, undefined]); // (no default listed; not Claude)
    expect(by("img-1")).toMatchObject({ maxTokens: 16000, hidden: true, reasoning: true });
    expect(by("grok-big")).toMatchObject({ maxTokens: 500000, contextWindow: 500000, reasoning: false, ownedBy: "unknown" });
    expect(by("plain-only")).toMatchObject({ name: "plain-only", contextWindow: 128000, maxTokens: 16000, input: ["text"], reasoning: false });
    // (Stage 3.6j, D131) Claude too: the proxy's efforts exactly ("ultra" has no pi-ai level), sent as efforts, its default kept
    expect(by("claude-x")).toMatchObject({ reasoning: true, thinkingLevelMap: { off: null, minimal: null, xhigh: "xhigh", max: "max" }, defaultThinking: "medium", compat: { forceAdaptiveThinking: true } });
    expect(Object.keys(by("claude-x").thinkingLevelMap).sort()).toEqual(["max", "minimal", "off", "xhigh"]);
    // "none" listed: "off" stays; a default pi-ai has no level for is dropped
    expect(by("devin/claude-y").thinkingLevelMap).toEqual({ minimal: null, low: null, medium: null });
    expect(by("devin/claude-y").defaultThinking).toBeUndefined();
    const text = JSON.stringify(r.json);
    expect([text.includes("HUGE"), text.includes("base_instructions")]).toEqual([false, false]);
    expect(ms.map((m) => `${m.ownedBy}/${m.id}`)).toEqual([...ms.map((m) => `${m.ownedBy}/${m.id}`)].sort());
    const basic = mapCatalog(plain, undefined, "http://h:1", "$K", { headers: { "X-Title": "piayn" } });
    expect([basic.metadata, (basic.json as any).providers.cliproxyapi.apiKey, (basic.json as any).providers.cliproxyapi.headers]).toEqual(["basic", "$K", { "X-Title": "piayn" }]);
  });

  // (Stage 10.4p, D503) the rich list's other spellings, as @router-for-me/pi-cliproxyapi-provider 1.5.1 lib.ts toPiModel reads
  // them; a decisions-only model (supports_decisions, a classifier upstream) is no chat model: left out
  test("mapCatalog: id / name / max_context_window / max_output_tokens / max_completion_tokens, string and upper-case efforts, upper-case modalities; decisions-only models left out", async () => {
    const { mapCatalog } = await import("../src/provider.ts");
    const plain = { data: ["a", "b", "c", "d", "e", "dec", "dec-chat"].map((id) => ({ id, owned_by: "openai" })) };
    const rich = { models: [
      { id: "a", name: "Model A", max_context_window: 400000, max_output_tokens: 128000, input_modalities: ["TEXT", "Image"], supported_reasoning_levels: ["Low", "HIGH", "xhigh"], default_reasoning_level: "HIGH", visibility: "Hide" },
      { slug: "b", max_completion_tokens: 32000, context_window: 200000, supported_reasoning_levels: [{ effort: "MEDIUM" }, "none"] },
      // the first spelling wins: slug over id, display_name over name, context_window over max_context_window, max_tokens first
      { slug: "c", id: "ignored", display_name: "C", name: "not C", context_window: 100000, max_context_window: 900000, max_tokens: 1000, max_output_tokens: 2000 },
      { slug: "d", max_output_tokens: 900000, context_window: 50000 },
      { slug: "e", max_tokens: "8000", max_output_tokens: 8000, supported_reasoning_levels: [42, null, "", { effort: 7 }] },
      { slug: "dec", supports_decisions: true, visibility: "hide" },
      { slug: "dec-chat", supports_decisions: false, display_name: "Chat" },
    ] };
    const r = mapCatalog(plain, rich, "http://h:1", "$K");
    const ms: any[] = (r.json as any).providers.cliproxyapi.models;
    const by = (id: string) => ms.find((m) => m.id === id);
    expect([r.count, r.skipped, r.decisions, ms.map((m) => m.id)]).toEqual([6, 0, 1, ["a", "b", "c", "d", "dec-chat", "e"]]);
    expect(by("a")).toMatchObject({ name: "Model A", contextWindow: 400000, maxTokens: 128000, input: ["text", "image"], reasoning: true, thinkingLevelMap: { off: null, minimal: null, medium: null, xhigh: "xhigh" }, defaultThinking: "high", hidden: true });
    expect(by("b")).toMatchObject({ contextWindow: 200000, maxTokens: 32000, reasoning: true, thinkingLevelMap: { minimal: null, low: null, high: null } });
    expect(by("b").thinkingLevelMap.off).toBeUndefined();
    expect(by("c")).toMatchObject({ name: "C", contextWindow: 100000, maxTokens: 1000 });
    expect(by("d")).toMatchObject({ contextWindow: 50000, maxTokens: 50000 });
    expect(by("e")).toMatchObject({ maxTokens: 8000, reasoning: false });
    expect(by("dec-chat")).toMatchObject({ name: "Chat" });
    expect(r.metadata).toBe("rich");
  });

  // (Stage 10.4r, D506) a pure Codex model (owned by "openai", the rich list names its service tiers) goes out as
  // openai-responses while Settings > Providers' "Send GPT through Responses" is on (the default); off: as before
  test("mapCatalog: pure Codex models are marked and sent as openai-responses (mid-conversation effort when the proxy says so); off, Claude and the rest as before", async () => {
    const { mapCatalog } = await import("../src/provider.ts");
    const plain = { data: [["gpt-5.5", "openai"], ["gpt-6", "openai"], ["gpt-copilot", "openai"], ["gpt-bare", "openai"], ["gemini-3", "google"], ["claude-z", "anthropic"]].map(([id, owned_by]) => ({ id, owned_by })) };
    const rich = { models: [
      { slug: "gpt-5.5", service_tiers: [{ id: "priority" }], supports_reasoning_effort_updates: false, supported_reasoning_levels: ["low", "high"] },
      { slug: "gpt-6", service_tiers: ["priority", "ultrafast"], supports_reasoning_effort_updates: true, supported_reasoning_levels: ["low", "high"] },
      { slug: "gpt-copilot", service_tiers: [], supports_reasoning_effort_updates: false },
      { slug: "gemini-3", service_tiers: ["priority"], supports_reasoning_effort_updates: true },
      { slug: "claude-z", service_tiers: ["priority"], supports_reasoning_effort_updates: true, supported_reasoning_levels: ["high"] },
    ] };
    const models = (keep?: { responses?: boolean }) => {
      const ms: any[] = (mapCatalog(plain, rich, "http://h:1", "$K", keep).json as any).providers.cliproxyapi.models;
      return Object.fromEntries(ms.map((m) => [m.id, [m.api, m.baseUrl, m.codex === true, m.compat?.supportsMidConvoEffort === true]]));
    };
    const R = "openai-responses", C = "openai-completions";
    const on = { "gpt-5.5": [R, "http://h:1/v1", true, false], "gpt-6": [R, "http://h:1/v1", true, true], "gpt-copilot": [C, "http://h:1/v1", false, false], "gpt-bare": [C, "http://h:1/v1", false, false], "gemini-3": [C, "http://h:1/v1", false, false], "claude-z": ["anthropic-messages", "http://h:1", false, false] };
    expect(models()).toEqual(on);
    expect(models({ responses: true })).toEqual(on);
    // off: the marker stays (the switch can turn it on again without a fetch), the api is the chat one
    expect(models({ responses: false })).toEqual({ ...on, "gpt-5.5": [C, "http://h:1/v1", true, false], "gpt-6": [C, "http://h:1/v1", true, true] });
  });

  // (Stage 7.9c) listed only when the samples are there (not a skip in every other run)
  if (samples && existsSync(join(samples, "models-pi.json"))) test("mapCatalog on the saved CLIProxyAPI samples: 109 models, small output, lib groups", async () => {
    const { mapCatalog } = await import("../src/provider.ts");
    const plain = JSON.parse(readFileSync(join(samples, "models-plain.json"), "utf8"));
    const rich = JSON.parse(readFileSync(join(samples, "models-pi.json"), "utf8"));
    const r = mapCatalog(plain, rich, "http://127.0.0.1:8317", "@piayn/stored-key");
    const text = JSON.stringify(r.json, null, 2);
    const ms: any[] = (r.json as any).providers.cliproxyapi.models;
    expect([r.count, r.metadata, text.length < 100_000, text.includes("base_instructions")]).toEqual([109, "rich", true, false]);
    expect(ms.filter((m) => m.api === "anthropic-messages").length).toBeGreaterThanOrEqual(26);
    for (const m of ms) expect(m.maxTokens).toBeLessThanOrEqual(m.contextWindow);
    const groups = UI.groupModels(ms.map((m) => ({ ...m, vision: m.input.includes("image") })));
    expect(groups.reduce((n: number, g: any) => n + g.models.length, 0)).toBe(109);
    expect(groups[groups.length - 1].hidden).toBe(true);
    console.log(`samples: ${r.count} models, ${text.length} bytes, groups ${groups.map((g: any) => `${g.label}:${g.models.length}`).join(" ")}`);
  });

  test("resolveKey: $VAR works; the stored-key reference reads the key file, only for its own address; plaintext / other refs refused", async () => {
    maskingOn();
    const { resolveKey, STORED_KEY_REF } = await import("../src/models.ts");
    const kp = join(tmp, "s22-key");
    process.env.S22_KEY = "env-value-0123456789abcdef";
    try { expect(resolveKey("$S22_KEY", ["http://anywhere/v1"])).toBe("env-value-0123456789abcdef"); } finally { delete process.env.S22_KEY; }
    expect(() => resolveKey(STORED_KEY_REF, ["http://h:1/v1"], kp)).toThrow("no stored key");
    writeFileSync(kp, JSON.stringify({ v: 1, baseUrl: "http://h:1", apiKey: DUMMY }), { mode: 0o600 });
    expect(resolveKey(STORED_KEY_REF, ["http://h:1/v1", "http://h:1"], kp)).toBe(DUMMY);
    expect(() => resolveKey(STORED_KEY_REF, ["http://h:1/v1", "http://evil:1/v1"], kp)).toThrow("belongs to http://h:1");
    expect(() => resolveKey(DUMMY, [], kp)).toThrow("plaintext keys are refused");
    expect(() => resolveKey("@piayn/other", [], kp)).toThrow("plaintext keys are refused");
    expect(() => resolveKey("!cat /etc/passwd", [], kp)).toThrow();
    expect(maskAll(`x ${DUMMY} y`)).not.toContain(DUMMY); // registered for masking when read
  });

  test("fetchCatalog: Bearer key, 401, HTML, oversize (declared and chunked: read stops), timeout, redirect never followed, unreachable, rich failure", async () => {
    const { fetchCatalog, ProviderError } = await import("../src/provider.ts");
    const a = fake("A", [{ id: "fa-1", owned_by: "test" }]), b = fake("B", [{ id: "fb-1", owned_by: "test" }]);
    try {
      const ok = await fetchCatalog(a.url, DUMMY);
      expect([ok.plain.data.length, ok.rich, ok.richError, a.hits[0].auth, a.hits[0].path, a.hits[1].path]).toEqual([1, undefined, "http_error", `Bearer ${DUMMY}`, "/v1/models", "/v1/models?client_version=pi"]);
      a.rich = { models: [{ slug: "fa-1", display_name: "FA" }] };
      expect((await fetchCatalog(a.url, DUMMY)).rich.models.length).toBe(1);
      const code = async (p: Promise<unknown>) => { try { await p; return "ok"; } catch (e: any) { expect(e).toBeInstanceOf(ProviderError); expect(e.message).not.toContain(DUMMY); return `${e.code}/${e.status}`; } };
      a.mode = "401";
      expect(await code(fetchCatalog(a.url, DUMMY))).toBe("unauthorized/502");
      a.mode = "html";
      expect(await code(fetchCatalog(a.url, DUMMY))).toBe("bad_json/502");
      a.mode = "big-declared";
      expect(await code(fetchCatalog(a.url, DUMMY))).toBe("too_large/502");
      a.mode = "big-chunked";
      expect(await code(fetchCatalog(a.url, DUMMY))).toBe("too_large/502");
      for (let i = 0; i < 20 && a.cancels === 0; i++) await Bun.sleep(50);
      expect(a.cancels).toBeGreaterThan(0); // the read stopped at the cap
      a.mode = "hang";
      const t0 = performance.now();
      expect(await code(fetchCatalog(a.url, DUMMY, { timeoutMs: 300 }))).toBe("timeout/504");
      expect(performance.now() - t0).toBeLessThan(2000);
      a.mode = "redirect"; (a as any).target = `${b.url}/v1/models`;
      expect(await code(fetchCatalog(a.url, DUMMY))).toBe("redirect/502");
      expect(b.hits.length).toBe(0); // the key never went to the redirect target
      expect(await code(fetchCatalog("http://127.0.0.1:1", DUMMY))).toBe("unreachable/502");
      a.mode = "normal"; a.models = [];
      expect(await code(fetchCatalog(a.url, DUMMY))).toBe("empty/502");
    } finally { a.stop(); b.stop(); }
  }, 30000);

  test("ProviderStore: save writes key (600, with its address), models.json (stored-key ref) and provider.json; hot swap in the same registry; busy; managed externally", async () => {
    const { ProviderStore, ProviderError } = await import("../src/provider.ts");
    const { createModels } = await import("@earendil-works/pi-ai/models");
    const dir = join(tmp, "s22-store"); mkdirSync(join(dir, "data"), { recursive: true, mode: 0o700 });
    const logs: string[] = [];
    const a = fake("A", [{ id: "fa-1", owned_by: "test" }, { id: "fa-2", owned_by: "test" }]), b = fake("B", [{ id: "fb-1", owned_by: "test" }]);
    try {
      const st = new ProviderStore({ dataDir: join(dir, "data"), modelsJson: join(dir, "models.json"), log: (...x) => logs.push(x.join(" ")), managedExternally: false });
      expect(st.load()).toEqual({});
      expect(st.status).toBe("unconfigured");
      const reg = createModels();
      st.attach(reg as any);
      const err = async (p: Promise<unknown>) => { try { await p; return "ok"; } catch (e: any) { return e instanceof ProviderError ? `${e.code}/${e.status}` : String(e); } };
      expect(await err(st.save({ baseUrl: a.url }))).toBe("key_required/400");
      expect(await err(st.save({ baseUrl: a.url, apiKey: "has space inside" }))).toBe("bad_key/400");
      expect(await err(st.save({ baseUrl: "ftp://x", apiKey: DUMMY }))).toBe("invalid_url/400");
      await st.save({ baseUrl: `${a.url}/v1/`, apiKey: DUMMY });
      expect([st.status, mode(join(dir, "data", "provider-key")), mode(join(dir, "models.json")), mode(join(dir, "data", "provider.json"))]).toEqual(["ready", "600", "600", "600"]);
      expect(JSON.parse(readFileSync(join(dir, "data", "provider-key"), "utf8"))).toEqual({ v: 1, baseUrl: a.url, apiKey: DUMMY });
      expect(JSON.parse(readFileSync(join(dir, "models.json"), "utf8")).providers.cliproxyapi.apiKey).toBe("@piayn/stored-key");
      expect(readFileSync(join(dir, "models.json"), "utf8")).not.toContain(DUMMY);
      expect(readFileSync(join(dir, "data", "provider.json"), "utf8")).not.toContain(DUMMY);
      expect([reg.getModel("cliproxyapi", "fa-1")?.id, st.modelRef()?.modelId]).toEqual(["fa-1", "fa-1"]);
      await st.setModel("fa-2");
      expect(st.modelRef()?.modelId).toBe("fa-2");
      expect(await err(st.setModel("nope"))).toBe("unknown_model/400");
      // another address without the key: refused, the other host is never contacted
      expect(await err(st.save({ baseUrl: b.url }))).toBe("key_required/400");
      expect(b.hits.length).toBe(0);
      await st.save({ baseUrl: b.url, apiKey: DUMMY2 });
      expect([reg.getModel("cliproxyapi", "fa-1"), reg.getModel("cliproxyapi", "fb-1")?.id, st.modelRef()?.modelId, st.publicStatus().model.savedMissing]).toEqual([undefined, "fb-1", "fb-1", true]);
      // concurrent refreshes: one runs, the other is refused while it runs
      b.listDelayMs = 300;
      const [r1, r2] = await Promise.all([err(st.refresh()), err(st.refresh())]);
      expect([r1, r2].sort()).toEqual(["busy/409", "ok"]);
      b.listDelayMs = 0;
      // a failed refresh keeps the last good list and reports the error
      b.mode = "401";
      expect(await err(st.refresh())).toBe("unauthorized/502");
      const ps = st.publicStatus();
      expect([ps.configured, ps.modelCount, ps.lastError?.code, JSON.stringify(ps).includes(DUMMY2), JSON.stringify(ps).includes(DUMMY), ps.keyStored]).toEqual([true, 1, "unauthorized", false, false, true]);
      expect(logs.join("\n")).not.toContain(DUMMY2);
      const ext = new ProviderStore({ dataDir: join(dir, "data"), modelsJson: join(dir, "models.json"), log: () => {}, managedExternally: true });
      ext.load();
      expect(await err(ext.save({ baseUrl: b.url, apiKey: DUMMY2 }))).toBe("managed_externally/409");
      expect(await err(ext.setModel("fb-1"))).toBe("managed_externally/409");
      const pinned = new ProviderStore({ dataDir: join(dir, "data"), modelsJson: join(dir, "models.json"), log: () => {}, managedExternally: false, pinned: "x-pinned", pinnedSource: "env" });
      pinned.load();
      expect([pinned.modelRef()?.modelId, pinned.modelSource(), await err(pinned.setModel("fb-1"))]).toEqual(["x-pinned", "env", "model_pinned/409"]);
    } finally { a.stop(); b.stop(); }
  }, 30000);

  // (Stage 10.4r, D506) the switch back: off rewrites the generated models.json's marked models to the chat api and swaps
  // the registry (the next request goes as before); on again: Responses; a refresh keeps the choice
  test("ProviderStore: 'Send GPT through Responses' turns the marked models' api over in models.json and the registry; stored only when off", async () => {
    const { ProviderStore, ProviderError } = await import("../src/provider.ts");
    const { createModels } = await import("@earendil-works/pi-ai/models");
    const dir = join(tmp, "s104r-store"); mkdirSync(join(dir, "data"), { recursive: true, mode: 0o700 });
    const a = fake("R", [{ id: "gpt-5.5", owned_by: "openai" }, { id: "gemini-3", owned_by: "google" }]);
    a.rich = { models: [{ slug: "gpt-5.5", service_tiers: ["priority"], supports_reasoning_effort_updates: true }, { slug: "gemini-3", service_tiers: [] }] };
    try {
      const logs: string[] = [];
      const st = new ProviderStore({ dataDir: join(dir, "data"), modelsJson: join(dir, "models.json"), log: (...x) => logs.push(x.join(" ")), managedExternally: false });
      st.load();
      const reg = createModels();
      st.attach(reg as any);
      await st.save({ baseUrl: a.url, apiKey: DUMMY });
      const apis = () => {
        const file = JSON.parse(readFileSync(join(dir, "models.json"), "utf8")).providers.cliproxyapi.models;
        return [file.find((m: any) => m.id === "gpt-5.5").api, file.find((m: any) => m.id === "gemini-3").api, reg.getModel("cliproxyapi", "gpt-5.5")?.api, reg.getModel("cliproxyapi", "gemini-3")?.api, st.publicStatus().responses];
      };
      const stored = () => JSON.parse(readFileSync(join(dir, "data", "provider.json"), "utf8")).gptResponses;
      expect([...apis(), stored()]).toEqual(["openai-responses", "openai-completions", "openai-responses", "openai-completions", true, undefined]);
      expect(st.publicStatus().models.find((m: any) => m.id === "gpt-5.5")).toMatchObject({ api: "openai-responses", codex: true });
      expect(st.setResponses(false)).toBe(false);
      expect([...apis(), stored()]).toEqual(["openai-completions", "openai-completions", "openai-completions", "openai-completions", false, false]);
      // the compat for Responses stays on the model (pi-ai's completions ignores it), so on again needs no fetch
      expect(reg.getModel("cliproxyapi", "gpt-5.5")?.compat?.supportsMidConvoEffort).toBe(true);
      await st.refresh();
      expect([...apis(), stored()]).toEqual(["openai-completions", "openai-completions", "openai-completions", "openai-completions", false, false]);
      expect(st.setResponses(true)).toBe(true);
      expect([...apis(), stored()]).toEqual(["openai-responses", "openai-completions", "openai-responses", "openai-completions", true, undefined]);
      expect(logs.filter((l) => l.startsWith("GPT through Responses"))).toEqual(["GPT through Responses: off (1 model)", "GPT through Responses: on (1 model)"]);
      const err = (f: () => unknown) => { try { f(); return "ok"; } catch (e: any) { return e instanceof ProviderError ? `${e.code}/${e.status}` : String(e); } };
      expect(err(() => st.setResponses("yes"))).toBe("bad_responses/400");
      // (Stage 13.0i) a models.json that is not JSON: the parser's message (it quotes an unquoted value) is not logged
      const kept = readFileSync(join(dir, "models.json"), "utf8");
      writeFileSync(join(dir, "models.json"), `{"providers": {"cliproxyapi": {"apiKey": FAKEkey0secret0value0123}}}`);
      expect(err(() => st.setResponses(false))).toBe("fs/500");
      expect(logs.at(-1)).toBe(`provider responses switch failed: cannot parse ${join(dir, "models.json")}: not valid JSON`);
      writeFileSync(join(dir, "models.json"), kept);
      const ext = new ProviderStore({ dataDir: join(dir, "data"), modelsJson: join(dir, "models.json"), log: () => {}, managedExternally: true });
      ext.load();
      expect(err(() => ext.setResponses(false))).toBe("managed_externally/409");
      expect(JSON.stringify(st.publicStatus())).not.toContain(DUMMY);
    } finally { a.stop(); }
  });

  test("ProviderStore (Stage 13.1g): a provider.json that could not be read, whole or in part, is kept as .bad before the next write; a normal or older one is not", async () => {
    const { ProviderStore } = await import("../src/provider.ts");
    const a = fake("A", [{ id: "fa-1", owned_by: "test" }]);
    try {
      const cases: [string, string | undefined, boolean][] = [
        ["none", undefined, false],
        ["normal", JSON.stringify({ v: 1, baseUrl: "http://x", model: "m", defaultModel: { provider: "cliproxyapi", modelId: "m", thinkingLevel: "low" }, codeMode: "on", autoTitles: false, gptResponses: true, favorites: ["p/m"], subagentModels: [] }), false],
        ["old", JSON.stringify({ model: "m" }), false],
        ["broken", `{"v": 1, "favorites": ${DUMMY}`, true],
        ["version", JSON.stringify({ v: 2, favorites: { "p/m": 1 } }), true],
        ["entry", JSON.stringify({ v: 1, model: null, favorites: ["p/m", 7] }), true],
        ["default", JSON.stringify({ v: 1, model: null, defaultModel: { provider: "P!", modelId: "m" } }), true],
      ];
      for (const [name, raw, kept] of cases) for (const how of ["save", "setting"] as const) {
        const dir = join(tmp, `s131g-${name}-${how}`), file = join(dir, "data", "provider.json"), logs: string[] = [];
        mkdirSync(join(dir, "data"), { recursive: true, mode: 0o700 });
        if (raw !== undefined) writeFileSync(file, raw);
        const st = new ProviderStore({ dataDir: join(dir, "data"), modelsJson: join(dir, "models.json"), log: (...x) => logs.push(x.join(" ")), managedExternally: false });
        st.load();
        expect([name, existsSync(`${file}.bad`)]).toEqual([name, false]);
        if (how === "save") await st.save({ baseUrl: a.url, apiKey: DUMMY }); else await st.setDefault(null, async () => true);
        await st.setDefault(null, async () => true);
        expect([name, how, existsSync(`${file}.bad`) ? [readFileSync(`${file}.bad`, "utf8"), mode(`${file}.bad`)] : false, existsSync(`${file}.bad-2`), logs.join("\n").includes(DUMMY)]).toEqual([name, how, kept ? [raw!, "600"] : false, false, false]);
      }
      // no copy, no write: the save fails before the key or the list is written
      const dir = join(tmp, "s131g-no-copy"), data = join(dir, "data");
      mkdirSync(join(data, "provider.json.bad"), { recursive: true });
      writeFileSync(join(data, "provider.json"), "{not json");
      const st = new ProviderStore({ dataDir: data, modelsJson: join(dir, "models.json"), log: () => {}, managedExternally: false });
      st.load();
      expect(await st.save({ baseUrl: a.url, apiKey: DUMMY }).then(() => "ok", (e: any) => e.code)).toBe("fs");
      expect([readFileSync(join(data, "provider.json"), "utf8"), existsSync(join(data, "provider-key")), existsSync(join(dir, "models.json"))]).toEqual(["{not json", false, false]);
    } finally { a.stop(); }
  }, 30_000);

  test("fetchCatalog: one deadline for both requests (a slow detailed list cannot double the stated timeout)", async () => {
    const { fetchCatalog } = await import("../src/provider.ts");
    const a = fake("A", [{ id: "fa-1", owned_by: "test" }]);
    try {
      // (Stage 4.8h) a lower bound, not a tight wall-clock one: with a deadline per request the rich request could only
      // be cut T after it started, i.e. no sooner than D + T after the call (timers never fire early) — so took < D + T
      // proves one shared deadline, with D (1 s) of room for a loaded machine (was: < 950 ms of a 700 ms deadline;
      // Stage 7.8c: T 2 s -> 1.5 s, D 1.5 s -> 1 s; the plain list must come within T)
      const D = 1000, T = 1500;
      a.mode = "rich-hang"; a.listDelayMs = D;
      const t0 = performance.now();
      const r = await fetchCatalog(a.url, DUMMY, { timeoutMs: T });
      const took = performance.now() - t0;
      expect([r.plain.data.length, r.rich, r.richError]).toEqual([1, undefined, "timeout"]);
      expect(took).toBeLessThan(D + T);
    } finally { a.stop(); }
  }, 15000);

  test("ProviderStore: a stale provider.json never redirects a hand-written env key; failed saves do not register the typed key", async () => {
    const { ProviderStore, ProviderError } = await import("../src/provider.ts");
    const { maskAll, containsKnownSecret } = await import("../src/mask.ts");
    const dir = join(tmp, "s22-stale"); mkdirSync(join(dir, "data"), { recursive: true, mode: 0o700 });
    const a = fake("A", [{ id: "fa-1", owned_by: "test" }]), b = fake("B", [{ id: "fb-1", owned_by: "test" }]);
    const ENV = "S22_HW_KEY", HW = "DUMMY-NOT-REAL-handwritten-5555aaaa";
    process.env[ENV] = HW;
    try {
      const opts = { dataDir: join(dir, "data"), modelsJson: join(dir, "models.json"), log: () => {}, managedExternally: false };
      const st = new ProviderStore(opts);
      st.load();
      await st.save({ baseUrl: a.url, apiKey: DUMMY }); // page save to A: provider.json and the key file name A
      // the operator goes back to a hand-written env-ref file for B (piayn init --import-pi --force / a .bak)
      writeFileSync(join(dir, "models.json"), JSON.stringify({ providers: { cliproxyapi: { baseUrl: `${b.url}/v1`, api: "openai-completions", apiKey: `$${ENV}`, headers: { "X-Title": "piayn" }, models: [{ id: "fb-1" }] } } }), { mode: 0o600 });
      const st2 = new ProviderStore(opts);
      expect(st2.load()).toEqual({});
      const ps = st2.publicStatus();
      expect([ps.baseUrl, ps.source, ps.managed, ps.fetchedAt, ps.metadata]).toEqual([b.url, "env", false, null, null]);
      const aHits = a.hits.length;
      await st2.refresh();
      expect(a.hits.length).toBe(aHits); // A never saw the env key
      expect(b.hits.filter((x) => x.path.startsWith("/v1/models")).map((x) => x.auth)).toEqual([`Bearer ${HW}`, `Bearer ${HW}`]);
      const gen = JSON.parse(readFileSync(join(dir, "models.json"), "utf8")).providers.cliproxyapi;
      expect([gen.piaynGenerated.source, gen.apiKey, gen.headers]).toEqual([b.url, `$${ENV}`, { "X-Title": "piayn" }]);
      // the env key cannot be pointed at A without typing a key
      const err = async (p: Promise<unknown>) => { try { await p; return "ok"; } catch (e: any) { return e instanceof ProviderError ? e.code : String(e); } };
      expect(await err(st2.save({ baseUrl: a.url }))).toBe("key_required");
      // a save that fails (unreachable) leaves the typed value out of the mask set
      const junk = "workspace-file-s22-0042";
      expect(await err(st2.save({ baseUrl: "http://127.0.0.1:1", apiKey: junk }))).toBe("unreachable");
      expect([maskAll(`cat ${junk}.txt`), containsKnownSecret(`cat ${junk}.txt`)]).toEqual([`cat ${junk}.txt`, false]);
    } finally { delete process.env[ENV]; a.stop(); b.stop(); }
  }, 30000);

  test("server: starts without models.json, provider routes, save, model change and new address apply without restart, key never leaks", async () => {
    maskingOn();
    const h = join(tmp, "s22-srv");
    const a = fake("A", [{ id: "fa-1", owned_by: "test" }, { id: "fa-2", owned_by: "test" }]), b = fake("B", [{ id: "fb-1", owned_by: "test" }]);
    const s = await startServer({ home: maskingOn(h), host: "127.0.0.1", port: SRV_PORT, seedProject: true, env: { PIAYN_STUB: "" } });
    const bodies: string[] = [];
    const call = async (path: string, init: RequestInit = {}) => { const r = await fetch(`${s.base}${path}`, init); const t = await r.text(); bodies.push(t); let j: any = {}; try { j = JSON.parse(t); } catch {} return { status: r.status, j }; };
    const O = { origin: s.base }, OJ = { ...O, ...J };
    const post = (path: string, body: unknown, headers: Record<string, string> = OJ) => call(path, { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) });
    const reply = async (id: string, text: string, want: string) => {
      const sent = await post(`/api/sessions/${id}/messages`, { text });
      expect(sent.status).toBe(202);
      let st: any = {};
      return poll(`a reply containing ${want}`, async () => {
        st = (await call(`/api/sessions/${id}/state`)).j;
        const last = [...(st.items ?? [])].reverse().find((x: any) => x.type === "assistant" || x.type === "note");
        return !st.busy && last && JSON.stringify(last).includes(want) ? last.text as string : undefined;
      }, { ms: 15_000, every: 20, last: () => JSON.stringify(st).slice(-600) });
    };
    try {
      await waitLog(s, "provider not configured");
      await waitLog(s, "(provider not configured)");
      const me0 = (await call("/api/me")).j;
      expect([me0.model, me0.provider.configured, me0.provider.status]).toEqual(["", false, "unconfigured"]);
      const id = (await post("/api/sessions", { projectId: TEST_PROJECT })).j.id;
      expect(id).toBeDefined();
      const refused = await post(`/api/sessions/${id}/messages`, { text: "hi" });
      expect([refused.status, refused.j.code]).toEqual([409, "provider_unconfigured"]);
      const g0 = (await call("/api/provider")).j;
      expect([g0.configured, g0.keyStored, g0.modelCount, g0.models]).toEqual([false, false, 0, []]);
      // route checks: Origin, content type, size cap, method, validation
      expect((await post("/api/provider", { baseUrl: a.url, apiKey: DUMMY }, J)).status).toBe(403);
      expect((await post("/api/provider", { baseUrl: a.url, apiKey: DUMMY }, { ...O, "content-type": "text/plain" })).status).toBe(415);
      expect((await post("/api/provider", { baseUrl: a.url, apiKey: "x".repeat(5000) })).status).toBe(413);
      expect((await post("/api/provider/model", { model: "x".repeat(2000) })).status).toBe(413);
      expect((await call("/api/provider", { method: "PUT", headers: OJ, body: "{}" })).status).toBe(405);
      expect((await post("/api/provider", "{bad")).status).toBe(400);
      const badUrl = await post("/api/provider", { baseUrl: "javascript:alert(1)", apiKey: DUMMY });
      expect([badUrl.status, badUrl.j.code]).toEqual([400, "invalid_url"]);
      expect((await post("/api/provider", { baseUrl: a.url })).j.code).toBe("key_required");
      expect((await post("/api/provider/refresh", {})).j.code).toBe("unconfigured");
      expect(a.hits.length).toBe(0);
      // save: every model, files 600, no restart needed
      const saved = await post("/api/provider", { baseUrl: `${a.url}/v1`, apiKey: DUMMY });
      expect([saved.status, saved.j.configured, saved.j.modelCount, saved.j.keyStored, saved.j.model.current]).toEqual([200, true, 2, true, "fa-1"]);
      expect(["added" in saved.j, "removed" in saved.j]).toEqual([false, false]); // a first save: no list before, no counts (2.5v)
      expect([mode(join(h, "data", "provider-key")), mode(join(h, "models.json")), mode(join(h, "data", "provider.json"))]).toEqual(["600", "600", "600"]);
      expect(JSON.parse(readFileSync(join(h, "models.json"), "utf8")).providers.cliproxyapi.apiKey).toBe("@piayn/stored-key");
      const me1 = (await call("/api/me")).j;
      expect([me1.model, me1.provider.configured, me1.provider.modelAvailable]).toEqual(["cliproxyapi/fa-1", true, true]);
      expect(await reply(id, "hello", "end-of-reply")).toContain("A:model:fa-1");
      expect(a.hits.some((x) => x.path === "/v1/chat/completions" && x.auth === `Bearer ${DUMMY}`)).toBe(true);
      // default model: the next message of an existing session uses it
      const chosen = await post("/api/provider/model", { model: "fa-2" });
      expect([chosen.status, chosen.j.model]).toEqual([200, "fa-2"]);
      expect((await post("/api/provider/model", { model: "nope" })).j.code).toBe("unknown_model");
      expect(await reply(id, "again", "fa-2")).toContain("A:model:fa-2");
      // another address: the key must be typed again (never sent to B otherwise); with it, B serves the next message
      expect((await post("/api/provider", { baseUrl: b.url })).j.code).toBe("key_required");
      expect(b.hits.length).toBe(0);
      const moved = await post("/api/provider", { baseUrl: b.url, apiKey: DUMMY2 });
      expect([moved.status, moved.j.model.current, moved.j.model.savedMissing]).toEqual([200, "fb-1", true]);
      expect([moved.j.added, moved.j.removed]).toEqual([1, 2]); // fb-1 in, fa-1 and fa-2 out (2.5v)
      expect(await reply(id, "third", "B:model")).toContain("B:model:fb-1");
      // a slow answer keeps streaming through a refresh (the swap does not touch a running request)
      const slowSent = await post(`/api/sessions/${id}/messages`, { text: "SLOW_REPLY please" });
      expect(slowSent.status).toBe(202);
      // (Stage 9.3h) the refresh goes once the request reached B (its stream runs, held after its first word until
      // B.openSlow, 10.6ay), not 700 ms after the send
      await poll("the slow request at B", () => b.hits.some((h) => h.path === "/v1/chat/completions" && String(h.body).includes("SLOW_REPLY")));
      const again = await post("/api/provider/refresh", {});
      expect([again.status, again.j.added, again.j.removed]).toEqual([200, 0, 0]); // the same list (2.5v)
      expect((await call(`/api/sessions/${id}/state`)).j.busy).toBe(true); // the answer still streams after the refresh
      b.openSlow();
      const slow = await poll("the slow answer whole", async () => { const st = (await call(`/api/sessions/${id}/state`)).j; const last = [...st.items].reverse().find((x: any) => x.type === "assistant"); return !st.busy && last?.text.includes("w29") ? String(last.text) : undefined; }, { ms: 10_000, every: 20 });
      expect(slow).toContain("w29 end-of-reply");
      // the upstream echoes the key: stored and shown masked
      const echoed = await reply(id, "ECHO_KEY", "the key is");
      expect([echoed.includes("[REDACTED]"), echoed.includes(DUMMY2)]).toEqual([true, false]);
      // SSE carries the same masked state. (Stage 5.1j) Read up to the state (its `data:` event): a `sessions` event can
      // come first (the stream hears every session's activity from its start, the run that just ended included).
      const ev = await sseEvents(`${s.base}/api/sessions/${id}/events`);
      const firstState = await ev.until("the first state", (e) => e.find((x) => x.event === undefined)?.data).finally(ev.close);
      bodies.push(ev.text);
      expect(firstState).toContain("[REDACTED]");
      await call("/api/provider");
      await call("/api/me");
      // leak sweep: responses, SSE, logs and every file under PIAYN_HOME except the key file
      for (const k of [DUMMY, DUMMY2]) {
        expect(bodies.some((t) => t.includes(k))).toBe(false);
        expect(s.log().includes(k)).toBe(false);
      }
      const walk = (d: string): string[] => require("node:fs").readdirSync(d, { withFileTypes: true }).flatMap((e: any) => e.isDirectory() ? walk(join(d, e.name)) : e.isFile() ? [join(d, e.name)] : []);
      const leaks = walk(h).filter((f) => f !== join(h, "data", "provider-key")).filter((f) => { const t = readFileSync(f); return t.includes(DUMMY) || t.includes(DUMMY2); });
      expect(leaks).toEqual([]);
    } finally { await s.stop(); a.stop(); b.stop(); }
  }, 120000);

  test("server: hand-written $ENV models.json keeps working (source env), --model pins, refresh keeps the reference and backs the file up; unset env var still fatal", async () => {
    const h = join(tmp, "s22-env");
    const a = fake("A", [{ id: "fa-1", owned_by: "test" }, { id: "fa-2", owned_by: "test" }]);
    mkdirSync(h, { recursive: true, mode: 0o700 });
    writeFileSync(join(h, "models.json"), JSON.stringify({ providers: { cliproxyapi: { baseUrl: `${a.url}/v1`, api: "openai-completions", apiKey: "$TEST_CLIPROXY_KEY", headers: { "X-Title": "piayn" }, models: [{ id: "fa-1" }, { id: "fa-2" }] } } }), { mode: 0o600 });
    const s = await startServer({ home: h, host: "127.0.0.1", port: SRV_PORT, seedProject: true, env: { PIAYN_STUB: "", TEST_CLIPROXY_KEY: DUMMY }, args: ["--model", "fa-2"] });
    const O = { origin: s.base, ...J };
    try {
      const me = await (await fetch(`${s.base}/api/me`)).json();
      expect([me.model, me.provider.configured, me.provider.pinned, me.provider.modelSource]).toEqual(["cliproxyapi/fa-2", true, true, "flag"]);
      const g = await (await fetch(`${s.base}/api/provider`)).json();
      expect([g.source, g.envVar, g.keyStored, g.managed, g.baseUrl]).toEqual(["env", "TEST_CLIPROXY_KEY", true, false, a.url]);
      const pin = await fetch(`${s.base}/api/provider/model`, { method: "POST", headers: O, body: JSON.stringify({ model: "fa-1" }) });
      expect([pin.status, (await pin.json()).code]).toEqual([409, "model_pinned"]);
      const r = await fetch(`${s.base}/api/provider/refresh`, { method: "POST", headers: O, body: "{}" });
      expect(r.status).toBe(200);
      const cfg = JSON.parse(readFileSync(join(h, "models.json"), "utf8")).providers.cliproxyapi;
      expect([cfg.apiKey, cfg.headers, !!cfg.piaynGenerated, existsSync(join(h, "data", "provider-key"))]).toEqual(["$TEST_CLIPROXY_KEY", { "X-Title": "piayn" }, true, false]);
      expect(require("node:fs").readdirSync(h).some((f: string) => f.startsWith("models.json.bak-"))).toBe(true);
      expect(a.hits.find((x) => x.path === "/v1/models")?.auth).toBe(`Bearer ${DUMMY}`);
      expect(s.log()).not.toContain(DUMMY);
    } finally { await s.stop(); a.stop(); }
    // the same file without its env var: still a startup error, as before
    const r2 = cli(["serve", "--home", h, "--port", String(TEST_PORT)], { TEST_CLIPROXY_KEY: undefined, PIAYN_STUB: undefined });
    expect([r2.code !== 0, r2.out.includes("TEST_CLIPROXY_KEY, which is not set")]).toEqual([true, true]);
  }, 90000);

  test("UI (lib.js): error texts, context sizes, groups, linear filter, model list built from text nodes only; app.js never stores the key", () => {
    expect(UI.providerErrorText("unauthorized")).toContain("API 키");
    // a known code is shown in the UI's language (the server's English message is only for unknown codes)
    expect(UI.providerErrorText("unauthorized", "API key rejected")).toBe(UI.providerErrorText("unauthorized"));
    expect(UI.providerErrorText("brand_new_code", "server text")).toBe("server text");
    expect(UI.providerErrorText("http_error", "x", { status: 503 })).toBe("CLIProxyAPI가 오류를 돌려줬어요 (HTTP 503)");
    expect(UI.providerErrorText("timeout", "", { seconds: 15 })).toBe("15초 안에 응답이 없어 취소했어요");
    expect(UI.providerErrorText("key_required", "", { baseChanged: true })).toBe("주소를 바꾸면 API 키를 다시 입력해야 해요");
    expect(UI.providerErrorText("model_pinned", "x", { model: "fa-2" })).toBe("--model / PIAYN_MODEL로 fa-2에 고정돼 있어요");
    expect(UI.providerWarningText({ warning: "w", warningCode: "short_key", warningParams: { min: 8 } })).toBe("키가 8자보다 짧아 출력·로그에서 가려지지 않아요");
    expect(UI.providerWarningText({ warning: "plain" })).toBe("plain");
    expect(UI.providerErrorText("weird")).toContain("weird");
    expect([UI.fmtContext(1000000), UI.fmtContext(1500000), UI.fmtContext(272000), UI.fmtContext(0), UI.fmtContext(undefined)]).toEqual(["1M", "1.5M", "272K", "", ""]);
    const models = [
      { id: "b", name: "B", ownedBy: "zeta", contextWindow: 200000, vision: true, reasoning: true },
      { id: "a", name: "<img src=x onerror=alert(1)>", ownedBy: "alpha" },
      { id: "c", name: "C", ownedBy: "" },
      { id: "img", name: "Image", ownedBy: "alpha", hidden: true },
    ];
    const groups = UI.groupModels(models);
    expect(groups.map((g: any) => [g.label, g.models.length, g.hidden])).toEqual([["alpha", 1, false], ["zeta", 1, false], ["기타", 1, false], ["채팅용이 아닌 모델", 1, true]]);
    expect(UI.modelTags(models[0])).toEqual(["200K", "이미지", "추론"]);
    expect([...UI.filterModels(models, "ALPHA")].sort()).toEqual(["a", "img"]);
    expect([...UI.filterModels(models, "")].length).toBe(4);
    const t0 = performance.now();
    UI.filterModels(Array.from({ length: 2000 }, (_, i) => ({ id: `m${i}`, name: "x".repeat(50), ownedBy: "o" })), "q".repeat(100000));
    expect(performance.now() - t0).toBeLessThan(1000);
    // (the model list itself is React since Stage 8.7h, names as text: tests/web-providers.test.tsx)
    const st = UI.providerStatus({ modelCount: 3, fetchedAt: Date.now(), keyStored: true, source: "stored" });
    expect([st.meta, st.keyPlaceholder, st.level]).toEqual(["모델 3개 · 방금 불러옴", "저장된 키 사용 중", "ok"]);
    expect(UI.providerStatus({ source: "env", envVar: "K", keyStored: true }).keyHint).toContain("환경 변수 K");
    expect(UI.lockText("flag", "m")).toContain("--model");
    // (Settings > Providers: web/features/providers since Stage 8.7h; Stage 11.7g, D585: its source lines went) the key
    // cleared from its field after a save, never in storage, the console, the page or the store: tests/web-providers.test.tsx
    // "the CLIProxyAPI card: the address and the write-only key; ..."
  });
});
