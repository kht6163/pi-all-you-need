// Prompt cache warming (Stage 3.9w, D181): src/cache-keeper.ts. The keeper's decision with a fake clock and a fake
// model (when it refreshes, the cost comparison, the stop conditions: run end, age cap, a changed payload, a late timer,
// a newer request, the switch and PIAYN_CACHE_KEEPER=off, a token limit), the pure helpers (lifetimes, rates, the payload
// hash, the usage it adds to pi.usage, the spend check), and a test server whose stub "stub-cache" model (registry.ts,
// PIAYN_STUB_CACHE_TTL: an Anthropic-like model with a price and a 10.5 s cache, so a refresh is due 0.5 s after a
// request) waits on a slow bash call: the refresh is counted in the session's usage, and nothing with the switch off.
// Run: bun test tests/cache-keeper.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { evaluateCacheWarming, getCacheWarmingDelayMs } from "@earendil-works/pi-ai";
import { addUsageTo, ANTHROPIC_PROMPT_CACHE, CACHE_KEEPER_EXTENSION, CacheKeeper, envOff, MAX_AGE_MS, payloadHash, ratesFor, spendAllows, ttlOf, warmingModel, type KeeperDeps } from "../src/cache-keeper.ts";
import { extensions } from "../src/features/extensions.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { hostGitFor } from "./helpers/git.ts";
import { client, waitReply, type Client } from "./helpers/http.ts";
import { NO_CACHE_KEEPER, startServer, TEST_PROJECT, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-cache-keeper-");
const SONNET = { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 };

describe("helpers", () => {
  test("the switch: cache-keeper at 46, on by default; PIAYN_CACHE_KEEPER=off; test servers start with it off", () => {
    expect(extensions.get(CACHE_KEEPER_EXTENSION)).toEqual({ id: "cache-keeper", order: 46, default: true });
    expect([envOff({}), envOff({ PIAYN_CACHE_KEEPER: "off" }), envOff({ PIAYN_CACHE_KEEPER: "on" })]).toEqual([false, true, false]);
    expect(NO_CACHE_KEEPER).toEqual({ PIAYN_CACHE_KEEPER: "off" });
  });
  test("(pi-ai's) refresh delay: 90% of the lifetime, at least 10 s before its end; the 1h tier falls after the 30-minute cap", () => {
    expect([getCacheWarmingDelayMs(300_000), getCacheWarmingDelayMs(10_500), getCacheWarmingDelayMs(10_000)]).toEqual([270_000, 500, undefined]);
    expect(getCacheWarmingDelayMs(3_600_000)! >= MAX_AGE_MS).toBe(true); // the 1h tier is never started
    expect(MAX_AGE_MS).toBe(30 * 60_000);
  });
  test("warmingModel: what pi-ai's decision reads — the rates at the prompt's size (or the price list's), the lifetimes; none without a price", () => {
    const tiered = { id: "m", api: "anthropic-messages", cost: { ...SONNET, tiers: [{ inputTokensAbove: 200_000, input: 6, output: 22.5, cacheRead: 0.6, cacheWrite: 7.5 }] } };
    expect(warmingModel(tiered, undefined, 1000)).toMatchObject({ id: "m", cost: SONNET, promptCache: ANTHROPIC_PROMPT_CACHE });
    expect(warmingModel(tiered, undefined, 250_000).cost).toEqual({ input: 6, output: 22.5, cacheRead: 0.6, cacheWrite: 7.5 });
    expect(warmingModel({ cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }, undefined, 10)).toBeUndefined();
    // pi-ai's numbers over it: the warm costs a read and one output token; a miss, a write instead of a read
    const d = evaluateCacheWarming(warmingModel(tiered, undefined, 100_000), 100_000, "streaming");
    expect(d.warmCost).toBeCloseTo((100_000 * 0.3 + 15) / 1e6, 12);
    expect(d.missCost).toBeCloseTo((100_000 * 3.45) / 1e6, 12);
    expect([d.continuationProbability, d.action]).toEqual([1, "warm"]);
    expect(evaluateCacheWarming(warmingModel({ cost: { ...SONNET, cacheWrite: 0 } }, undefined, 100_000), 100_000, "streaming").missCost).toBeCloseTo((100_000 * 2.7) / 1e6, 12); // no write rate: the input rate
  });
  test("lifetimes (ttlOf): the model's promptCache, Anthropic's for an anthropic-messages model without one, none otherwise; the request's env over the keeper's", () => {
    const pc = { api: "x", promptCache: { short: 300, long: 3600 } };
    expect([ttlOf(pc, {}, {}), ttlOf(pc, { cacheRetention: "long" }, {}), ttlOf(pc, {}, { PI_CACHE_RETENTION: "long" }), ttlOf(pc, { cacheRetention: "short" }, { PI_CACHE_RETENTION: "long" }), ttlOf(pc, { cacheRetention: "none" }, {})]).toEqual([300_000, 3_600_000, 3_600_000, 300_000, undefined]);
    expect([ttlOf(pc, { env: { PI_CACHE_RETENTION: "long" } }, {}), ttlOf(pc, { env: { PI_CACHE_RETENTION: "short" } }, { PI_CACHE_RETENTION: "long" })]).toEqual([3_600_000, 300_000]);
    expect(ttlOf({ api: "anthropic-messages" }, {}, {})).toBe(ANTHROPIC_PROMPT_CACHE.short * 1000); // CLIProxyAPI's Claude models
    expect([ttlOf({ api: "openai-completions" }, {}, {}), ttlOf({ api: "piayn-stub-api" }, {}, {}), ttlOf({ promptCache: { short: 0 } }, {}, {})]).toEqual([undefined, undefined, undefined]);
  });
  test("rates: the model's own (its tier by prompt size), else the price list's for a zero-cost model, else none", () => {
    const tiered = { cost: { ...SONNET, tiers: [{ inputTokensAbove: 200_000, input: 6, output: 22.5, cacheRead: 0.6, cacheWrite: 7.5 }] } };
    expect(ratesFor(tiered, undefined, 1000)).toEqual(SONNET);
    expect(ratesFor(tiered, undefined, 250_000)).toEqual({ input: 6, output: 22.5, cacheRead: 0.6, cacheWrite: 7.5 });
    const book = { isOn: () => true, priceFor: (p: string, m: string) => (p === "cliproxyapi" && m === "claude-x" ? { cost: SONNET, key: "anthropic/claude-x", how: "exact" } : undefined) };
    const zero = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    expect(ratesFor({ provider: "cliproxyapi", id: "claude-x", cost: zero }, book, 10)).toEqual(SONNET);
    expect([ratesFor({ provider: "cliproxyapi", id: "other", cost: zero }, book, 10), ratesFor({ cost: zero }, undefined, 10)]).toEqual([undefined, undefined]);
  });
  test("payload hash: key order and the output caps do not count; any other change does; no JSON: throws", () => {
    const a = payloadHash({ model: "m", max_tokens: 8000, messages: [{ role: "user", content: "hi" }], system: "s" });
    expect(payloadHash({ system: "s", messages: [{ content: "hi", role: "user" }], model: "m", max_tokens: 1 })).toBe(a);
    expect(payloadHash({ model: "m", messages: [{ role: "user", content: "hi" }], system: "s", generationConfig: { maxOutputTokens: 1 } })).not.toBe(a); // a field the request did not have
    expect(payloadHash({ model: "m", max_tokens: 1, messages: [{ role: "user", content: "hi!" }], system: "s" })).not.toBe(a);
    expect(payloadHash({ model: "m", max_tokens: 1, messages: [{ role: "user", content: "hi" }], system: "s", extra: undefined })).toBe(a);
    const loop: any = {}; loop.self = loop;
    expect(() => payloadHash(loop)).toThrow();
  });
  test("addUsageTo: adds as pi-durable's recordUsage does (numbers only, own keys, optional counters)", () => {
    const totals: Record<string, any> = {};
    const u = { input: 1, output: 1, cacheRead: 100, cacheWrite: 0, totalTokens: 102, cost: { input: 3e-6, output: 1.5e-5, cacheRead: 3e-5, cacheWrite: 0, total: 4.8e-5 } };
    addUsageTo(totals, "p/m", u);
    addUsageTo(totals, "p/m", { ...u, reasoning: 2, cacheWrite1h: undefined });
    addUsageTo(totals, "__proto__", u);
    expect(totals["p/m"]).toEqual({ input: 2, output: 2, cacheRead: 200, cacheWrite: 0, totalTokens: 204, reasoning: 2, cost: { input: 6e-6, output: 3e-5, cacheRead: 6e-5, cacheWrite: 0, total: 9.6e-5 } });
    expect(Object.getPrototypeOf(totals)).toBe(Object.prototype);
    expect(Object.hasOwn(totals, "__proto__")).toBe(true);
    expect(JSON.parse(JSON.stringify(totals))["p/m"].cacheWrite1h).toBeUndefined();
  });
  test("spendAllows: off: yes; limits not read yet: no; none: yes; a session or the day at its limit: no", () => {
    let on = true;
    const L: any = { limitsKnown: true, scanned: true, lim: { sessions: {} as Record<string, number> }, l: {} as any, hasLimits() { return Object.keys(this.lim.sessions).length > 0 || this.lim.daily; }, limits() { return this.lim; }, limitsFor() { return this.l; } };
    const ok = spendAllows(L, () => on);
    expect(ok("1")).toBe(true);
    L.lim.sessions["1"] = 10; L.l = { session: { used: 5, limit: 10 } };
    expect(ok("1")).toBe(true);
    L.l = { session: { used: 10, limit: 10 } };
    expect(ok("1")).toBe(false);
    on = false;
    expect(ok("1")).toBe(true);
    on = true;
    L.l = {}; L.scanned = false;
    expect(ok("1")).toBe(false); // a session limit, the links not scanned yet
    L.lim = { sessions: {}, daily: 100 }; L.l = { daily: { used: 100, limit: 100 } };
    expect(ok("2")).toBe(false);
    L.limitsKnown = false; L.lim = { sessions: {} };
    expect(ok("2")).toBe(false);
  });
});

// ---- the keeper with a fake clock and a fake model --------------------------------------------------------------------

/** A fake clock: timers run when `advance` passes them, in time order. */
function fakeClock() {
  let t = 1_000_000, seq = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    now: () => t,
    setTimer: (fn: () => void, ms: number) => { const id = ++seq; timers.set(id, { at: t + ms, fn }); return id as any; },
    clearTimer: (id: any) => { timers.delete(id); },
    pending: () => timers.size,
    /** Moves the clock on, running due timers and letting their promises settle. */
    async advance(ms: number) {
      const end = t + ms;
      for (;;) {
        const due = [...timers].filter(([, x]) => x.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        t = Math.max(t, due[1].at);
        due[1].fn();
        await settle();
      }
      t = end;
      await settle();
    },
  };
}
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

/** A fake model: each call hands its payload to onPayload (the context's text and max_tokens), and ends as told. */
function fakeModels() {
  const calls: { options: any; payload?: any }[] = [];
  let stop: string = "toolUse", extra = "";
  let prompt = 100_000;
  const models = {
    streamSimple(model: any, context: any, options: any) {
      const call: { options: any; payload?: any } = { options };
      calls.push(call);
      const result = (async () => {
        const payload = { model: model.id, max_tokens: options?.maxTokens ?? 8000, messages: context.messages, extra };
        try { await options?.onPayload?.(payload, model); call.payload = payload; } catch (e: any) {
          return { role: "assistant", content: [], provider: model.provider, model: model.id, stopReason: "error", errorMessage: String(e?.message ?? e), usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { total: 0 } } };
        }
        const warm = options?.maxTokens === 1;
        const usage = warm ? { input: 0, output: 1, cacheRead: prompt, cacheWrite: 0, totalTokens: prompt + 1, cost: { input: 0, output: 1.5e-5, cacheRead: 0.03, cacheWrite: 0, total: 0.030015 } }
          : { input: 10, output: 50, cacheRead: 0, cacheWrite: prompt, totalTokens: prompt + 60, cost: { total: 0.4 } };
        return { role: "assistant", content: [], provider: model.provider, model: model.id, stopReason: warm ? "length" : stop, usage };
      })();
      return { result: () => result, async *[Symbol.asyncIterator]() {} } as any;
    },
  };
  return { models, calls, warms: () => calls.filter((c) => c.options?.maxTokens === 1), set: (o: { stop?: string; extra?: string; prompt?: number }) => { if (o.stop) stop = o.stop; if (o.extra !== undefined) extra = o.extra; if (o.prompt !== undefined) prompt = o.prompt; } };
}

