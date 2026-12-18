/**
 * Prompt cache warming (Stage 3.9w, D181; adapted from pi-pocket (MIT) 0.26.0 src/server/cache-keeper.ts, #180).
 *
 * While a run waits on a tool call (a slow command, a subagent, an approval), the model's prompt cache entry expires
 * after its lifetime (Anthropic: 5 minutes), and the request after the tool pays to write the whole prompt again. The
 * keeper re-sends the run's last request with a one-token output cap just before the entry expires, when that costs less
 * than the expected rewrite. Each refresh is counted: its usage is added to the conversation's `pi.usage` (the session's
 * usage, which src/spend.ts books into the spend views and the token limits), priced as a real response is
 * (src/models.ts pricingModels: a zero-cost model from the price list).
 *
 * When: only after a real request that ended in a tool call (stopReason "toolUse": another request follows when the
 * tool ends), never in an idle session (pi-ai's "idle" phase is not used). At each refresh point pi-ai's
 * `evaluateCacheWarming(model, promptTokens, "streaming")` decides (Stage 10.4e, D492; before, piayn's own copy of it with
 * a 0.9 hazard and any saving): warm when `missCost - warmCost` is at least $0.05 (CACHE_WARMING_MINIMUM_EXPECTED_SAVINGS):
 *   - warmCost  a cache read of the whole prompt plus one output token;
 *   - missCost  what the next real request pays more without the entry: a cache write (or input) instead of a read.
 * (Sonnet 4.x: 15,878 prompt tokens and up; Opus 4.5: 9,529; Haiku 4.5: 47,624.) pi-ai reads the model's `cost` and
 * `promptCache`; warmingModel gives it piayn's (the price list's rates for a zero-cost model, Anthropic's lifetimes for
 * an anthropic-messages model without any). A model whose price is unknown is never warmed. The refresh delay, the
 * replay check and the refresh's options are pi-ai's too (getCacheWarmingDelayMs, isCacheWarmingReplayable,
 * getCacheWarmingRequestOptions); the age cap stays piayn's 30 minutes, not CACHE_WARMING_MAX_AGE_MS (60).
 * Stops: a new real request under the same provider session (it replaces the entry), the run ending or stopped (its
 * LiveDoc.run gone or another run's task; checked before each refresh and on every activity change, recheck), the age
 * cap (MAX_AGE_MS, 30 minutes after the real request), a refresh whose final payload differs from the cached request
 * (payloadHash: the prompt would no longer match the cache), a session or daily token limit reached (allowed, read
 * before each refresh: nobody past a limit gets one), an error, the switch turned off, shutdown (close). A cache tier
 * whose first refresh would fall after the cap (Anthropic's 1h tier) is never started.
 * Which lifetime: the model's `promptCache` (pi-ai's catalog: Anthropic 300 s / 3600 s); an "anthropic-messages" model
 * without one (CLIProxyAPI's Claude models, Stage 1) gets Anthropic's lifetimes (ANTHROPIC_PROMPT_CACHE). Another model
 * without one is never warmed. `cacheRetention: "none"` (title requests) is never warmed.
 *
 * Switches: the "cache-keeper" extension (Settings > Extensions, order 46, on by default) and PIAYN_CACHE_KEEPER=off
 * (the server's environment: off whatever the switch says). Tests: the test servers start with PIAYN_CACHE_KEEPER=off
 * (tests/helpers/server.ts NO_CACHE_KEEPER) and the stub model has no cache lifetime, so it never runs unless a test
 * asks (tests/cache-keeper.test.ts: the stub "stub-cache" provider, registry.ts, PIAYN_STUB_CACHE_TTL).
 *
 * Where (src/agent.ts openAgent): wrap() goes around the masked models (masking, pricing, timing inside it) and inside
 * observingModels, so a refresh is masked, timed and priced like a request but is not a run's request (pi-durable never
 * sees it, the provider sign-in watch does not either). Which conversation a provider session id belongs to comes from
 * a GenerationTask beforeRequest hook (saw: the conversations that sent a request; their pi.provider doc maps the id).
 * Nothing here imports src/agent.ts or src/server.ts.
 */
