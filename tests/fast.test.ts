// Fast and Ultra Fast (Stage 10.4s, D505; src/fast.ts): which models take a tier (src/provider.ts mapCatalog's `fast`),
// the request body a run sends (the hook over CLIProxyAPI's real pi-ai provider and a scripted model server on
// 127.0.0.1: +26 bytes first in the body, nothing else changed), what it costs (src/models.ts pricingModels: models.dev's
// fast price, else pi-ai's multiplier; Ultra Fast at Fast's, an estimate), what the answer's speed carries
// (responseSpeed `fast`), and the session route (GET / POST /api/sessions/<id>/speed). No real CLIProxyAPI, no key.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createModels } from "@earendil-works/pi-ai/models";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai/utils/event-stream";
import { fastRates, speedFor, takesTier, tierRequest, watchTier, withTier } from "../src/fast.ts";
import { buildCliproxyProvider, PRICE_FIELD, pricingModels, responseSpeed, timingModels } from "../src/models.ts";
import { extractPrices, indexTable, matchPrice } from "../src/prices.ts";
import { mapCatalog } from "../src/provider.ts";
import { tmpHome } from "./helpers/env.ts";
import { callSites, propOf, shape } from "./helpers/ts-calls.ts";
import { client, type Client } from "./helpers/http.ts";
import { openaiStream, scriptedModels } from "./helpers/request-bytes.ts";
import { startServer, TEST_PROJECT, type Srv } from "./helpers/server.ts";

const api = (speed?: string) => async () => ({ title: "", createdAt: 1, updatedAt: 1, ...(speed ? { speed } : {}) });

describe("which models take a tier, and the body", () => {
  test("mapCatalog: fast only when the rich list's service_tiers is a non-empty array", () => {
    const plain = { data: ["gpt-a", "gpt-b", "gpt-c", "claude-x"].map((id) => ({ id, owned_by: id.startsWith("claude") ? "anthropic" : "openai" })) };
    const rich = { models: [{ slug: "gpt-a", service_tiers: ["priority", "ultrafast"] }, { slug: "gpt-b", service_tiers: [] }, { slug: "claude-x", service_tiers: ["priority"] }] };
    const ms = mapCatalog(plain, rich, "http://127.0.0.1:9", "$K").json.providers.cliproxyapi.models;
    const fast = Object.fromEntries(ms.map((m: any) => [m.id, m.fast]));
    expect(fast).toEqual({ "gpt-a": true, "gpt-b": undefined, "gpt-c": undefined, "claude-x": true });
  });
  test("withTier puts the tier first; speedFor / takesTier: only CLIProxyAPI's fast models, only a known speed", () => {
    expect(JSON.stringify(withTier({ model: "m", service_tier: "flex", stream: true }, "priority"))).toBe('{"service_tier":"priority","model":"m","stream":true}');
    expect(withTier("x", "priority")).toBe("x");
    const m = { provider: "cliproxyapi", id: "g", fast: true };
    expect([takesTier(m), takesTier({ ...m, fast: undefined }), takesTier({ ...m, provider: "openai" })]).toEqual([true, false, false]);
    expect([speedFor({ speed: "fast" }, m), speedFor({ speed: "ultrafast" }, m), speedFor({ speed: "warp" }, m), speedFor({}, m), speedFor({ speed: "fast" }, { ...m, fast: false })]).toEqual(["fast", "ultrafast", undefined, undefined, undefined]);
  });

  test("the hook over the real provider: standard sends the same bytes, Fast +26 bytes first, Ultra Fast +27; Claude, a model without tiers: unchanged", async () => {
    const srv = scriptedModels();
    process.env.PIAYN_FAST_TEST_KEY = "fake-test-key";
    try {
      const reg: any = createModels();
      reg.setProvider(buildCliproxyProvider({ baseUrl: `${srv.base}/v1`, api: "openai-completions", apiKey: "$PIAYN_FAST_TEST_KEY", models: [
        { id: "gpt-fast", reasoning: true, fast: true }, { id: "gpt-plain" },
        { id: "claude-x", api: "anthropic-messages", baseUrl: srv.base },
      ] } as any));
      const body = async (id: string, speed?: string) => {
        const model = reg.getModel("cliproxyapi", id);
        srv.queue.push(openaiStream([{ role: "assistant", content: "ok" }]));
        const from = srv.bodies.length;
        const onPayload = async (payload: unknown, m: any) => (await tierRequest({ model: m, payload }, api(speed)))?.payload;
        const s = reg.streamSimple(model, { systemPrompt: "Be brief.", messages: [{ role: "user", content: "Hi.", timestamp: 1 }] }, { sessionId: "s1", onPayload });
        for await (const _ of s) { /* drain */ }
        await s.result();
        return srv.bodies[from]!.body;
      };
      const std = await body("gpt-fast"), fast = await body("gpt-fast", "fast"), ultra = await body("gpt-fast", "ultrafast");
      expect(fast).toBe(`{"service_tier":"priority",${std.slice(1)}`);
      expect(ultra).toBe(`{"service_tier":"ultrafast",${std.slice(1)}`);
      expect([fast.length - std.length, ultra.length - std.length]).toEqual([26, 27]);
      expect(await body("gpt-plain", "fast")).toBe(await body("gpt-plain"));
      expect(await body("claude-x", "fast")).not.toContain("service_tier");
    } finally {
      delete process.env.PIAYN_FAST_TEST_KEY;
      srv.stop();
    }
  });
  test("registered on the piayn extension's GenerationTask hooks (a run's request only: compaction and titles go standard)", () => {
    // (Stage 11.7b, D585: the calls as the parser reads them) tierRequest is called once, in a GenerationTask hook's
    // beforeProviderRequest, with the request and the session's meta (api.snapshot(SessionMeta, ...))
    const calls = callSites("src/agent.ts");
    const tier = calls.filter((c) => c.callee === "tierRequest");
    expect(tier.length).toBe(1);
    const hooks = calls.filter((c) => c.callee === "hook" && shape(c.args[0]) === "GenerationTask" && propOf(c.args[1], "beforeProviderRequest"));
    expect(hooks.length).toBe(1);
    const before = propOf(hooks[0]!.args[1], "beforeProviderRequest")!;
    expect(callSites(before).map((c) => [c.callee, shape(c.args[0])])).toEqual([["tierRequest", "request"], ["api.snapshot", "SessionMeta"]]);
  });
});

