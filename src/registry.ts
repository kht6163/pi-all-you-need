// The model registry with pi-ai's built-in providers (anthropic, openai, google, groq, ... 40 after the hidden ones),
// their credentials in FileCredentialStore, three masking choke points, credential validation for login, and the
// provider directory (status rows, sign-in sweep, available-model rows) behind the providers sheet and model picker.
//
// Masking choke points (GUIDE.md "Security model"):
//   1. FileCredentialStore: every loaded credential and every modify() result (login, OAuth refresh rotation).
//   2. maskingAuthContext: every non-empty env value pi-ai reads while resolving auth (ambient env keys).
//   3. wrapProvider's stream hook: the apiKey, secret-looking headers and secret-named env values each request is sent
//      with (tokens derived inside pi-ai that the store never holds: Copilot, Meta, Cloudflare's cf-aig-authorization).
// Not covered: tokens that SDKs fetch internally (Vertex ADC / service-account access tokens, Bedrock credential-chain or
// STS session tokens), and values shorter than MIN_SECRET_LENGTH (a warning is kept instead).
import { statSync } from "node:fs";
import { isAbsolute } from "node:path";
import { createFauxCore, createProvider, defaultProviderAuthContext, envApiKeyAuth, fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { calculateCost } from "@earendil-works/pi-ai/models";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai/utils/event-stream";
import type { AuthContext, Credential, CredentialStore, MutableModels, Provider, ProviderAuthInteraction, ApiKeyCredential } from "@earendil-works/pi-ai";
import { clampThinkingLevel, getSupportedThinkingLevels, ModelsError } from "@earendil-works/pi-ai/models";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import { isSecretEnvName, LoginError } from "./credentials.ts";
import { maskAll, registerSecret } from "./mask.ts";
import { headerLooksSecret, PROVIDER_ID as CLIPROXY_ID } from "./models.ts";

type Log = (...a: unknown[]) => void;
type ThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
export const THINKING_LEVELS_ALL: readonly ThinkingLevel[] = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];

/** Built-ins piayn does not offer: typesafe has no chat models; radius needs a persisted dynamic catalog (deferred). */
export const HIDDEN_PROVIDERS: readonly string[] = ["typesafe", "radius"];
/** OAuth-only provider kept under a "legacy" fold. */
export const LEGACY_PROVIDERS: readonly string[] = ["openai-codex"];
/** The id prefix of the OpenAI-compatible endpoints the owner adds (Stage 4.7q, D229, src/endpoints.ts): no built-in id has it. */
export const ENDPOINT_PREFIX = "ep-";
/** An endpoint's provider id: "ep-" and lowercase words joined by "-" (at most 64 characters, a provider ref). */
export const isEndpointId = (id: unknown): id is string => typeof id === "string" && /^ep-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) && id.length <= 64;

// ---------------------------------------------------------------------------------------------------------------------
// Answer / field validation (section 1.4)

export const MAX_SECRET_ANSWER = 8192;
export const MAX_TEXT_ANSWER = 1024;
export const MAX_DEPLOYMENT_MAP = 2048;
/** A `secret` answer: 1..8192 printable ASCII characters, no whitespace. */
export const validSecretAnswer = (v: string) => v.length >= 1 && v.length <= MAX_SECRET_ANSWER && /^[\x21-\x7e]+$/.test(v);
/** A `text` answer: at most `max` characters, no control characters (empty allowed). */
export const validTextAnswer = (v: string, max = MAX_TEXT_ANSWER) => v.length <= max && !/[\x00-\x1f\x7f-\x9f]/.test(v);

const AZURE_RESOURCE = /^[a-z0-9][a-z0-9-]{1,62}$/;
const AZURE_MAP = /^[^=,\s]+=[^=,\s]+(?:,[^=,\s]+=[^=,\s]+)*$/;
const CLOUDFLARE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const VERTEX_PROJECT = /^[a-z][a-z0-9-]{4,29}$/;
const VERTEX_LOCATION = /^[a-z0-9-]{2,40}$/;
const AWS_PROFILE_NAME = /^[A-Za-z0-9._-]{1,64}$/;

/** `https://host[:port][/path]`: no userinfo, query or fragment. */
export function validAzureBaseUrl(v: string): boolean {
  if (!validTextAnswer(v)) return false;
  let u: URL;
  try { u = new URL(v); } catch { return false; }
  return u.protocol === "https:" && !u.username && !u.password && !u.search && !u.hash && !v.includes("?") && !v.includes("#") && !!u.hostname;
}

const bad = (code: "bad_answer" | "bad_field", what: string) => new LoginError(code, `${what} is not valid`);

/**
 * Checks a credential a login produced before it is stored (no field-only edits: every change is a full login).
 * Throws LoginError bad_answer (key/text shape), bad_field (provider field rules). Messages name
 * the field, never its value.
 */