import { createHash } from "node:crypto";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { evaluateCacheWarming, getCacheWarmingDelayMs, getCacheWarmingRequestOptions, getPromptCacheTtlMs, isCacheWarmingReplayable } from "@earendil-works/pi-ai";
import { GenerationTask, hook, LiveDoc, ProviderDoc, UsageDoc } from "@earendil-works/pi-durable";
import { registerExtension } from "./features/extensions.ts";
import { errLine } from "./mask.ts";
import { zeroCost } from "./models.ts";
import type { PriceSource, Rates } from "./prices.ts";

/** The switch (Settings > Extensions): on by default. */
export const CACHE_KEEPER_EXTENSION = "cache-keeper";
registerExtension(CACHE_KEEPER_EXTENSION, { order: 46, default: true });
/** PIAYN_CACHE_KEEPER=off turns it off for the whole server (read at each decision). */
export const envOff = (env: Record<string, string | undefined> = process.env): boolean => env.PIAYN_CACHE_KEEPER === "off";

const context = BACKGROUND_CONTEXT;

/** Warming never goes on past this long after the real request that started it (the owner's choice: not pi-ai's 60 minutes). */
export const MAX_AGE_MS = 30 * 60_000;
/** Anthropic's prompt cache lifetimes (seconds), for an anthropic-messages model the catalog gives none. */
export const ANTHROPIC_PROMPT_CACHE = { short: 300, long: 3600 } as const;
/** At most this many conversations wait to have their provider session id read (saw). */
const MAX_PENDING = 500;

type Env = Record<string, string | undefined>;
/** The model's cache lifetimes: its own (pi-ai's catalog), Anthropic's for an anthropic-messages model without any. */
const lifetimesOf = (model: any) => model?.promptCache ?? (model?.api === "anthropic-messages" ? ANTHROPIC_PROMPT_CACHE : undefined);

/**
 * The cache lifetime a request to `model` with `options` gets (ms), or undefined: not cached, or not known. pi-ai's
 * getPromptCacheTtlMs over lifetimesOf; `env` (the keeper's, default the server's) under the request's own `options.env`
 * for PI_CACHE_RETENTION. A lifetime that is not a positive number counts as none.
 */
export function ttlOf(model: any, options: any, env: Env = process.env): number | undefined {
  const ms = getPromptCacheTtlMs({ ...model, promptCache: lifetimesOf(model) }, { ...options, env: { ...env, ...options?.env } });
  return typeof ms === "number" && Number.isFinite(ms) && ms > 0 ? ms : undefined;
}

/**
 * The model pi-ai's warming decision reads (`cost` and `promptCache`) for a `promptTokens`-token prompt: its rates at
 * that size (ratesFor: its own tier, or the price list's for a zero-cost model; one tier, so pi-ai prices at those) and
 * lifetimesOf; undefined when the price is not known (never warmed).
 */
export function warmingModel(model: any, prices: PriceSource | undefined, promptTokens: number): any | undefined {
  const rates = ratesFor(model, prices, promptTokens);
  return rates ? { ...model, cost: rates, promptCache: lifetimesOf(model) } : undefined;
}
/** Whether a refresh of a `promptTokens`-token prompt pays (pi-ai evaluateCacheWarming, "streaming": the run goes on). */
function pays(model: any, prices: PriceSource | undefined, promptTokens: number): boolean {
  const m = warmingModel(model, prices, promptTokens);
  return m !== undefined && evaluateCacheWarming(m, promptTokens, "streaming").action === "warm";
}

/**
 * The rates a request of `promptTokens` to `model` is priced at: its own price (a tier by its prompt size, as pi-ai
 * calculateCost picks it), else the price list's (a zero-cost model: CLIProxyAPI's, src/prices.ts), else undefined.
 */
