// Estimated prices (Stage 3.4f, D105): src/prices.ts (models.dev list: numbers-only extraction, the vendor-only
// matcher, the price book's fetch / cache / switch), src/models.ts pricingModels (a zero-cost model's response priced at
// request time and stamped), src/agent.ts usageSummary.unpriced, src/features/prices.ts (/api/prices*). Offline: the
// list is the committed fixture tests/fixtures/models-dev-mini.json served by a loopback Bun.serve; nothing reaches
// models.dev. The agent-level test proves pi-durable stores the priced usage.cost in pi.usage (the ledger reads it).
// Run: bun test tests/prices.test.ts
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai/utils/event-stream";
import * as A from "../src/agent.ts";
import { maskingModels, PRICE_FIELD, priceMessage, pricingModels, timingModels, zeroCost } from "../src/models.ts";
import { candidates, createPriceBook, extractPrices, indexTable, matchPrice, MAX_TIERS, parseCost, PriceError, pricesUrl, PRICES_URL } from "../src/prices.ts";
import { cleanEnv, ROOT, tmpHome } from "./helpers/env.ts";
import { startServer, TEST_PROJECT, type Srv } from "./helpers/server.ts";
import { client, waitReply, type Client } from "./helpers/http.ts";
import { viewState } from "../src/durable-views.ts";

setDefaultTimeout(20_000); // (Stage 12.3y) twice its waits' longest cap (10 s, a helper's default when a cap is left out): a slow wait fails with its message, not bun's kill of the file's processes

cleanEnv();
const tmp = tmpHome("piayn-prices-");
const FIXTURE = readFileSync(join(ROOT, "tests/fixtures/models-dev-mini.json"), "utf8");
const fixture = extractPrices(JSON.parse(FIXTURE));
const idx = indexTable(fixture.table);
const match = (provider: string, id: string) => { const m = matchPrice(fixture.table, idx, provider, id); return m && [m.key, m.how]; };

// The fixture server: the list, its failures, and request counts per path.
let fx: ReturnType<typeof Bun.serve>;
const hits: Record<string, number> = {};
let gate: (() => void) | undefined; // /slow waits for it
beforeAll(() => {
  fx = Bun.serve({
    port: 0, hostname: "127.0.0.1",
    async fetch(req) {
      const p = new URL(req.url).pathname;
      hits[p] = (hits[p] ?? 0) + 1;
      if (p === "/api.json") return new Response(FIXTURE, { headers: { "content-type": "application/json" } });
      if (p === "/slow") { await new Promise<void>((r) => { gate = r; }); return new Response(FIXTURE); }
      if (p === "/redirect") return new Response(null, { status: 302, headers: { location: "/api.json" } });
      if (p === "/missing") return new Response("no", { status: 404 });
      if (p === "/small") return new Response(JSON.stringify({ openai: { models: { "gpt-5.2": { cost: { input: 1, output: 2 } } } } }));
      if (p === "/notjson") return new Response("<html>", { headers: { "content-type": "text/html" } });
      if (p === "/streamed") { // no content-length: the cap counts the bytes as they come
        let n = 0;
        return new Response(new ReadableStream({ pull(c) { if (n++ < 40) c.enqueue(new TextEncoder().encode(" ".repeat(1024))); else c.close(); } }));
      }
      if (p === "/hang") return new Promise<Response>(() => {});
      return new Response("?", { status: 400 });
    },
  });
});
afterAll(() => { gate?.(); fx?.stop(true); });
const at = (p: string) => `http://127.0.0.1:${fx.port}${p}`;

describe("extractPrices: numbers and ids only", () => {
  test("the fixture's priced models are kept; hostile ids, rates and tiers are not; the fast mode is kept apart", () => {
    expect(fixture.count).toBeGreaterThanOrEqual(100); // padded: the book refuses fewer (bad_shape)
    expect([...fixture.table.keys()]).not.toContain("__proto__");
    expect([...fixture.table.get("hostile")!.keys()].sort()).toEqual(["constructor", "many-tiers", "other-tier"]); // ids that pass PRICE_ID (in a Map: no prototype)
    expect(fixture.table.get("hostile")!.get("many-tiers")!.s.tiers!.length).toBe(MAX_TIERS);
    expect(fixture.table.get("hostile")!.get("other-tier")!.s.tiers).toBeUndefined(); // a time tier, size 0 and 1.5 are dropped
    // every kept value is a number (names, docs, script text are gone)
    const leaves: unknown[] = [];
    const walk = (v: any) => { if (v && typeof v === "object") Object.values(v).forEach(walk); else leaves.push(v); };
    for (const ms of fixture.table.values()) for (const e of ms.values()) walk(e);
    expect(leaves.every((v) => typeof v === "number" && Number.isFinite(v) && v >= 0)).toBe(true);
    const sonnet = fixture.table.get("anthropic")!.get("claude-sonnet-5-5")!;
    expect(sonnet).toEqual({ s: { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5, tiers: [{ input: 4, output: 15, cacheRead: 0.4, cacheWrite: 5, inputTokensAbove: 200000 }] }, f: { input: 6, output: 30, cacheRead: 0, cacheWrite: 0 } });
    // context_over_200k: the older records' shortcut becomes one tier at 200k
    expect(fixture.table.get("anthropic")!.get("claude-sonnet-4-6")!.s.tiers).toEqual([{ input: 6, output: 22.5, cacheRead: 0.6, cacheWrite: 7.5, inputTokensAbove: 200000 }]);
  });
  test("parseCost refuses a present field with a bad value; one of input / output is enough", () => {
    for (const bad of [null, "x", [], { input: "1", output: 2 }, { input: -1, output: 2 }, { input: 1e9, output: 1 }, { input: 1, output: 2, cache_read: NaN }, { cache_read: 1 }])
      expect([JSON.stringify(bad), parseCost(bad)]).toEqual([JSON.stringify(bad), undefined]);
    expect(parseCost({ output: 3 })).toEqual({ input: 0, output: 3, cacheRead: 0, cacheWrite: 0 });
    expect(extractPrices(null).count + extractPrices([]).count + extractPrices("x").count).toBe(0);
  });
});