export function validateCredential(providerId: string, cred: Credential): Credential {
  if (cred.type !== "api_key") return cred; // OAuth credentials come from the provider's own flow
  if (cred.key !== undefined && !validSecretAnswer(cred.key)) throw bad("bad_answer", "the key");
  const env = cred.env ?? {};
  for (const [name, v] of Object.entries(env)) {
    const max = name === "AZURE_OPENAI_DEPLOYMENT_NAME_MAP" ? MAX_DEPLOYMENT_MAP : MAX_TEXT_ANSWER;
    if (typeof v !== "string") throw bad("bad_answer", name);
    if (isSecretEnvName(name) ? !validSecretAnswer(v) : !validTextAnswer(v, max)) throw bad("bad_answer", name);
  }
  const need = (name: string, re: RegExp) => { if (typeof env[name] !== "string" || !re.test(env[name]!)) throw bad("bad_field", name); };
  const opt = (name: string, re: RegExp) => { if (env[name] !== undefined) need(name, re); };
  switch (providerId) {
    case "azure": {
      const hasRes = env.AZURE_OPENAI_RESOURCE_NAME !== undefined, hasUrl = env.AZURE_OPENAI_BASE_URL !== undefined;
      if (hasRes === hasUrl) throw bad("bad_field", "AZURE_OPENAI_RESOURCE_NAME / AZURE_OPENAI_BASE_URL");
      if (hasRes) need("AZURE_OPENAI_RESOURCE_NAME", AZURE_RESOURCE);
      if (hasUrl && !validAzureBaseUrl(env.AZURE_OPENAI_BASE_URL!)) throw bad("bad_field", "AZURE_OPENAI_BASE_URL");
      opt("AZURE_OPENAI_DEPLOYMENT_NAME_MAP", AZURE_MAP);
      break;
    }
    case "cloudflare-workers-ai":
      need("CLOUDFLARE_ACCOUNT_ID", CLOUDFLARE_ID);
      break;
    case "cloudflare-ai-gateway":
      need("CLOUDFLARE_ACCOUNT_ID", CLOUDFLARE_ID);
      need("CLOUDFLARE_GATEWAY_ID", CLOUDFLARE_ID);
      break;
    case "google-vertex": {
      if (cred.key !== undefined) break; // API key method
      need("GOOGLE_CLOUD_PROJECT", VERTEX_PROJECT);
      need("GOOGLE_CLOUD_LOCATION", VERTEX_LOCATION);
      const p = env.GOOGLE_APPLICATION_CREDENTIALS;
      if (p !== undefined) checkKeyFile(p);
      break;
    }
    case "amazon-bedrock":
      opt("AWS_PROFILE", AWS_PROFILE_NAME);
      break;
  }
  return cred;
}

/**
 * The Vertex service-account file: absolute and an existing regular file. Where it lives is not restricted (no path
 * rules, user's decision): a key file inside a project folder is readable by that project's tools.
 */
function checkKeyFile(p: string): void {
  if (!isAbsolute(p)) throw bad("bad_field", "GOOGLE_APPLICATION_CREDENTIALS");
  let st;
  try { st = statSync(p); } catch { throw bad("bad_field", "GOOGLE_APPLICATION_CREDENTIALS"); }
  if (!st.isFile()) throw bad("bad_field", "GOOGLE_APPLICATION_CREDENTIALS");
}

