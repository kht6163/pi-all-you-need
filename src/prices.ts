/**
 * Estimated model prices (Stage 3.4f, D105): models.dev's public price list (https://models.dev/api.json), cached in
 * $PIAYN_HOME/data/prices.json (600), looked up per model request by src/models.ts pricingModels (src/agent.ts chain),
 * which prices a response of a model whose catalog price is all zero (CLIProxyAPI's models, the stub) and stamps how.
 * The figure is an ESTIMATE at list prices: CLIProxyAPI proxies subscription accounts, so it is not money paid.
 *
 * Safety: the server itself GETs one fixed public URL, no credentials, no redirects, 20 s, 24 MiB; only ids
 * matching PRICE_ID and numbers in range are kept (names, text, URLs are dropped), in Maps (no prototype keys); a body
 * with fewer than MIN_ENTRIES priced models never replaces a table. Never on the request path: at start in the
 * background (after listen), every hour when the table is older than 24 h, and on POST /api/prices/refresh (at most
 * once a minute). A failed fetch waits about an hour, across restarts too (lastError is in data/prices.json, so a crash
 * loop or Settings > Restart does not re-download). Offline: the old table stays in use (its age is in the status).
 * PIAYN_PRICES_URL: "off" never fetches; another value must be https:, or http: to a loopback host (tests' fixture
 * server). With PIAYN_STUB=1 nothing is fetched unless PIAYN_PRICES_URL names a source (tests never reach models.dev).
 *
 * The cost parser and the matcher (namespace strip, vendor preferences, candidate selection) are adapted from
 * @router-for-me/pi-cliproxyapi-provider 1.4.21 extensions/lib.ts (parseModelsDevCost, normalizeModelKey,
 * selectModelsDevEntry, MODEL_PROVIDER_PREFERENCES) and 1.5.1 (MODEL_PRICE_ALIASES -> ALIASES, Stage 10.4p; its
 * extensions/retry.ts pattern in src/models.ts retryableStreamError), Copyright (c) 2026 Router-For.ME, MIT License:
 *
 *   Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
 *   documentation files (the "Software"), to deal in the Software without restriction, including without limitation
 *   the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to
 *   permit persons to whom the Software is furnished to do so, subject to the following conditions:
 *   The above copyright notice and this permission notice shall be included in all copies or substantial portions of
 *   the Software.
 *   THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
 *   WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS
 *   OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
 *   OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
 *
 * piayn's changes: vendor-only selection (never a reseller's price, never "the only entry"), the router-prefix /
 * legacy model_* / effort / -1m / date / digit-dash-digit / -preview candidates, range checks, the cache and the fetch.
 */
import { existsSync, readFileSync } from "node:fs";
import { writeFileAtomic } from "./home.ts";
import { ProviderError, readCapped } from "./provider.ts";
import { Refusal } from "./refusal.ts";
import { errLine } from "./mask.ts";

export const PRICES_URL = "https://models.dev/api.json";
export const PRICES_TTL_MS = 24 * 3600_000;
/**
 * How often the running server looks whether its table is older than PRICES_TTL_MS (and a failure is an hour old). A look
 * counts a limit as reached within half a check of it: the times are stamped when a fetch ENDS while the looks run on
 * their own clock, so a strict compare would skip the look that is due and wait one check more (2 h, 25 h).
 */
export const PRICES_CHECK_MS = 3600_000;
export const REFRESH_MIN_MS = 60_000;
export const PRICES_TIMEOUT_MS = 20_000;
export const PRICES_MAX_BYTES = 24 * 1024 * 1024;
/** A body with fewer priced models is refused (bad_shape): a truncated or hostile file never replaces a good table. */
export const MIN_ENTRIES = 100;
export const MAX_PROVIDERS = 400;
export const MAX_ENTRIES = 20_000;
export const MAX_TIERS = 8;
/** $ per million tokens above this is not a price (dropped). */
export const MAX_RATE = 10_000;
/** A provider or model id kept from the list (rejects __proto__, paths with spaces, control characters, long ids). */
export const PRICE_ID = /^[A-Za-z0-9][A-Za-z0-9._:@+/-]{0,127}$/;