describe("the matcher: candidates, vendor-only", () => {
  test("real catalog id shapes find their vendor's price, and say how", () => {
    const table: Array<[string, [string, string] | undefined]> = [
      ["claude-opus-4-6", ["anthropic/claude-opus-4-6", "exact"]],
      ["openai/gpt-5.2", ["openai/gpt-5.2", "exact"]], // a vendor namespace is stripped, not a router
      ["devin/gpt-5-6-sol", ["openai/gpt-5.6-sol", "router+dot"]],
      ["devin/claude-sonnet-4-6-1m", ["anthropic/claude-sonnet-4-6", "router+1m"]],
      ["devin/model_claude_4_5_opus", ["anthropic/claude-opus-4-5", "router+legacy"]],
      ["devin/model_chat_gpt_4_1_2025_04_14", ["openai/gpt-4.1-2025-04-14", "router+legacy"]],
      ["gemini-3.6-flash-high", ["google/gemini-3.6-flash", "alias"]], // (Stage 10.4p: the alias table names it; before, "effort")
      ["gemini-3.6-flash-low", ["google/gemini-3.6-flash", "effort"]],
      ["gpt-5.2-20251201", ["openai/gpt-5.2", "date"]],
      ["devin/gemini-3-1-pro", ["google/gemini-3.1-pro-preview", "router+dot+preview"]],
      ["gemini-3-flash", ["google/gemini-3-flash-preview", "preview"]],
      ["devin/glm-5-2", ["zai/glm-5.2", "router+dot"]],
      ["devin/grok-4-7", ["xai/grok-4.7", "router+dot"]],
      ["kimi-k2.6", ["moonshotai/kimi-k2.6", "exact"]],
      ["DeepSeek-V4-Flash", ["deepseek/deepseek-v4-flash", "exact"]],
      // vendor-only: a reseller's price is never used, also when it is the only one
      ["gpt-5.2", ["openai/gpt-5.2", "exact"]],
      ["gpt-5-3-codex", undefined],
      ["grok-9", undefined],
      ["devin/swe-1-7", undefined],
      ["pad-001", undefined], // no vendor family
      ["__proto__", undefined],
      ["constructor", undefined],
    ];
    for (const [id, want] of table) expect([id, match("cliproxyapi", id)]).toEqual([id, want]);
    // a provider's own entry first (built-ins, the stub): exact by provider and id
    expect(match("piayn-stub", "stub")).toEqual(["piayn-stub/stub", "exact"]);
    expect(match("pad", "pad-001")).toEqual(["pad/pad-001", "exact"]);
    expect(match("hostile", "toString")).toBeUndefined();
    // the candidate order: exact, router, legacy, the strips, dot, preview
    expect(candidates("devin/gpt-5-6-sol-high")).toEqual([
      ["devin/gpt-5-6-sol-high", "exact"], ["gpt-5-6-sol-high", "router"], ["gpt-5-6-sol", "router+effort"],
      ["gpt-5.6-sol-high", "router+effort+dot"], ["gpt-5-6-sol-high-preview", "router+effort+preview"], ["gpt-5.6-sol-high-preview", "router+effort+dot+preview"],
      ["gpt-5.6-sol", "router+effort+dot"], ["gpt-5-6-sol-preview", "router+effort+preview"], ["gpt-5.6-sol-preview", "router+effort+dot+preview"],
    ]);
    expect(candidates("claude-sonnet-4-6").map(([c]) => c)).not.toContain("claude-sonnet-4.6"); // claude ids keep their dashes
  });

  // (Stage 10.4p, D503) the proxy's own ids whose billable model is known (pi-cliproxyapi-provider lib.ts MODEL_PRICE_ALIASES)
  test("the alias table: -agent and composer ids get their base model's price; an exact entry still wins", () => {
    const cost = (input: number) => ({ cost: { input, output: input * 2 } });
    const t = extractPrices({
      google: { models: { "gemini-3.1-pro-preview": cost(2), "gemini-3.5-flash": cost(0.5), "gemini-3.6-flash": cost(0.4) } },
      xai: { models: { "grok-4.3": cost(3), "grok-3-mini": cost(0.3) } },
    }).table;
    const ix = indexTable(t);
    const m = (id: string) => { const r = matchPrice(t, ix, "cliproxyapi", id); return r && [r.key, r.how]; };
    expect(["gemini-pro-agent", "gemini-3-flash-agent", "grok-composer-2.5-fast", "devin/gemini-pro-agent", "gemini-3.1-pro-low", "gemini-3.6-flash-high", "grok-3-mini", "GEMINI-PRO-AGENT"].map(m)).toEqual([
      ["google/gemini-3.1-pro-preview", "alias"], ["google/gemini-3.5-flash", "alias"], ["xai/grok-4.3", "alias"], ["google/gemini-3.1-pro-preview", "router+alias"],
      ["google/gemini-3.1-pro-preview", "alias"], ["google/gemini-3.6-flash", "alias"], ["xai/grok-3-mini", "exact"], ["google/gemini-3.1-pro-preview", "alias"],
    ]);
    // only a vendor's price, as for every candidate
    const r = extractPrices({ frogbot: { models: { "grok-4.3": cost(9) } } }).table;
    expect(matchPrice(r, indexTable(r), "cliproxyapi", "grok-composer-2.5-fast")).toBeUndefined();
  });
});