const MODEL = { id: "claude-fake", provider: "fake", api: "anthropic-messages", cost: SONNET, promptCache: { short: 300, long: 3600 } };
const CTX = { messages: [{ role: "user", content: "run the slow thing" }] };

function setup(over: Partial<KeeperDeps> = {}) {
  const clock = fakeClock(), fm = fakeModels();
  const recorded: any[] = [], logs: string[] = [];
  let run: string | undefined = "task-1", on = true;
  const k = new CacheKeeper({
    now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer, log: (l) => logs.push(l), env: {},
    enabled: () => on,
    conversationOf: async (sid) => (sid === "sess-1" ? "7" : undefined),
    runOf: async () => run,
    record: async (cid, m) => { recorded.push([cid, m.usage.totalTokens]); },
    ...over,
  });
  const models = k.wrap(fm.models);
  /** A real request of the run, as pi-durable makes it; resolves once the keeper has seen it end. */
  const request = async (o: any = {}) => { await (models as any).streamSimple(MODEL, CTX, { sessionId: "sess-1", ...o }).result(); await settle(); };
  return { k, clock, fm, recorded, logs, request, setRun: (r: string | undefined) => { run = r; }, setOn: (v: boolean) => { on = v; } };
}

describe("the keeper (fake clock, fake model)", () => {
  test("after a tool call it refreshes just before the cache expires, one output token, the same payload; each counted", async () => {
    const s = setup();
    await s.request();
    expect(s.k.status()).toMatchObject({ warming: 1, warms: 0 });
    await s.clock.advance(269_999);
    expect(s.fm.warms().length).toBe(0);
    await s.clock.advance(1);
    expect(s.fm.warms().length).toBe(1);
    const w = s.fm.warms()[0]!;
    expect([w.options.maxTokens, w.options.maxRetries, w.options.sessionId, w.options.signal instanceof AbortSignal]).toEqual([1, 0, "sess-1", true]);
    // (Stage 4.9a) Pi 1.5.1 continues Anthropic conversations as threads: a warm stays out of the thread
    expect([s.fm.calls[0]!.options?.disableContinuation, w.options.disableContinuation]).toEqual([undefined, true]);
    expect(payloadHash(w.payload)).toBe(payloadHash(s.fm.calls[0]!.payload)); // only max_tokens differs
    expect(s.recorded).toEqual([["7", 100_001]]);
    await s.clock.advance(270_000);
    expect([s.fm.warms().length, s.recorded.length]).toEqual([2, 2]);
    expect(s.k.status()).toMatchObject({ warming: 1, warms: 2, tokens: 200_002 });
    expect(s.k.status().spent).toBeCloseTo(0.06003, 9);
  });
  test("no refresh after an answer that did not end in a tool call, for an uncached request, a request without a session, a cheap prompt, an unknown price", async () => {
    const a = setup(); a.fm.set({ stop: "stop" }); await a.request();
    const b = setup(); await b.request({ cacheRetention: "none" });
    const c = setup(); await (c.k.wrap(c.fm.models) as any).streamSimple(MODEL, CTX, {}).result(); await settle();
    const d = setup(); await (d.k.wrap(d.fm.models) as any).streamSimple({ ...MODEL, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }, CTX, { sessionId: "sess-1" }).result(); await settle();
    const e = setup({ conversationOf: async () => undefined }); await e.request(); // no conversation: its usage could not be counted
    const f = setup(); await f.request({ reasoning: "high" }); // Anthropic budget thinking
    const g = setup(); await (g.k.wrap(g.fm.models) as any).streamSimple({ ...MODEL, promptCache: undefined, api: "openai-completions" }, CTX, { sessionId: "sess-1" }).result(); await settle();
    for (const s of [a, b, c, d, e, f, g]) { await s.clock.advance(MAX_AGE_MS); expect([s.k.status().warming, s.fm.warms().length]).toEqual([0, 0]); }
  });
  test("stops when the run ends (at the refresh, or at once on recheck) or another run took its place", async () => {
    const a = setup();
    await a.request();
    a.setRun(undefined);
    await a.clock.advance(270_000);
    expect([a.fm.warms().length, a.k.status().warming]).toEqual([0, 0]);
    const b = setup();
    await b.request();
    b.setRun("task-2");
    await b.k.recheck();
    expect([b.k.status().warming, b.clock.pending()]).toEqual([0, 0]);
    await b.clock.advance(270_000);
    expect(b.fm.warms().length).toBe(0);
  });
  test("stops after 30 minutes from the real request", async () => {
    const s = setup();
    await s.request();
    await s.clock.advance(MAX_AGE_MS + 300_000);
    expect(s.fm.warms().length).toBe(Math.floor((MAX_AGE_MS - 1) / 270_000)); // 6 refreshes, then the cap
    expect([s.k.status().warming, s.clock.pending()]).toEqual([0, 0]); // (no timer left: none after; not pi-ai's 60-minute cap, MAX_AGE_MS above)
  });
  test("stops when the prompt would no longer match the cache: nothing is sent, nothing counted", async () => {
    const s = setup();
    await s.request();
    s.fm.set({ extra: "a section changed" });
    await s.clock.advance(270_000);
    expect(s.fm.warms().length).toBe(1); // asked, refused in onPayload before it was sent
    expect(s.fm.warms()[0]!.payload).toBeUndefined();
    expect([s.recorded.length, s.k.status().warming, s.k.status().warms]).toEqual([0, 0, 0]);
    expect(s.logs.join("\n")).toContain("the prompt no longer matches the cache");
    await s.clock.advance(MAX_AGE_MS);
    expect(s.fm.warms().length).toBe(1);
  });
  test("nobody past a token limit gets one (read before each refresh)", async () => {
    let ok = true;
    const s = setup({ allowed: (cid) => cid === "7" && ok });
    await s.request();
    await s.clock.advance(270_000);
    expect(s.fm.warms().length).toBe(1);
    ok = false;
    await s.clock.advance(270_000);
    expect([s.fm.warms().length, s.k.status().warming]).toEqual([1, 0]);
    expect(s.logs.at(-1)).toContain("a token limit is reached");
    const t = setup(); t.k.setAllowed(() => false);
    await t.request(); await t.clock.advance(270_000);
    expect(t.fm.warms().length).toBe(0);
  });
  test("the switch off, PIAYN_CACHE_KEEPER=off: nothing starts; turned off while waiting: it stops", async () => {
    const a = setup(); a.setOn(false); await a.request();
    const b = setup({ env: { PIAYN_CACHE_KEEPER: "off" } }); await b.request();
    for (const s of [a, b]) { expect(s.k.status().warming).toBe(0); await s.clock.advance(MAX_AGE_MS); expect(s.fm.warms().length).toBe(0); }
    const c = setup(); await c.request(); c.setOn(false);
    await c.clock.advance(270_000);
    expect([c.fm.warms().length, c.k.status().warming]).toEqual([0, 0]);
  });
  test("a newer real request replaces the entry; a late timer (the machine slept) drops it; close stops everything", async () => {
    const a = setup();
    await a.request();
    await a.clock.advance(100_000);
    await a.request();
    await a.clock.advance(200_000); // 270 s after the first, 200 s after the second: nothing yet
    expect(a.fm.warms().length).toBe(0);
    await a.clock.advance(70_000);
    expect(a.fm.warms().length).toBe(1);
    // a timer that fires much later than due: the entry has expired, a refresh would write it again
    const clock = fakeClock();
    let fire: (() => void) | undefined;
    const late = new CacheKeeper({ now: clock.now, setTimer: (fn) => { fire = fn; return 1 as any; }, clearTimer: () => {}, env: {}, enabled: () => true, conversationOf: async () => "7", runOf: async () => "task-1", record: async () => {} });
    const fm = fakeModels();
    await (late.wrap(fm.models) as any).streamSimple(MODEL, CTX, { sessionId: "s" }).result(); await settle();
    await clock.advance(300_000);
    fire!(); await settle();
    expect([fm.warms().length, late.status().warming]).toEqual([0, 0]);
    const c = setup();
    await c.request();
    await c.k.close();
    expect([c.k.status().warming, c.clock.pending()]).toEqual([0, 0]);
    await c.request();
    expect(c.k.status().warming).toBe(0);
  });
  // (Stage 10.4e, D492) pi-ai's cache-warming decides: a refresh goes out when it is expected to save at least $0.05
  // (CACHE_WARMING_MINIMUM_EXPECTED_SAVINGS) with the next request certain ("streaming"); piayn keeps its 30-minute cap
  // (not pi-ai's 60), warms only after a tool call and never an idle session
  test("pi-ai's decision: $0.05 at least (Sonnet: 15,878 prompt tokens), a 10k prompt (or a few tokens) is not warmed, not even armed, 20k is", async () => {
    // (the fake request's prompt: its cache write plus 10 input tokens) [armed at once, refreshes after 270 s]
    const at = async (promptTokens: number) => { const s = setup(); s.fm.set({ prompt: promptTokens - 10 }); await s.request(); const armed = s.k.status().warming; await s.clock.advance(270_000); return [armed, s.fm.warms().length]; };
    // (P x (3.75 - 0.30) - (P x 0.30 + 15)) / 1e6 >= 0.05  <=>  P >= 15,877.8
    expect([await at(13), await at(10_000), await at(15_877), await at(15_878), await at(20_000)]).toEqual([[0, 0], [0, 0], [0, 0], [1, 1], [1, 1]]);
  });
  test("a CLIProxyAPI Claude model (cost 0, no promptCache) is priced from the list and gets Anthropic's 5 minutes; a model without lifetimes is never warmed", async () => {
    const book = { isOn: () => true, priceFor: (p: string, m: string) => (p === "cliproxyapi" && m === "claude-x" ? { cost: SONNET, key: "anthropic/claude-x", how: "exact" } : undefined) };
    const zero = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    const go = async (model: any) => {
      const s = setup({ prices: book as any }); s.fm.set({ prompt: 20_000 });
      await (s.k.wrap(s.fm.models) as any).streamSimple(model, CTX, { sessionId: "sess-1" }).result(); await settle();
      await s.clock.advance(269_999); const before = s.fm.warms().length;
      await s.clock.advance(1); return [before, s.fm.warms().length];
    };
    expect(await go({ id: "claude-x", provider: "cliproxyapi", api: "anthropic-messages", cost: zero })).toEqual([0, 1]);
    expect(await go({ id: "gpt-x", provider: "openai", api: "openai-completions", cost: SONNET })).toEqual([0, 0]);
  });
  test("a refresh that fails stops the warming; its usage is still counted when the provider reported some", async () => {
    const s = setup();
    const k = new CacheKeeper({ now: s.clock.now, setTimer: s.clock.setTimer, clearTimer: s.clock.clearTimer, env: {}, enabled: () => true, conversationOf: async () => "7", runOf: async () => "t", record: async (_c, m) => { s.recorded.push(m.stopReason); } });
    let n = 0;
    const fm = { streamSimple: (m: any, c: any, o: any) => { const r = (async () => { await o?.onPayload?.({ c, max_tokens: o.maxTokens }, m); n++; return n === 1 ? { stopReason: "toolUse", usage: { input: 0, output: 5, cacheRead: 0, cacheWrite: 100_000, totalTokens: 100_005, cost: { total: 0.4 } } } : { stopReason: "error", usage: { input: 0, output: 0, cacheRead: 100_000, cacheWrite: 0, totalTokens: 100_000, cost: { total: 0.03 } } }; })(); return { result: () => r } as any; } };
    await (k.wrap(fm) as any).streamSimple(MODEL, CTX, { sessionId: "s" }).result(); await settle();
    await s.clock.advance(270_000);
    expect([s.recorded, k.status().warming, k.status().warms]).toEqual([["error"], 0, 1]);
  });
});