export type Tier = { input: number; output: number; cacheRead: number; cacheWrite: number; inputTokensAbove: number };
/** pi-ai's Model.cost shape ($ per million tokens; calculateCost takes it as is). */
export type Rates = { input: number; output: number; cacheRead: number; cacheWrite: number; tiers?: Tier[] };
/** One priced model: the standard rates and, when models.dev lists one, the fast mode's (Stage 10.4s, D505: src/fast.ts fastRates). */
export type PriceEntry = { s: Rates; f?: Rates };
/** provider -> model id -> entry (ids as models.dev spells them). */
export type PriceTable = Map<string, Map<string, PriceEntry>>;
/** A price found for a model: the rates, the models.dev key "<provider>/<model>" and how the id was matched; `fast`: its fast mode's rates when listed. */
export type PriceMatch = { cost: Rates; key: string; how: string; fast?: Rates };

// ---- parsing (numbers and ids only) ---------------------------------------------------------------------------------

const rec = (v: unknown): Record<string, unknown> | undefined => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);
const own = (o: Record<string, unknown>, k: string) => (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);
/** A rate: undefined when absent, null when present but not a number in 0..MAX_RATE. */
function rate(o: Record<string, unknown>, ...keys: string[]): number | undefined | null {
  for (const k of keys) {
    const v = own(o, k);
    if (v === undefined) continue;
    return typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= MAX_RATE ? v : null;
  }
  return undefined;
}

/** models.dev's cost object -> Rates, or undefined (no price, or a field present with a bad value). */
export function parseCost(raw: unknown): Rates | undefined {
  const o = rec(raw);
  if (!o) return undefined;
  const input = rate(o, "input"), output = rate(o, "output"), cacheRead = rate(o, "cache_read", "cacheRead"), cacheWrite = rate(o, "cache_write", "cacheWrite");
  if (input === null || output === null || cacheRead === null || cacheWrite === null) return undefined;
  if (input === undefined && output === undefined) return undefined;
  const c: Rates = { input: input ?? 0, output: output ?? 0, cacheRead: cacheRead ?? 0, cacheWrite: cacheWrite ?? 0 };
  const tiers = new Map<number, Tier>();
  const addTier = (t: unknown, fallbackAt?: number) => {
    const o2 = rec(t);
    if (!o2) return;
    const d = rec(own(o2, "tier"));
    if (d && own(d, "type") !== undefined && own(d, "type") !== "context") return;
    const at = own(o2, "inputTokensAbove") ?? (d ? own(d, "size") : undefined) ?? fallbackAt;
    if (typeof at !== "number" || !Number.isInteger(at) || at < 1 || at > 100_000_000) return;
    const r = { input: rate(o2, "input"), output: rate(o2, "output"), cacheRead: rate(o2, "cache_read", "cacheRead"), cacheWrite: rate(o2, "cache_write", "cacheWrite") };
    if (Object.values(r).some((x) => x === null)) return;
    tiers.set(at, { input: r.input ?? c.input, output: r.output ?? c.output, cacheRead: r.cacheRead ?? c.cacheRead, cacheWrite: r.cacheWrite ?? c.cacheWrite, inputTokensAbove: at });
  };
  const list = own(o, "tiers");
  if (Array.isArray(list)) for (const t of list.slice(0, 64)) addTier(t);
  if (tiers.size === 0) addTier(own(o, "context_over_200k"), 200_000); // older records: this shortcut only
  if (tiers.size) c.tiers = [...tiers.values()].sort((a, b) => a.inputTokensAbove - b.inputTokensAbove).slice(0, MAX_TIERS);
  return c;
}

/**
 * The priced models of a models.dev body ({<provider>: {models: {<id>: {cost, experimental.modes.fast.cost}}}}):
 * ids matching PRICE_ID, rates in range, at most MAX_PROVIDERS providers and MAX_ENTRIES entries. Nothing else is kept.
 */