// ---- pricingModels -------------------------------------------------------------------------------------------------

const USAGE0 = Object.freeze({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: Object.freeze({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }) });
/**
 * A fake provider: each request answers with `make(model)` as the done event's message and result(). complete /
 * completeSimple are pi-ai's (models.js): `this.stream(...).result()` / `this.streamSimple(...).result()`, with `this`
 * the object they are called on (Stage 3.5o: a proxy that only traps the stream verbs never sees them).
 */
const fakeModels = (make: (model: any) => any, end: "done" | "error" = "done") => ({
  streamSimple(model: any) {
    const s = createAssistantMessageEventStream();
    const m = make(model);
    queueMicrotask(() => { s.push(end === "done" ? { type: "done", reason: "stop", message: m } as any : { type: "error", reason: "aborted", error: m } as any); s.end(m); });
    return s;
  },
  stream(model: any) { return this.streamSimple(model); },
  async complete(model: any, context: any, options?: any) { return this.stream(model, context, options).result(); },
  async completeSimple(model: any, context: any, options?: any) { return this.streamSimple(model, context, options).result(); },
  other: () => "kept",
});
const answer = (usage: any, extra: any = {}) => ({ role: "assistant", content: [{ type: "text", text: "x" }], api: "a", provider: "p", model: "m", usage, stopReason: "stop", timestamp: 1, ...extra });
const tokens = (input: number, output: number, cacheRead = 0, cacheWrite = 0) => ({ input, output, cacheRead, cacheWrite, totalTokens: input + output + cacheRead + cacheWrite, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } });
const book = (on = true) => ({ isOn: () => on, priceFor: (p: string, id: string) => (on ? matchPrice(fixture.table, idx, p, id) : undefined) });
const run = async (models: any, model: any) => {
  const s = models.streamSimple(model, { messages: [] });
  const events: any[] = [];
  for await (const e of s) events.push(e);
  return { events, result: await s.result() };
};

