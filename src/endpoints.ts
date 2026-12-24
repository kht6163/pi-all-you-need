/**
 * OpenAI-compatible endpoints the owner adds under Settings > Providers (Stage 4.7q, D229; adapted from pi-pocket (MIT)
 * #255 703df0df src/server/custom-providers.ts and its follow-ups cdeb62fd, 13249dc8, e7279b95, 57460c19). Each endpoint is
 * a provider of the live model registry ("ep-<name>", api openai-completions) with the models the owner chose, found
 * with GET <baseUrl>/models or typed by hand.
 *
 * Where it lives: $PIAYN_HOME/data/endpoints.json (600; the address, its address class, the models) and its key in
 * $PIAYN_HOME/data/endpoint-keys.json (600, with the origin it was saved for). piayn's models.json (the CLIProxyAPI page's
 * file, src/provider.ts) and Pi's own ~/.pi/agent/models.json are never touched, so a hand-written or linked models.json
 * keeps its comments, its link and its keys. A key is registered for masking (registerSecret) when it is loaded or saved,
 * is never returned to the browser (only key: "set" | "none" | "missing") and is never logged.
 *
 * What leaves this server (a new egress, reviewed like remote MCP, docs/sandbox-security.md §4e, D139): requests only to
 * the saved endpoint's origin — GET <baseUrl>/models when the owner asks (Find models) and the model requests of its
 * models (pi-ai openai-completions through endpointFetch). Every request, discovery and inference alike, goes through
 * endpointFetch:
 * - the URL's origin must be the endpoint's; http(s) only; https for a public address (a key over plain http to the
 *   internet is refused);
 * - the host is resolved once per request (5 s) and every address must be in the class the endpoint was saved with
 *   (public, loopback, tailnet, private: addresses.ts addressClass, the remote MCP policy); a "never" address (link-local
 *   with 169.254.169.254, multicast, reserved, mapped, ...) is always refused; a non-public class is saved only after the
 *   owner confirmed it (allowLocal: 409 ep_confirm_local first);
 * - piayn's own listening ports, DevTools, docker's TCP port and Tailscale's / the clouds' service addresses are refused
 *   (src/mcp/fetch.ts serviceTargets: ep_self_target);
 * - the request goes to exactly the checked IP (Host header and TLS serverName keep the name: no DNS rebinding between the
 *   check and the connection), redirect "manual" (any 3xx is ep_redirect: never followed, so the key never goes to another
 *   address), proxy false, no cookies; an endpoint without a key sends no Authorization at all;
 * - discovery: 10 s for the whole answer, 5 MiB, JSON with a data list (an error body is never read or echoed).
 * The saved key goes only to the origin it was saved for: another address needs the key typed again (13249dc8), and
 * Find models with "no key" sends none (57460c19).
 * Errors carry piayn's codes (EndpointError), never the runtime's message (it can carry the request).
 * The classification, the per-request pin, the self-target check and the pinned request's headers / target are
 * src/egress.ts's, shared with remote MCP (Stage 5.5g, D287); the refusals (codes, statuses, messages) are this file's.
 */
import { existsSync, readFileSync } from "node:fs";
import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";
import { join } from "node:path";
import { createProvider } from "@earendil-works/pi-ai/models";
import type { Model } from "@earendil-works/pi-ai";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { classifyHost, egressHeaders, isSelfTarget, pinAddress, pinnedTarget, type SelfTargets, tlsName, urlHost, urlPort } from "./egress.ts";
import { keepBad, writeFileAtomic } from "./home.ts";
import { maskAll, MIN_SECRET_LENGTH, registerSecret, tooShortToMask } from "./mask.ts";
import { DNS_TIMEOUT_MS, type LookupFn, refreshOwnAddresses } from "./addresses.ts";
import { ENDPOINT_PREFIX, isEndpointId } from "./registry.ts";
import { refuse, Refusal } from "./refusal.ts";
import { readResponseCapped } from "./stream-read.ts";
import { stubEnv } from "./stub-env.ts";

export { isEndpointId } from "./registry.ts";

export const ENDPOINT_LIMITS = {
  endpoints: 20,
  models: 500,
  name: 80,
  url: 2000,
  key: 4096,
  modelId: 200,
  contextWindow: 10_000_000,
  /** (Stage 5.0e, D264) a model's meta the owner sets: the smallest window and output, the highest $ per million tokens */
  minContextWindow: 1024,
  minMaxTokens: 256,
  maxPrice: 10_000,
  discoverMs: Number(stubEnv("PIAYN_ENDPOINT_TIMEOUT_MS")) || 10_000,
  discoverBytes: 5 * 1024 * 1024,
  dnsMs: DNS_TIMEOUT_MS,
};
/** An endpoint's address class: addresses.ts addressClass without "never" (never saved). */
export type EndpointNet = "public" | "loopback" | "tailnet" | "private";
/** Pi's thinking levels in order (a model's thinkingLevelMap names what each sends). */
export const ENDPOINT_THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type EndpointThinkingLevel = (typeof ENDPOINT_THINKING_LEVELS)[number];
/** One level a model thinks at and what goes out for it (reasoning_effort); "off" may send nothing (""). */
export type ThinkingTier = { level: EndpointThinkingLevel; value: string };
/** A model's price in $ per million tokens (pi-ai's cost). */
export type ModelPrice = { input: number; output: number; cacheRead?: number; cacheWrite?: number };
/**
 * A model of an endpoint. Besides its id (Stage 4.7q) what the owner says of it (Stage 5.0e, D264; after pi-pocket (MIT)
 * #287 c25b59c4): its context window and longest answer, whether it takes images, its thinking levels (each one's value),
 * and its price or "free" (no models.dev estimate either). Absent: as before (128000 / min(16000, window), text only,
 * no thinking, $0 and models.dev's estimate).
 */