export function extractPrices(json: unknown): { table: PriceTable; count: number } {
  const table: PriceTable = new Map();
  let count = 0, providers = 0;
  const root = rec(json);
  if (!root) return { table, count };
  for (const pid of Object.keys(root)) {
    if (!PRICE_ID.test(pid) || pid.includes("/")) continue;
    const models = rec(own(rec(own(root, pid)) ?? {}, "models"));
    if (!models) continue;
    if (++providers > MAX_PROVIDERS) break;
    const m = new Map<string, PriceEntry>();
    for (const mid of Object.keys(models)) {
      if (count >= MAX_ENTRIES) break;
      if (!PRICE_ID.test(mid)) continue;
      const mv = rec(own(models, mid));
      if (!mv) continue;
      const s = parseCost(own(mv, "cost"));
      if (!s) continue;
      const f = parseCost(own(rec(own(rec(own(rec(own(mv, "experimental")) ?? {}, "modes")) ?? {}, "fast")) ?? {}, "cost"));
      m.set(mid, f ? { s, f } : { s });
      count++;
    }
    if (m.size) table.set(pid, m);
    if (count >= MAX_ENTRIES) break;
  }
  return { table, count };
}

// cache file form: rates as [input, output, cacheRead, cacheWrite, tiers?] with tiers [[above, in, out, cr, cw], ...]
type Packed = [number, number, number, number, Array<[number, number, number, number, number]>?];
const pack = (r: Rates): Packed => [r.input, r.output, r.cacheRead, r.cacheWrite, ...(r.tiers ? [r.tiers.map((t) => [t.inputTokensAbove, t.input, t.output, t.cacheRead, t.cacheWrite] as [number, number, number, number, number])] : [])] as Packed;
/** A packed rate back to the models.dev cost shape (checked again by parseCost: the cache file is not trusted more than the list). */
const unpack = (p: unknown): Rates | undefined => {
  if (!Array.isArray(p)) return undefined;
  const tiers = Array.isArray(p[4]) ? p[4].map((t: any) => (Array.isArray(t) ? { inputTokensAbove: t[0], input: t[1], output: t[2], cache_read: t[3], cache_write: t[4] } : null)) : undefined;
  return parseCost({ input: p[0], output: p[1], cache_read: p[2], cache_write: p[3], ...(tiers ? { tiers } : {}) });
};
function packTable(table: PriceTable) {
  const out: Record<string, Record<string, { s: Packed; f?: Packed }>> = Object.create(null);
  for (const [pid, m] of table) {
    const o: Record<string, { s: Packed; f?: Packed }> = Object.create(null);
    for (const [mid, e] of m) o[mid] = e.f ? { s: pack(e.s), f: pack(e.f) } : { s: pack(e.s) };
    out[pid] = o;
  }
  return out;
}
function unpackTable(raw: unknown): { table: PriceTable; count: number } {
  const table: PriceTable = new Map();
  let count = 0;
  const root = rec(raw);
  if (!root) return { table, count };
  for (const pid of Object.keys(root).slice(0, MAX_PROVIDERS)) {
    const models = rec(own(root, pid));
    if (!models || !PRICE_ID.test(pid) || pid.includes("/")) continue;
    const m = new Map<string, PriceEntry>();
    for (const mid of Object.keys(models)) {
      if (count >= MAX_ENTRIES) break;
      const e = rec(own(models, mid));
      const s = e && PRICE_ID.test(mid) ? unpack(own(e, "s")) : undefined;
      if (!s) continue;
      const f = unpack(own(e!, "f"));
      m.set(mid, f ? { s, f } : { s });
      count++;
    }
    if (m.size) table.set(pid, m);
  }
  return { table, count };
}

// ---- matching -------------------------------------------------------------------------------------------------------