describe("pricingModels: a zero-cost model's response priced at request time", () => {
  test("priced from the book (tiers included), stamped; the done message and result() are the same priced object", async () => {
    const zero = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    const shared = tokens(1_000_000, 100_000, 50_000, 10_000);
    const m = pricingModels(fakeModels(() => answer(shared)), book());
    const { events, result } = await run(m, { provider: "cliproxyapi", id: "devin/claude-sonnet-5-5", cost: zero });
    expect(events.at(-1).message).toBe(result);
    // above 200k input tokens: the tier's rates (1.06M in = input + cacheRead + cacheWrite)
    expect(result.usage.cost.input).toBeCloseTo(4, 9);
    expect(result.usage.cost.output).toBeCloseTo(1.5, 9);
    expect(result.usage.cost.cacheRead).toBeCloseTo(0.02, 9);
    expect(result.usage.cost.cacheWrite).toBeCloseTo(0.05, 9);
    expect(result.usage.cost.total).toBeCloseTo(5.57, 9);
    expect(result[PRICE_FIELD]).toEqual({ src: "models.dev", key: "anthropic/claude-sonnet-5-5", how: "router" });
    expect(shared.cost.total).toBe(0); // the provider's usage object is not touched (faux shares one)
    // below the threshold: the standard rates
    const small = (await run(pricingModels(fakeModels(() => answer(tokens(1000, 1000))), book()), { provider: "cliproxyapi", id: "claude-sonnet-5-5", cost: zero })).result;
    expect(small.usage.cost.total).toBeCloseTo((2 * 1000 + 10 * 1000) / 1e6, 12);
    expect(m.other()).toBe("kept"); // the rest of the models object passes through
  });
  test("a catalog price is kept; an unknown model stays at $0 with src none; aborted answers are priced; off: untouched", async () => {
    const priced = (await run(pricingModels(fakeModels(() => answer({ ...tokens(10, 10), cost: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, total: 2 } })), book()), { provider: "anthropic", id: "claude-opus-4-6", cost: { input: 5, output: 25, cacheRead: 0, cacheWrite: 0 } })).result;
    expect([priced.usage.cost.total, priced[PRICE_FIELD]]).toEqual([2, { src: "catalog" }]);
    const unknown = (await run(pricingModels(fakeModels(() => answer(tokens(10, 10))), book()), { provider: "cliproxyapi", id: "devin/swe-1-7", cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } })).result;
    expect([unknown.usage.cost.total, unknown[PRICE_FIELD]]).toEqual([0, { src: "none" }]);
    // (Stage 5.0e, D264) an endpoint model the owner marked free: no models.dev estimate even when the book knows one
    const free = (await run(pricingModels(fakeModels(() => answer(tokens(1000, 1000))), book()), { provider: "cliproxyapi", id: "claude-sonnet-5-5", cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, piaynFree: true })).result;
    expect([free.usage.cost.total, free[PRICE_FIELD]]).toEqual([0, { src: "catalog" }]);
    const aborted = await run(pricingModels(fakeModels(() => answer(tokens(1_000_000, 0), { stopReason: "aborted" }), "error"), book()), { provider: "piayn-stub", id: "stub" });
    expect(aborted.events.at(-1).error.usage.cost.total).toBeCloseTo(1, 9); // $1 / Mtok input
    expect(aborted.result[PRICE_FIELD]).toEqual({ src: "models.dev", key: "piayn-stub/stub", how: "exact" });
    const off = (await run(pricingModels(fakeModels(() => answer(tokens(1_000_000, 0))), book(false)), { provider: "piayn-stub", id: "stub" })).result;
    expect([off.usage.cost.total, PRICE_FIELD in off]).toEqual([0, false]);
    // no book: the models object itself
    const bare = fakeModels(() => answer(USAGE0));
    expect(pricingModels(bare)).toBe(bare);
    // a message with no tokens or junk usage is stamped but not priced; the frozen shared usage is never written
    const z = priceMessage(answer(USAGE0), { src: "models.dev", key: "k", how: "exact" }, { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 });
    expect([z.usage, z[PRICE_FIELD].src]).toEqual([USAGE0, "models.dev"]);
    expect(priceMessage(answer({ input: "9", output: 1, cacheRead: 0, cacheWrite: 0 }), { src: "none" }, { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }).usage.cost).toBeUndefined();
    expect([zeroCost(undefined), zeroCost({ input: 0, output: 0 }), zeroCost({ input: 0, output: 0, tiers: [{ input: 1 }] }), zeroCost({ input: 0.1 })]).toEqual([true, true, false, false]);
  });
  test("a total the provider billed (totalFromProvider, pi-ai 1.5) stays the total; only the parts are estimated (Stage 4.7m)", async () => {
    const billed = { ...tokens(1_000_000, 0), cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.25, totalFromProvider: true } };
    const r = (await run(pricingModels(fakeModels(() => answer(billed)), book()), { provider: "piayn-stub", id: "stub" })).result;
    expect([r.usage.cost.total, r.usage.cost.totalFromProvider, r.usage.cost.input]).toEqual([0.25, true, 1]); // ($1 / Mtok input: the part)
    expect(billed.cost.total).toBe(0.25); // (the provider's object is not touched)
    // an estimate (false or absent) is priced as before
    const est = (await run(pricingModels(fakeModels(() => answer({ ...tokens(1_000_000, 0), cost: { ...tokens(0, 0).cost, total: 0.25, totalFromProvider: false } })), book()), { provider: "piayn-stub", id: "stub" })).result;
    expect([est.usage.cost.total, est.usage.cost.totalFromProvider]).toEqual([1, false]);
  });
  test("complete / completeSimple (PiP's and pi-durable's compaction summaries) are priced once; off: untouched (Stage 3.5o)", async () => {
    const stub = { provider: "piayn-stub", id: "stub" }; // zero cost: $1 / Mtok input in the fixture
    // the book is asked once per call: the complete trap prices, the inner stream verbs (this = the target) do not
    let asked = 0;
    const counted = { ...book(), priceFor: (p: string, id: string) => (asked++, book().priceFor(p, id)) };
    for (const verb of ["completeSimple", "complete"] as const) {
      asked = 0;
      const m = await (pricingModels(fakeModels(() => answer(tokens(1_000_000, 0))), counted) as any)[verb](stub, { messages: [] });
      expect([verb, m.usage.cost.total, m[PRICE_FIELD], asked]).toEqual([verb, expect.closeTo(1, 9), { src: "models.dev", key: "piayn-stub/stub", how: "exact" }, 1]);
      const off = await (pricingModels(fakeModels(() => answer(tokens(1_000_000, 0))), book(false)) as any)[verb](stub, { messages: [] });
      expect([verb, off.usage.cost.total, PRICE_FIELD in off]).toEqual([verb, 0, false]);
    }
    // the production chain (src/agent.ts): maskingModels traps completeSimple outside, timingModels lets it through
    const chained = await (maskingModels(pricingModels(timingModels(fakeModels(() => answer(tokens(2_000_000, 0)))), book())) as any).completeSimple(stub, { messages: [] });
    expect([chained.usage.cost.total, chained[PRICE_FIELD]?.src]).toEqual([expect.closeTo(2, 9), "models.dev"]);
    // a target whose completeSimple streams through the pricing proxy: the stream trap prices first, the complete trap
    // then sees a stamped message and leaves it (a book whose second answer differs shows a second pricing). The stream
    // is drained before returning so the stream trap's own last pricing (at its end) cannot paper over the second one.
    let calls = 0;
    const shifting = { isOn: () => true, priceFor: (p: string, id: string) => (calls++ === 0 ? book().priceFor(p, id) : { key: "second/price", how: "exact" as const, cost: { input: 5, output: 5, cacheRead: 0, cacheWrite: 0 } }) };
    const inner: any = fakeModels(() => answer(tokens(1_000_000, 0)));
    const proxy: any = pricingModels(inner, shifting);
    inner.completeSimple = async (model: any, context: any) => {
      const s = proxy.streamSimple(model, context);
      for await (const _ of s);
      return s.result();
    };
    const twice = await proxy.completeSimple(stub, { messages: [] });
    expect([twice.usage.cost.total, twice[PRICE_FIELD], calls]).toEqual([expect.closeTo(1, 9), { src: "models.dev", key: "piayn-stub/stub", how: "exact" }, 2]);
  });
  test("inside timingModels' chain both stamps land on the stored message", async () => {
    const m = pricingModels(timingModels(fakeModels(() => answer(tokens(2_000_000, 0)))), book());
    const { result } = await run(m, { provider: "piayn-stub", id: "stub" });
    expect(result.piaynTiming).toBeDefined();
    expect(result.usage.cost.total).toBeCloseTo(2, 9);
  });
});