export type EndpointModel = { id: string; contextWindow?: number; maxTokens?: number; images?: true; thinking?: ThinkingTier[]; price?: ModelPrice | "free" };
export type Endpoint = { id: string; name: string; baseUrl: string; net: EndpointNet; noKey?: true; models: EndpointModel[]; createdAt: number; updatedAt: number };
/** What the browser sees: never the key, only whether one is set. */
export type EndpointView = { id: string; name: string; baseUrl: string; net: EndpointNet; key: "set" | "none" | "missing"; models: EndpointModel[] };
type KeyRec = { origin: string; apiKey: string };

/** code: what the UI shows in its own language (lib.d/endpoints.js "ep.err.<code>"); message: English, for logs and curl. */
export class EndpointError extends Refusal {
  declare readonly params?: Record<string, string | number | boolean>;
}

const KEY_SHAPE = /^[\x21-\x7e]+$/; // printable ASCII, no whitespace / control characters (header-safe)
const MODEL_ID = /^[^\s\x00-\x1f\x7f]+$/;
const NAME_BAD = /[\x00-\x1f\x7f-\x9f]/;
const NETS: readonly string[] = ["public", "loopback", "tailnet", "private"];

/**
 * The endpoint's base URL as given, without trailing "/": http(s), a host that is a name or an IP, no user:pass@, no
 * query or fragment (Pi adds /chat/completions and /models to it, as pi-pocket's baseUrlOf).
 */