const NAMESPACE = /^(openai|anthropic|google(?:-vertex)?|xai|deepseek|mistral|cohere|zhipuai|moonshotai|minimax|meta)[/:.]/i;
/** The model family's own vendor(s) on models.dev: only these sell at list price (resellers are never picked). */
const VENDORS: Array<[RegExp, string[]]> = [
  [/^(?:gpt-|o[134](?:-|$)|chatgpt-|codex-)/, ["openai"]],
  [/^claude-/, ["anthropic"]],
  [/^(?:gemini-|gemma-)/, ["google", "google-vertex"]],
  [/^grok-/, ["xai"]],
  [/^deepseek-/, ["deepseek"]],
  [/^mistral-/, ["mistral"]],
  [/^command-/, ["cohere"]],
  [/^glm-/, ["zai", "zhipuai"]],
  [/^(?:kimi-|moonshot-)/, ["moonshotai"]],
  [/^minimax-/, ["minimax"]],
  [/^llama-/, ["meta"]],
  [/^nemotron-/, ["nvidia"]],
];
/** Old ids some routers still use (devin's model_*) -> the vendor's id. */
const LEGACY: Record<string, string> = {
  model_claude_4_5_opus: "claude-opus-4-5",
  model_gpt_5_2: "gpt-5.2",
  model_chat_gpt_4_1_2025_04_14: "gpt-4.1-2025-04-14",
  model_google_gemini_3_0_flash: "gemini-3-flash",
};
/** (Stage 10.4p, D503) The proxy's own ids whose billable model is known -> that model's id (tried before the strips). */
const ALIASES: Record<string, string[]> = {
  "gemini-pro-agent": ["gemini-3.1-pro-preview"],
  "gemini-3.1-pro-low": ["gemini-3.1-pro-preview"],
  "gemini-3.6-flash-high": ["gemini-3.6-flash"],
  "gemini-3-flash-agent": ["gemini-3.5-flash"],
  "grok-composer-2.5-fast": ["grok-4.3"],
  "grok-3-mini": ["xai/grok-3-mini"],
};
const SUFFIXES: Array<[RegExp, string]> = [[/-(?:minimal|low|medium|high|xhigh|max)$/, "effort"], [/-1m$/, "1m"], [/-(?:\d{8}|\d{4}-\d{2}-\d{2})$/, "date"]];

export const stripNamespace = (id: string) => id.trim().toLowerCase().replace(NAMESPACE, "");
/** The vendors whose price stands for this id: its namespace ("openai/…") and its family's vendor. */
export function vendorsFor(id: string): string[] {
  const ns = id.trim().toLowerCase().match(NAMESPACE)?.[1];
  const fam = VENDORS.find(([re]) => re.test(stripNamespace(id)))?.[1] ?? [];
  return [...new Set([ns ?? "", ...fam])].filter(Boolean);
}

/**
 * The ids to look up for a model id, in order, each with how it was derived: the id; without a router prefix
 * ("devin/…", not a vendor namespace); a legacy model_* name; an alias's model (ALIASES); then cumulatively without an effort, a "-1m" and a date
 * suffix; for non-claude ids digit-dash-digit as a dot ("gpt-5-6-sol" -> "gpt-5.6-sol", after the strips); and each
 * with "-preview". `-1m` / an effort map to the base model's price: models.dev's tiers carry long-context rates, and
 * an effort level does not change the per-token rate.
 */
export function candidates(id0: string): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  const push = (c: string, why: string) => { if (c && !out.some(([x]) => x === c)) out.push([c, why]); };
  let id = id0.trim().toLowerCase();
  push(id, "exact");
  const tag: string[] = [];
  const router = /^([a-z0-9-]+)\/(.+)$/.exec(id);
  if (router && !NAMESPACE.test(id)) { id = router[2]!; tag.push("router"); push(id, tag.join("+")); }
  if (Object.prototype.hasOwnProperty.call(LEGACY, id)) { id = LEGACY[id]!; tag.push("legacy"); push(id, tag.join("+")); }
  if (Object.prototype.hasOwnProperty.call(ALIASES, id)) for (const a of ALIASES[id]!) push(a, [...tag, "alias"].join("+"));
  let base = id;
  for (const [re, why] of SUFFIXES) {
    const n = base.replace(re, "");
    if (n !== base) { base = n; tag.push(why); push(base, tag.join("+")); }
  }
  for (const b of [...new Set([id, base])]) {
    const dotted = /^claude-/.test(b) ? b : b.replace(/(\d)-(?=\d)/g, "$1.");
    if (dotted !== b) push(dotted, [...tag, "dot"].join("+"));
    for (const x of [b, dotted]) push(`${x}-preview`, [...tag, ...(x === dotted && dotted !== b ? ["dot"] : []), "preview"].join("+"));
  }
  return out;
}

export type Hit = { p: string; m: string; e: PriceEntry };
/** lower-cased id (and its namespace-stripped form) -> the entries spelled that way, any provider. */
export function indexTable(table: PriceTable): Map<string, Hit[]> {
  const idx = new Map<string, Hit[]>();
  for (const [p, models] of table) for (const [m, e] of models) {
    const raw = m.toLowerCase();
    for (const k of new Set([raw, stripNamespace(raw)])) { const a = idx.get(k) ?? []; a.push({ p, m, e }); idx.set(k, a); }
  }
  return idx;
}