// ---- the agent stores the priced cost (REQUIRED: the spend ledger reads pi.usage) ----------------------------------

describe("pi-durable stores the priced usage.cost (stub model)", () => {
  test("the stored pi.assistant message and pi.usage carry the estimate; it stays after a reopen without prices", async () => {
    const dir = join(tmp, "agent");
    mkdirSync(dir, { recursive: true });
    const dbPath = join(dir, "a.sqlite");
    const open = (prices?: any) => A.openAgent({ stub: true, dbPath, workspace: dir, shellPath: "/bin/sh", modelId: "x", log: () => {}, ...(prices ? { modelPrices: prices } : {}) });
    let agent = await open(book());
    agent.harness.resume();
    let id = "";
    let cost = 0;
    try {
      const c: any = await A.createSession(agent, dir);
      id = c.id;
      await A.sendMessage(c, "STUB_LONG:40", { whenBusy: "steer", choose: agent.chooseNext });
      await c.waitForIdle(A.context);
      const v = await viewState(c, A.context);
      const stored = v.value.entries.filter((e: any) => e.kind === "pi.assistant").at(-1).model[0];
      const ledger = v.value.docs["pi.usage"].models["piayn-stub/stub"];
      const summary: any = A.usageSummary(v.value);
      v.dispose?.();
      expect(stored[PRICE_FIELD]).toEqual({ src: "models.dev", key: "piayn-stub/stub", how: "exact" });
      const u = stored.usage;
      expect(u.input + u.output).toBeGreaterThan(0);
      expect(stored.usage.cost.total).toBeCloseTo((u.input * 1 + u.output * 2 + u.cacheRead * 0.1 + u.cacheWrite * 1.25) / 1e6, 12);
      expect(ledger.cost.total).toBeGreaterThan(0);
      expect(ledger.cost.total).toBeCloseTo(stored.usage.cost.total, 12); // one response: the ledger is its cost
      expect(summary.cost).toBeGreaterThan(0);
      expect(summary.unpriced).toBeUndefined();
      cost = ledger.cost.total;
    } finally {
      await agent.harness.close(A.context).catch(() => {});
      await agent.codemode.close().catch(() => {});
    }
    // reopened without a price book: the stored estimate is what it was (history is frozen), a new answer is not priced
    agent = await open();
    agent.harness.resume();
    try {
      const c: any = await A.getSession(agent, id);
      let v = await viewState(c, A.context);
      expect(v.value.docs["pi.usage"].models["piayn-stub/stub"].cost.total).toBe(cost);
      v.dispose?.();
      await A.sendMessage(c, "again", { whenBusy: "steer", choose: agent.chooseNext });
      await c.waitForIdle(A.context);
      v = await viewState(c, A.context);
      const last = v.value.entries.filter((e: any) => e.kind === "pi.assistant").at(-1).model[0];
      expect([PRICE_FIELD in last, last.usage.cost.total]).toEqual([false, 0]);
      expect(v.value.docs["pi.usage"].models["piayn-stub/stub"].cost.total).toBe(cost);
      v.dispose?.();
    } finally {
      await agent.harness.close(A.context).catch(() => {});
      await agent.codemode.close().catch(() => {});
    }
  }, 30000);
});