export function ratesFor(model: any, prices: PriceSource | undefined, promptTokens: number): Rates | undefined {
  const cost: Rates | undefined = !zeroCost(model?.cost) ? model.cost : prices?.priceFor(String(model?.provider ?? ""), String(model?.id ?? ""))?.cost;
  if (!cost) return undefined;
  let rates: Rates = cost, above = -1;
  for (const t of cost.tiers ?? []) if (promptTokens > t.inputTokensAbove && t.inputTokensAbove > above) { rates = t; above = t.inputTokensAbove; }
  const ok = (x: unknown) => typeof x === "number" && Number.isFinite(x) && x >= 0;
  return ok(rates.input) && ok(rates.output) && ok(rates.cacheRead) && ok(rates.cacheWrite) ? { input: rates.input, output: rates.output, cacheRead: rates.cacheRead, cacheWrite: rates.cacheWrite } : undefined;
}

/** The provider output-cap fields: the only fields a refresh may change. */
const CAPS = new Set([["max_tokens"], ["max_completion_tokens"], ["max_output_tokens"], ["maxTokens"], ["options", "maxTokens"], ["config", "maxOutputTokens"], ["inferenceConfig", "maxTokens"], ["generationConfig", "maxOutputTokens"]].map((p) => JSON.stringify(p)));
/** A hash of the JSON sent to the provider (keys sorted, the output caps left out). Throws on a payload JSON cannot hold. */
export function payloadHash(payload: unknown): string {
  const canonical = (value: unknown, path: string[] = []): unknown => {
    if (Array.isArray(value)) return value.map((v, i) => canonical(v, [...path, String(i)]));
    if (value !== null && typeof value === "object") {
      return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).flatMap(([k, v]) => {
        const next = [...path, k];
        return CAPS.has(JSON.stringify(next)) ? [] : [[k, canonical(v, next)]];
      }));
    }
    return value;
  };
  // wire JSON semantics (undefined fields dropped, toJSON) without keeping another copy of the prompt
  return createHash("sha256").update(JSON.stringify(canonical(JSON.parse(JSON.stringify(payload))))).digest("hex");
}

