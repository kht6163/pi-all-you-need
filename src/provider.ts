// The web UI's provider page: the CLIProxyAPI address and key entered there, the model list fetched from it, and the
// default model (any registry provider's model since the built-in providers; data/provider.json "defaultModel", with the
// legacy "model" string kept for CLIProxyAPI defaults so an older binary still reads it). The key lives only in $PIAYN_HOME/data/provider-key (600, with the address it belongs to); models.json
// is generated with every fetched model and apiKey "@piayn/stored-key" (models.ts resolves it per request). A
// hand-written models.json with a "$ENV" key keeps working unchanged until the page saves over it.
//
// What leaves this server: the key goes only to <base>/v1/models (the fetch below) and to inference at that address.
// Responses from CLIProxyAPI are bounded (timeout, byte caps), never followed through redirects, and never echoed:
// errors carry fixed Korean messages chosen by code.
import { existsSync, readFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { keepBad, writeFileAtomic } from "./home.ts";
import { resolveThinking, THINKING_LEVELS_ALL } from "./registry.ts";
import { maskAll, MIN_SECRET_LENGTH, registerSecret, tooShortToMask } from "./mask.ts";
import { DEFAULT_CODE_MODE, isCodeMode, isToolMode, type CodeMode } from "./codemode.ts";
import {
  buildCliproxyProvider, DEFAULT_MODEL_ID, envRefName, PROVIDER_ID, readProviderIfPresent, readStoredKey, STORED_KEY_REF,
  StoredKeyMismatch, StoredKeyMissing, thinkingWarning, validateModelsConfig, type RawProvider,
} from "./models.ts";
import { refuse, Refusal } from "./refusal.ts";
import { readResponseCapped } from "./stream-read.ts";
import { stubEnv } from "./stub-env.ts";

export const PROVIDER_TIMEOUT_MS = Number(stubEnv("PIAYN_PROVIDER_TIMEOUT_MS")) || 15_000;
/** Byte caps for the two list responses. Measured: plain /v1/models 8 KB (109 models); ?client_version=pi 979 KB
 * (base_instructions / model_messages per model). Generous headroom, still bounded. */
export const PLAIN_CAP = 1 << 20, RICH_CAP = 8 << 20;
/** Most models one list may hold (more is refused as bad_shape: a list that large is not a CLIProxyAPI). */
export const MAX_MODELS = 2000;
const MODEL_ID = /^[A-Za-z0-9._:@\/+-]{1,200}$/;
const KEY_SHAPE = /^[\x21-\x7e]{1,512}$/; // printable ASCII, no whitespace / control characters (header-safe)

/**
 * code: stable, what the web UI shows in its own language (public/i18n/*.js "pv.err.<code>"); params: values that text
 * needs ({status}, {seconds}, {baseChanged}, {model}); message: English, for logs, curl and codes the UI does not know.
 */
export class ProviderError extends Refusal {
  declare readonly params?: Record<string, string | number | boolean>;
}
/** CLIProxyAPI's failures (a model list fetch): code -> English message (504 for timeout, else 502). */
const UPSTREAM_ERRORS = {
  unreachable: "cannot connect to CLIProxyAPI (check the address and port)",
  timeout: `no response within ${Math.round(PROVIDER_TIMEOUT_MS / 1000)} s`,
  unauthorized: "the API key was rejected",
  redirect: "redirect responses are not followed; check the address",
  http_error: "CLIProxyAPI error",
  too_large: "response too large",
  bad_json: "response is not JSON",
  bad_shape: "not a model list",
  empty: "the model list is empty",
} as const;
const upstream = (code: keyof typeof UPSTREAM_ERRORS, httpStatus?: number) =>
  refuse(ProviderError, code, httpStatus ? `${UPSTREAM_ERRORS[code]} (HTTP ${httpStatus})` : UPSTREAM_ERRORS[code], { status: code === "timeout" ? 504 : 502, params: httpStatus ? { status: httpStatus } : code === "timeout" ? { seconds: Math.round(PROVIDER_TIMEOUT_MS / 1000) } : undefined });

/**
 * The CLIProxyAPI base address: http(s) only, no user:pass@, query or fragment; trailing "/" and "/v1" dropped
 * ("http://127.0.0.1:8317/v1/" -> "http://127.0.0.1:8317"). public/lib.js normalizeBaseUrl applies the same rule.
 */
export function normalizeBaseUrl(raw: unknown): string {
  const bad = () => refuse(ProviderError, "invalid_url", "the address must be a CLIProxyAPI URL starting with http:// or https://", { status: 400 });
  if (typeof raw !== "string") throw bad();
  const t = raw.trim();
  if (!t || t.length > 2048 || /\s/.test(t)) throw bad();
  let u: URL;
  try { u = new URL(t); } catch { throw bad(); }
  if ((u.protocol !== "http:" && u.protocol !== "https:") || !u.hostname || u.username || u.password || u.search || u.hash || t.includes("?") || t.includes("#")) throw bad();
  let path = u.pathname.replace(/\/+$/, "");
  if (path.endsWith("/v1")) path = path.slice(0, -3).replace(/\/+$/, "");
  return `${u.origin}${path}`;
}

export const readCapped = (res: Response, cap: number): Promise<string> => readResponseCapped(res, cap, () => upstream("too_large"));

async function getJson(url: string, key: string, cap: number, signal: AbortSignal): Promise<unknown> {
  let res: Response;
  try {
    // redirect "manual": a 3xx is returned as is and never followed, so the key is never sent to another address
    res = await fetch(url, { headers: { authorization: `Bearer ${key}`, accept: "application/json" }, redirect: "manual", signal });
  } catch (e: any) {
    throw upstream(signal.aborted || e?.name === "TimeoutError" || e?.name === "AbortError" ? "timeout" : "unreachable");
  }
  try {
    if (res.status >= 300 && res.status < 400) throw upstream("redirect");
    if (res.status === 401 || res.status === 403) throw upstream("unauthorized", res.status);
    if (res.status < 200 || res.status >= 300) throw upstream("http_error", res.status);
    let text: string;
    try { text = await readCapped(res, cap); } catch (e: any) {
      if (e instanceof ProviderError) throw e;
      throw upstream(signal.aborted || e?.name === "TimeoutError" || e?.name === "AbortError" ? "timeout" : "unreachable");
    }
    try { return JSON.parse(text); } catch { throw upstream("bad_json"); }
  } finally {
    if (!res.bodyUsed) await res.body?.cancel().catch(() => {}); // never read an error body
  }
}

/**
 * GET <base>/v1/models (the list of record) and, optionally, <base>/v1/models?client_version=pi (names, context sizes,
 * reasoning levels). A failure of the second one is not fatal: richError holds its code.
 */
export async function fetchCatalog(base: string, key: string, opts: { timeoutMs?: number } = {}): Promise<{ plain: any; rich?: any; richError?: string }> {
  // one deadline for both requests (headers and bodies): a save never takes longer than the timeout the page states
  const signal = AbortSignal.timeout(opts.timeoutMs ?? PROVIDER_TIMEOUT_MS);
  const plain: any = await getJson(`${base}/v1/models`, key, PLAIN_CAP, signal);
  if (!plain || typeof plain !== "object" || !Array.isArray(plain.data) || plain.data.length > MAX_MODELS) throw upstream("bad_shape");
  if (!plain.data.some((m: any) => typeof m?.id === "string" && MODEL_ID.test(m.id))) throw upstream("empty");
  try {
    const rich: any = await getJson(`${base}/v1/models?client_version=pi`, key, RICH_CAP, signal);
    if (!rich || typeof rich !== "object" || !Array.isArray(rich.models) || rich.models.length > MAX_MODELS) return { plain, richError: "bad_shape" };
    return { plain, rich };
  } catch (e: any) {
    return { plain, richError: e instanceof ProviderError ? e.code : "unreachable" };
  }
}

const posInt = (v: unknown, max: number) => (typeof v === "number" && Number.isInteger(v) && v > 0 && v <= max ? v : undefined);
const THINK_LEVELS = ["minimal", "low", "medium", "high"] as const;
/** A rich-list word in lower case (the proxy may send "HIGH", "Image"); not a string: "". */
const lower = (v: unknown): string => (typeof v === "string" && v.length <= 64 ? v.trim().toLowerCase() : "");

/**
 * Every model of the plain list (no curation; ids validated, duplicates dropped), enriched from the rich list where it
 * has the same slug. Only these rich fields are read: slug (or id), display_name (or name), context_window (or
 * max_context_window), max_tokens (or max_output_tokens, max_completion_tokens), input_modalities (any case),
 * supported_reasoning_levels ([{effort}] or [string], any case), default_reasoning_level, visibility (any case),
 * supports_decisions, service_tiers (not empty -> fast: true, Stage 10.4s D505: the session's Fast / Ultra Fast, src/fast.ts),
 * tool_mode ("code_mode" / "code_mode_only" -> toolMode, a hint
 * code mode "auto" follows; other values are dropped); everything else (base_instructions, model_messages, ...) is
 * dropped.
 * api per model: anthropic-messages for owned_by "anthropic" or ids starting with "claude" (baseUrl without /v1),
 * openai-completions otherwise (<base>/v1). Costs are unknown: 0.
 * Thinking levels (Stage 3.6j, D131): exactly the efforts the proxy lists for the model, for every api (pi-ai's
 * thinkingLevelMap: a level it does not list is null, xhigh / max only when listed; "off" only when it lists "none");
 * its default_reasoning_level is kept as defaultThinking (registry.ts resolveThinking runs "off" at it on a model
 * without "off"). Claude models get compat.forceAdaptiveThinking: their level goes out as an effort, as the proxy
 * lists it, not as a token budget. An effort pi-ai has no level for ("ultra") is not offered.
 * (Stage 10.4p, D503) The other spellings are those @router-for-me/pi-cliproxyapi-provider 1.5.1 lib.ts toPiModel reads; the
 * first one present wins. A model with supports_decisions: true answers the decisions API only (upstream registers it as a
 * classifier; piayn uses none, codemode.ts models: false): it is left out (`decisions` counts them), not offered as a chat model.
 * (Stage 10.4r, D506) A pure Codex model - owned by "openai" and the rich list names service tiers for it (CPA lists
 * `service_tiers: []` for every model it does not send to Codex itself, internal/client/codex/models/models.go; an
 * approximation) - is marked `codex: true` and goes out as openai-responses (<base>/v1/responses) unless
 * keep.responses is false (Settings > Providers' "Send GPT through Responses", on by default); its
 * supports_reasoning_effort_updates: true becomes compat.supportsMidConvoEffort (configuration_update items; an older
 * proxy that does not say so keeps the effort in reasoning.effort).
 */
export function mapCatalog(plain: any, rich: any, base: string, apiKeyRef: string, keep: { headers?: Record<string, string>; responses?: boolean } = {}) {
  const richBySlug = new Map<string, any>();
  for (const r of Array.isArray(rich?.models) ? rich.models.slice(0, MAX_MODELS) : []) {
    const slug = typeof r?.slug === "string" ? r.slug : r?.id;
    if (typeof slug === "string" && !richBySlug.has(slug)) richBySlug.set(slug, r);
  }
  const seen = new Set<string>();
  const models: any[] = [];
  let skipped = 0, enriched = 0, decisions = 0;
  for (const m of Array.isArray(plain?.data) ? plain.data.slice(0, MAX_MODELS) : []) {
    const id = m?.id;
    if (typeof id !== "string" || !MODEL_ID.test(id)) { skipped++; continue; }
    if (seen.has(id)) continue;
    seen.add(id);
    const ownedBy = typeof m.owned_by === "string" && m.owned_by.length > 0 && m.owned_by.length <= 64 ? m.owned_by : "unknown";
    const r = richBySlug.get(id);
    if (r?.supports_decisions === true) { decisions++; continue; }
    if (r) enriched++;
    const anthropic = ownedBy === "anthropic" || id.startsWith("claude");
    const codex = !anthropic && ownedBy === "openai" && Array.isArray(r?.service_tiers) && r.service_tiers.length > 0;
    const label = [r?.display_name, r?.name].find((x) => typeof x === "string" && x.trim() && x.length <= 200);
    const name = label ? label.trim() : id;
    const contextWindow = posInt(r?.context_window, 10_000_000) ?? posInt(r?.max_context_window, 10_000_000) ?? 128000;
    const maxTokens = Math.min(posInt(r?.max_tokens, 10_000_000) ?? posInt(r?.max_output_tokens, 10_000_000) ?? posInt(r?.max_completion_tokens, 10_000_000) ?? 16000, contextWindow);
    const mods = (Array.isArray(r?.input_modalities) ? r.input_modalities : []).map(lower);
    const efforts = new Set<string>((Array.isArray(r?.supported_reasoning_levels) ? r.supported_reasoning_levels : []).map((x: any) => lower(typeof x === "string" ? x : x?.effort)).filter(Boolean));
    const offOk = efforts.delete("none");
    const reasoning = efforts.size > 0;
    const out: any = {
      id, name,
      api: anthropic ? "anthropic-messages" : codex && keep.responses !== false ? "openai-responses" : "openai-completions",
      baseUrl: anthropic ? base : `${base}/v1`,
      reasoning,
      input: mods.includes("image") ? ["text", "image"] : ["text"],
      contextWindow, maxTokens,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      ownedBy,
    };
    if (reasoning) {
      // unsupported levels are null (pi-ai clamps to a supported one); xhigh / max only when listed; "off" only with "none"
      const map: Record<string, string | null> = {};
      if (!offOk) map.off = null;
      for (const l of THINK_LEVELS) if (!efforts.has(l)) map[l] = null;
      for (const l of ["xhigh", "max"]) if (efforts.has(l)) map[l] = l;
      if (Object.keys(map).length) out.thinkingLevelMap = map;
      const def = lower(r?.default_reasoning_level);
      if (typeof def === "string" && efforts.has(def) && ([...THINK_LEVELS, "xhigh", "max"] as string[]).includes(def)) out.defaultThinking = def;
      if (anthropic) out.compat = { forceAdaptiveThinking: true };
    }
    if (codex) {
      out.codex = true;
      if (r.supports_reasoning_effort_updates === true) out.compat = { ...(out.compat ?? {}), supportsMidConvoEffort: true };
    }
    if (lower(r?.visibility) === "hide") out.hidden = true;
    if (isToolMode(r?.tool_mode)) out.toolMode = r.tool_mode;
    if (Array.isArray(r?.service_tiers) && r.service_tiers.length > 0) out.fast = true; // (Stage 10.4s, D505: src/fast.ts)
    models.push(out);
  }
  models.sort((a, b) => (a.ownedBy < b.ownedBy ? -1 : a.ownedBy > b.ownedBy ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const provider: any = { name: "CLIProxyAPI", baseUrl: `${base}/v1`, api: "openai-completions", apiKey: apiKeyRef };
  if (keep.headers && Object.keys(keep.headers).length) provider.headers = keep.headers;
  provider.piaynGenerated = { at: Date.now(), source: base };
  provider.models = models;
  return { json: { providers: { [PROVIDER_ID]: provider } }, count: models.length, skipped, decisions, metadata: (enriched > 0 ? "rich" : "basic") as "rich" | "basic" };
}

/** The saved default model. thinkingLevel: the level chosen with it (undefined: the server's --thinking). */
export type DefaultModel = { provider: string; modelId: string; thinkingLevel?: string };
// codeMode: Settings -> Models' code mode (codemode.ts CODE_MODES); absent or invalid = DEFAULT_CODE_MODE "on" (Stage 3.9w2, D186; before,
// "off"), so a chosen "off" is stored. An older binary reads a stored mode as it is and an absent one as off.
// autoTitles: Settings -> Models' model-written session titles (Stage 2.5r, titles.ts); only `true` is stored (absent = off).
// favorites: the starred models of every model menu (Stage 2.5s), "provider/modelId" keys; only a non-empty list is stored.
// subagentModels: the models subagents and team members may run on besides their session's own (Stage 3.4r, D111),
// "provider/modelId" keys; only a non-empty list is stored.
// gptResponses: Settings > Providers' "Send GPT through Responses" (Stage 10.4r, D506); only `false` is stored (absent = on).
type Settings = { v: 1; baseUrl?: string; model: string | null; defaultModel?: DefaultModel; fetchedAt?: number; modelCount?: number; metadata?: "rich" | "basic"; codeMode?: CodeMode; autoTitles?: true; favorites?: string[]; subagentModels?: string[]; gptResponses?: false };
export type ModelRef = { provider: string; modelId: string };
export type ModelSource = "flag" | "env" | "saved" | "default";
type Registry = { setProvider(p: any): void; deleteProvider(id: string): void; getModel(provider: string, id: string): any; getProvider?(id: string): any };

/** Thinking levels pi-ai knows (registry.ts THINKING_LEVELS_ALL). */
export const ALL_THINKING_LEVELS = THINKING_LEVELS_ALL;
const PROVIDER_REF = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** A model id as stored or sent: 1-256 characters, no whitespace or control characters (built-in ids hold "/", ":", "@"). */
export const MODEL_REF_ID = /^[^\s\x00-\x1f\x7f]{1,256}$/;
/** At most this many favorite models are kept (the rest of a longer list is dropped). */
export const MAX_FAVORITES = 200;
/** A favorite key "provider/modelId" (split at the first "/": provider ids never hold one, model ids may) has a valid shape. */
export function isFavoriteKey(v: unknown): v is string {
  if (typeof v !== "string") return false;
  const i = v.indexOf("/");
  return i > 0 && PROVIDER_REF.test(v.slice(0, i)) && MODEL_REF_ID.test(v.slice(i + 1));
}
/**
 * The favorites of provider.json: the valid keys in order, deduplicated, at most MAX_FAVORITES. Shape only: a model that
 * is not in the registry now (a signed-out provider, a refresh that dropped it) keeps its star until it is unstarred.
 */
export function readFavorites(v: unknown): string[] {
  return readModelKeys(v, MAX_FAVORITES);
}
/** "provider/modelId" keys from a stored list: the valid ones in order, deduplicated, at most `max`. Shape only. */
function readModelKeys(v: unknown, max: number): string[] {
  if (!Array.isArray(v)) return [];
  const out = new Set<string>();
  for (const k of v) { if (out.size >= max) break; if (isFavoriteKey(k)) out.add(k); }
  return [...out];
}
/** At most this many models are allowed for subagents and team members (pi-pocket's limit). */
export const MAX_SUBAGENT_MODELS = 50;
/**
 * The subagentModels of provider.json (Stage 3.4r): the valid keys in order, deduplicated, at most MAX_SUBAGENT_MODELS.
 * Shape only: a model gone from the registry (a signed-out provider, a refresh that dropped it) stays listed until the
 * owner removes it (a spawn on it is refused as "cannot be used now").
 */
export function readSubagentModels(v: unknown): string[] {
  return readModelKeys(v, MAX_SUBAGENT_MODELS);
}

/**
 * --model / PIAYN_MODEL: "provider/modelId" when the part before the first "/" is a provider of the registry (other
 * than CLIProxyAPI, whose ids may contain "/" themselves); otherwise the whole string is a CLIProxyAPI model id.
 */
export function parseModelPin(pin: string, isProvider: (id: string) => boolean): ModelRef {
  const i = pin.indexOf("/");
  if (i > 0) {
    const head = pin.slice(0, i), rest = pin.slice(i + 1);
    if (rest && head !== PROVIDER_ID && isProvider(head)) return { provider: head, modelId: rest };
    if (rest && head === PROVIDER_ID) return { provider: PROVIDER_ID, modelId: rest };
  }
  return { provider: PROVIDER_ID, modelId: pin };
}

/** Reads a stored defaultModel record (undefined when absent or malformed; also a project's, projects.ts). */
export function readDefaultModel(v: any): DefaultModel | undefined {
  if (!v || typeof v !== "object") return undefined;
  if (typeof v.provider !== "string" || !PROVIDER_REF.test(v.provider) || typeof v.modelId !== "string" || !MODEL_REF_ID.test(v.modelId)) return undefined;
  const out: DefaultModel = { provider: v.provider, modelId: v.modelId };
  if (typeof v.thinkingLevel === "string" && (ALL_THINKING_LEVELS as readonly string[]).includes(v.thinkingLevel)) out.thinkingLevel = v.thinkingLevel;
  return out;
}

/** How a fetched model list differs from the one in use (Stage 2.5v; pi-pocket model-refresh.ts reports the same). */
export type ListChanges = { added?: number; removed?: number };
/** Counts of ids new in `after` and gone from `before`; undefined without a list before (a first save). */
export function listChanges(before: readonly string[] | undefined, after: readonly string[]): { added: number; removed: number } | undefined {
  if (!before) return undefined;
  const b = new Set(before), a = new Set(after);
  return { added: [...a].filter((id) => !b.has(id)).length, removed: [...b].filter((id) => !a.has(id)).length };
}

/** Holds the provider configuration, swaps it into the live model registry (hot reload) and serves the page's routes. */
export class ProviderStore {
  status: "unconfigured" | "ready" | "error" = "unconfigured";
  raw?: RawProvider;
  error?: string;
  lastError?: { code: string; message: string; params?: Record<string, string | number | boolean> };
  settings: Settings = { v: 1, model: null };
  busy = false;
  private registry?: Registry;
  readonly keyPath: string;
  readonly statePath: string;

  constructor(private opts: {
    dataDir: string; modelsJson: string; log: (...a: unknown[]) => void; pinned?: string; pinnedSource?: "flag" | "env"; managedExternally: boolean; thinking?: () => string;
    /** --code-mode / PIAYN_CODE_MODE: overrides the saved code mode for this process (the setting is then read-only). */
    codeModePinned?: CodeMode;
  }) {
    this.keyPath = join(opts.dataDir, "provider-key");
    this.statePath = join(opts.dataDir, "provider.json");
  }

  get source(): "stored" | "env" | "none" {
    if (!this.raw) return existsSync(this.keyPath) ? "stored" : "none";
    return this.raw.apiKey === STORED_KEY_REF ? "stored" : envRefName(this.raw.apiKey) ? "env" : "none";
  }

  /** provider.json's last read left something out: the next write keeps the file as .bad first (Stage 13.1g, home.ts keepBad). */
  private settingsBad = false;
  private keepSettings() { if (this.settingsBad) { keepBad(this.statePath, this.opts.log); this.settingsBad = false; } }
  private readSettings(): Settings {
    this.settingsBad = false;
    try {
      const s = JSON.parse(readFileSync(this.statePath, "utf8"));
      const model = typeof s?.model === "string" && MODEL_ID.test(s.model) ? s.model : null;
      // legacy files: "model" alone is a CLIProxyAPI model id
      const saved = readDefaultModel(s?.defaultModel);
      const defaultModel = saved ?? (model ? { provider: PROVIDER_ID, modelId: model } : undefined);
      const favorites = readFavorites(s?.favorites);
      const subagentModels = readSubagentModels(s?.subagentModels);
      const lost = (v: unknown, read: boolean) => v !== undefined && v !== null && !read;
      const level = s?.defaultModel?.thinkingLevel;
      // (a file from before "v" is a normal one)
      this.settingsBad = !s || typeof s !== "object" || Array.isArray(s) || (s.v ?? 1) !== 1 || lost(s.model, !!model) || lost(s.baseUrl, typeof s.baseUrl === "string")
        || lost(s.defaultModel, !!saved) || lost(level, saved?.thinkingLevel === level) || lost(s.codeMode, isCodeMode(s.codeMode))
        || lost(s.favorites, s.favorites?.length === favorites.length) || lost(s.subagentModels, s.subagentModels?.length === subagentModels.length);
      return {
        v: 1,
        baseUrl: typeof s?.baseUrl === "string" ? s.baseUrl : undefined,
        model,
        ...(defaultModel ? { defaultModel } : {}),
        fetchedAt: typeof s?.fetchedAt === "number" ? s.fetchedAt : undefined,
        modelCount: typeof s?.modelCount === "number" ? s.modelCount : undefined,
        metadata: s?.metadata === "rich" || s?.metadata === "basic" ? s.metadata : undefined,
        // every write spreads readSettings(): a field not parsed here would be dropped by the next model refresh
        ...(isCodeMode(s?.codeMode) && s.codeMode !== DEFAULT_CODE_MODE ? { codeMode: s.codeMode } : {}),
        ...(s?.autoTitles === true ? { autoTitles: true as const } : {}),
        ...(favorites.length ? { favorites } : {}),
        ...(subagentModels.length ? { subagentModels } : {}),
        ...(s?.gptResponses === false ? { gptResponses: false as const } : {}),
      };
    } catch { this.settingsBad = existsSync(this.statePath); return { v: 1, model: null }; }
  }
  private writeSettings() {
    this.keepSettings();
    // "model" (string) only for a CLIProxyAPI default: an older binary reads it; any other default leaves it null there.
    const d = this.settings.defaultModel;
    this.settings.model = d && d.provider === PROVIDER_ID && MODEL_ID.test(d.modelId) ? d.modelId : null;
    writeFileAtomic(this.statePath, `${JSON.stringify(this.settings, null, 2)}\n`);
  }

  /**
   * (Re)reads models.json. Startup: a missing file means "not configured" (the page sets it up); a missing / mismatched
   * stored key is an error state the page can fix; any other config error is fatal as before (returned in `fatal`).
   */
  load(): { fatal?: string } {
    this.settings = this.readSettings();
    let raw: RawProvider | undefined;
    try { raw = readProviderIfPresent(this.opts.modelsJson); } catch (e: any) { this.raw = undefined; this.status = "error"; this.error = maskAll(String(e?.message ?? e)); this.apply(); return { fatal: e?.message ?? String(e) }; }
    this.raw = raw;
    this.error = undefined;
    if (!raw) { this.status = "unconfigured"; this.apply(); return {}; }
    try {
      validateModelsConfig(raw, this.keyPath);
    } catch (e: any) {
      this.status = "error";
      this.error = maskAll(String(e?.message ?? e));
      this.apply();
      if (e instanceof StoredKeyMissing || e instanceof StoredKeyMismatch) return {};
      return { fatal: e?.message ?? String(e) };
    }
    this.status = "ready";
    this.apply();
    return {};
  }

  /** The live (unmasked) registry the agent uses; the provider is set into it now and after every change. */
  attach(registry: Registry) { this.registry = registry; this.apply(); }
  private apply() {
    if (!this.registry) return;
    if (this.status === "ready" && this.raw) {
      try { this.registry.setProvider(buildCliproxyProvider(this.raw, this.keyPath)); return; }
      catch (e: any) { this.status = "error"; this.error = maskAll(String(e?.message ?? e)); }
    }
    this.registry.deleteProvider(PROVIDER_ID);
  }

  private inList(id: string | null | undefined) { return !!id && !!this.raw?.models.some((m) => m.id === id); }
  /** The model exists now: in the live registry (any provider), or, before attach, in the CLIProxyAPI list. */
  private exists(ref: ModelRef): boolean {
    if (ref.provider === PROVIDER_ID && this.status !== "ready") return false;
    if (!this.registry) return ref.provider === PROVIDER_ID && this.inList(ref.modelId);
    try { return !!this.registry.getModel(ref.provider, ref.modelId); } catch { return false; }
  }
  /** --model / PIAYN_MODEL as a reference (see parseModelPin), undefined without a pin. */
  pinnedRef(): ModelRef | undefined {
    if (!this.opts.pinned) return undefined;
    return parseModelPin(this.opts.pinned, (id) => { try { return !!this.registry?.getProvider?.(id); } catch { return false; } });
  }
  get pinned(): boolean { return !!this.opts.pinned; }
  /** The saved default when the registry has its model now (a provider logged out or a list without it: not used). */
  private savedRef(): ModelRef | undefined {
    const d = this.settings.defaultModel;
    return d && this.exists(d) ? { provider: d.provider, modelId: d.modelId } : undefined;
  }
  /** The automatic CLIProxyAPI choice: haiku 4.5 > first Anthropic model > first (only while CLIProxyAPI is ready). */
  private cliproxyRef(): ModelRef | undefined {
    const ms = this.status === "ready" ? this.raw?.models ?? [] : [];
    if (!ms.length) return undefined;
    const id = this.inList(DEFAULT_MODEL_ID) ? DEFAULT_MODEL_ID
      : (ms.find((m) => m.ownedBy === "anthropic" || (m.api ?? this.raw!.api) === "anthropic-messages") ?? ms[0]).id;
    return { provider: PROVIDER_ID, modelId: id };
  }
  /**
   * The default model for the next message: --model / PIAYN_MODEL > the saved default (when the registry has it) > the
   * automatic CLIProxyAPI choice > undefined (never "the first available model": a surprise provider costs money).
   */
  modelRef(): ModelRef | undefined {
    return this.pinnedRef() ?? this.savedRef() ?? this.cliproxyRef();
  }
  modelSource(): ModelSource | null {
    if (this.opts.pinned) return this.opts.pinnedSource ?? "flag";
    if (this.savedRef()) return "saved";
    return this.cliproxyRef() ? "default" : null;
  }
  /** The default's thinking level: its saved level, else --thinking; clamped to what the model supports. */
  thinkingFor(ref: ModelRef | undefined, level?: string): string {
    const d = this.settings.defaultModel;
    const want = level ?? (!this.opts.pinned && ref && d && d.provider === ref.provider && d.modelId === ref.modelId && d.thinkingLevel ? d.thinkingLevel : this.opts.thinking?.() ?? "off");
    return ref ? this.clampThinking(ref, want) : want;
  }
  /** clampThinkingLevel for a model of the live registry (the level as given when the model is unknown or not attached). */
  clampThinking(ref: ModelRef, level: string): string {
    if (!this.registry) return level;
    try { return resolveThinking(this.registry, ref, level) ?? level; } catch { return level; }
  }
  /** The default with its effective thinking level, or null. */
  defaultInfo(): { provider: string; modelId: string; thinkingLevel: string } | null {
    const ref = this.modelRef();
    return ref ? { ...ref, thinkingLevel: this.thinkingFor(ref) } : null;
  }
  /** Whether a default was ever saved (the first sign-in sets one only when none was). */
  hasSavedDefault(): boolean { return !!this.settings.defaultModel; }
  modelAvailable(): boolean {
    const ref = this.modelRef();
    return !!ref && this.exists(ref);
  }
  modelInfo(id?: string) { return id ? this.raw?.models.find((m) => m.id === id) : undefined; }

  private guard() {
    if (this.opts.managedExternally) throw refuse(ProviderError, "managed_externally", "models.json is set by PIAYN_MODELS_JSON and cannot be changed here", { status: 409 });
    if (this.busy) throw refuse(ProviderError, "busy", "a model list fetch is already running", { status: 409 });
  }
  /**
   * Where the current models.json sends requests. With a models.json, only the file itself counts (a generated file's
   * own record, a hand-written file's baseUrl without /v1): provider.json may be stale from an earlier page save, and an
   * env key must never be sent to an address the hand-written file does not name. Without one: the stored key's address.
   */
  currentBase(): string | undefined {
    const norm = (v: unknown) => { try { return normalizeBaseUrl(v); } catch { return undefined; } };
    const keyBase = () => { try { return normalizeBaseUrl(readStoredKey(this.keyPath).baseUrl); } catch { return undefined; } };
    const raw = this.raw;
    if (raw) {
      const own = norm(raw.piaynGenerated?.source ?? raw.baseUrl);
      if (own) return own;
      return raw.apiKey === STORED_KEY_REF ? keyBase() : undefined;
    }
    return keyBase() ?? norm(this.settings.baseUrl);
  }
  /** provider.json's fetch record describes the current models.json (not a hand-written or older one). */
  private settingsCurrent(): boolean {
    const raw = this.raw;
    if (!raw) return true;
    if (!raw.piaynGenerated) return false;
    try { return normalizeBaseUrl(raw.piaynGenerated.source) === this.settings.baseUrl; } catch { return false; }
  }

  /** Save the address (+ key) and fetch the model list; nothing is written unless the fetch succeeds. */
  async save(input: { baseUrl?: unknown; apiKey?: unknown }): Promise<{ warning?: string } & ListChanges> {
    this.guard();
    this.busy = true;
    try {
      const base = normalizeBaseUrl(input.baseUrl);
      let key: string, keyRef: string, newKey = false;
      const given = typeof input.apiKey === "string" ? input.apiKey.trim() : input.apiKey === undefined || input.apiKey === null ? "" : undefined;
      if (given === undefined) throw refuse(ProviderError, "bad_key", "the API key must be a string", { status: 400 });
      if (given !== "") {
        if (!KEY_SHAPE.test(given)) throw refuse(ProviderError, "bad_key", "the API key must be printable ASCII without spaces (at most 512 characters)", { status: 400 });
        key = given; keyRef = STORED_KEY_REF; newKey = true;
      } else {
        // No key typed: reuse the current one, but only for the address it belongs to (a peer cannot point it elsewhere).
        const reuse = this.currentKey();
        if (!reuse || reuse.base !== base) throw refuse(ProviderError, "key_required", reuse ? "a new address needs the API key again" : "an API key is required", { status: 400, params: reuse ? { baseChanged: true } : undefined });
        key = reuse.key; keyRef = reuse.ref;
      }
      // Registered for masking only once the address accepted it (the reused key already is): failed saves must not let
      // a peer add arbitrary strings to the process-wide mask set. Nothing before this point logs or echoes the key.
      const cat = await fetchCatalog(base, key);
      registerSecret(key, "provider API key");
      // provider-level headers of the current file (env references or harmless literals) stay, for the same address only
      const mapped = mapCatalog(cat.plain, cat.rich, base, keyRef, { headers: this.currentBase() === base ? this.raw?.headers : undefined, responses: this.responses() });
      // what this fetch changed, against the list in use (none before: no counts); for the page's "2 added, 1 removed"
      const changes = listChanges(this.raw?.models.map((m) => m.id), mapped.json.providers[PROVIDER_ID].models.map((m: { id: string }) => m.id));
      try {
        this.readSettings();
        this.keepSettings(); // (first: when it cannot be kept, neither the key nor the list is written)
        this.backupHandWritten();
        if (newKey) writeFileAtomic(this.keyPath, `${JSON.stringify({ v: 1, baseUrl: base, apiKey: key })}\n`);
        writeFileAtomic(this.opts.modelsJson, `${JSON.stringify(mapped.json, null, 2)}\n`);
        this.settings = { ...this.readSettings(), v: 1, baseUrl: base, fetchedAt: Date.now(), modelCount: mapped.count, metadata: mapped.metadata };
        this.writeSettings();
      } catch (e: any) {
        this.opts.log(`provider save failed: ${maskAll(String(e?.message ?? e))}`);
        throw refuse(ProviderError, "fs", "could not save the settings (see the server log)", { status: 500 });
      }
      this.lastError = undefined;
      const r = this.load();
      if (r.fatal || this.status !== "ready") this.opts.log(`provider reload after save: ${maskAll(String(r.fatal ?? this.error ?? this.status))}`);
      this.opts.log(`provider saved: ${base}, ${mapped.count} models (${mapped.metadata}${cat.richError ? `, details unavailable: ${cat.richError}` : ""}${mapped.skipped ? `, ${mapped.skipped} invalid ids skipped` : ""}${mapped.decisions ? `, ${mapped.decisions} decisions-only left out` : ""}${changes ? `, ${changes.added} added, ${changes.removed} removed` : ""})`);
      return {
        ...changes,
        ...(newKey && tooShortToMask(key)
          ? { warning: `the key is shorter than ${MIN_SECRET_LENGTH} characters, so it is not masked in output and logs`, warningCode: "short_key", warningParams: { min: MIN_SECRET_LENGTH } }
          : {}),
      };
    } catch (e: any) {
      if (e instanceof ProviderError && e.code !== "busy") this.lastError = { code: e.code, message: e.message, ...(e.params ? { params: e.params } : {}) };
      throw e;
    } finally { this.busy = false; }
  }

  /** Fetch the list again with the saved address and key. */
  async refresh(): Promise<{ warning?: string } & ListChanges> {
    this.guard();
    const base = this.currentBase();
    if (!base || !this.currentKey()) throw refuse(ProviderError, "unconfigured", "save an address and an API key first", { status: 400 });
    return this.save({ baseUrl: base });
  }

  /** The key in use and its reference, with the address it may go to. Never leaves the server. */
  private currentKey(): { key: string; ref: string; base: string } | undefined {
    const name = envRefName(this.raw?.apiKey);
    if (this.raw && name) {
      const v = process.env[name];
      const base = this.currentBase();
      return v && base ? { key: v, ref: this.raw.apiKey!, base } : undefined;
    }
    try {
      const k = readStoredKey(this.keyPath);
      return { key: k.apiKey, ref: STORED_KEY_REF, base: normalizeBaseUrl(k.baseUrl) };
    } catch { return undefined; }
  }

  private backupHandWritten() {
    const f = this.opts.modelsJson;
    if (!existsSync(f)) return;
    let generated = false;
    try { generated = !!JSON.parse(readFileSync(f, "utf8"))?.providers?.[PROVIDER_ID]?.piaynGenerated; } catch {}
    if (generated) return;
    const d = new Date(), p = (x: number) => String(x).padStart(2, "0");
    const stamp = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
    renameSync(f, `${f}.bak-${stamp}`);
    this.opts.log(`provider: kept the hand-written models.json as models.json.bak-${stamp}`);
  }

  /**
   * The CLIProxyAPI page's default (POST /api/provider/model, kept as an alias): a model of the CLIProxyAPI list, or null
   * (back to the automatic choice).
   */
  async setModel(id: unknown): Promise<{ warning?: string; warningCode?: string; warningParams?: Record<string, string> }> {
    this.guard();
    if (this.opts.pinned) throw refuse(ProviderError, "model_pinned", `the model is pinned to ${this.opts.pinned} by --model / PIAYN_MODEL`, { status: 409, params: { model: this.opts.pinned } });
    if (id !== null && (typeof id !== "string" || !this.inList(id))) throw refuse(ProviderError, "unknown_model", "not a model of the list; fetch the list again", { status: 400 });
    const { defaultModel: _old, ...rest } = this.readSettings();
    this.settings = { ...rest, ...(id !== null ? { defaultModel: { provider: PROVIDER_ID, modelId: id as string } } : {}) };
    this.saveSettingsOrThrow();
    const ref = this.modelRef();
    this.opts.log(`provider: default model ${ref ? `${ref.provider}/${ref.modelId}` : "(none)"}`);
    const level = this.opts.thinking?.() ?? "off";
    const w = ref && ref.provider === PROVIDER_ID && this.raw ? thinkingWarning(ref.modelId, level, this.raw) : undefined;
    if (w) this.opts.log(w);
    return w ? { warning: `this model does not use the reasoning setting (--thinking ${level})`, warningCode: "thinking_unused", warningParams: { level } } : {};
  }

  private saveSettingsOrThrow() {
    try { this.writeSettings(); } catch (e: any) {
      this.opts.log(`provider model save failed: ${maskAll(String(e?.message ?? e))}`);
      throw refuse(ProviderError, "fs", "could not save the settings (see the server log)", { status: 500 });
    }
  }

  /**
   * The default model of every session that follows it (POST /api/models/default): a model of the registry whose
   * provider is configured (isConfigured), or null (back to the automatic choice). thinkingLevel (optional) is clamped
   * to the model. Errors: model_pinned 409, unknown_model 400, bad_thinking 400, provider_unconfigured 409, fs 500.
   */
  async setDefault(input: { provider: unknown; modelId: unknown; thinkingLevel?: unknown } | null, isConfigured: (providerId: string) => Promise<boolean>): Promise<{ default: { provider: string; modelId: string; thinkingLevel: string } | null }> {
    if (this.opts.pinned) throw refuse(ProviderError, "model_pinned", `the model is pinned to ${this.opts.pinned} by --model / PIAYN_MODEL`, { status: 409, params: { model: this.opts.pinned } });
    if (input === null) {
      const { defaultModel: _old, ...rest } = this.readSettings();
      this.settings = { ...rest };
      this.saveSettingsOrThrow();
      this.opts.log(`provider: default model cleared (automatic: ${this.modelRef() ? `${this.modelRef()!.provider}/${this.modelRef()!.modelId}` : "(none)"})`);
      return { default: this.defaultInfo() };
    }
    const { provider, modelId, thinkingLevel } = input;
    if (typeof provider !== "string" || !PROVIDER_REF.test(provider) || typeof modelId !== "string" || !MODEL_REF_ID.test(modelId) || !this.exists({ provider, modelId })) {
      throw refuse(ProviderError, "unknown_model", "that model is not available; reload the list", { status: 400 });
    }
    if (thinkingLevel !== undefined && thinkingLevel !== null && (typeof thinkingLevel !== "string" || !(ALL_THINKING_LEVELS as readonly string[]).includes(thinkingLevel))) {
      throw refuse(ProviderError, "bad_thinking", "unsupported thinking level", { status: 400 });
    }
    if (!(await isConfigured(provider))) throw refuse(ProviderError, "provider_unconfigured", "this model's provider is not set up", { status: 409 });
    const ref = { provider, modelId };
    const level = typeof thinkingLevel === "string" ? this.clampThinking(ref, thinkingLevel) : undefined;
    this.settings = { ...this.readSettings(), defaultModel: { ...ref, ...(level ? { thinkingLevel: level } : {}) } };
    this.saveSettingsOrThrow();
    this.opts.log(`provider: default model ${provider}/${modelId}${level ? ` (thinking ${level})` : ""}`);
    return { default: this.defaultInfo() };
  }

  /** The code mode in effect: the --code-mode pin, else the saved one, else DEFAULT_CODE_MODE ("on"). */
  codeMode(): CodeMode { return this.opts.codeModePinned ?? this.settings.codeMode ?? DEFAULT_CODE_MODE; }
  get codeModePinned(): boolean { return !!this.opts.codeModePinned; }
  /** Settings -> Models' code mode (POST /api/settings/codemode). Errors: bad_code_mode 400, code_mode_pinned 409, fs 500. */
  setCodeMode(mode: unknown): CodeMode {
    if (!isCodeMode(mode)) throw refuse(ProviderError, "bad_code_mode", "unknown code mode", { status: 400 });
    if (this.opts.codeModePinned) throw refuse(ProviderError, "code_mode_pinned", `the code mode is set by --code-mode / PIAYN_CODE_MODE (${this.opts.codeModePinned})`, { status: 409 });
    const { codeMode: _old, ...rest } = this.readSettings();
    this.settings = { ...rest, ...(mode !== DEFAULT_CODE_MODE ? { codeMode: mode } : {}) };
    this.saveSettingsOrThrow();
    this.opts.log(`code mode: ${mode}`);
    return this.codeMode();
  }

  /** Settings > Providers' "Send GPT through Responses" (Stage 10.4r, D506): on unless turned off. */
  responses(): boolean { return this.settings.gptResponses !== false; }
  /**
   * The switch (POST /api/provider/responses {on}): stored, and a generated models.json's pure Codex models (`codex`)
   * get openai-responses (on) or openai-completions (off) in place, the registry swapped (the next request of a running
   * session goes the new way; what was answered the other way is replayed without its thinking, pi-ai
   * transform-messages). A hand-written models.json is left as it is (its `api` is the owner's). Errors: bad_responses
   * 400, managed_externally 409, busy 409, fs 500.
   */
  setResponses(on: unknown): boolean {
    if (typeof on !== "boolean") throw refuse(ProviderError, "bad_responses", "on must be true or false", { status: 400 });
    this.guard();
    const { gptResponses: _old, ...rest } = this.readSettings();
    this.settings = { ...rest, ...(on ? {} : { gptResponses: false as const }) };
    let n = 0;
    try {
      this.writeSettings();
      const f = this.opts.modelsJson;
      const text = existsSync(f) ? readFileSync(f, "utf8") : undefined;
      let file: any;
      // (Stage 13.0i) the parser's message can repeat an unquoted value, a key written in the file: none is logged
      try { file = text === undefined ? undefined : JSON.parse(text); } catch { throw new Error(`cannot parse ${f}: not valid JSON`); }
      const p = file?.providers?.[PROVIDER_ID];
      if (p?.piaynGenerated && Array.isArray(p.models)) {
        const api = on ? "openai-responses" : "openai-completions";
        for (const m of p.models) if (m?.codex === true && m.api !== api) { m.api = api; n++; }
        if (n) writeFileAtomic(f, `${JSON.stringify(file, null, 2)}\n`);
      }
    } catch (e: any) {
      this.opts.log(`provider responses switch failed: ${maskAll(String(e?.message ?? e))}`);
      throw refuse(ProviderError, "fs", "could not save the settings (see the server log)", { status: 500 });
    }
    if (n) this.load();
    this.opts.log(`GPT through Responses: ${on ? "on" : "off"} (${this.codexCount()} model${this.codexCount() === 1 ? "" : "s"})`);
    return this.responses();
  }
  /** The pure Codex models of the list in use (the ones the switch turns over). */
  private codexCount(): number { return (this.raw?.models ?? []).filter((m) => m.codex === true).length; }

  /** Model-written session titles (Stage 2.5r): the saved setting, off unless turned on. */
  autoTitles(): boolean { return this.settings.autoTitles === true; }
  /** Settings -> Models' session titles (POST /api/settings/titles {on}). Errors: bad_auto_titles 400, fs 500. */
  setAutoTitles(on: unknown): boolean {
    if (typeof on !== "boolean") throw refuse(ProviderError, "bad_auto_titles", "on must be true or false", { status: 400 });
    const { autoTitles: _old, ...rest } = this.readSettings();
    this.settings = { ...rest, ...(on ? { autoTitles: true as const } : {}) };
    this.saveSettingsOrThrow();
    this.opts.log(`session titles by the model: ${on ? "on" : "off"}`);
    return this.autoTitles();
  }

  /** The starred models (Stage 2.5s): "provider/modelId" keys in the order they were starred. */
  favorites(): string[] { return [...(this.settings.favorites ?? [])]; }
  /**
   * Every model menu's favorites (POST /api/settings/favorites): either the whole list ({favorites: string[]}) or one
   * model starred / unstarred ({model: "provider/modelId", on}) against the saved list (two tabs never undo each other's
   * stars). A model need not be in the registry now. Errors: bad_favorites 400, fs 500.
   */
  setFavorites(body: unknown): string[] {
    const b = body && typeof body === "object" ? body as { favorites?: unknown; model?: unknown; on?: unknown } : {};
    const { favorites: old, ...rest } = this.readSettings();
    let next: string[];
    if (Array.isArray(b.favorites)) {
      if (b.favorites.length > MAX_FAVORITES || !b.favorites.every(isFavoriteKey)) throw refuse(ProviderError, "bad_favorites", `favorites must be at most ${MAX_FAVORITES} "provider/modelId" keys`, { status: 400 });
      next = readFavorites(b.favorites);
    } else if (isFavoriteKey(b.model) && typeof b.on === "boolean") {
      const cur = (old ?? []).filter((k) => k !== b.model);
      if (b.on && cur.length >= MAX_FAVORITES) throw refuse(ProviderError, "bad_favorites", `at most ${MAX_FAVORITES} favorites`, { status: 400 });
      next = b.on ? [...cur, b.model as string] : cur;
    } else throw refuse(ProviderError, "bad_favorites", 'send {favorites: ["provider/modelId", ...]} or {model: "provider/modelId", on: true|false}', { status: 400 });
    this.settings = { ...rest, ...(next.length ? { favorites: next } : {}) };
    this.saveSettingsOrThrow();
    this.opts.log(`favorite models: ${next.length}`);
    return this.favorites();
  }

  /** The models subagents and team members may run on besides their session's own (Stage 3.4r): "provider/modelId" keys. */
  subagentModels(): string[] { return [...(this.settings.subagentModels ?? [])]; }
  /**
   * Settings > Models' card "Subagent and team member models" (POST /api/settings/subagent-models, Stage 3.4r): either
   * the whole list ({subagentModels: string[]}) or one model added / removed ({model: "provider/modelId", on}) against
   * the saved list (two tabs never undo each other's changes). An addition must be a model the registry knows now
   * (`known`); a removal takes any key (a model gone from the list can still be removed). Allowed under a --model pin
   * too (used once the pin is gone). Errors: bad_subagent_models 400 (shape, more than MAX_SUBAGENT_MODELS),
   * unknown_model 400 (an addition the registry does not know), fs 500.
   */
  setSubagentModels(body: unknown, known: (ref: ModelRef) => boolean): string[] {
    const b = body && typeof body === "object" ? body as { subagentModels?: unknown; model?: unknown; on?: unknown } : {};
    const { subagentModels: old, ...rest } = this.readSettings();
    const cur = old ?? [];
    const refOf = (k: string): ModelRef => { const i = k.indexOf("/"); return { provider: k.slice(0, i), modelId: k.slice(i + 1) }; };
    const unknown = (k: string) => refuse(ProviderError, "unknown_model", `${k} is not available; reload the list`, { status: 400 });
    let next: string[];
    if (Array.isArray(b.subagentModels)) {
      if (b.subagentModels.length > MAX_SUBAGENT_MODELS || !b.subagentModels.every(isFavoriteKey)) throw refuse(ProviderError, "bad_subagent_models", `subagentModels must be at most ${MAX_SUBAGENT_MODELS} "provider/modelId" keys`, { status: 400 });
      next = readSubagentModels(b.subagentModels);
      // only the keys this list adds must be known now (one already allowed stays, known or not)
      for (const k of next) if (!cur.includes(k) && !known(refOf(k))) throw unknown(k);
    } else if (isFavoriteKey(b.model) && typeof b.on === "boolean") {
      const key = b.model as string, rest2 = cur.filter((k) => k !== key);
      if (b.on && !cur.includes(key)) {
        if (rest2.length >= MAX_SUBAGENT_MODELS) throw refuse(ProviderError, "bad_subagent_models", `at most ${MAX_SUBAGENT_MODELS} models`, { status: 400 });
        if (!known(refOf(key))) throw unknown(key);
      }
      next = b.on ? (cur.includes(key) ? cur : [...rest2, key]) : rest2;
    } else throw refuse(ProviderError, "bad_subagent_models", 'send {subagentModels: ["provider/modelId", ...]} or {model: "provider/modelId", on: true|false}', { status: 400 });
    this.settings = { ...rest, ...(next.length ? { subagentModels: next } : {}) };
    this.saveSettingsOrThrow();
    this.opts.log(`subagent models: ${next.length}`);
    return this.subagentModels();
  }

  /** What the page shows. Never contains the key (only whether one is stored). */
  publicStatus() {
    const ref = this.modelRef();
    const raw = this.raw;
    return {
      configured: this.status === "ready",
      status: this.status,
      error: this.error,
      lastError: this.lastError,
      source: this.source,
      envVar: envRefName(raw?.apiKey),
      keyStored: this.source === "env" ? !!process.env[envRefName(raw?.apiKey)!] : existsSync(this.keyPath),
      managed: !raw || !!raw.piaynGenerated,
      baseUrl: this.currentBase() ?? "",
      fetchedAt: (this.settingsCurrent() ? this.settings.fetchedAt : undefined) ?? raw?.piaynGenerated?.at ?? null,
      modelCount: raw?.models.length ?? 0,
      metadata: (this.settingsCurrent() ? this.settings.metadata : undefined) ?? null,
      model: {
        // the CLIProxyAPI page's view: only a CLIProxyAPI default is "current" there (another provider's default: null)
        current: ref?.provider === PROVIDER_ID ? ref.modelId : null,
        saved: this.settings.model,
        pinned: !!this.opts.pinned,
        source: this.modelSource(),
        available: this.modelAvailable(),
        savedMissing: !!this.settings.model && !this.inList(this.settings.model),
        default: this.defaultInfo(),
      },
      models: (raw?.models ?? []).map((m) => ({
        id: String(m.id), name: typeof m.name === "string" ? m.name : String(m.id), ownedBy: typeof m.ownedBy === "string" ? m.ownedBy : "",
        api: m.api ?? raw!.api, reasoning: m.reasoning === true, vision: Array.isArray(m.input) && m.input.includes("image"),
        contextWindow: Number(m.contextWindow) || 0, hidden: m.hidden === true, ...(isToolMode(m.toolMode) ? { toolMode: m.toolMode } : {}),
        ...(m.codex === true ? { codex: true } : {}),
      })),
      managedExternally: this.opts.managedExternally,
      busy: this.busy,
      // (Stage 10.4r, D506) Settings > Providers' "Send GPT through Responses" and the models it turns over
      responses: this.responses(),
      codexCount: this.codexCount(),
    };
  }
}