// ---- price and speed -------------------------------------------------------------------------------------------------

const prices = extractPrices({ openai: { models: {
  "gpt-6": { cost: { input: 1, output: 10 }, experimental: { modes: { fast: { cost: { input: 3, output: 30 } } } } },
  "gpt-5.4": { cost: { input: 1, output: 10 } }, "gpt-5.5": { cost: { input: 1, output: 10 } },
} } });
const idx = indexTable(prices.table);
const book = { isOn: () => true, priceFor: (p: string, id: string) => matchPrice(prices.table, idx, p, id) };
const usage = () => ({ input: 1_000_000, output: 100_000, cacheRead: 0, cacheWrite: 0, totalTokens: 1_100_000, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } });
/** A provider that sends its body through options.onPayload (as pi-ai does) and answers once. */
const fake = () => ({
  streamSimple(model: any, _ctx: any, options?: any) {
    const s = createAssistantMessageEventStream();
    void (async () => {
      await options?.onPayload?.({ model: model.id, stream: true }, model);
      await Bun.sleep(1);
      const m: any = { role: "assistant", content: [{ type: "text", text: "x" }], api: "openai-completions", provider: "cliproxyapi", model: model.id, usage: usage(), stopReason: "stop", timestamp: 1 };
      s.push({ type: "start", partial: { ...m, content: [] } } as any);
      s.push({ type: "text_delta", contentIndex: 0, delta: "x", partial: m } as any);
      s.push({ type: "done", reason: "stop", message: m } as any);
      s.end(m);
    })();
    return s;
  },
  stream(model: any, ctx: any, options?: any) { return this.streamSimple(model, ctx, options); },
});
const zero = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
const ask = async (id: string, speed?: string) => {
  const models: any = pricingModels(timingModels(fake()), book);
  const model = { provider: "cliproxyapi", id, fast: true, cost: zero };
  const onPayload = async (payload: unknown, m: any) => (await tierRequest({ model: m, payload }, api(speed)))?.payload;
  const s = models.streamSimple(model, { messages: [] }, { onPayload });
  for await (const _ of s) { /* drain */ }
  return s.result();
};