// ---- the price book -------------------------------------------------------------------------------------------------

describe("the price book: fetch, cache, switch", () => {
  let n = 0;
  const fresh = (o: Partial<Parameters<typeof createPriceBook>[0]> = {}) => {
    const dir = join(tmp, `book-${++n}`);
    mkdirSync(dir, { recursive: true });
    const logs: string[] = [];
    const b = createPriceBook({ file: join(dir, "prices.json"), log: (...a) => logs.push(a.join(" ")), url: at("/api.json"), ...o });
    return { b, logs, file: join(dir, "prices.json"), dir };
  };
  const code = async (p: Promise<unknown>) => { try { await p; return "ok"; } catch (e) { return e instanceof PriceError ? `${e.status} ${e.code}` : String(e); } };

  test("pricesUrl: models.dev by default, nothing in stub mode or with off; https:, or http: to loopback only", () => {
    expect([pricesUrl(undefined, false), pricesUrl("", false), pricesUrl(undefined, true), pricesUrl("off", false), pricesUrl("OFF", true)]).toEqual([{ url: PRICES_URL }, { url: PRICES_URL }, {}, {}, {}]);
    expect(pricesUrl("https://mirror.example/api.json", true)).toEqual({ url: "https://mirror.example/api.json" });
    for (const ok of ["http://127.0.0.1:9/x.json", "http://localhost:9/x", "http://[::1]:9/x"]) expect(pricesUrl(ok, true).url).toBeDefined();
    for (const bad of ["http://example.com/api.json", "http://10.0.0.1/x", "ftp://127.0.0.1/x", "file:///etc/passwd", "https://u:p@models.dev/api.json", "https://models.dev/api.json?x=1", "not a url"])
      expect([bad, pricesUrl(bad, false)]).toEqual([bad, { error: "bad_url" }]);
  });

  test("a fetch fills the table and data/prices.json (600); a new book reads it back, with the switch", async () => {
    const { b, file, logs } = fresh();
    expect(b.status()).toMatchObject({ on: true, fetchable: true, count: 0, refreshing: false });
    expect(b.lookup("piayn-stub", "stub")).toBeUndefined();
    const st = await b.refresh();
    expect(st).toMatchObject({ source: "models.dev", on: true, count: fixture.count, refreshing: false }); // the answer of a finished fetch
    expect(st.lastError).toBeUndefined();
    expect(typeof st.fetchedAt).toBe("number");
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(logs.some((l) => l.includes(`${fixture.count} priced models`))).toBe(true);
    expect(b.priceFor("cliproxyapi", "devin/gpt-5-6-sol")?.key).toBe("openai/gpt-5.6-sol");
    const saved = JSON.parse(readFileSync(file, "utf8"));
    expect([saved.v, saved.on, saved.count, saved.providers.openai["gpt-5.6-sol"].s]).toEqual([1, true, fixture.count, [4, 20, 0.4, 0, [[272000, 8, 30, 0.8, 0]]]]);
    b.setOn(false);
    expect(b.priceFor("cliproxyapi", "devin/gpt-5-6-sol")).toBeUndefined(); // off: nothing priced
    expect(b.lookup("cliproxyapi", "devin/gpt-5-6-sol")?.key).toBe("openai/gpt-5.6-sol"); // the list still says what it would be
    expect(await code(b.refresh())).toBe("409 prices_off");
    const again = createPriceBook({ file, url: at("/api.json") });
    expect(again.status()).toMatchObject({ on: false, count: fixture.count, fetchedAt: st.fetchedAt });
    expect(again.lookup("cliproxyapi", "devin/claude-sonnet-4-6-1m")).toEqual({ cost: fixture.table.get("anthropic")!.get("claude-sonnet-4-6")!.s, key: "anthropic/claude-sonnet-4-6", how: "router+1m" });
    // a broken cache is ignored (logged), the book starts empty and on
    writeFileSync(file, "{nope");
    const logs2: string[] = [];
    const broken = createPriceBook({ file, url: at("/api.json"), log: (...a) => logs2.push(a.join(" ")) });
    expect(broken.status()).toMatchObject({ on: true, count: 0 });
    expect(logs2.join("\n")).toContain("unreadable");
  });

  test("failures keep the old table and record lastError: redirect, http error, too large (declared and streamed), timeout, bad JSON, too few entries", async () => {
    let clock = 1_000_000;
    const { b, file } = fresh({ now: () => clock });
    await b.refresh();
    const before = b.status().fetchedAt;
    const cases: Array<[string, string, any]> = [
      ["/redirect", "502 redirect", {}], ["/missing", "502 http_error", {}], ["/api.json", "502 too_large", { maxBytes: 1000 }], ["/streamed", "502 too_large", { maxBytes: 20_000 }],
      ["/hang", "502 timeout", { timeoutMs: 150 }], ["/notjson", "502 bad_json", {}], ["/small", "502 bad_shape", {}],
    ];
    for (const [path, want, extra] of cases) {
      const other = createPriceBook({ file, url: at(path), now: () => clock, ...extra });
      clock += 61_000;
      expect([path, await code(other.refresh())]).toEqual([path, want]);
      expect(other.status()).toMatchObject({ count: fixture.count, fetchedAt: before, lastError: { code: want.split(" ")[1], at: clock } });
      expect(other.priceFor("piayn-stub", "stub")?.key).toBe("piayn-stub/stub"); // offline: the old table is used
      expect(JSON.parse(readFileSync(file, "utf8")).lastError.code).toBe(want.split(" ")[1]);
    }
    expect(hits["/redirect"]).toBe(1); // the 302 was not followed (its target would be a second /api.json hit)
  }, 20000);

  test("refresh: coalesced while one runs, at most once a minute (prices_busy), nothing without a source", async () => {
    let clock = 5_000_000;
    const { b } = fresh({ now: () => clock, url: at("/slow") });
    const before = hits["/slow"] ?? 0;
    const p1 = b.refresh(), p2 = b.refresh();
    expect(p2).toBe(p1);
    for (let i = 0; i < 100 && !gate; i++) await Bun.sleep(10);
    expect(b.status().refreshing).toBe(true);
    gate!(); gate = undefined;
    expect((await p1).refreshing).toBe(false);
    expect(hits["/slow"]! - before).toBe(1);
    clock += 30_000;
    expect(await code(b.refresh())).toBe("429 prices_busy");
    clock += 31_000;
    const p3 = b.refresh();
    for (let i = 0; i < 100 && !gate; i++) await Bun.sleep(10);
    gate!(); gate = undefined;
    expect(await code(p3)).toBe("ok");
    // the stub without a URL, "off" and a refused URL never fetch
    for (const o of [{ stub: true, url: undefined }, { url: "off" }, { url: "http://example.com/api.json" }]) {
      const { b: none, logs } = fresh(o);
      expect(none.status().fetchable).toBe(false);
      expect(await code(none.refresh())).toBe("409 prices_off");
      none.start(); none.close();
      if (o.url?.startsWith("http")) expect([none.status().lastError?.code, logs.join("\n")]).toEqual(["bad_url", expect.stringContaining("PIAYN_PRICES_URL refused")]);
    }
  });

  test("start: a fetch when the table is missing or a day old (an error waits an hour), none when fresh; close aborts", async () => {
    let clock = 9_000_000;
    const { b, file } = fresh({ now: () => clock, checkMs: 20 });
    const count = () => hits["/api.json"] ?? 0;
    let c0 = count();
    b.start();
    for (let i = 0; i < 200 && b.status().count === 0; i++) await Bun.sleep(10);
    expect(b.status().count).toBe(fixture.count);
    await Bun.sleep(80); // several looks: fresh, nothing fetched
    expect(count() - c0).toBe(1);
    clock += 24 * 3600_000; // a day later: one more
    c0 = count();
    for (let i = 0; i < 200 && count() === c0; i++) await Bun.sleep(10);
    for (let i = 0; i < 200 && b.status().refreshing; i++) await Bun.sleep(10);
    expect(b.status().fetchedAt).toBe(clock);
    b.close();
    // a stale table and a source that fails: one try, then the look waits an hour after the error
    const stale = createPriceBook({ file, url: at("/missing"), now: () => clock + 48 * 3600_000, checkMs: 20 });
    const m0 = hits["/missing"] ?? 0;
    stale.start();
    for (let i = 0; i < 200 && !stale.status().lastError; i++) await Bun.sleep(10);
    await Bun.sleep(80);
    expect(hits["/missing"]! - m0).toBe(1);
    stale.close();
    // close while a fetch hangs: it ends, nothing is written
    const { b: hung, file: hf } = fresh({ url: at("/hang") });
    const p = hung.refresh();
    await Bun.sleep(30);
    hung.close();
    expect(await code(p)).toMatch(/^502 (timeout|unreachable)$/);
    expect(existsSync(hf)).toBe(false);
  }, 20000);

  test("the looks' clock: a failure is retried at the next hourly look and a table at the look a day on (times stamped when a fetch ends); a recorded failure holds across a restart", async () => {
    // checkMs an hour: the interval never fires here; setOn(true) runs a look (start() ran the first). Each fetch takes 20 s.
    let clock = 50_000_000, calls = 0, ok = false;
    const slow: typeof fetch = (async () => { calls++; clock += 20_000; return ok ? new Response(FIXTURE) : new Response("no", { status: 404 }); }) as any;
    const settle = async (b: ReturnType<typeof createPriceBook>) => { for (let i = 0; i < 200 && b.status().refreshing; i++) await Bun.sleep(5); };
    const { b, file } = fresh({ now: () => clock, fetch: slow, checkMs: 3600_000 });
    const t0 = clock;
    b.start(); await settle(b);
    expect([calls, b.status().lastError]).toEqual([1, { code: "http_error", at: t0 + 20_000 }]);
    clock = t0 + 1000_000; b.setOn(true); await settle(b); // 16 min on: waits
    expect(calls).toBe(1);
    ok = true;
    clock = t0 + 3600_000; b.setOn(true); await settle(b); // the next hourly look (59 min 40 s after the failure): tries
    expect([calls, b.status().count, b.status().fetchedAt]).toEqual([2, fixture.count, t0 + 3600_000 + 20_000]);
    clock = t0 + 25 * 3600_000; b.setOn(true); await settle(b); // 24 looks on (23 h 59 min 40 s after the fetch): refetches
    expect(calls).toBe(3);
    b.close();
    // a failure in data/prices.json with a stale table: a server started a minute later does not fetch; two hours later it does
    ok = false;
    const failing = createPriceBook({ file, url: at("/api.json"), now: () => clock, fetch: slow, checkMs: 3600_000 });
    clock += 25 * 3600_000; failing.start(); await settle(failing); failing.close();
    const at0 = failing.status().lastError!.at;
    expect([calls, JSON.parse(readFileSync(file, "utf8")).lastError.at]).toEqual([4, at0]);
    for (const [later, want] of [[60_000, 4], [2 * 3600_000, 5]] as const) {
      clock = at0 + later;
      const restarted = createPriceBook({ file, url: at("/api.json"), now: () => clock, fetch: slow, checkMs: 3600_000 });
      restarted.start(); await settle(restarted); restarted.close();
      expect([later, calls]).toEqual([later, want]);
    }
  });
});