// ---- a test server: a long tool call with the stub-cache model -------------------------------------------------------

describe("over HTTP: a slow tool call with an Anthropic-like stub model", () => {
  let srv: Srv, c: Client;
  const KEY = "stub-cache-key-0123456789abcdef";
  beforeAll(async () => {
    srv = await startServer({
      home: join(tmp, "home"), seedProject: true,
      env: { ...NO_CACHE_KEEPER, PIAYN_CACHE_KEEPER: "on", PIAYN_STUB_PROVIDERS: "1", PIAYN_STUB_KEY: KEY, PIAYN_STUB_CACHE_TTL: "10.5" },
      args: ["--model", "stub-cache/stub-cache-model"],
    });
    c = client(srv.base);
  }, 40_000);
  afterAll(() => srv?.stop());
  const run = async () => {
    const id = (await c.post("/api/sessions", { projectId: TEST_PROJECT })).j.id;
    expect((await c.post(`/api/sessions/${id}/messages`, { text: "STUB_BASH:sleep 1.4" })).status).toBe(202);
    const { state } = await waitReply(c, id, "tool finished", 20_000);
    return { id, state };
  };

  test("refreshed while the tool ran, counted in the session's usage and spend; none with the switch off", async () => {
    // the switch off: the same run, no refresh
    expect((await c.post("/api/extensions", { id: "cache-keeper", on: false })).status).toBe(200);
    const off = await run();
    expect((await c.post("/api/extensions", { id: "cache-keeper", on: null })).status).toBe(200);
    const on = await run();
    const offTokens = Number(off.state.usage?.input ?? 0) + Number(off.state.usage?.output ?? 0) + Number(off.state.usage?.cacheRead ?? 0) + Number(off.state.usage?.cacheWrite ?? 0);
    const onTokens = Number(on.state.usage?.input ?? 0) + Number(on.state.usage?.output ?? 0) + Number(on.state.usage?.cacheRead ?? 0) + Number(on.state.usage?.cacheWrite ?? 0);
    // the log line of the wait (written when it stopped: the run ended)
    let line = "";
    for (let i = 0; i < 200 && !line; i++) { line = srv.log().split("\n").find((l) => l.includes(`cache keeper: session ${on.id}:`)) ?? ""; if (!line) await Bun.sleep(20); }
    const n = Number(/(\d+) refresh/.exec(line)?.[1] ?? 0);
    expect(n).toBeGreaterThanOrEqual(1);
    expect(srv.log()).not.toContain(`cache keeper: session ${off.id}:`);
    // each refresh: a cache read of the whole prompt and one output token, on top of the same run's usage
    expect(onTokens).toBeGreaterThan(offTokens);
    // the spend view (the ledger books pi.usage) shows it, priced at the model's rates
    let s: any;
    for (let i = 0; i < 250; i++) { s = (await c.get(`/api/sessions/${on.id}/spend`)).j; if (s.used === onTokens) break; await Bun.sleep(20); }
    expect(s.used).toBe(onTokens);
    const offSpend = (await c.get(`/api/sessions/${off.id}/spend`)).j;
    expect(offSpend.used).toBe(offTokens);
    expect(s.models[0].costMicro).toBeGreaterThan(offSpend.models[0].costMicro);
  }, 30_000);
});