describe("what a Fast answer costs and shows", () => {
  test("models.dev's fast price; else ×2 (gpt-5.5 ×2.5), an estimate; Ultra Fast at Fast's price, an estimate; standard as before", async () => {
    const std = await ask("gpt-6");
    expect([std.usage.cost.total, std[PRICE_FIELD]]).toEqual([2, { src: "models.dev", key: "openai/gpt-6", how: "exact" }]);
    const f = await ask("gpt-6", "fast");
    expect(f.usage.cost.total).toBeCloseTo(6, 9);
    expect(f[PRICE_FIELD]).toEqual({ src: "models.dev", key: "openai/gpt-6", how: "exact", tier: "priority", fast: "fast" });
    const u = await ask("gpt-6", "ultrafast");
    expect(u.usage.cost.total).toBeCloseTo(6, 9);
    expect(u[PRICE_FIELD]).toMatchObject({ tier: "ultrafast", fast: "fast est." });
    const x2 = await ask("gpt-5.4", "fast");
    expect([x2.usage.cost.total, x2[PRICE_FIELD].fast]).toEqual([4, "fast×2 est."]);
    const x25 = await ask("gpt-5.5", "ultrafast");
    expect([x25.usage.cost.total, x25[PRICE_FIELD].fast]).toEqual([5, "fast×2.5 est."]);
    expect(fastRates({ cost: { ...zero, input: 1, tiers: [{ ...zero, input: 2, inputTokensAbove: 10 }] }, key: "openai/gpt-x", how: "exact" }, "priority").cost.tiers![0]!.input).toBe(4);
  });
  test("the answer's speed carries the tier asked for (none when standard); watchTier without onPayload: nothing", async () => {
    expect(responseSpeed(await ask("gpt-6", "fast"))?.fast).toBe("priority");
    expect(responseSpeed(await ask("gpt-6", "ultrafast"))?.fast).toBe("ultrafast");
    expect(responseSpeed(await ask("gpt-6"))?.fast).toBeUndefined();
    const o = { sessionId: "s" };
    const [same, tier] = watchTier(o);
    expect([same, tier()]).toEqual([o, undefined]);
  });
});

// ---- the route -------------------------------------------------------------------------------------------------------

describe("GET / POST /api/sessions/<id>/speed", () => {
  const home = tmpHome("piayn-fast-");
  let s: Srv, c: Client, id = "";
  beforeAll(async () => {
    s = await startServer({ home, seedProject: true });
    c = client(s.base);
    id = String((await c.post("/api/sessions", { projectId: TEST_PROJECT })).j.id);
  }, 40_000);
  afterAll(async () => { await s?.stop(); });

  test("standard by default; set, read back, back to standard; a bad value 400; a missing session 404; the stub's context has no speed", async () => {
    expect((await c.get(`/api/sessions/${id}/speed`)).j).toEqual({ speed: "standard" });
    let r = await c.post(`/api/sessions/${id}/speed`, { speed: "ultrafast" });
    expect([r.status, r.j.speed]).toEqual([200, "ultrafast"]);
    expect((await c.get(`/api/sessions/${id}/speed`)).j).toEqual({ speed: "ultrafast" });
    expect((await c.get(`/api/sessions/${id}/context`)).j.speed).toBeUndefined(); // (the stub's model takes no tier)
    r = await c.post(`/api/sessions/${id}/speed`, { speed: "warp" });
    expect([r.status, r.j.code]).toEqual([400, "bad_speed"]);
    r = await c.post(`/api/sessions/${id}/speed`, { speed: "standard" });
    expect([r.status, r.j.speed]).toEqual([200, "standard"]);
    expect((await c.get(`/api/sessions/${id}/speed`)).j).toEqual({ speed: "standard" });
    expect((await c.get("/api/sessions/999999/speed")).status).toBe(404);
  });
});