/** pi-ai Usage, numbers only (strict JSON for pi.usage: no undefined fields). */
export function cleanUsage(u: any): any {
  const n = (x: unknown) => (typeof x === "number" && Number.isFinite(x) && x > 0 ? x : 0);
  const c = u?.cost ?? {};
  return {
    input: n(u?.input), output: n(u?.output), cacheRead: n(u?.cacheRead), cacheWrite: n(u?.cacheWrite), totalTokens: n(u?.totalTokens) || n(u?.input) + n(u?.output) + n(u?.cacheRead) + n(u?.cacheWrite),
    ...(u?.cacheWrite1h !== undefined ? { cacheWrite1h: n(u.cacheWrite1h) } : {}),
    ...(u?.reasoning !== undefined ? { reasoning: n(u.reasoning) } : {}),
    cost: { input: n(c.input), output: n(c.output), cacheRead: n(c.cacheRead), cacheWrite: n(c.cacheWrite), total: n(c.total) },
  };
}
/** Adds `usage` to `totals[key]` as pi-durable's recordUsage does (own keys only; optional counters once reported). */
export function addUsageTo(totals: Record<string, any>, key: string, usage: any): void {
  const u = cleanUsage(usage);
  const t = Object.hasOwn(totals, key) ? totals[key] : undefined;
  if (t === undefined) { Object.defineProperty(totals, key, { value: u, enumerable: true, writable: true, configurable: true }); return; }
  for (const k of ["input", "output", "cacheRead", "cacheWrite", "totalTokens"]) t[k] = (Number(t[k]) || 0) + u[k];
  if (u.cacheWrite1h !== undefined) t.cacheWrite1h = (Number(t.cacheWrite1h) || 0) + u.cacheWrite1h;
  if (u.reasoning !== undefined) t.reasoning = (Number(t.reasoning) || 0) + u.reasoning;
  t.cost ??= { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
  for (const k of ["input", "output", "cacheRead", "cacheWrite", "total"]) t.cost[k] = (Number(t.cost[k]) || 0) + u.cost[k];
}
const tokensOf = (u: any) => cleanUsage(u).totalTokens;

type Timer = ReturnType<typeof setTimeout>;
type Stream = { result(): Promise<any> } & AsyncIterable<any>;
type StreamFn = (model: any, context: any, options?: any) => Stream;

export type KeeperDeps = {
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => Timer;
  clearTimer?: (t: Timer) => void;
  log?: (line: string) => void;
  /** On now (the switch and PIAYN_CACHE_KEEPER); read at each decision. */
  enabled: () => boolean;
  /** The conversation that sends requests under a provider session id, or undefined (unknown: never warmed). */
  conversationOf: (sessionId: string) => Promise<string | undefined>;
  /** The task id of the conversation's run now, or undefined: no run. */
  runOf: (conversationId: string) => Promise<string | undefined>;
  /** Count a refresh's usage in the conversation's usage (pi.usage). */
  record: (conversationId: string, message: any) => Promise<void>;
  /** The price list, for a zero-cost model. */
  prices?: PriceSource;
  /** Whether the conversation may spend more now (no token limit reached); absent: yes. Read before each refresh. */
  allowed?: (conversationId: string) => boolean;
  env?: Record<string, string | undefined>;
};

type Entry = {
  model: any; context: any; options: any;
  promptTokens: number; ttlMs: number; delay: number; payloadHash: string;
  /** The real request's payload was replaced by an onPayload hook (pi-durable's beforeProviderRequest chain). */
  replaced: boolean;
  conversationId: string; runId: string;
  /** When the real request ended: the age cap counts from here. */
  endedAt: number;
  /** When the next refresh should go out (a refresh much later than this would come after the entry expired). */
  dueAt: number;
  warms: number; spent: number;
  timer?: Timer; abort?: AbortController;
};
export type KeeperStatus = { warming: number; warms: number; spent: number; tokens: number };

export class CacheKeeper {
  readonly #d: Required<Pick<KeeperDeps, "now" | "setTimer" | "clearTimer" | "log">> & KeeperDeps;
  readonly #entries = new Map<string, Entry>();
  /** The real request in flight per provider session (a newer one supersedes it). */
  readonly #requests = new Map<string, object>();
  readonly #pending = new Set<Promise<void>>();
  #underlying: StreamFn | undefined;
  #closed = false;
  #warms = 0;
  #spent = 0;
  #tokens = 0;
  /** (Stage 12.8a, D660) When each conversation's cache was last refreshed (a matched refresh's send), newest MAX_PENDING. */
  readonly #warmedAt = new Map<string, number>();

  constructor(deps: KeeperDeps) {
    this.#d = {
      now: Date.now,
      setTimer: (fn, ms) => { const t = setTimeout(fn, ms); (t as any).unref?.(); return t; },
      clearTimer: (t) => clearTimeout(t),
      log: () => {},
      ...deps,
    };
  }

  /** Totals since start (refreshes sent and their cost), and how many waits are being kept warm now. */
  status(): KeeperStatus { return { warming: this.#entries.size, warms: this.#warms, spent: this.#spent, tokens: this.#tokens }; }
  /** (Stage 12.8a, D660) When conversation `cid`'s cache was last refreshed here, or undefined (src/stable-request.ts: not expired then). */
  warmedAt(cid: string): number | undefined { return this.#warmedAt.get(cid); }
  /** Sets the spend check (the server, once the spend ledger exists). */
  setAllowed(fn: (conversationId: string) => boolean): void { this.#d.allowed = fn; }

  /** Models whose streamSimple is watched (a Proxy over `models`): refreshes go to the models given here. */
  wrap<M extends object>(models: M): M {
    const target: any = models;
    this.#underlying = (m, c, o) => target.streamSimple(m, c, o);
    return new Proxy(models, {
      get: (t: any, prop, receiver) => {
        if (prop === "streamSimple") return (m: any, c: any, o: any) => this.#stream(m, c, o);
        const v = Reflect.get(t, prop, receiver);
        return typeof v === "function" ? v.bind(t) : v;
      },
    });
  }

  #on(): boolean { return !this.#closed && this.#d.enabled() && !envOff(this.#d.env); }

  #stream(model: any, ctx: any, options: any): Stream {
    const under = this.#underlying!;
    const key = typeof options?.sessionId === "string" ? options.sessionId : undefined;
    const ttlMs = ttlOf(model, options, this.#d.env);
    if (key === undefined || ttlMs === undefined) return under(model, ctx, options);
    // a real request writes the cache again: the old entry's warming stops
    this.#drop(key);
    const delay = getCacheWarmingDelayMs(ttlMs);
    const eligible = this.#on() && isCacheWarmingReplayable(model, options) && delay !== undefined && delay < MAX_AGE_MS;
    if (!eligible) { this.#requests.delete(key); return under(model, ctx, options); }
    const request = {};
    this.#requests.set(key, request);
    let fingerprint: string | undefined, replaced = false;
    const orig = options?.onPayload;
    const observed = {
      ...options,
      onPayload: async (payload: unknown, m: any) => {
        const shaped = await orig?.(payload, m);
        replaced = shaped !== undefined && shaped !== payload; // (pi-durable 1.5 hands back the same object when no hook replaced it)
        try { fingerprint = payloadHash(shaped === undefined ? payload : shaped); } catch { fingerprint = undefined; } // never warmed
        return shaped;
      },
    };
    const stream = under(model, ctx, observed);
    // which conversation and run, looked up now (the run is the one this request belongs to)
    const who = this.#d.conversationOf(key).then(async (cid) => (cid === undefined ? undefined : { cid, run: await this.#d.runOf(cid) })).catch(() => undefined);
    void Promise.resolve(stream.result()).then(async (message) => {
      const w = await who;
      if (this.#requests.get(key) !== request) return;
      this.#requests.delete(key);
      if (w?.run !== undefined) this.#settled(key, model, ctx, options, message, fingerprint, replaced, ttlMs, delay!, w.cid, w.run);
    }, () => { if (this.#requests.get(key) === request) this.#requests.delete(key); });
    return stream;
  }

  #settled(key: string, model: any, ctx: any, options: any, message: any, fingerprint: string | undefined, replaced: boolean, ttlMs: number, delay: number, cid: string, run: string): void {
    // only a request that ended in a tool call is followed by another one soon
    if (message?.stopReason !== "toolUse" || fingerprint === undefined || !this.#on()) return;
    const u = cleanUsage(message.usage);
    const promptTokens = u.input + u.cacheRead + u.cacheWrite;
    if (promptTokens === 0) return;
    if (!pays(model, this.#d.prices, promptTokens)) return;
    const now = this.#d.now();
    const entry: Entry = { model, context: ctx, options, promptTokens, ttlMs, delay, payloadHash: fingerprint, replaced, conversationId: cid, runId: run, endedAt: now, dueAt: now + delay, warms: 0, spent: 0 };
    this.#entries.set(key, entry);
    this.#schedule(key, entry);
  }

  #schedule(key: string, entry: Entry): void {
    const now = this.#d.now();
    entry.dueAt = now + entry.delay;
    // the age cap fires the tick too (it then drops the entry)
    entry.timer = this.#d.setTimer(() => {
      entry.timer = undefined;
      const p = this.#tick(key, entry);
      this.#pending.add(p);
      void p.finally(() => this.#pending.delete(p));
    }, Math.min(entry.delay, Math.max(0, entry.endedAt + MAX_AGE_MS - now)));
  }

  async #tick(key: string, entry: Entry): Promise<void> {
    if (this.#entries.get(key) !== entry) return;
    const now = this.#d.now();
    // a timer that fired late (the machine slept) would send its refresh after the entry expired
    const slack = (entry.ttlMs - entry.delay) / 2;
    if (!this.#on() || now - entry.endedAt >= MAX_AGE_MS || now > entry.dueAt + slack) return this.#drop(key);
    if (!pays(entry.model, this.#d.prices, entry.promptTokens)) return this.#drop(key);
    if (this.#d.allowed && !this.#d.allowed(entry.conversationId)) return this.#drop(key, "a token limit is reached");
    const run = await this.#d.runOf(entry.conversationId).catch(() => undefined);
    if (this.#entries.get(key) !== entry) return;
    if (run !== entry.runId) return this.#drop(key);
    const { signal: _s, telemetry: _t, onPayload: orig, ...rest } = entry.options ?? {};
    const abort = new AbortController();
    entry.abort = abort;
    let matched = false;
    const options = {
      // pi-ai's refresh options: maxTokens 1, maxRetries 0, the signal, and disableContinuation (Stage 4.9a, after
      // pi-pocket (MIT) 0.28.2 e8d2b314: Pi 1.5.1 continues Anthropic conversations as message threads; a refresh that
      // joined the thread would reset it, so the next real request would start a new one). `rest` has none of the real
      // request's signal, telemetry or onPayload.
      ...getCacheWarmingRequestOptions(rest, abort.signal),
      onPayload: async (payload: unknown, m: any) => {
        abort.signal.throwIfAborted();
        // (Stage 4.7j) pi-durable 1.5's own onPayload runs the run's beforeProviderRequest hooks through the request's
        // task invocation, which has ended by now ("Task N invocation has ended"): when that hook chain left the real
        // request's payload as it was, the refresh's is used as it is (the hash below still compares it); when it had
        // replaced it, it cannot be replaced again and the refresh is refused (fail closed)
        let shaped: unknown;
        try { shaped = await orig?.(payload, m); } catch (e) { if (entry.replaced) throw e; shaped = undefined; }
        let same = false;
        try { same = payloadHash(shaped === undefined ? payload : shaped) === entry.payloadHash; } catch { /* fail closed */ }
        if (!same) {
          if (this.#entries.get(key) === entry) this.#drop(key, "the prompt no longer matches the cache");
          // thrown before the request is sent: nothing reaches the provider
          throw new Error("the refresh's payload differs from the cached request");
        }
        matched = true;
        return shaped;
      },
    };
    // the age cap also ends a refresh that hangs
    const deadline = this.#d.setTimer(() => { if (this.#entries.get(key) === entry) this.#drop(key); }, Math.max(0, entry.endedAt + MAX_AGE_MS - now));
    try {
      const message = await this.#underlying!(entry.model, entry.context, options).result();
      // a request can cost money even when it was superseded or stopped: count what the provider reports
      if (matched && tokensOf(message?.usage) > 0) {
        const u = cleanUsage(message.usage);
        this.#warms++; entry.warms++;
        this.#warmedAt.delete(entry.conversationId); this.#warmedAt.set(entry.conversationId, now);
        while (this.#warmedAt.size > MAX_PENDING) this.#warmedAt.delete(this.#warmedAt.keys().next().value!);
        this.#spent += u.cost.total; entry.spent += u.cost.total;
        this.#tokens += u.totalTokens;
        await this.#d.record(entry.conversationId, message).catch((e: any) => this.#d.log(`cache keeper: session ${entry.conversationId}: a refresh's usage was not recorded: ${errLine(e)}`));
      }
      if (this.#entries.get(key) !== entry) return;
      if (!matched || message?.stopReason === "error" || message?.stopReason === "aborted") return this.#drop(key);
      this.#schedule(key, entry);
    } catch (e: any) {
      this.#d.log(`cache keeper: session ${entry.conversationId}: stopped: ${errLine(e)}`);
      if (this.#entries.get(key) === entry) this.#drop(key);
    } finally {
      this.#d.clearTimer(deadline);
      if (entry.abort === abort) entry.abort = undefined;
    }
  }

  /** The runs may have changed (an activity change): a wait whose run ended or was stopped stops warming. */
  async recheck(): Promise<void> {
    await Promise.all([...this.#entries].map(async ([key, entry]) => {
      const run = await this.#d.runOf(entry.conversationId).catch(() => undefined);
      if (this.#entries.get(key) === entry && run !== entry.runId) this.#drop(key);
    }));
  }

  /** Shutdown: no refresh goes out after this; waits for the ones in flight to be counted. */
  async close(): Promise<void> {
    this.#closed = true;
    this.#requests.clear();
    for (const key of [...this.#entries.keys()]) this.#drop(key);
    await Promise.allSettled([...this.#pending]);
  }

  #drop(key: string, why?: string): void {
    const entry = this.#entries.get(key);
    if (!entry) return;
    if (entry.timer !== undefined) this.#d.clearTimer(entry.timer);
    this.#entries.delete(key);
    entry.abort?.abort();
    if (entry.warms > 0 || why) this.#d.log(`cache keeper: session ${entry.conversationId}: ${entry.warms} refresh${entry.warms === 1 ? "" : "es"} for one tool wait, $${entry.spent.toFixed(4)}${why ? ` (stopped: ${why})` : ""}`);
  }
}

/** The parts of src/spend.ts SpendLedger the spend check reads. */
export type SpendLimits = {
  readonly limitsKnown: boolean; readonly scanned: boolean; hasLimits(): boolean; limits(): { sessions: Readonly<Record<string, number>> };
  limitsFor(cid: string): { session?: { used: number; limit: number }; daily?: { used: number; limit: number } };
};
/**
 * Whether a conversation may get a refresh (src/server.ts gives it to setAllowed): the spend switch off (no limit
 * applies), or its limits known and none reached (its session's, one it folds into, today's). Limits that cannot be
 * judged yet (being read, a session limit before the first scan): no.
 */
export function spendAllows(ledger: SpendLimits, spendOn: () => boolean): (cid: string) => boolean {
  return (cid) => {
    if (!spendOn()) return true;
    if (!ledger.limitsKnown) return false;
    if (!ledger.hasLimits()) return true;
    if (Object.keys(ledger.limits().sessions).length > 0 && !ledger.scanned) return false;
    const l = ledger.limitsFor(String(cid));
    return !(l.session && l.session.used >= l.session.limit) && !(l.daily && l.daily.used >= l.daily.limit);
  };
}

/** What src/agent.ts gives (the harness once it is open). */
export type AgentKeeperDeps = {
  harness: () => any;
  enabled: () => boolean;
  prices?: PriceSource;
  log: (...a: unknown[]) => void;
};
/**
 * The keeper of one openAgent, over its harness: provider session ids mapped through the GenerationTask hook (`hook`,
 * installed in the piayn extension) and pi.provider, runs from LiveDoc.run, refreshes counted into pi.usage.
 */
export function createAgentCacheKeeper(o: AgentKeeperDeps): { keeper: CacheKeeper; hook: any } {
  const bySession = new Map<string, string>(), mapped = new Set<string>();
  /** Conversations that sent a request whose provider session id was not read yet (oldest first). */
  const pending = new Set<string>();
  const read = async (cid: string): Promise<string | undefined> => {
    const doc: any = await o.harness()?.snapshot(ProviderDoc, Number(cid) as any, context).catch(() => undefined);
    return typeof doc?.sessionId === "string" ? doc.sessionId : undefined;
  };
  const keeper = new CacheKeeper({
    log: (l) => o.log(l),
    enabled: o.enabled,
    ...(o.prices ? { prices: o.prices } : {}),
    conversationOf: async (sid) => {
      const known = bySession.get(sid);
      if (known !== undefined) return known;
      for (const cid of [...pending]) {
        const s = await read(cid);
        if (s === undefined) continue;
        pending.delete(cid);
        bySession.set(s, cid);
        mapped.add(cid);
        if (s === sid) return cid;
      }
      return undefined;
    },
    runOf: async (cid) => {
      const live: any = await o.harness()?.snapshot(LiveDoc, Number(cid) as any, context);
      const t = live?.run?.taskId;
      return t === undefined || t === null ? undefined : String(t);
    },
    record: async (cid, message) => {
      const conv = await o.harness().conversation(Number(cid) as any, context);
      const key = `${String(message?.provider ?? "unknown")}/${String(message?.model ?? "unknown")}`;
      await conv.commit(async (tx: any) => { addUsageTo((await tx.doc(UsageDoc, conv.id)).models, key, message.usage); return undefined; }, context);
    },
  });
  const beforeRequest = async (_r: any, runtime: any) => {
    const cid = String(runtime?.conversationId ?? "");
    if (!cid || mapped.has(cid)) return undefined;
    pending.delete(cid);
    pending.add(cid);
    while (pending.size > MAX_PENDING) pending.delete(pending.values().next().value!);
    return undefined;
  };
  return { keeper, hook: hook(GenerationTask, { beforeRequest: beforeRequest as any }) };
}