/**
 * The price of `provider/modelId` in `table`: models.dev's own entry for that provider and id first (pi-ai built-in
 * providers, the stub's "piayn-stub/stub" in tests), then the candidates, each only at its vendor (vendorsFor).
 */
export function matchPrice(table: PriceTable, idx: Map<string, Hit[]>, provider: string, modelId: string): PriceMatch | undefined {
  const direct = table.get(provider)?.get(modelId);
  if (direct) return { cost: direct.s, key: `${provider}/${modelId}`, how: "exact", ...(direct.f ? { fast: direct.f } : {}) };
  for (const [c, how] of candidates(modelId)) {
    const vendors = vendorsFor(c);
    if (!vendors.length) continue;
    for (const k of new Set([c, stripNamespace(c)])) {
      const hits = idx.get(k);
      if (!hits) continue;
      for (const v of vendors) { const h = hits.find((x) => x.p === v); if (h) return { cost: h.e.s, key: `${h.p}/${h.m}`, how, ...(h.e.f ? { fast: h.e.f } : {}) }; }
    }
  }
  return undefined;
}

// ---- the price book (fetch, cache, switch) --------------------------------------------------------------------------

export class PriceError extends Refusal {
  constructor(code: string, status: number, message: string) { super(code, status, message); }
}
const FETCH_MESSAGES: Record<string, string> = {
  redirect: "the price list answered with a redirect (not followed)",
  http_error: "the price list answered with an error",
  too_large: "the price list is larger than allowed",
  timeout: "the price list did not answer in time",
  unreachable: "cannot reach the price list",
  bad_json: "the price list is not JSON",
  bad_shape: "the price list does not look like models.dev's (too few priced models)",
};

export type PriceStatus = {
  source: "models.dev";
  /** The owner's switch (Settings > Spend; data/prices.json). Off: no fetch, no pricing. */
  on: boolean;
  /** Whether this server fetches at all (PIAYN_PRICES_URL=off, the stub without a URL, or a refused URL: no). */
  fetchable: boolean;
  fetchedAt?: number;
  count: number;
  lastError?: { code: string; at: number };
  refreshing: boolean;
  /** Stage 3.4g: false while the Spend switch (Settings > Extensions, `spend`) is off: then no fetch and no pricing either. */
  active: boolean;
};

/** What src/models.ts pricingModels needs (and src/agent.ts AgentOptions.modelPrices takes). */
export type PriceSource = { isOn(): boolean; priceFor(provider: string, modelId: string): PriceMatch | undefined };

export type PriceBook = PriceSource & {
  /** The match whatever the switch (GET /api/prices shows what would be used). */
  lookup(provider: string, modelId: string): PriceMatch | undefined;
  status(): PriceStatus;
  setOn(on: boolean): PriceStatus;
  /** Fetches now (coalesced; at most once per REFRESH_MIN_MS): PriceError prices_off 409, prices_busy 429, fetch codes 502. */
  refresh(): Promise<PriceStatus>;
  /** After listen: a first fetch when the table is missing or stale, then the hourly look. */
  start(): void;
  close(): void;
};

export type PriceBookOptions = {
  file: string;
  log?: (...a: unknown[]) => void;
  /** PIAYN_STUB=1: no fetch unless `url` is given. */
  stub?: boolean;
  /** PIAYN_PRICES_URL as set (undefined: models.dev, except in stub mode). */
  url?: string;
  now?: () => number;
  timeoutMs?: number;
  maxBytes?: number;
  minEntries?: number;
  refreshMinMs?: number;
  ttlMs?: number;
  checkMs?: number;
  fetch?: typeof fetch;
  /** Stage 3.4g: the Spend switch (src/spend.ts SPEND_EXTENSION); off: as if this book's own switch were off. */
  active?: () => boolean;
};

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);
/** The URL to fetch: undefined for "off" (or nothing set in stub mode); a refused URL gives an error code. */
export function pricesUrl(env: string | undefined, stub: boolean): { url?: string; error?: string } {
  if (env === undefined || env === "") return stub ? {} : { url: PRICES_URL };
  if (env.trim().toLowerCase() === "off") return {};
  let u: URL;
  try { u = new URL(env.trim()); } catch { return { error: "bad_url" }; }
  if (u.username || u.password || u.search || u.hash) return { error: "bad_url" };
  if (u.protocol === "https:" || (u.protocol === "http:" && LOOPBACK.has(u.hostname))) return { url: u.href };
  return { error: "bad_url" };
}