// ---- over HTTP (stub server with the fixture list) ------------------------------------------------------------------

describe("over HTTP: /api/prices and a priced stub session", () => {
  let srv: Srv, c: Client, home: string;
  beforeAll(async () => {
    home = join(tmp, "home");
    srv = await startServer({ home, seedProject: true, env: { HOME: join(tmp, "fake-home"), PIAYN_PRICES_URL: `http://127.0.0.1:${fx.port}/api.json` } });
    c = client(srv.base);
  }, 40_000);
  afterAll(() => srv?.stop());

  test("the list is fetched after listen; GET lists the stub model priced; the switch; refresh; bad bodies", async () => {
    let r: any;
    for (let i = 0; i < 300; i++) { r = await c.get("/api/prices"); if (r.j.status?.count > 0) break; await Bun.sleep(20); }
    expect(r.status).toBe(200);
    expect(r.j.status).toMatchObject({ source: "models.dev", on: true, fetchable: true, count: fixture.count });
    expect(r.j.models).toContainEqual({ provider: "piayn-stub", modelId: "stub", src: "models.dev", key: "piayn-stub/stub", how: "exact", rates: { input: 1, output: 2, cacheRead: 0.1, cacheWrite: 1.25 } });
    expect(r.j.counts.models).toBeGreaterThanOrEqual(1);
    expect(statSync(join(home, "data", "prices.json")).mode & 0o777).toBe(0o600);
    // refresh right after the start's fetch: busy; the switch off: prices_off; bad bodies and methods
    expect([(await c.post("/api/prices/refresh", {})).j.code]).toEqual(["prices_busy"]);
    r = await c.post("/api/prices", { on: false });
    expect([r.status, r.j.status.on]).toEqual([200, false]);
    r = await c.post("/api/prices/refresh", {});
    expect([r.status, r.j.code]).toEqual([409, "prices_off"]);
    for (const body of [{}, { on: "yes" }, [], "null"]) expect((await c.post("/api/prices", body)).j.code).toBe("prices_bad_body");
    expect((await c.call("/api/prices/refresh", { method: "GET" })).status).toBe(405);
    expect((await c.call("/api/prices", { method: "PUT", headers: { origin: srv.base, "content-type": "application/json" }, body: "{}" })).status).toBe(405);
    expect((await c.post("/api/prices", { on: true }, { "content-type": "application/json" })).status).toBe(403); // no Origin
    r = await c.post("/api/prices", { on: true });
    expect(r.j.status.on).toBe(true);
  });

  test("a stub session's answer is priced: the state's usage has the estimate; the switch off adds tokens, not cost", async () => {
    const sid = (await c.post("/api/sessions", { projectId: TEST_PROJECT })).j.id;
    await c.post(`/api/sessions/${sid}/messages`, { text: "hello prices" });
    const { state } = await waitReply(c, sid, "stub reply: hello prices");
    expect(state.usage.cost).toBeGreaterThan(0);
    expect(state.usage.cost).toBeCloseTo((state.usage.input * 1 + state.usage.output * 2 + state.usage.cacheRead * 0.1 + state.usage.cacheWrite * 1.25) / 1e6, 5); // (usageSummary rounds to 1e-6)
    await c.post("/api/prices", { on: false });
    await c.post(`/api/sessions/${sid}/messages`, { text: "unpriced now" });
    const after = (await waitReply(c, sid, "stub reply: unpriced now")).state;
    expect(after.usage.input + after.usage.output).toBeGreaterThan(state.usage.input + state.usage.output);
    expect(after.usage.cost).toBe(state.usage.cost);
    await c.post("/api/prices", { on: true });
    expect(srv.log()).not.toContain("models.dev/api.json"); // the server never named the real list (the fixture URL was used)
  });
});