// (Stage 12.8a, D660; src/stable-request.ts) Over HTTP with the stub-cache model (a 10-minute cache here, so no request
// of the test comes after it expired): what each request carried (STUB_PROMPT, src/stub-models.ts stubCacheProvider).
describe("over HTTP: the head as at the last redraw (stub-cache)", () => {
  let srv: Srv, c: Client;
  const KEY = "stub-cache-key-0123456789abcdef";
  const HOME = join(tmp, "home-head"), ROOT = join(HOME, "workspace");
  beforeAll(async () => {
    // (Stage 12.8b) the seeded project a git repository with a commit: the session gets a worktree, then loses it
    mkdirSync(ROOT, { recursive: true });
    const git = hostGitFor(join(tmp, "git-home"));
    mkdirSync(join(tmp, "git-home"), { recursive: true });
    writeFileSync(join(ROOT, "a.txt"), "a\n");
    git(ROOT, ["init", "-q"]);
    git(ROOT, ["add", "-A"]);
    git(ROOT, ["commit", "-q", "-m", "init"]);
    srv = await startServer({
      home: HOME, seedProject: true,
      env: { ...NO_CACHE_KEEPER, PIAYN_STUB_PROVIDERS: "1", PIAYN_STUB_KEY: KEY, PIAYN_STUB_CACHE_TTL: "600" },
      args: ["--model", "stub-cache/stub-cache-model"],
    });
    c = client(srv.base);
  }, 40_000);
  afterAll(() => srv?.stop());

  test("a section patch keeps the bytes; plan mode, the goal and the cwd are notes at once; a switched-off tool's call is refused, a compaction redraws", async () => {
    const made = await c.post("/api/sessions", { projectId: TEST_PROJECT, worktree: true });
    expect(made.status).toBe(201);
    const id = made.j.id;
    let n = 0;
    const probe = async () => {
      const k = ++n;
      expect((await c.post(`/api/sessions/${id}/messages`, { text: `STUB_PROMPT:${k}` })).status).toBe(202);
      const { text } = await waitReply(c, id, `prompt ${k}=`, 20_000);
      return JSON.parse(text.slice(text.indexOf("=") + 1)) as { head: string; keys: string[]; msgs: string[]; notes: string[] };
    };
    /** b's messages begin with all of a's and its head is a's: b continues a to its end. */
    const continues = (a: any, b: any) => b.head === a.head && a.msgs.every((m: string, i: number) => b.msgs[i] === m);
    const p0 = await probe();
    expect(p0.keys).not.toContain("instructions");
    // C1: a section that is not a rule (the session's instructions) waits; the bytes go on
    expect((await c.post(`/api/sessions/${id}/instructions`, { text: "Answer in haiku." })).status).toBe(200);
    const p1 = await probe();
    expect(continues(p0, p1)).toBe(true);
    expect(p1.notes).toEqual([]);
    // C2: plan mode comes in the next request as a note, the bytes before it unchanged
    expect((await c.post(`/api/sessions/${id}/plan`, { on: true })).status).toBe(200);
    const p2 = await probe();
    expect(continues(p1, p2)).toBe(true);
    expect(p2.notes).toHaveLength(1);
    expect(p2.notes[0]).toStartWith(`[note] The system prompt's "plan_mode" part is now:\n<plan_mode>`);
    // (Stage 12.8b) the goal set and dropped: a note each in the next request (in plan mode: no goal check ends it)
    expect((await c.post(`/api/sessions/${id}/goal`, { command: "true" })).status).toBe(200);
    const g1 = await probe();
    expect(continues(p2, g1)).toBe(true);
    expect(g1.notes.slice(1)).toHaveLength(1);
    expect(g1.notes[1]).toStartWith(`[note] The system prompt's "goal" part is now:\n`);
    expect(g1.notes[1]).toContain("This session has a goal: `true` must pass");
    expect((await c.post(`/api/sessions/${id}/goal`, { clear: true })).j.changed).toBe(true);
    const g2 = await probe();
    expect(continues(g1, g2)).toBe(true);
    expect(g2.notes.slice(2)).toEqual([`[note] The system prompt's "goal" part no longer applies.`]);
    // (Stage 12.8b) the worktree removed: the next request says the cwd is the project root now
    expect((await c.del(`/api/sessions/${id}/worktree`)).status).toBe(200);
    const w = await probe();
    expect(continues(g2, w)).toBe(true);
    expect(w.notes.slice(3)).toHaveLength(1);
    expect(w.notes[3]).toStartWith(`[note] The system prompt's "cwd" part is now:\n`);
    expect(w.notes[3]).toContain(ROOT);
    expect(w.notes[3]).not.toContain(".piayn/worktrees");
    expect((await c.post(`/api/sessions/${id}/plan`, { on: false })).status).toBe(200);
    // C5: a tool switched off stays listed (the head) and its call is refused
    expect((await c.post("/api/extensions", { id: "session-history", on: false })).status).toBe(200);
    try {
      expect((await c.post(`/api/sessions/${id}/messages`, { text: 'STUB_TOOL:session_history {"action":"list"}' })).status).toBe(202);
      const { text } = await waitReply(c, id, "tool finished", 20_000);
      expect(text).toContain("Tool session_history is not available");
      const p3 = await probe();
      expect(continues(w, p3)).toBe(true);
      // C3: a compaction redraws: the head of that moment (the instructions in it)
      expect((await c.post(`/api/sessions/${id}/messages`, { text: `STUB_BIG:${"lorem ipsum dolor sit amet ".repeat(4000)}` })).status).toBe(202);
      await waitReply(c, id, "", 20_000);
      expect((await c.post(`/api/sessions/${id}/compact`, {})).j.outcome).toBe("done");
      const p4 = await probe();
      expect(p4.head).not.toBe(p0.head);
      expect(p4.keys).toContain("instructions");
      expect(p4.keys).not.toContain("plan_mode");
    } finally { expect((await c.post("/api/extensions", { id: "session-history", on: null })).status).toBe(200); }
  }, 60_000);
});