export function createPriceBook(o: PriceBookOptions): PriceBook {
  const log = o.log ?? (() => {});
  const active = (): boolean => { try { return o.active?.() ?? true; } catch { return true; } };
  const now = o.now ?? Date.now;
  const timeoutMs = o.timeoutMs ?? PRICES_TIMEOUT_MS, maxBytes = o.maxBytes ?? PRICES_MAX_BYTES, minEntries = o.minEntries ?? MIN_ENTRIES;
  const refreshMinMs = o.refreshMinMs ?? REFRESH_MIN_MS, ttlMs = o.ttlMs ?? PRICES_TTL_MS, checkMs = o.checkMs ?? PRICES_CHECK_MS;
  const doFetch = o.fetch ?? fetch;
  const src = pricesUrl(o.url, !!o.stub);
  if (src.error) log("prices: PIAYN_PRICES_URL refused (https:, or http: to a loopback host, or \"off\"); prices are not fetched");

  let on = true;
  let table: PriceTable = new Map();
  let idx = new Map<string, Hit[]>();
  let count = 0;
  let fetchedAt: number | undefined;
  let lastError: { code: string; at: number } | undefined = src.error ? { code: src.error, at: now() } : undefined;
  let lastAttempt = -Infinity;
  let inflight: Promise<PriceStatus> | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  const closer = new AbortController();
  const matches = new Map<string, PriceMatch | null>();

  const use = (t: { table: PriceTable; count: number }) => { table = t.table; count = t.count; idx = indexTable(table); matches.clear(); };
  // the cache (a missing or broken file: no table, the switch on)
  if (existsSync(o.file)) {
    try {
      const raw = JSON.parse(readFileSync(o.file, "utf8"));
      if (raw?.v !== 1) throw new Error("unknown version");
      if (typeof raw.on === "boolean") on = raw.on;
      if (typeof raw.fetchedAt === "number" && Number.isFinite(raw.fetchedAt)) fetchedAt = raw.fetchedAt;
      if (raw.lastError && typeof raw.lastError.code === "string" && /^[a-z_]{1,32}$/.test(raw.lastError.code) && Number.isFinite(raw.lastError.at)) lastError ??= { code: raw.lastError.code, at: raw.lastError.at };
      use(unpackTable(raw.providers));
      if (!count) fetchedAt = undefined;
    } catch (e: any) {
      log(`prices: ${o.file} unreadable (${errLine(e, 120)}); starting without a price table`);
    }
  }
  const save = () => {
    try {
      writeFileAtomic(o.file, JSON.stringify({ v: 1, source: "models.dev", on, ...(fetchedAt !== undefined ? { fetchedAt } : {}), count, ...(lastError ? { lastError } : {}), providers: packTable(table) }));
    } catch (e: any) { log(`prices: cannot write ${o.file}: ${errLine(e, 120)}`); }
  };
  const status = (): PriceStatus => ({ source: "models.dev", on, fetchable: !!src.url, ...(fetchedAt !== undefined ? { fetchedAt } : {}), count, ...(lastError ? { lastError: { ...lastError } } : {}), refreshing: !!inflight, active: active() });

  const lookup = (provider: string, modelId: string): PriceMatch | undefined => {
    if (!count || typeof provider !== "string" || typeof modelId !== "string") return undefined;
    const k = `${provider}\u0000${modelId}`;
    let m = matches.get(k);
    if (m === undefined) {
      m = matchPrice(table, idx, provider, modelId) ?? null;
      if (matches.size > 5000) matches.clear();
      matches.set(k, m);
    }
    return m ?? undefined;
  };

  async function fetchTable(url: string): Promise<{ table: PriceTable; count: number }> {
    const fail = (code: string, status = 502) => new PriceError(code, status, FETCH_MESSAGES[code] ?? code);
    const signal = AbortSignal.any([AbortSignal.timeout(timeoutMs), closer.signal]);
    const timedOut = (e: any) => signal.aborted || e?.name === "TimeoutError" || e?.name === "AbortError";
    let res: Response;
    try {
      // redirect "manual": a 3xx is answered as is, never followed; no credentials or cookies are sent
      res = await doFetch(url, { redirect: "manual", signal, credentials: "omit", headers: { accept: "application/json", "user-agent": "piayn" } });
    } catch (e: any) { throw fail(timedOut(e) ? "timeout" : "unreachable"); }
    try {
      if (res.status >= 300 && res.status < 400) throw fail("redirect");
      if (res.status < 200 || res.status >= 300) throw fail("http_error");
      let text: string;
      try { text = await readCapped(res, maxBytes); } catch (e: any) {
        if (e instanceof ProviderError && e.code === "too_large") throw fail("too_large");
        throw fail(timedOut(e) ? "timeout" : "unreachable");
      }
      let json: unknown;
      try { json = JSON.parse(text); } catch { throw fail("bad_json"); }
      const t = extractPrices(json);
      if (t.count < minEntries) throw fail("bad_shape");
      return t;
    } finally {
      if (!res.bodyUsed) await res.body?.cancel().catch(() => {});
    }
  }

  // the status a finished run answers: inflight is cleared first (the finally below runs after the return value is
  // built, so status() there would still say refreshing: true)
  const settled = (): PriceStatus => { inflight = undefined; return status(); };
  const run = (): Promise<PriceStatus> => {
    lastAttempt = now();
    inflight = (async () => {
      try {
        const t = await fetchTable(src.url!);
        if (closer.signal.aborted) return settled();
        use(t);
        fetchedAt = now();
        lastError = undefined;
        save();
        log(`prices: ${count} priced models from models.dev`);
        return settled();
      } catch (e: any) {
        const err = e instanceof PriceError ? e : new PriceError("unreachable", 502, FETCH_MESSAGES.unreachable!);
        if (closer.signal.aborted) throw err;
        lastError = { code: err.code, at: now() };
        save();
        log(`prices: refresh failed (${err.code}); ${count ? "the previous table stays in use" : "no price table yet"}`);
        throw err;
      } finally { inflight = undefined; }
    })();
    return inflight;
  };

  // not async: a refresh while one runs gets that same promise
  const refresh = (): Promise<PriceStatus> => {
    if (!on) return Promise.reject(new PriceError("prices_off", 409, "estimated prices are switched off"));
    if (!active()) return Promise.reject(new PriceError("prices_off", 409, "Spend is switched off (Settings > Extensions)"));
    if (!src.url) return Promise.reject(new PriceError("prices_off", 409, "this server does not fetch prices (PIAYN_PRICES_URL)"));
    if (inflight) return inflight;
    if (now() - lastAttempt < refreshMinMs) return Promise.reject(new PriceError("prices_busy", 429, "prices were just refreshed; try again in a minute"));
    return run();
  };
  /** Whether `at` is less than `limit` ago, within half a check (PRICES_CHECK_MS); a time ahead of the clock is not. */
  const within = (at: number, limit: number) => { const age = now() - at; return age >= 0 && age < limit - checkMs / 2; };
  /**
   * The background look: a fetch when on, fetchable, idle and the table missing or stale. An error waits about an hour,
   * also one read from data/prices.json (a restart right after a failure does not fetch again).
   */
  const tick = () => {
    if (!on || !active() || !src.url || inflight || closer.signal.aborted) return;
    if (fetchedAt !== undefined && within(fetchedAt, ttlMs)) return;
    if (lastError && within(lastError.at, checkMs)) return;
    run().catch(() => {});
  };

  return {
    isOn: () => on && active(),
    priceFor: (provider, modelId) => (on && active() ? lookup(provider, modelId) : undefined),
    lookup,
    status,
    setOn(next: boolean) {
      if (on !== next) { on = next; save(); log(`prices: estimated prices ${on ? "on" : "off"}`); }
      if (on && timer) tick();
      return status();
    },
    refresh,
    start() {
      if (timer || closer.signal.aborted) return;
      timer = setInterval(tick, checkMs);
      (timer as any).unref?.();
      tick();
    },
    close() {
      if (timer) clearInterval(timer);
      timer = undefined;
      closer.abort();
    },
  };
}