/** Azure's own login asks for the key only; the endpoint (and an optional deployment map) are asked here. */
async function azureExtras(interaction: ProviderAuthInteraction, cred: ApiKeyCredential): Promise<ApiKeyCredential> {
  const how = await interaction.prompt({
    type: "select",
    message: "Azure OpenAI endpoint",
    options: [
      { id: "resource", label: "Resource name", description: "https://<name>.openai.azure.com" },
      { id: "base-url", label: "Base URL", description: "https://..., no query or fragment" },
    ],
  });
  interaction.signal.throwIfAborted();
  if (how !== "resource" && how !== "base-url") throw bad("bad_answer", "endpoint choice");
  const value = (await interaction.prompt(how === "resource"
    ? { type: "text", message: "Azure OpenAI resource name", placeholder: "my-resource" }
    : { type: "text", message: "Azure OpenAI base URL", placeholder: "https://my-resource.openai.azure.com/openai/v1" })).trim();
  interaction.signal.throwIfAborted();
  const map = (await interaction.prompt({ type: "text", message: "Deployment names (optional): model=deployment,...", placeholder: "gpt-4o=my-gpt4o" })).trim();
  interaction.signal.throwIfAborted();
  return {
    type: "api_key",
    ...(cred.key !== undefined ? { key: cred.key } : {}),
    env: {
      ...(how === "resource" ? { AZURE_OPENAI_RESOURCE_NAME: value } : { AZURE_OPENAI_BASE_URL: value }),
      ...(map ? { AZURE_OPENAI_DEPLOYMENT_NAME_MAP: map } : {}),
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Masking wrappers

/**
 * Registers the non-empty env values pi-ai reads for auth whose NAME is secret-like (choke point 2). Config values
 * (GOOGLE_CLOUD_PROJECT, AWS_PROFILE, key-file paths, account ids) are not registered: maskExec is exact-match and
 * fail-closed, so a registered project id or path would refuse every tool call that mentions it. fileExists passes through.
 */
export function maskingAuthContext(base: AuthContext): AuthContext {
  return {
    env: async (name) => {
      const v = await base.env(name);
      if (typeof v === "string" && v !== "" && isSecretEnvName(name)) registerSecret(v, `env ${name}`);
      return v;
    },
    fileExists: (path) => base.fileExists(path),
  };
}

/** Registers what a request is about to carry (choke point 3). Header values are registered whole and without a scheme. */
export function registerRequestSecrets(opts: any): void {
  if (!opts || typeof opts !== "object") return;
  if (typeof opts.apiKey === "string") registerSecret(opts.apiKey, "request api key");
  for (const [name, v] of Object.entries(opts.headers ?? {})) {
    if (typeof v !== "string" || !v || !headerLooksSecret(name, v)) continue;
    registerSecret(v, `request header ${name}`);
    const bare = /^(?:Bearer|Basic|Token)\s+(\S+)$/i.exec(v)?.[1];
    if (bare) registerSecret(bare, `request header ${name}`);
  }
  for (const [name, v] of Object.entries(opts.env ?? {})) if (typeof v === "string" && isSecretEnvName(name)) registerSecret(v, `request env ${name}`);
}

/**
 * A built-in provider with the stream hook (choke point 3) and a validating api-key login (azure: endpoint prompts).
 * OAuth stays as is.
 */
export function wrapProvider(p: Provider): Provider {
  const inner = p.auth.apiKey;
  const apiKey = inner?.login
    ? {
        ...inner,
        login: async (interaction: ProviderAuthInteraction) => {
          let cred = await inner.login!(interaction);
          interaction.signal.throwIfAborted();
          if (p.id === "azure") cred = await azureExtras(interaction, cred);
          return validateCredential(p.id, cred) as ApiKeyCredential;
        },
      }
    : inner;
  return {
    ...p,
    auth: { ...p.auth, ...(apiKey ? { apiKey } : {}) },
    stream: ((model: any, context: any, opts?: any) => { registerRequestSecrets(opts); return p.stream(model, context, opts); }) as Provider["stream"],
    streamSimple: ((model: any, context: any, opts?: any) => { registerRequestSecrets(opts); return p.streamSimple(model, context, opts); }) as Provider["streamSimple"],
  };
}

export type BuildRegistryOptions = {
  store: CredentialStore;
  log?: Log;
  /** Default: pi-ai's process.env/node:fs context. Always wrapped in maskingAuthContext. */
  authContext?: AuthContext;
  /** Extra providers (tests, PIAYN_STUB_PROVIDERS), wrapped like the built-ins. */
  extraProviders?: readonly Provider[];
};

/**
 * builtinModels over the store, minus HIDDEN_PROVIDERS, every provider wrapped, its changes counted (modelsGeneration).
 * CLIProxyAPI is added later by ProviderStore.attach.
 */
export function buildRegistry(opts: BuildRegistryOptions): MutableModels {
  const models = builtinModels({ credentials: opts.store, authContext: maskingAuthContext(opts.authContext ?? defaultProviderAuthContext()) });
  for (const id of HIDDEN_PROVIDERS) models.deleteProvider(id);
  for (const p of [...models.getProviders(), ...(opts.extraProviders ?? [])]) models.setProvider(wrapProvider(p));
  return countingChanges(models);
}

const changeCounts = new WeakMap<object, { n: number }>();
/**
 * (Stage 5.3e) The registry's model list changes only through it: a provider set, deleted or cleared (CLIProxyAPI's and
 * each endpoint's swap, the stub's), or a model refresh (pi-ai publishes a provider's fetched models; piayn runs none
 * today) — every provider piayn sets has a fixed list. Each of these counts one change, so a reader that keeps a value
 * made from every model (compaction.ts reservingReader) knows whether the list may differ without making it again.
 */
function countingChanges(models: MutableModels): MutableModels {
  const count = { n: 0 };
  const m: any = models;
  for (const name of ["setProvider", "deleteProvider", "clearProviders"]) {
    const f = m[name];
    if (typeof f === "function") m[name] = (...a: unknown[]) => { try { return f.apply(models, a); } finally { count.n++; } };
  }
  const refresh = m.refresh;
  if (typeof refresh === "function") m.refresh = (...a: unknown[]) => { count.n++; const p = refresh.apply(models, a); Promise.resolve(p).finally(() => { count.n++; }).catch(() => {}); return p; };
  changeCounts.set(models, count);
  return models;
}
/** How many changes buildRegistry's registry has counted (countingChanges); undefined for another one. */
export function modelsGeneration(models: object): number | undefined { return changeCounts.get(models)?.n; }

// ---------------------------------------------------------------------------------------------------------------------
// Default model preference and thinking levels

/** Newest `<prefix><major>[<sep><minor>]` id among `ids` (no other suffix), e.g. claude-sonnet-5-5 or gpt-5.5. */
function newest(ids: string[], re: RegExp): string | undefined {
  let best: { id: string; v: [number, number] } | undefined;
  for (const id of ids) {
    const m = re.exec(id);
    if (!m) continue;
    const v: [number, number] = [Number(m[1]), Number(m[2] ?? 0)];
    if (!best || v[0] > best.v[0] || (v[0] === best.v[0] && v[1] > best.v[1])) best = { id, v };
  }
  return best?.id;
}
/** Section 4 preference table: provider -> pick from its available model ids. */
export const DEFAULT_PREFERENCE: Record<string, (ids: string[]) => string | undefined> = {
  anthropic: (ids) => newest(ids, /^claude-sonnet-(\d+)(?:-(\d{1,2}))?$/),
  openai: (ids) => newest(ids, /^gpt-(\d+)(?:\.(\d+))?$/),
};

/** The model a first sign-in makes the default: the preference table, else the provider's first available model. */
export async function preferredDefault(models: MutableModels, providerId: string): Promise<{ provider: string; modelId: string } | undefined> {
  let available;
  try { available = await models.getAvailable(providerId); } catch { return undefined; }
  const ids = available.map((m) => m.id);
  const id = DEFAULT_PREFERENCE[providerId]?.(ids) ?? ids[0];
  return id ? { provider: providerId, modelId: id } : undefined;
}

/**
 * The thinking level actually used for a model: clampThinkingLevel(model, level). An unknown level string is clamped
 * from "off". "off" on a model without it runs at the model's defaultThinking when it has one it supports (a
 * CLIProxyAPI model's default_reasoning_level, Stage 3.6j, D131), else clamped. Returns undefined when the model does not
 * exist. Used for the default model and per-session models.
 */
export function resolveThinking(models: { getModel(p: string, id: string): any }, ref: { provider: string; modelId: string }, level: string | undefined): ThinkingLevel | undefined {
  const model = models.getModel(ref.provider, ref.modelId);
  if (!model) return undefined;
  const want = (THINKING_LEVELS_ALL as readonly string[]).includes(level ?? "") ? (level as ThinkingLevel) : "off";
  if (want === "off" && model.reasoning && typeof model.defaultThinking === "string") {
    const ok = getSupportedThinkingLevels(model) as string[];
    if (!ok.includes("off") && ok.includes(model.defaultThinking)) return model.defaultThinking as ThinkingLevel;
  }
  return clampThinkingLevel(model, want) as ThinkingLevel;
}

// ---------------------------------------------------------------------------------------------------------------------
// Provider directory

export type ProviderRow = {
  /** custom: CLIProxyAPI; endpoint: an OpenAI-compatible endpoint (Stage 4.7q, its own card); builtin: pi-ai's. */
  id: string; name: string; kind: "builtin" | "custom" | "endpoint"; configured: boolean;
  source: "stored" | "env" | "ambient" | null;
  /** An env var NAME, "OAuth", "stored credential" or an ambient label (e.g. "AWS_PROFILE", "AWS access keys"). Never a value. */
  sourceLabel: string | null;
  authType: "api_key" | "oauth" | null;
  apiKeyLogin: boolean; oauth: { label: string; subscription: boolean } | null;
  needsSignIn: boolean; modelCount: number; legacy: boolean;
  extra: "azure" | "cloudflare" | "bedrock" | "vertex" | null;
};
export type ModelRow = {
  provider: string; providerName: string; id: string; name: string; reasoning: boolean; vision: boolean;
  contextWindow: number; thinkingLevels: string[]; needsSignIn: boolean;
  /** CLIProxyAPI's tool_mode hint (code mode "auto" follows it); absent for every other model. */
  toolMode?: "code_mode" | "code_mode_only";
};
export type SweepStatus = { at: number | null; running: boolean; timedOut?: boolean };

const ENV_NAME = /^[A-Z][A-Z0-9_]+$/;
/** A failed OAuth check counts as "needs sign-in" only for refusals; network, TLS and timeout errors never do. */
export const REFUSED =
  /invalid_grant|revoked|unauthori[sz]ed|\b40[01]\b|\b(?:token|session|grant|refresh|credential)s?\b[^.\n]{0,40}\bexpired|\bexpired[^.\n]{0,20}\b(?:token|session|grant)/i;
/**
 * Transport failures (TLS, DNS, connection, timeout). pi-ai's OAuth modules often rethrow them as a plain Error whose
 * message embeds the original (anthropic: "...request failed. details=Error: certificate has expired; code=CERT_HAS_EXPIRED"),
 * so the codes are matched in every message of the cause chain as well as on `.code` / `.name`.
 */
export const TRANSPORT =
  /\b(?:CERT_[A-Z_]+|ERR_TLS_[A-Z_]+|ERR_SSL_[A-Z_]+|UNABLE_TO_[A-Z_]+|[A-Z_]*SELF_SIGNED[A-Z_]*|ECONN[A-Z]+|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|EPIPE|UND_ERR_[A-Z_]+|TimeoutError|AbortError)\b|certificate|\b(?:TLS|SSL)\b|fetch failed|socket hang up|timed out/i;
export function isSignInRefusal(e: unknown): boolean {
  if (!(e instanceof ModelsError) || e.code !== "oauth") return false;
  // The ModelsError message is "OAuth refresh failed for <id>: <cause text>"; only the causes are tested.
  const texts: string[] = [];
  let status = false;
  for (let c: any = (e as any).cause, depth = 0; c != null && depth < 5; c = c?.cause, depth++) {
    if (typeof c !== "object") { texts.push(String(c)); break; }
    // Stack frames (some modules embed `stack=` in the message) must not match: drop "at ..." lines and :line:col.
    for (const v of [c.message, c.code, c.name]) if (typeof v === "string") texts.push(v.replace(/^\s*at .*$/gm, "").replace(/:\d+:\d+/g, ""));
    if (c.status === 400 || c.status === 401) status = true;
  }
  if (texts.some((t) => TRANSPORT.test(t))) return false;
  return status || texts.some((t) => REFUSED.test(t));
}
/**
 * A run's error text that says a provider's stored sign-in could not be renewed (pi-ai auth/resolve.ts ModelsError:
 * "OAuth refresh failed for <id>", "OAuth auth derivation failed for <id>"). Adapted from pi-pocket (MIT)
 * src/server/providers.ts RENEWAL_FAILED. Only a hint: the provider is asked again (checkOne), never marked on the text.
 */
export const RENEWAL_FAILED = /OAuth (?:refresh|auth derivation) failed for ([\w.-]+)/;
/** The provider a run error names as failing to renew its sign-in, or undefined. */
export function renewalFailedFor(errorMessage: unknown): string | undefined {
  return typeof errorMessage === "string" ? RENEWAL_FAILED.exec(errorMessage)?.[1] : undefined;
}
/** A provider's needs-sign-in mark came or went (ProviderDirectory.onSignInChange). Names only. */
export type SignInChange = { providerId: string; name: string; needsSignIn: boolean; count: number };
export function extraKind(id: string): ProviderRow["extra"] {
  return id === "azure" ? "azure" : id.startsWith("cloudflare-") ? "cloudflare" : id === "amazon-bedrock" ? "bedrock" : id === "google-vertex" ? "vertex" : null;
}

type StoreLike = CredentialStore;
type Cached<T> = { at: number; value: T };

export type DirectoryOptions = {
  models: MutableModels;
  store: StoreLike;
  log?: Log;
  /** The custom provider shown first (CLIProxyAPI, set/deleted by ProviderStore.attach). */
  customId?: string;
  customName?: string;
  cacheMs?: number;
  /** getAuth timeout per OAuth provider in a sweep. */
  checkTimeoutMs?: number;
  sweepConcurrency?: number;
  /** A GET more than this long after the last sweep starts one (maybeSweep). */
  staleSweepMs?: number;
  now?: () => number;
};

/** Status rows, the expired-sign-in sweep and model rows. Never holds or returns a credential value. */
export class ProviderDirectory {
  private readonly models: MutableModels;
  private readonly store: StoreLike;
  private readonly log: Log;
  private readonly customId: string;
  private readonly customName: string;
  private readonly cacheMs: number;
  private readonly checkTimeoutMs: number;
  private readonly concurrency: number;
  private readonly staleSweepMs: number;
  private readonly now: () => number;
  private checks = new Map<string, Cached<{ source?: string; type: "api_key" | "oauth" } | undefined>>();
  private available?: Cached<ModelRow[]>;
  private signIn = new Map<string, boolean>();
  private gens = new Map<string, number>();
  private sweeping?: Promise<void>;
  private lastSweep: number | null = null;
  /** checkOne in flight per provider: several runs failing at once ask the provider once. */
  private checking = new Map<string, Promise<void>>();
  private listeners = new Set<(c: SignInChange) => void>();

  constructor(o: DirectoryOptions) {
    this.models = o.models; this.store = o.store; this.log = o.log ?? (() => {});
    this.customId = o.customId ?? CLIPROXY_ID; this.customName = o.customName ?? "CLIProxyAPI";
    this.cacheMs = o.cacheMs ?? 5000; this.checkTimeoutMs = o.checkTimeoutMs ?? 20_000;
    this.concurrency = o.sweepConcurrency ?? 4; this.staleSweepMs = o.staleSweepMs ?? 10 * 60_000;
    this.now = o.now ?? Date.now;
  }

  /** Drops cached auth checks and model rows (after login, logout, provider page changes). */
  invalidate(providerId?: string): void {
    if (providerId === undefined) this.checks.clear(); else this.checks.delete(providerId);
    this.available = undefined;
  }

  /** checkAuth, cached cacheMs. A throwing check counts as not configured. */
  async check(providerId: string): Promise<{ source?: string; type: "api_key" | "oauth" } | undefined> {
    const c = this.checks.get(providerId);
    if (c && this.now() - c.at < this.cacheMs) return c.value;
    let value;
    try { value = await this.models.checkAuth(providerId); } catch { value = undefined; }
    this.checks.set(providerId, { at: this.now(), value });
    return value;
  }
  async isConfigured(providerId: string): Promise<boolean> { return !!(await this.check(providerId)); }
  needsSignIn(providerId: string): boolean { return this.signIn.get(providerId) === true; }

  /** A sign-in just succeeded (or the provider was logged out): an older check still running must not overwrite it. */
  markSignedIn(providerId: string): void {
    this.gens.set(providerId, (this.gens.get(providerId) ?? 0) + 1);
    this.setMark(providerId, false);
    this.invalidate(providerId);
  }

  /** Called on every change of a needs-sign-in mark (not on a check that leaves it as it was). Returns the remover. */
  onSignInChange(fn: (c: SignInChange) => void): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }
  private setMark(providerId: string, on: boolean): void {
    if (this.needsSignIn(providerId) === on) return;
    if (on) this.signIn.set(providerId, true); else this.signIn.delete(providerId);
    let name = providerId;
    try { name = this.models.getProvider(providerId)?.name ?? providerId; } catch {}
    const count = [...this.signIn.values()].filter(Boolean).length;
    for (const fn of this.listeners) { try { fn({ providerId, name, needsSignIn: on, count }); } catch {} }
  }

  /**
   * A model request failed with `errorMessage` (Stage 2.5l): when it says a provider's sign-in could not be renewed,
   * that provider is asked again (checkOne), which marks it only on a refusal. Adapted from pi-pocket (MIT)
   * providers.ts runFailed. Resolves when the check is done (undefined: nothing to check).
   */
  runFailed(errorMessage: unknown): Promise<void> | undefined {
    const id = renewalFailedFor(errorMessage);
    let known = false;
    try { known = id !== undefined && !!this.models.getProvider(id); } catch {}
    return known ? this.checkShared(id!) : undefined;
  }
  /**
   * A model request of `providerId` was answered: when the provider is marked (a sign-in renewed elsewhere, a mark made
   * while the run was under way), it is asked again, which clears a stale mark. Adapted from pi-pocket (MIT)
   * providers.ts runAnswered.
   */
  runAnswered(providerId: string): Promise<void> | undefined {
    return this.needsSignIn(providerId) ? this.checkShared(providerId) : undefined;
  }
  private checkShared(providerId: string): Promise<void> {
    let p = this.checking.get(providerId);
    if (!p) {
      p = this.checkOne(providerId).catch(() => {}).finally(() => { this.checking.delete(providerId); });
      this.checking.set(providerId, p);
    }
    return p;
  }

  private async row(p: Provider): Promise<ProviderRow> {
    let stored: Credential | undefined;
    try { stored = await this.store.read(p.id); } catch { stored = undefined; }
    const auth = await this.check(p.id);
    const source: ProviderRow["source"] = stored ? "stored" : !auth ? null : auth.source && ENV_NAME.test(auth.source) ? "env" : "ambient";
    const sourceLabel = stored ? (stored.type === "oauth" ? "OAuth" : "stored credential") : (auth?.source ?? null);
    const oauth = p.auth.oauth;
    let modelCount = 0;
    try { modelCount = p.getModels().length; } catch {}
    return {
      id: p.id, name: p.name, kind: isEndpointId(p.id) ? "endpoint" : "builtin", configured: !!auth, source, sourceLabel: sourceLabel === null ? null : maskAll(sourceLabel),
      authType: stored?.type ?? auth?.type ?? null,
      apiKeyLogin: !!p.auth.apiKey?.login,
      oauth: oauth ? { label: oauth.loginLabel ?? oauth.name, subscription: oauth.isSubscription === true } : null,
      needsSignIn: this.needsSignIn(p.id), modelCount, legacy: LEGACY_PROVIDERS.includes(p.id), extra: extraKind(p.id),
    };
  }

  /** One row per provider: CLIProxyAPI first, then needs-sign-in, configured, by name. */
  async list(): Promise<ProviderRow[]> {
    const providers = this.models.getProviders().filter((p) => p.id !== this.customId);
    const rows = await Promise.all(providers.map((p) => this.row(p)));
    rows.sort((a, b) => Number(b.needsSignIn) - Number(a.needsSignIn) || Number(b.configured) - Number(a.configured) || a.name.localeCompare(b.name));
    const custom = this.models.getProvider(this.customId);
    const customRow: ProviderRow = {
      id: this.customId, name: custom?.name ?? this.customName, kind: "custom", configured: !!custom && (await this.isConfigured(this.customId)),
      source: null, sourceLabel: null, authType: custom ? "api_key" : null, apiKeyLogin: false, oauth: null, needsSignIn: false,
      modelCount: custom ? this.models.getModels(this.customId).length : 0, legacy: false, extra: null,
    };
    return [customRow, ...rows];
  }

  /** {configured, needsSignIn, names} for /api/me and the startup log. Names only. */
  async summary(): Promise<{ configured: number; needsSignIn: number; names: string[] }> {
    const rows = await this.list();
    const on = rows.filter((r) => r.configured);
    return { configured: on.length, needsSignIn: rows.filter((r) => r.needsSignIn).length, names: on.map((r) => r.id) };
  }

  sweepStatus(): SweepStatus { return { at: this.lastSweep, running: !!this.sweeping }; }

  /** Checks one OAuth provider; only a refusal sets needsSignIn, success clears it, other errors leave it as it was. */
  async checkOne(providerId: string): Promise<void> {
    const gen = this.gens.get(providerId) ?? 0;
    let refused: boolean | undefined;
    try {
      await this.models.getAuth(providerId, { signal: AbortSignal.timeout(this.checkTimeoutMs) });
      refused = false;
    } catch (e) {
      if (isSignInRefusal(e)) refused = true;
    }
    if ((this.gens.get(providerId) ?? 0) !== gen || refused === undefined) return; // a newer sign-in won
    this.setMark(providerId, refused);
    this.invalidate(providerId);
  }

  /**
   * Re-checks every provider (warming masking of env keys and ambient credentials through checkAuth) and every stored
   * OAuth sign-in (getAuth, at most `sweepConcurrency` at a time). One sweep at a time; with budgetMs the call returns
   * after that long with timedOut while the sweep finishes in the background.
   */
  sweep(opts: { budgetMs?: number } = {}): Promise<SweepStatus> {
    this.sweeping ??= this.runSweep().finally(() => { this.sweeping = undefined; this.lastSweep = this.now(); });
    const done = this.sweeping.then(() => this.sweepStatus());
    if (opts.budgetMs === undefined) return done;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<SweepStatus>((r) => { timer = setTimeout(() => r({ ...this.sweepStatus(), timedOut: true }), opts.budgetMs); });
    return Promise.race([done, late]).finally(() => clearTimeout(timer));
  }

  /** Starts a background sweep when the last one is older than staleSweepMs (call from GET /api/providers). */
  maybeSweep(): void {
    if (this.sweeping) return;
    if (this.lastSweep !== null && this.now() - this.lastSweep < this.staleSweepMs) return;
    void this.sweep().catch(() => {});
  }

  private async runSweep(): Promise<void> {
    this.invalidate();
    const providers = this.models.getProviders();
    await Promise.all(providers.map((p) => this.check(p.id)));
    let infos: readonly { providerId: string; type: string }[] = [];
    try { infos = await this.store.list(); } catch {}
    const ids = infos.filter((i) => i.type === "oauth" && this.models.getProvider(i.providerId)?.auth.oauth).map((i) => i.providerId);
    let next = 0;
    const worker = async () => { while (next < ids.length) { const id = ids[next++]!; await this.checkOne(id); } };
    await Promise.all(Array.from({ length: Math.min(this.concurrency, ids.length) }, worker));
  }

  /** Models of configured providers (getAvailable, cached cacheMs), CLIProxyAPI included. */
  async availableModels(): Promise<ModelRow[]> {
    if (this.available && this.now() - this.available.at < this.cacheMs) return this.available.value;
    let list: readonly any[] = [];
    try { list = await this.models.getAvailable(); } catch {}
    const value = list.map((m): ModelRow => ({
      provider: m.provider, providerName: this.models.getProvider(m.provider)?.name ?? m.provider, id: m.id, name: m.name ?? m.id,
      reasoning: !!m.reasoning, vision: Array.isArray(m.input) && m.input.includes("image"), contextWindow: m.contextWindow ?? 0,
      thinkingLevels: getSupportedThinkingLevels(m), needsSignIn: this.needsSignIn(m.provider),
      ...(m.toolMode === "code_mode" || m.toolMode === "code_mode_only" ? { toolMode: m.toolMode } : {}),
    }));
    this.available = { at: this.now(), value };
    return value;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Stub providers (tests; PIAYN_STUB_PROVIDERS=1 in Phase 2). No network: OAuth URLs point at example.invalid.
//   stub-key           api-key login (one secret prompt); replies "stub-key reply: <input>"
//   stub-oauth         select (browser | copy code), auth_url + manual_code, returns {access, refresh, expires}
//   stub-device        device_code notify, then resolves
//   stub-port          opens a 127.0.0.1:0 listener (port in a progress event) and waits until the flow is aborted
//   stub-refresh-fail  refresh throws "invalid_grant" (credential field failWith: "network" throws a fetch error;
//                      delayMs delays it)

const randHex = (n = 16) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, "0")).join("");
const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((res, rej) => {
  if (signal?.aborted) return rej(signal.reason);
  const t = setTimeout(() => { signal?.removeEventListener("abort", onAbort); res(); }, ms);
  const onAbort = () => { clearTimeout(t); rej(signal!.reason); };
  signal?.addEventListener("abort", onAbort, { once: true });
});

export function createStubProviders(): Provider[] {
  const textOf = (m: any) => typeof m?.content === "string" ? m.content : (m?.content ?? []).filter((p: any) => p.type === "text").map((p: any) => p.text).join("");
  // extra: more models of the provider (stub-key also has a text-only one, for the per-session vision flag)
  const make = (id: string, name: string, auth: Provider["auth"], extra: any[] = []) => {
    const core = createFauxCore({ provider: id, api: `${id}-api`, models: [{ id: `${id}-model`, name: `${name} model`, reasoning: true, input: ["text", "image"] }, ...extra], tokensPerSecond: 2000 });
    // the input: the last message that is not a system-section patch (a section that changes between requests is
    // patched after the user's message, Stage 3.8p)
    const reply = (ctx: any) => fauxAssistantMessage(`${id} reply: ${textOf([...(ctx.messages ?? [])].reverse().find((m: any) => m?.role !== "system"))}`);
    const streams = {
      stream: (m: any, c: any, o: any) => { core.appendResponses([reply]); return core.stream(m, c, o); },
      streamSimple: (m: any, c: any, o: any) => { core.appendResponses([reply]); return core.streamSimple(m, c, o); },
    };
    return createProvider({ id, name, auth, models: core.models, api: streams as any });
  };
  const tokens = (extra: Record<string, unknown> = {}) => ({ type: "oauth" as const, access: `stub-access-${randHex()}`, refresh: `stub-refresh-${randHex()}`, expires: Date.now() + 3600_000, ...extra });
  const toAuth = async (c: any) => ({ apiKey: c.access });
  return [
    make("stub-key", "Stub Key", { apiKey: envApiKeyAuth("Stub API key", ["PIAYN_STUB_KEY"]) }, [{ id: "stub-key-text", name: "Stub Key text model", reasoning: false, input: ["text"] }]),
    make("stub-oauth", "Stub OAuth", {
      oauth: {
        name: "Stub subscription", loginLabel: "Sign in with Stub", isSubscription: true,
        login: async (i) => {
          const how = await i.prompt({ type: "select", message: "How do you want to sign in?", options: [
            { id: "browser", label: "Browser login" },
            { id: "headless", label: "Copy code login (headless)" },
          ] });
          const state = randHex();
          i.notify({ type: "auth_url", url: `https://example.invalid/oauth/authorize?client_id=stub&response_type=code&code_challenge=${randHex()}&state=${state}`, instructions: how === "headless" ? "Paste the code shown after signing in" : "Complete sign-in in the browser" });
          const code = await i.prompt({ type: "manual_code", message: "Paste the code or the final redirect URL" });
          if (!code.includes(state) && !/^[A-Za-z0-9_-]+(#[A-Za-z0-9_-]+)?$/.test(code)) throw new Error("stub: code did not match");
          return tokens();
        },
        refresh: async () => tokens(),
        toAuth,
      },
    }),
    make("stub-device", "Stub Device", {
      oauth: {
        name: "Stub device", loginLabel: "Sign in with Stub Device",
        login: async (i) => {
          i.notify({ type: "device_code", userCode: "STUB-0000", verificationUri: "https://example.invalid/device", intervalSeconds: 1, expiresInSeconds: 600 });
          await sleep(20, i.signal);
          return tokens();
        },
        refresh: async () => tokens(),
        toAuth,
      },
    }),
    make("stub-port", "Stub Port", {
      oauth: {
        name: "Stub callback port",
        login: async (i) => {
          const server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
          try {
            i.notify({ type: "progress", message: `callback port ${server.port}` });
            await new Promise<never>((_, rej) => {
              if (i.signal.aborted) return rej(i.signal.reason);
              i.signal.addEventListener("abort", () => rej(i.signal.reason), { once: true });
            });
            throw new Error("unreachable");
          } finally { server.stop(true); }
        },
        refresh: async () => tokens(),
        toAuth,
      },
    }),
    make("stub-refresh-fail", "Stub Refresh Fail", {
      oauth: {
        name: "Stub refresh failure",
        login: async () => tokens({ expires: 0 }),
        refresh: async (c: any) => {
          if (typeof c.delayMs === "number") await sleep(c.delayMs);
          if (c.failWith === "network") throw new TypeError("fetch failed: connect ECONNREFUSED 127.0.0.1:443");
          if (c.failWith === "none") return tokens();
          throw new Error('token endpoint 400: {"error":"invalid_grant","error_description":"refresh token revoked"}');
        },
        toAuth,
      },
    }),
    ...(Number(process.env.PIAYN_STUB_CACHE_TTL) > 0 ? [stubCacheProvider(Number(process.env.PIAYN_STUB_CACHE_TTL))] : []),
  ];
}

/**
 * stub-cache (tests of prompt cache warming, Stage 3.9w: only with PIAYN_STUB_CACHE_TTL=<seconds>, the model's
 * promptCache.short; api key PIAYN_STUB_KEY): an Anthropic-like model with a price and a prompt cache. Each request
 * hands its payload (the messages, tools and max_tokens) to onPayload as an adapter does (a throw there ends it before
 * anything is "sent"), and its usage is faux's per-session prompt cache estimate, priced at the model's rates.
 * "STUB_BASH:<cmd>" calls bash; after a tool result: "tool finished: <result>"; anything else: "stub-cache reply".
 */
function stubCacheProvider(ttlSeconds: number): Provider {
  const id = "stub-cache";
  const cost = { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 };
  const core = createFauxCore({ provider: id, api: `${id}-api`, models: [{ id: `${id}-model`, name: "Stub Cache model", reasoning: false, input: ["text"], cost }], tokensPerSecond: 2000 });
  const models = core.models.map((m: any) => ({ ...m, promptCache: { short: ttlSeconds, long: 3600 } }));
  const textOf = (m: any) => typeof m?.content === "string" ? m.content : (m?.content ?? []).filter((p: any) => p.type === "text").map((p: any) => p.text).join("");
  const reply = (ctx: any) => {
    const msgs = (ctx.messages ?? []).filter((m: any) => m?.role !== "system");
    const last = msgs[msgs.length - 1];
    if (last?.role === "toolResult") return fauxAssistantMessage(`tool finished: ${textOf(last).slice(0, 500)}`);
    const bash = /^STUB_BASH:([\s\S]+)$/.exec(textOf(last).trim());
    if (bash) return fauxAssistantMessage(fauxToolCall("bash", { command: bash[1], timeout: 120 }), { stopReason: "toolUse" });
    return fauxAssistantMessage(`${id} reply`);
  };
  const streamSimple = (m: any, c: any, o: any) => {
    const out = createAssistantMessageEventStream();
    (async () => {
      const fail = (e: any) => {
        const msg: any = { role: "assistant", content: [], api: m.api, provider: id, model: m.id, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: "error", errorMessage: String(e?.message ?? e), timestamp: Date.now() };
        out.push({ type: "error", reason: "error", error: msg } as any);
        out.end(msg);
      };
      try { await o?.onPayload?.({ model: m.id, max_tokens: o?.maxTokens ?? m.maxTokens, messages: c.messages, tools: c.tools ?? [] }, m); } catch (e) { return fail(e); }
      core.appendResponses([reply]);
      const inner: any = core.streamSimple(m, c, o);
      const priced = (msg: any) => { if (msg?.usage) { msg.usage = { ...msg.usage, cost: { ...msg.usage.cost } }; calculateCost({ cost } as any, msg.usage); } return msg; };
      try {
        for await (const ev of inner) {
          if (ev?.type === "done") priced(ev.message);
          else if (ev?.type === "error") priced(ev.error);
          out.push(ev);
        }
        out.end(priced(await inner.result()));
      } catch (e) { fail(e); }
    })();
    return out;
  };
  return createProvider({ id, name: "Stub Cache", auth: { apiKey: envApiKeyAuth("Stub API key", ["PIAYN_STUB_KEY"]) }, models: models as any, api: { stream: streamSimple, streamSimple } as any });
}