export function normalizeEndpointUrl(raw: unknown): string {
  const bad = (why = "the base URL must be a full http:// or https:// address, such as https://host/v1") => refuse(EndpointError, "ep_bad_url", why, { status: 400 });
  if (typeof raw !== "string") throw bad();
  const t = raw.trim();
  if (!t || t.length > ENDPOINT_LIMITS.url || /\s/.test(t)) throw bad();
  let u: URL;
  try { u = new URL(t); } catch { throw bad(); }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw refuse(EndpointError, "ep_url_scheme", "the base URL must start with http:// or https://", { status: 400 });
  if (u.username || u.password) throw refuse(EndpointError, "ep_url_userinfo", "put the key in the API key field, not in the URL", { status: 400 });
  if (u.search || u.hash || t.includes("?") || t.includes("#")) throw bad("no ?query or #fragment in the base URL");
  const host = urlHost(u);
  if (!host || (!isIP(host) && !/^[A-Za-z0-9.-]{1,253}$/.test(host))) throw bad("the URL's host is not a name or an IP address");
  return `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
}

/** Display name: one line, 1..80 characters. */
function nameOf(v: unknown): string {
  if (typeof v !== "string" || !v.trim()) throw refuse(EndpointError, "ep_bad_name", "enter a name", { status: 400 });
  const s = v.trim().replace(/\s+/g, " ");
  if (s.length > ENDPOINT_LIMITS.name || NAME_BAD.test(s)) throw refuse(EndpointError, "ep_bad_name", `the name must be one line of at most ${ENDPOINT_LIMITS.name} characters`, { status: 400 });
  return s;
}
const posInt = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 1 ? Math.min(Math.floor(v), ENDPOINT_LIMITS.contextWindow) : undefined);

const TIER_VALUE = /^[A-Za-z0-9._:-]{1,64}$/;
const metaFail = (model: string, field: string) => refuse(EndpointError, "ep_bad_model_meta", `${model}: its ${field} is not valid`, { status: 400, params: { model: model.slice(0, ENDPOINT_LIMITS.modelId), field } });
const wholeIn = (v: unknown, lo: number, hi: number) => typeof v === "number" && Number.isSafeInteger(v) && v >= lo && v <= hi;
/** A model's thinking levels: each of Pi's seven at most once, a value of 1-64 safe characters ("" only for off). */
function tiersOf(id: string, v: unknown): ThinkingTier[] {
  if (!Array.isArray(v) || !v.length || v.length > ENDPOINT_THINKING_LEVELS.length) throw metaFail(id, "thinking");
  const got = new Map<string, string>();
  for (const t of v) {
    const level = t?.level, value = typeof t?.value === "string" ? t.value.trim() : undefined;
    if (!(ENDPOINT_THINKING_LEVELS as readonly string[]).includes(level) || got.has(level) || value === undefined) throw metaFail(id, "thinking");
    if (!(value === "" ? level === "off" : TIER_VALUE.test(value))) throw metaFail(id, "thinking");
    got.set(level, value);
  }
  return ENDPOINT_THINKING_LEVELS.filter((l) => got.has(l)).map((level) => ({ level, value: got.get(level)! }));
}
/** A price: "free", or input and output (and cacheRead / cacheWrite) of 0..ENDPOINT_LIMITS.maxPrice $ per million tokens. */
function priceOf(id: string, v: unknown): ModelPrice | "free" {
  if (v === "free") return "free";
  const p = v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : undefined;
  const rate = (x: unknown) => typeof x === "number" && Number.isFinite(x) && x >= 0 && x <= ENDPOINT_LIMITS.maxPrice;
  if (!p || !rate(p.input) || !rate(p.output)) throw metaFail(id, "price");
  for (const k of ["cacheRead", "cacheWrite"]) if (p[k] !== undefined && !rate(p[k])) throw metaFail(id, "price");
  return { input: p.input as number, output: p.output as number, ...(p.cacheRead !== undefined ? { cacheRead: p.cacheRead as number } : {}), ...(p.cacheWrite !== undefined ? { cacheWrite: p.cacheWrite as number } : {}) };
}
/**
 * The models asked for: ids (strings or {id, ...meta}), each once, at most ENDPOINT_LIMITS.models. A model in `before`
 * (an update) starts from its saved meta: a field left out stays, null takes it away (pi-pocket c25b59c4; a browser of
 * before Stage 5.0e that sends {id, contextWindow} keeps the rest). `strict` (a request): a field out of its range is
 * refused (ep_bad_model_meta {model, field}); not strict (the file read back): it is left out.
 */
export function modelsOf(value: unknown, before?: ReadonlyMap<string, EndpointModel>, strict = true): EndpointModel[] {
  if (!Array.isArray(value)) throw refuse(EndpointError, "ep_bad_models", "models must be a list", { status: 400 });
  if (value.length > ENDPOINT_LIMITS.models) throw refuse(EndpointError, "ep_bad_models", `at most ${ENDPOINT_LIMITS.models} models`, { status: 400, params: { max: ENDPOINT_LIMITS.models } });
  const seen = new Map<string, EndpointModel>();
  for (const each of value) {
    const entry = typeof each === "string" ? { id: each } : each && typeof each === "object" ? each as Record<string, unknown> : undefined;
    const id = typeof entry?.id === "string" ? entry.id.trim() : "";
    if (!id || id.length > ENDPOINT_LIMITS.modelId || !MODEL_ID.test(id)) throw refuse(EndpointError, "ep_bad_models", `each model needs an id of 1 to ${ENDPOINT_LIMITS.modelId} characters without spaces`, { status: 400, params: { max: ENDPOINT_LIMITS.modelId } });
    const m: EndpointModel = { ...(before?.get(id) ? JSON.parse(JSON.stringify(before.get(id))) : {}), id };
    const field = (k: keyof EndpointModel, parse: (v: unknown) => unknown) => {
      if (!entry || !(k in entry)) return;
      const v = entry[k];
      if (v === null || v === undefined || (k === "images" && v === false)) { delete m[k]; return; }
      try { (m as any)[k] = parse(v); }
      catch (e) { if (strict) throw e; delete m[k]; }
    };
    field("contextWindow", (v) => {
      if (wholeIn(v, ENDPOINT_LIMITS.minContextWindow, ENDPOINT_LIMITS.contextWindow)) return v;
      // (not strict, or an old browser's typed window: within the old bounds it is kept as it was read before 5.0e)
      if (!strict && posInt(v)) return posInt(v);
      throw metaFail(id, "contextWindow");
    });
    field("maxTokens", (v) => { if (wholeIn(v, ENDPOINT_LIMITS.minMaxTokens, ENDPOINT_LIMITS.contextWindow)) return v; throw metaFail(id, "maxTokens"); });
    field("images", (v) => { if (v === true) return true; throw metaFail(id, "images"); });
    field("thinking", (v) => tiersOf(id, v));
    field("price", (v) => priceOf(id, v));
    if (m.maxTokens !== undefined && m.maxTokens > (m.contextWindow ?? 128000)) { if (strict) throw metaFail(id, "maxTokens"); delete m.maxTokens; }
    seen.set(id, m);
  }
  return [...seen.values()];
}

/**
 * The models of an OpenAI /models answer: data[].id, with a context window when the server names one (vLLM
 * max_model_len, LM Studio / OpenRouter context_length, context_window). Sorted, at most ENDPOINT_LIMITS.models.
 */
export function parseModelList(body: unknown): EndpointModel[] {
  const list = (body as any)?.data;
  if (!Array.isArray(list)) throw refuse(EndpointError, "ep_bad_shape", "the answer has no list of models", { status: 502 });
  const out = new Map<string, EndpointModel>();
  for (const e of list.slice(0, 5000)) {
    const id = e?.id;
    if (typeof id !== "string" || !id || id.length > ENDPOINT_LIMITS.modelId || !MODEL_ID.test(id) || out.has(id)) continue;
    const cw = posInt(e?.max_model_len) ?? posInt(e?.context_length) ?? posInt(e?.context_window);
    out.set(id, { id, ...(cw ? { contextWindow: cw } : {}) });
  }
  return [...out.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).slice(0, ENDPOINT_LIMITS.models);
}

/** A provider id from a name: "ep-" + lowercase words joined by "-", not one taken (pi-pocket idFor; e7279b95: "endpoint" for a name without letters). */
export function endpointIdFor(name: string, taken: (id: string) => boolean): string {
  const base = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "") || "endpoint";
  let id = `${ENDPOINT_PREFIX}${base}`;
  for (let n = 2; taken(id); n++) id = `${ENDPOINT_PREFIX}${base}-${n}`;
  return id;
}

// ---- targets

export type { SelfTargets } from "./egress.ts";
export type EndpointDeps = {
  /** DNS (tests inject). */
  lookup?: LookupFn;
  /** The fetch that connects (tests: a spy). */
  baseFetch?: (url: string, init: any) => Promise<Response>;
  /** Refused targets (default: src/mcp/fetch.ts serviceTargets, every 2 s). */
  self?: () => SelfTargets | Promise<SelfTargets>;
  /** PIAYN_ENDPOINT_NET ("loopback": tests reach loopback endpoints only); process.env by default. */
  env?: Record<string, string | undefined>;
};

let defaultSelf: { at: number; t?: SelfTargets } = { at: 0 };
async function serviceSelf(): Promise<SelfTargets> {
  if (defaultSelf.t && Date.now() - defaultSelf.at < 2000) return defaultSelf.t;
  const { serviceTargets } = await import("./mcp/fetch.ts");
  const t = await serviceTargets();
  defaultSelf = { at: Date.now(), t };
  return t;
}

/**
 * The class of a base URL's host (a save or Find models): every resolved address in one class (else ep_address_mixed),
 * none "never" (else ep_address_denied). An IP literal is not resolved.
 */
export async function classifyEndpoint(baseUrl: string, deps: EndpointDeps = {}): Promise<EndpointNet> {
  const u = new URL(baseUrl);
  const host = urlHost(u);
  try { refreshOwnAddresses(); } catch {}
  const { net } = await classifyHost(host, deps.lookup ?? (dnsLookup as unknown as LookupFn), ENDPOINT_LIMITS.dnsMs, (why) =>
    why === "dns" ? refuse(EndpointError, "ep_dns_failed", "the endpoint's name did not resolve", { status: 502 })
    : why === "never" ? refuse(EndpointError, "ep_address_denied", "the endpoint's address is never allowed (link-local, metadata, multicast, reserved, mapped, ...)", { status: 400 })
    : refuse(EndpointError, "ep_address_mixed", "the endpoint's name resolves to addresses of different kinds (public, loopback, tailnet, LAN)", { status: 400 }));
  netAllowed(net, deps.env ?? process.env);
  if (net === "public" && u.protocol !== "https:") throw refuse(EndpointError, "ep_url_scheme", "a public endpoint needs https://", { status: 400 });
  return net;
}
function netAllowed(net: EndpointNet, env: Record<string, string | undefined>): void {
  const only = env.PIAYN_ENDPOINT_NET;
  if (only !== undefined && only !== "" && !(only === "loopback" && net === "loopback")) throw refuse(EndpointError, "ep_address_denied", "this server reaches loopback endpoints only (PIAYN_ENDPOINT_NET)", { status: 400 });
}

/**
 * The fetch every request to an endpoint goes through (discovery and pi-ai's model requests): the endpoint's origin
 * only, the address class it was saved with checked again on every request, the request sent to exactly the checked IP,
 * redirects refused. `key`: undefined for an endpoint without a key (any Authorization header is dropped).
 */
export function endpointFetch(ep: { baseUrl: string; net: EndpointNet; noKey?: boolean }, deps: EndpointDeps = {}) {
  const base = new URL(ep.baseUrl);
  const env = deps.env ?? process.env;
  const lookupFn = deps.lookup ?? (dnsLookup as unknown as LookupFn);
  const baseFetch = deps.baseFetch ?? ((u: string, i: any) => fetch(u, i));
  const self = deps.self ?? serviceSelf;
  return async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const req = typeof input === "object" && !(input instanceof URL) ? input as Request : undefined;
    const url = new URL(req ? req.url : typeof input === "string" ? input : (input as URL).href);
    if (url.origin !== base.origin || url.username || url.password) throw refuse(EndpointError, "ep_cross_origin", "a request to another origin than the endpoint's", { status: 400 });
    if (req && req.body) throw refuse(EndpointError, "ep_protocol", "a request object with a body", { status: 400 });
    netAllowed(ep.net, env);
    if (ep.net === "public" && url.protocol !== "https:") throw refuse(EndpointError, "ep_url_scheme", "a public endpoint needs https://", { status: 400 });
    const host = urlHost(url);
    const pinned = pinAddress(host, ep.net, lookupFn, ENDPOINT_LIMITS.dnsMs, (why) =>
      why === "never" ? refuse(EndpointError, "ep_address_denied", "the address is never allowed", { status: 400 })
      : why === "changed" ? refuse(EndpointError, "ep_address_changed", `the address is not ${ep.net} any more: save the endpoint again`, { status: 409 })
      : why === "name_never" ? refuse(EndpointError, "ep_address_denied", "the name resolves to an address that is never allowed", { status: 400 })
      : why === "name_changed" ? refuse(EndpointError, "ep_address_changed", `the name no longer resolves to ${ep.net} addresses only: save the endpoint again`, { status: 409 })
      : refuse(EndpointError, "ep_dns_failed", "the endpoint's name did not resolve", { status: 502 }));
    const ip = typeof pinned === "string" ? pinned : await pinned;
    if (isSelfTarget(ip, urlPort(url), await self())) throw refuse(EndpointError, "ep_self_target", "piayn never connects to itself, DevTools, docker or a cloud's service address", { status: 400 });
    const headers = egressHeaders((init.headers ?? req?.headers) as Bun.HeadersInit | undefined, url, ep.noKey ? ["authorization"] : []);
    const res = await baseFetch(pinnedTarget(url, ip, urlPort(url)), {
      method: init.method ?? req?.method ?? "GET", headers, body: init.body, signal: init.signal ?? req?.signal,
      redirect: "manual", proxy: false, credentials: "omit",
      ...tlsName(host),
    });
    if (res.status >= 300 && res.status < 400) {
      try { await res.body?.cancel(); } catch {}
      throw refuse(EndpointError, "ep_redirect", `the endpoint redirected (HTTP ${res.status}); redirects are never followed`, { status: 502, params: { status: res.status } });
    }
    return res;
  };
}

const readCapped = (res: Response, cap: number): Promise<string> => readResponseCapped(res, cap, () => refuse(EndpointError, "ep_too_large", "the model list is too large", { status: 502 }));

// ---- the store

/** Whether reading a stored list (modelsOf, not strict) left out a model or a field of one. */
const modelsLost = (raw: any[], read: EndpointModel[]): boolean => raw.length !== read.length
  || raw.some((m, i) => !!m && typeof m === "object" && Object.keys(m).some((k) => m[k] !== null && m[k] !== false && !(k in read[i]!)));

type Registry = { setProvider(p: any): void; deleteProvider(id: string): void; getProvider?(id: string): any };
export type EndpointInput = { name?: unknown; baseUrl?: unknown; apiKey?: unknown; noKey?: unknown; models?: unknown; allowLocal?: unknown };

/** Holds the endpoints, sets them into the live registry and serves the routes' changes (one at a time). */
export class EndpointStore {
  private endpoints: Endpoint[] = [];
  private keys = new Map<string, KeyRec>();
  private registry?: Registry;
  private queue: Promise<unknown> = Promise.resolve();
  readonly file: string;
  readonly keyFile: string;

  constructor(private opts: { dataDir: string; log: (...a: unknown[]) => void; deps?: EndpointDeps; taken?: (id: string) => boolean }) {
    this.file = join(opts.dataDir, "endpoints.json");
    this.keyFile = join(opts.dataDir, "endpoint-keys.json");
  }

  /** The files load() did not read whole: the next save keeps them as .bad first (Stage 13.1g, home.ts keepBad). */
  private bad = new Set<string>();
  /** Reads both files; a broken entry is skipped (logged), a broken file is an empty list (logged, kept as .bad by the next save). */
  load(): void {
    this.endpoints = [];
    this.keys = new Map();
    this.bad.clear();
    const read = (f: string) => {
      if (!existsSync(f)) return undefined;
      try {
        const j = JSON.parse(readFileSync(f, "utf8"));
        const list = f === this.file ? Array.isArray(j?.endpoints) : !!j?.keys && typeof j.keys === "object";
        if (j?.v !== 1 || !list) this.bad.add(f);
        return j;
      } catch { this.bad.add(f); this.opts.log(`endpoints: ${f} is not valid JSON; it is ignored until the next save`); return undefined; }
    };
    const k = read(this.keyFile);
    for (const [id, rec] of Object.entries(k?.keys && typeof k.keys === "object" ? k.keys : {})) {
      const r = rec as any;
      if (!isEndpointId(id) || typeof r?.origin !== "string" || typeof r?.apiKey !== "string" || !r.apiKey || r.apiKey.length > ENDPOINT_LIMITS.key || !KEY_SHAPE.test(r.apiKey)) { this.bad.add(this.keyFile); continue; }
      registerSecret(r.apiKey, `endpoint ${id} API key`);
      this.keys.set(id, { origin: r.origin, apiKey: r.apiKey });
    }
    const e = read(this.file);
    if (e?.endpoints?.length > ENDPOINT_LIMITS.endpoints) this.bad.add(this.file);
    for (const raw of Array.isArray(e?.endpoints) ? e.endpoints.slice(0, ENDPOINT_LIMITS.endpoints) : []) {
      try {
        if (!isEndpointId(raw?.id) || !NETS.includes(raw?.net) || this.endpoints.some((x) => x.id === raw.id)) throw new Error("bad id or class");
        const ep: Endpoint = {
          id: raw.id, name: nameOf(raw.name), baseUrl: normalizeEndpointUrl(raw.baseUrl), net: raw.net,
          ...(raw.noKey === true ? { noKey: true as const } : {}), models: modelsOf(raw.models ?? [], undefined, false),
          createdAt: Number(raw.createdAt) || 0, updatedAt: Number(raw.updatedAt) || 0,
        };
        this.endpoints.push(ep);
        if (Array.isArray(raw.models) && modelsLost(raw.models, ep.models)) this.bad.add(this.file);
      } catch { this.bad.add(this.file); this.opts.log(`endpoints: an entry of ${this.file} is not usable and is skipped`); }
    }
    // a save drops the key of an endpoint it does not know: the keys of the ones not read are kept with them
    if (this.bad.has(this.file)) this.bad.add(this.keyFile);
    this.apply();
  }

  /** The live (unmasked) registry the agent uses: every endpoint is set into it now and after every change. */
  attach(registry: Registry): void { this.registry = registry; this.apply(); }
  private applied = new Set<string>();
  private apply(): void {
    if (!this.registry) return;
    const now = new Set(this.endpoints.map((e) => e.id));
    for (const id of this.applied) if (!now.has(id)) { try { this.registry.deleteProvider(id); } catch {} }
    this.applied = new Set();
    for (const ep of this.endpoints) {
      try { this.registry.setProvider(this.buildProvider(ep)); this.applied.add(ep.id); }
      catch (e: any) { this.opts.log(`endpoint ${ep.id}: not loaded: ${maskAll(String(e?.message ?? e))}`); }
    }
  }

  ids(): string[] { return this.endpoints.map((e) => e.id); }
  baseUrls(): string[] { return this.endpoints.map((e) => e.baseUrl); }
  get(id: string): Endpoint | undefined { return this.endpoints.find((e) => e.id === id); }
  /** The key for an endpoint, only while it belongs to the endpoint's origin. Never leaves the server. */
  private keyFor(ep: Endpoint): string | undefined {
    if (ep.noKey) return undefined;
    const k = this.keys.get(ep.id);
    return k && k.origin === new URL(ep.baseUrl).origin ? k.apiKey : undefined;
  }
  private keyState(ep: Endpoint): EndpointView["key"] { return ep.noKey ? "none" : this.keyFor(ep) ? "set" : "missing"; }
  view(ep: Endpoint): EndpointView { return { id: ep.id, name: ep.name, baseUrl: ep.baseUrl, net: ep.net, key: this.keyState(ep), models: ep.models.map((m) => JSON.parse(JSON.stringify(m))) }; }
  list(): EndpointView[] { return this.endpoints.map((e) => this.view(e)).sort((a, b) => a.name.localeCompare(b.name)); }

  /** The pi-ai provider of an endpoint: openai-completions over endpointFetch; the key resolved per request. */
  buildProvider(ep: Endpoint) {
    const models = ep.models.map((m) => {
      const contextWindow = m.contextWindow ?? 128000;
      const price = m.price && m.price !== "free" ? m.price : undefined;
      const out: any = {
        id: m.id, name: m.id, api: "openai-completions", provider: ep.id, baseUrl: ep.baseUrl, reasoning: false, input: m.images ? ["text", "image"] : ["text"],
        cost: { input: price?.input ?? 0, output: price?.output ?? 0, cacheRead: price?.cacheRead ?? 0, cacheWrite: price?.cacheWrite ?? 0 },
        contextWindow, maxTokens: m.maxTokens ?? Math.min(16000, contextWindow),
      };
      // (Stage 5.0e) the owner's levels: each one listed sends its value; one not listed is null (pi-ai offers and clamps
      // to the listed ones); off without a value sends nothing (left out of the map: pi-ai's off), off not listed: null
      if (m.thinking?.length) {
        const sent = new Map(m.thinking.map((t) => [t.level, t.value]));
        out.reasoning = true;
        out.thinkingLevelMap = Object.fromEntries(ENDPOINT_THINKING_LEVELS.flatMap((l) => (sent.get(l) === "" ? [] : [[l, sent.get(l) ?? null]])));
      }
      // "free": no models.dev estimate for it (src/models.ts pricingModels: the owner's price, else models.dev, else none)
      if (m.price === "free") out.piaynFree = true;
      return out as Model<any>;
    });
    const key = () => this.keyFor(this.get(ep.id) ?? ep);
    const ready = () => !!ep.noKey || !!key();
    const p = createProvider({
      id: ep.id,
      name: ep.name,
      baseUrl: ep.baseUrl,
      auth: {
        apiKey: {
          name: `${ep.name} (Settings > Providers)`,
          check: async () => (ready() ? { type: "api_key" as const, source: ep.noKey ? "no key" : "stored key" } : undefined),
          // the OpenAI client needs some key: an endpoint without one gets a placeholder that endpointFetch never sends
          resolve: async () => { const k = ep.noKey ? "none" : key(); return k ? { auth: { apiKey: k }, source: ep.noKey ? "no key" : "stored key" } : undefined; },
        },
      },
      models,
      api: { "openai-completions": openAICompletionsApi() } as any,
    });
    const fetchFn = endpointFetch(ep, this.opts.deps);
    const guarded = (async (input: any, init?: any) => {
      try { return await fetchFn(input, init); }
      catch (e) { if (e instanceof EndpointError) this.opts.log(`endpoint ${ep.id}: request refused: ${e.code}`); throw e; }
    }) as any;
    return {
      ...p,
      stream: ((model: any, context: any, o?: any) => p.stream(model, context, { ...o, fetch: guarded })) as typeof p.stream,
      streamSimple: ((model: any, context: any, o?: any) => p.streamSimple(model, context, { ...o, fetch: guarded })) as typeof p.streamSimple,
    };
  }

  private serial<T>(run: () => Promise<T>): Promise<T> {
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => {});
    return next;
  }

  /** A typed key, `null` for "no key", undefined for "leave it". Shape-checked; never logged. */
  private keyInput(input: EndpointInput): string | null | undefined {
    if (input.noKey === true) return null;
    if (input.apiKey === undefined || input.apiKey === null || input.apiKey === "") return undefined;
    if (typeof input.apiKey !== "string") throw refuse(EndpointError, "ep_bad_key", "the API key must be a string", { status: 400 });
    const k = input.apiKey.trim();
    if (!k || k.length > ENDPOINT_LIMITS.key || !KEY_SHAPE.test(k)) throw refuse(EndpointError, "ep_bad_key", `the API key must be printable ASCII without spaces (at most ${ENDPOINT_LIMITS.key} characters)`, { status: 400 });
    return k;
  }
  /** The address class, refused unless public or confirmed (allowLocal) or the same class at the same origin as before. */
  private async target(baseUrl: string, input: EndpointInput, before?: Endpoint): Promise<EndpointNet> {
    const net = await classifyEndpoint(baseUrl, this.opts.deps);
    const same = !!before && before.net === net && new URL(before.baseUrl).origin === new URL(baseUrl).origin;
    if (net !== "public" && input.allowLocal !== true && !same) throw refuse(EndpointError, "ep_confirm_local", `the endpoint is a ${net} address: confirm that this server may connect to it`, { status: 409, params: { net } });
    const self = await (this.opts.deps?.self ?? serviceSelf)();
    const u = new URL(baseUrl), host = urlHost(u);
    if (isIP(host) && isSelfTarget(host, urlPort(u), self)) throw refuse(EndpointError, "ep_self_target", "piayn never connects to itself, DevTools, docker or a cloud's service address", { status: 400 });
    return net;
  }

  /** Writes both files (the new state); undone in memory when a write fails. */
  private save(next: Endpoint[], keys: Map<string, KeyRec>): void {
    const keep = new Map([...keys].filter(([id]) => next.some((e) => e.id === id)));
    try {
      for (const f of this.bad) keepBad(f, this.opts.log);
      writeFileAtomic(this.keyFile, `${JSON.stringify({ v: 1, keys: Object.fromEntries(keep) })}\n`);
      writeFileAtomic(this.file, `${JSON.stringify({ v: 1, endpoints: next }, null, 2)}\n`);
    } catch (e: any) {
      this.opts.log(`endpoints save failed: ${maskAll(String(e?.message ?? e))}`);
      throw refuse(EndpointError, "fs", "could not save the endpoints (see the server log)", { status: 500 });
    }
    this.bad.clear();
    this.endpoints = next;
    this.keys = keep;
    this.apply();
  }
  /** A file Pi would refuse is not written (cdeb62fd): the provider is built before the save. */
  // (Stage 5.0e) was `check`, which the public async check(input) below shadowed: the build never ran before a save
  private assertLoads(ep: Endpoint): void {
    try { this.buildProvider(ep); } catch { throw refuse(EndpointError, "ep_invalid", "the endpoint could not be loaded", { status: 400 }); }
  }
  private taken(id: string): boolean {
    return this.endpoints.some((e) => e.id === id) || !!this.opts.taken?.(id) || (() => { try { return !!this.registry?.getProvider?.(id); } catch { return false; } })();
  }

  /** Add an endpoint. Errors: ep_bad_* 400, ep_key_required 400, ep_confirm_local 409, ep_too_many 409, address codes, fs 500. */
  create(input: EndpointInput, peer = ""): Promise<{ endpoint: EndpointView; warning?: string; warningCode?: string; warningParams?: Record<string, number> }> {
    return this.serial(async () => {
      const name = nameOf(input.name);
      const baseUrl = normalizeEndpointUrl(input.baseUrl);
      const models = modelsOf(input.models ?? []);
      if (!models.length) throw refuse(EndpointError, "ep_no_models", "choose or type at least one model", { status: 400 });
      const key = this.keyInput(input);
      if (key === undefined) throw refuse(EndpointError, "ep_key_required", "enter an API key, or choose No key", { status: 400 });
      if (this.endpoints.length >= ENDPOINT_LIMITS.endpoints) throw refuse(EndpointError, "ep_too_many", `at most ${ENDPOINT_LIMITS.endpoints} endpoints`, { status: 409, params: { max: ENDPOINT_LIMITS.endpoints } });
      const net = await this.target(baseUrl, input);
      const now = Date.now();
      const ep: Endpoint = { id: endpointIdFor(name, (id) => this.taken(id)), name, baseUrl, net, ...(key === null ? { noKey: true as const } : {}), models, createdAt: now, updatedAt: now };
      this.assertLoads(ep);
      const keys = new Map(this.keys);
      if (key) { keys.set(ep.id, { origin: new URL(baseUrl).origin, apiKey: key }); registerSecret(key, `endpoint ${ep.id} API key`); }
      this.save([...this.endpoints, ep], keys);
      this.opts.log(`endpoint added: ${ep.id} ${new URL(baseUrl).origin} (${net}), ${models.length} models, ${key ? "key set" : "no key"}${peer ? ` (from ${peer})` : ""}`);
      return { endpoint: this.view(ep), ...(shortKey(key).warningCode ? shortKey(key) : lowMaxTokens(models)) };
    });
  }

  /** Change an endpoint: name, URL, models (a kept model keeps its context window), key, as given. */
  update(id: string, input: EndpointInput, peer = ""): Promise<{ endpoint: EndpointView; warning?: string; warningCode?: string; warningParams?: Record<string, number> }> {
    return this.serial(async () => {
      const cur = this.get(id);
      if (!cur) throw refuse(EndpointError, "ep_not_found", "no such endpoint", { status: 404 });
      const key = this.keyInput(input);
      const next: Endpoint = { ...cur, models: cur.models.map((m) => ({ ...m })) };
      if (input.name !== undefined) next.name = nameOf(input.name);
      if (input.baseUrl !== undefined) {
        next.baseUrl = normalizeEndpointUrl(input.baseUrl);
        // the saved key goes only where it was saved for (pi-pocket 13249dc8)
        const moved = new URL(next.baseUrl).origin !== new URL(cur.baseUrl).origin;
        if (moved && key === undefined && !cur.noKey) throw refuse(EndpointError, "ep_key_required", "the address changed: enter the API key again, or choose No key", { status: 400, params: { baseChanged: true } });
        next.net = await this.target(next.baseUrl, input, cur);
      }
      if (input.models !== undefined) {
        const ms = modelsOf(input.models, new Map(cur.models.map((m) => [m.id, m])));
        if (!ms.length) throw refuse(EndpointError, "ep_no_models", "choose or type at least one model", { status: 400 });
        next.models = ms;
      }
      const keys = new Map(this.keys);
      if (key === null) { next.noKey = true; keys.delete(id); }
      else if (key !== undefined) { delete next.noKey; keys.set(id, { origin: new URL(next.baseUrl).origin, apiKey: key }); }
      if (!next.noKey && !keys.has(id)) throw refuse(EndpointError, "ep_key_required", "enter an API key, or choose No key", { status: 400 });
      next.updatedAt = Date.now();
      this.assertLoads(next);
      if (key) registerSecret(key, `endpoint ${id} API key`);
      this.save(this.endpoints.map((e) => (e.id === id ? next : e)), keys);
      this.opts.log(`endpoint changed: ${id} ${new URL(next.baseUrl).origin} (${next.net}), ${next.models.length} models${key ? ", new key" : key === null ? ", no key" : ""}${peer ? ` (from ${peer})` : ""}`);
      return { endpoint: this.view(next), ...(shortKey(key ?? undefined).warningCode ? shortKey(key ?? undefined) : lowMaxTokens(next.models)) };
    });
  }

  /** Take an endpoint out, its key with it. */
  remove(id: string, peer = ""): Promise<void> {
    return this.serial(async () => {
      if (!this.get(id)) throw refuse(EndpointError, "ep_not_found", "no such endpoint", { status: 404 });
      const keys = new Map(this.keys);
      keys.delete(id);
      this.save(this.endpoints.filter((e) => e.id !== id), keys);
      this.opts.log(`endpoint removed: ${id}${peer ? ` (from ${peer})` : ""}`);
    });
  }

  /**
   * The address check the form runs before Find models or a save (no request to the endpoint: DNS only): its class and
   * whether the owner must confirm it (a non-public class, unless it is the saved endpoint's own origin and class).
   */
  async check(input: { baseUrl?: unknown; id?: unknown }): Promise<{ net: EndpointNet; confirm: boolean }> {
    const baseUrl = normalizeEndpointUrl(input.baseUrl);
    const saved = typeof input.id === "string" && input.id ? this.get(input.id) : undefined;
    const net = await classifyEndpoint(baseUrl, this.opts.deps);
    const same = !!saved && saved.net === net && new URL(saved.baseUrl).origin === new URL(baseUrl).origin;
    return { net, confirm: net !== "public" && !same };
  }

  /**
   * Find models: GET <baseUrl>/models with the key typed, or the saved endpoint's own key (only for its own origin), or
   * none (noKey). Not saved. A typed key is registered for masking only once the endpoint accepted it.
   */
  async discover(input: EndpointInput & { id?: unknown }): Promise<{ models: EndpointModel[]; net: EndpointNet }> {
    const baseUrl = normalizeEndpointUrl(input.baseUrl);
    const typed = this.keyInput(input);
    const saved = typeof input.id === "string" && input.id ? this.get(input.id) : undefined;
    if (typeof input.id === "string" && input.id && !saved) throw refuse(EndpointError, "ep_not_found", "no such endpoint", { status: 404 });
    let key: string | undefined = typed ?? undefined;
    if (typed === undefined && saved && !saved.noKey) {
      if (new URL(saved.baseUrl).origin !== new URL(baseUrl).origin) throw refuse(EndpointError, "ep_key_required", "the address changed: enter the API key again to ask it", { status: 400, params: { baseChanged: true } });
      key = this.keyFor(saved);
    }
    const net = await this.target(baseUrl, input, saved);
    const f = endpointFetch({ baseUrl, net, noKey: !key }, this.opts.deps);
    const signal = AbortSignal.timeout(ENDPOINT_LIMITS.discoverMs);
    let res: Response;
    try {
      res = await f(`${baseUrl}/models`, { headers: { accept: "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}) }, signal });
    } catch (e: any) {
      if (e instanceof EndpointError) throw e;
      throw signal.aborted || e?.name === "TimeoutError" || e?.name === "AbortError"
        ? refuse(EndpointError, "ep_timeout", `no answer within ${Math.round(ENDPOINT_LIMITS.discoverMs / 1000)} s`, { status: 504, params: { seconds: Math.round(ENDPOINT_LIMITS.discoverMs / 1000) } })
        : refuse(EndpointError, "ep_unreachable", "could not reach the endpoint; check the URL", { status: 502 });
    }
    try {
      if (res.status === 401 || res.status === 403) throw refuse(EndpointError, "ep_unauthorized", `the endpoint refused the key (HTTP ${res.status})`, { status: 502, params: { status: res.status } });
      if (res.status < 200 || res.status >= 300) throw refuse(EndpointError, "ep_http_error", `the endpoint answered HTTP ${res.status} for /models; type the model ids by hand`, { status: 502, params: { status: res.status } });
      let text: string;
      try { text = await readCapped(res, ENDPOINT_LIMITS.discoverBytes); }
      catch (e: any) {
        if (e instanceof EndpointError) throw e;
        throw signal.aborted ? refuse(EndpointError, "ep_timeout", "the model list took too long", { status: 504, params: { seconds: Math.round(ENDPOINT_LIMITS.discoverMs / 1000) } }) : refuse(EndpointError, "ep_unreachable", "the answer broke off", { status: 502 });
      }
      let body: unknown;
      try { body = JSON.parse(text); } catch { throw refuse(EndpointError, "ep_bad_json", "the answer is not JSON; type the model ids by hand", { status: 502 }); }
      const models = parseModelList(body);
      if (typed) registerSecret(typed, "endpoint API key (Find models)");
      return { models, net };
    } finally {
      if (!res.bodyUsed) await res.body?.cancel().catch(() => {});
    }
  }
}

const shortKey = (key: string | undefined | null) =>
  key && tooShortToMask(key)
    ? { warning: `the key is shorter than ${MIN_SECRET_LENGTH} characters, so it is not masked in output and logs`, warningCode: "short_key", warningParams: { min: MIN_SECRET_LENGTH } }
    : {};

/** (Stage 5.0e) An output limit under this also cuts the compaction summary short (it is written in at most that). */
export const LOW_MAX_TOKENS = 8192;
const lowMaxTokens = (models: EndpointModel[]) => {
  const low = models.find((m) => m.maxTokens !== undefined && m.maxTokens < LOW_MAX_TOKENS);
  return low ? { warning: `${low.id} answers at most ${low.maxTokens} tokens: a summary of the session is cut at that too`, warningCode: "low_max_tokens", warningParams: { max: low.maxTokens!, min: LOW_MAX_TOKENS } } : {};
};
