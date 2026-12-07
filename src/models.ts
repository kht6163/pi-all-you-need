// Model access through CLIProxyAPI, configured in $PIAYN_HOME/models.json (Pi's models.json schema; see home.ts).
// The API key is read at request time and never printed, logged, or stored elsewhere.
import { existsSync, readFileSync } from "node:fs";
import { modelsJsonPath, providerKeyPath } from "./home.ts";
import { containsKnownSecret, containsKnownSecretDeep, maskExec, maskExecDeep, maskedStreamingPrefix, maskSecrets, StreamingPrefix, registerSecret } from "./mask.ts";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai/utils/event-stream";
import { calculateCost, createModels, createProvider, type Model } from "@earendil-works/pi-ai/models";
import { anthropicMessagesApi } from "@earendil-works/pi-ai/api/anthropic-messages.lazy";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { openAIResponsesApi } from "@earendil-works/pi-ai/api/openai-responses.lazy";
import { isRetryableAssistantError } from "@earendil-works/pi-ai/utils/retry";
import type { PriceSource, Rates } from "./prices.ts";
import { fastRates, isTier, watchTier, type Tier } from "./fast.ts";
export type { PriceSource } from "./prices.ts";

export const PROVIDER_ID = "cliproxyapi";
/** Model used when nothing else names one (and it is in the list). */
export const DEFAULT_MODEL_ID = "claude-haiku-4-5-20251001";
/**
 * models.json apiKey value meaning "the key the provider page stored in $PIAYN_HOME/data/provider-key". Not a "$VAR"
 * (ENV_REF never matches it) and not a "!command" (Pi would run that); it carries no path, so no other file can be named.
 */
export const STORED_KEY_REF = "@piayn/stored-key";

export type RawProvider = { name?: string; baseUrl: string; api: string; apiKey?: string; headers?: Record<string, string>; models: Array<Record<string, any>>; piaynGenerated?: { at: number; source: string } };

function parseProvider(file: string): RawProvider {
  let raw: any;
  try { raw = JSON.parse(readFileSync(file, "utf8")); } catch (e: any) { throw new Error(`cannot parse ${file}: ${e.message}`); }
  const p = raw?.providers?.[PROVIDER_ID];
  if (!p) throw new Error(`provider "${PROVIDER_ID}" not found in ${file}`);
  if (!Array.isArray(p.models)) throw new Error(`provider "${PROVIDER_ID}" in ${file} has no "models" list`);
  return p;
}
function readProvider(): RawProvider {
  const file = modelsJsonPath();
  if (!existsSync(file)) throw new Error(`${file} not found: open the web UI's provider page, or run \`piayn init --import-pi\` (or create it with a "cliproxyapi" provider)`);
  return parseProvider(file);
}
/** models.json's provider, or undefined when the file does not exist (parse and shape errors still throw). */
export function readProviderIfPresent(file = modelsJsonPath()): RawProvider | undefined {
  return existsSync(file) ? parseProvider(file) : undefined;
}

const ENV_REF = /^\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?$/;
/** The env var name of a "$VAR" / "${VAR}" reference, else undefined. */
export const envRefName = (v: unknown) => (typeof v === "string" ? ENV_REF.exec(v)?.[1] : undefined);

/** Words that make a models.json header NAME credential-like (`X-Auth-Token`, `X-Api-Key`, `Client-Secret`). */
const SECRET_HEADER_WORDS = new Set(["apikey", "secret", "token", "password", "passwd", "pwd", "authorization", "credential", "credentials"]);
const SECRET_HEADER_PAIRS = new Set(["api key", "access key", "private key", "secret key", "auth key"]);
/** Header name split into words at `_`, `.`, `-` and camelCase; true if a word (or word pair) names a credential. */
function secretHeaderName(name: string): boolean {
  const words = name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase().split(/[_.-]+/).filter((w) => w !== "");
  return words.some((w, i) => SECRET_HEADER_WORDS.has(w) || (i > 0 && SECRET_HEADER_PAIRS.has(`${words[i - 1]} ${w}`)));
}
/**
 * A models.json header whose name or literal value looks like a credential (config time only: such a literal is
 * refused / not imported; this is not display masking).
 */
export function headerLooksSecret(name: string, value: string): boolean {
  return secretHeaderName(name) || /^(authorization|proxy-authorization|cookie|x-api-key|api-key)$/i.test(name)
    || maskSecrets(value).text !== value;
}

/**
 * Header values: a "$VAR" reference is resolved from the environment (and registered for masking). A literal value is
 * refused when the header name looks secret (authorization, x-api-key, *token*, ...) or the value looks like a secret.
 */
export function resolveHeaders(headers: Record<string, unknown> | undefined, where: string): Record<string, string> | undefined {
  if (!headers) return undefined;
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (typeof value !== "string") throw new Error(`models.json ${where} header ${name} must be a string`);
    const ref = ENV_REF.exec(value);
    if (ref) {
      const v = process.env[ref[1]];
      if (!v) throw new Error(`models.json ${where} header ${name} refers to env var ${ref[1]}, which is not set`);
      registerSecret(v, `${where} header ${name} ($${ref[1]})`);
      out[name] = v;
      continue;
    }
    if (headerLooksSecret(name, value)) throw new Error(`models.json ${where} header ${name} looks secret: use an env reference like "$MY_HEADER_VALUE" (literal secrets are refused)`);
    out[name] = value;
  }
  return out;
}

/** The stored key is missing (or unusable): the provider page fixes this, so the server still starts. */
export class StoredKeyMissing extends Error {}
/** models.json sends the stored key to an address other than the one it was saved for. */
export class StoredKeyMismatch extends Error {}
const originOf = (u: string) => { try { return new URL(u).origin; } catch { return undefined; } };
export type StoredKey = { baseUrl: string; apiKey: string };
/** Reads data/provider-key ({v, baseUrl, apiKey}); registers the key for masking. Never logs or returns it elsewhere. */
export function readStoredKey(keyPath = providerKeyPath()): StoredKey {
  let raw: any;
  try { raw = JSON.parse(readFileSync(keyPath, "utf8")); } catch { throw new StoredKeyMissing("no stored key: open the provider page and save the CLIProxyAPI address and key"); }
  if (typeof raw?.apiKey !== "string" || !raw.apiKey || typeof raw?.baseUrl !== "string" || !originOf(raw.baseUrl)) throw new StoredKeyMissing("the stored key file is not usable: save the provider again");
  registerSecret(raw.apiKey, "provider API key");
  return { baseUrl: raw.baseUrl, apiKey: raw.apiKey };
}

/**
 * apiKey: a "$VAR" (or "${VAR}") env reference, or STORED_KEY_REF (the provider page's key file). The stored key is only
 * handed out when every address it would go to (modelBaseUrls) has the origin it was saved with, so a hand-edited
 * models.json cannot send it elsewhere. Plaintext keys and any other value are refused.
 */
export function resolveKey(value: string | undefined, modelBaseUrls: string[] = [], keyPath?: string): string {
  if (!value) throw new Error(`no apiKey for provider "${PROVIDER_ID}" in models.json`);
  const ref = ENV_REF.exec(value);
  if (ref) {
    const v = process.env[ref[1]];
    if (!v) throw new Error(`models.json apiKey refers to env var ${ref[1]}, which is not set`);
    return v;
  }
  if (value === STORED_KEY_REF) {
    const k = readStoredKey(keyPath);
    const origin = originOf(k.baseUrl);
    for (const u of modelBaseUrls) if (originOf(u) !== origin) throw new StoredKeyMismatch(`the stored key belongs to ${origin}; save the provider again`);
    return k.apiKey;
  }
  throw new Error(`models.json apiKey for "${PROVIDER_ID}" must be an env reference like "$CLIPROXYAPI_API_KEY" (plaintext keys are refused)`);
}
/** Every address a provider sends its key to: the provider's baseUrl and each model's. */
export const providerBaseUrls = (p: RawProvider) => [p.baseUrl, ...p.models.map((m) => m.baseUrl ?? p.baseUrl)].filter((u) => typeof u === "string");

/** The resolved CLIProxyAPI key, for server-side masking only. Never log or return it. */
export function resolveProviderKey(): string {
  const p = readProvider();
  return resolveKey(p.apiKey, providerBaseUrls(p));
}

/** Validates models.json (key reference, header values) and registers every resolved secret for masking. */
export function validateModelsConfig(p: RawProvider = readProvider(), keyPath?: string): void {
  registerSecret(resolveKey(p.apiKey, providerBaseUrls(p), keyPath), `apiKey (${p.apiKey})`);
  resolveHeaders(p.headers, "provider");
  for (const m of p.models) resolveHeaders(m.headers, `model ${m.id}`);
}

/**
 * Startup check for `--thinking`: a warning when a level other than "off" is set but models.json does not declare the
 * model with `reasoning: true` (pi-ai then ignores the level for it). Undefined when there is nothing to warn about
 * (also when there is no models.json yet).
 */
export function thinkingWarning(modelId: string, level: string, p?: RawProvider): string | undefined {
  if (level === "off") return undefined;
  const prov = p ?? readProviderIfPresent();
  if (!prov) return undefined;
  const m = prov.models.find((x: any) => x.id === modelId);
  if (!m) return `warning: --thinking ${level} is set, but model ${modelId} is not in models.json`;
  if ((m as any).reasoning !== true) return `warning: --thinking ${level} is set, but model ${modelId} has no "reasoning": true in models.json, so the level is ignored for it`;
  return undefined;
}

/** The pi-ai provider for models.json's "cliproxyapi" entry. The key is resolved per request (rotation applies at once). */
export function buildCliproxyProvider(p: RawProvider, keyPath?: string) {
  const urls = providerBaseUrls(p);
  const models = p.models.map((m) => {
    const api = m.api ?? p.api;
    // Claude models: anthropic-messages (/v1/messages, baseUrl without /v1); pure Codex models while Settings > Providers'
    // "Send GPT through Responses" is on (Stage 10.4r, D506): openai-responses (/v1/responses); others: openai-completions
    // (/v1/chat/completions). ownedBy / hidden / codex: piayn's own fields (provider page grouping, the switch), not pi-ai's.
    const { apiKey: _drop, headers, ownedBy: _o, hidden: _h, codex: _c, ...rest } = m;
    const h = { ...(resolveHeaders(p.headers, "provider") ?? {}), ...(resolveHeaders(headers, `model ${m.id}`) ?? {}) };
    // (Stage 5.8b, D312) pi-ai 1.6 gives a reasoning openai-completions model's system prompt the "developer" role only
    // on api.openai.com (1.5: on every host it did not know as non-standard, CLIProxyAPI's too): CLIProxyAPI's models keep
    // "developer", what the proxy took until now; models.json's own compat.supportsDeveloperRole wins
    const role = api === "openai-completions" && rest.compat?.supportsDeveloperRole === undefined ? { supportsDeveloperRole: true } : {};
    // (Stage 10.4r, D504) a GPT model (owned by "openai") sent as openai-completions carries its conversation's own
    // prompt_cache_key (pi-ai: the request's sessionId, pi-durable's conversation id; none with cacheRetention "none").
    // pi-ai sends it to api.openai.com only, so the proxy derived one of its own (older proxies: one for the API key).
    const keyed = api === "openai-completions" && m.ownedBy === "openai" && rest.compat?.promptCacheKeyMode === undefined ? { promptCacheKeyMode: "enabled" } : {};
    const compat = { ...role, ...keyed };
    return {
      ...rest,
      ...(Object.keys(compat).length ? { compat: { ...(rest.compat ?? {}), ...compat } } : {}),
      ...(Object.keys(h).length ? { headers: h } : {}),
      api,
      provider: PROVIDER_ID,
      baseUrl: m.baseUrl ?? p.baseUrl,
      reasoning: m.reasoning ?? false,
      input: m.input ?? ["text"],
      cost: m.cost ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: m.contextWindow ?? 128000,
      maxTokens: m.maxTokens ?? 16000,
    } as Model<any>;
  });
  const apiKeyRef = p.apiKey;
  const provider: any = createProvider({
    id: PROVIDER_ID,
    name: p.name ?? "CLIProxyAPI",
    baseUrl: p.baseUrl,
    auth: {
      apiKey: {
        name: "CLIProxyAPI ($PIAYN_HOME/models.json)",
        // Re-read on every resolve (env var or key file) so a rotated key is picked up; never logged.
        resolve: async () => ({ auth: { apiKey: resolveKey(apiKeyRef, urls, keyPath) } }),
      },
    },
    models,
    api: {
      "anthropic-messages": anthropicMessagesApi(),
      "openai-completions": openAICompletionsApi(),
      "openai-responses": openAIResponsesApi(),
    } as any,
  });
  // (Stage 10.4p, D503) a passing stream drop the proxy relays is retried by pi-durable's generation, as other drops are
  return { ...provider, stream: retryingStream(provider.stream), streamSimple: retryingStream(provider.streamSimple) };
}

/**
 * (Stage 10.4p, D503) Stream drops CLIProxyAPI relays when its upstream connection broke mid-answer, which pi-ai 1.8's
 * isRetryableAssistantError (what pi-durable's generation retry asks) reads as final. From
 * @router-for-me/pi-cliproxyapi-provider 1.5.1 extensions/retry.ts (TRANSIENT_STREAM_ERROR_PATTERN, the
 * "network error:" prefix; Copyright (c) 2026 Router-For.ME, MIT License, its notice in THIRD_PARTY_NOTICES.md).
 */
const STREAM_DROP = /\bclosed network connection\b|\bstream disconnected before completion: stream closed before response\.completed\b|\binvalid SSE data JSON\b/i;
/** An error message that is such a drop and not retryable yet, as "network error: <its text>" (retryable); else the same object. */
export function retryableStreamError<T extends { stopReason?: string; errorMessage?: string }>(message: T): T {
  if (message?.stopReason !== "error" || !message.errorMessage || !STREAM_DROP.test(message.errorMessage) || isRetryableAssistantError(message as any)) return message;
  return { ...message, errorMessage: `network error: ${message.errorMessage}` };
}
/** A stream verb whose error event and result carry retryableStreamError's text (the request itself is unchanged). */
function retryingStream(inner: (...a: any[]) => any) {
  return (...a: any[]) => {
    const s = inner(...a);
    const out = createAssistantMessageEventStream();
    // one object for the error event and result() when the provider gave one (as pi-ai does)
    const made = new WeakMap<object, any>();
    const fix = (m: any) => {
      if (!m || typeof m !== "object") return m;
      if (!made.has(m)) made.set(m, retryableStreamError(m));
      return made.get(m);
    };
    (async () => {
      let finished = false;
      try {
        for await (const event of s) {
          if (event.type === "error" || event.type === "done") finished = true;
          out.push(event.type === "error" ? { ...event, error: fix(event.error) } : event);
        }
        out.end(fix(await s.result()));
      } catch (e) {
        const msg = errorMessageFor(e);
        if (!finished) out.push({ type: "error", reason: "error", error: msg } as any);
        out.end(msg);
      }
    })();
    return out;
  };
}

export function createCliproxyModels() {
  const registry = createModels();
  const p = readProviderIfPresent();
  if (p) registry.setProvider(buildCliproxyProvider(p) as any);
  return registry;
}

// ---------------------------------------------------------------------------------------------------------------------
// Mask-before-persist for model output. pi-durable's generation loop stores only `event.partial` of each streamed event
// (as the live doc) and `events.result()` (as the transcript entry), and compaction stores completeSimple()'s result.
// Wrapping the Models object therefore masks everything that reaches SQLite (and the UI) from the model.

// Execution-level masking (see mask.ts): what is persisted is also what the model sees next turn and what tools
// execute, so only exact secret values the server knows are replaced; vendor patterns and heuristics are display-only.
// `prefix` (streaming only): the block's incremental masker, so each partial masks only the newly released text.
const streamed = (text: string, prefix?: StreamingPrefix) => (prefix ? prefix.get(text) : maskedStreamingPrefix(text));
/**
 * (Stage 10.4v, SR4 O2; design 10.4 §6-3) The largest thinking signature stored and sent again: a Responses reasoning
 * item (its encrypted content, its summary) is a proxy's opaque blob; past this it is dropped (the thinking text stays,
 * and is sent as such), so a bad answer cannot make every later request of the conversation carry it.
 */
export const REASONING_SIGNATURE_MAX = 256 * 1024;
/** (Stage 10.4v) A known secret in a signature: a JSON one (a Responses reasoning item) read value by value, else as text. */
const signatureHasSecret = (sig: string) => {
  if (containsKnownSecret(sig)) return true;
  try { return containsKnownSecretDeep(JSON.parse(sig)); } catch { return false; }
};
const maskContent = (part: any, streaming: boolean, prefix?: StreamingPrefix) => {
  if (part?.type === "text") return { ...part, text: streaming ? streamed(part.text ?? "", prefix) : maskExec(part.text) };
  if (part?.type === "thinking") {
    const { thinkingSignature: sig, ...unsigned } = part;
    // While streaming, a secret could arrive split across chunks: release only the safe prefix (as for text). (Stage
    // 10.4v) No signature: only the final message is stored and sent again, and a signature holds the summary unmasked.
    if (streaming && !part.redacted) return { ...unsigned, thinking: streamed(part.thinking ?? "", prefix) };
    // Signed thinking is stored and resent verbatim (masking would break the provider's signature). Exception: an
    // exact known secret (API key, token, header value) is masked and the signature dropped, so pi-ai replays the
    // block as plain text instead of a signed thinking block (see thinkingGuard: the next request then runs without
    // thinking, because Anthropic rejects a thinking-enabled tool loop whose last assistant turn lacks a signed block).
    // (Stage 10.4v) The secret looked for in the signature too (a Responses item's reasoning text and every summary
    // part: pi-ai's thinking is the summary, or the reasoning text when there is none), and one over
    // REASONING_SIGNATURE_MAX dropped the same way. Anthropic's redacted thinking (the signature is the block) as it is.
    if (part.redacted) return part;
    const over = typeof sig === "string" && Buffer.byteLength(sig) > REASONING_SIGNATURE_MAX;
    if (!over && !containsKnownSecret(part.thinking ?? "") && !(typeof sig === "string" && signatureHasSecret(sig))) return part;
    return { ...unsigned, thinking: typeof part.thinking === "string" ? maskExec(part.thinking) : part.thinking };
  }
  if (part?.type === "toolCall") {
    // Partial arguments are parsed from incomplete JSON and could hold a secret's prefix: they are not streamed at all
    // (empty object); the completed call (toolcall_end, done) carries the exact-masked arguments.
    if (streaming) return { ...part, arguments: {} };
    // A known secret in tool arguments is masked for storage AND the call is marked: the beforeTool hook (agent.ts)
    // refuses to run it instead of silently writing/executing "[REDACTED]".
    if (!containsKnownSecretDeep(part.arguments ?? {})) return part;
    return { ...part, arguments: maskExecDeep(part.arguments), [SECRET_REFUSED]: true };
  }
  return part;
};
/** Marker on a toolCall content part whose arguments held an exact known secret (survives persistence). */
export const SECRET_REFUSED = "piaynSecretRefused";
/**
 * An execution-level masked copy of an assistant message. Streaming partials hold back the last ~128 chars of text and
 * thinking and carry no tool arguments.
 */
export function maskMessage<T extends { content?: unknown; errorMessage?: string }>(message: T, streaming = false, prefixes?: Map<string, StreamingPrefix>): T {
  if (!message || typeof message !== "object") return message;
  const prefixOf = (p: any, i: number) => {
    if (!prefixes || (p?.type !== "text" && p?.type !== "thinking")) return undefined;
    const key = `${i}:${p.type}`;
    let sp = prefixes.get(key);
    if (!sp) prefixes.set(key, (sp = new StreamingPrefix()));
    return sp;
  };
  const content = Array.isArray(message.content) ? message.content.map((p, i) => maskContent(p, streaming, streaming ? prefixOf(p, i) : undefined)) : message.content;
  return { ...message, content, ...(message.errorMessage ? { errorMessage: maskExec(message.errorMessage) } : {}) };
}

function errorMessageFor(e: unknown): any {
  return {
    role: "assistant", content: [], api: "unknown", provider: "unknown", model: "unknown",
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    stopReason: "error", errorMessage: maskExec(String((e as any)?.message ?? e)), timestamp: Date.now(),
  };
}

// A streaming partial: text/thinking hold back their tail; tool arguments are empty while a call is still streaming.
// A call counts as complete only once its toolcall_end has been received; from then on it keeps its exact-masked
// arguments in every later partial, so the live view never reverts to {}.
function maskPartial(event: any, completed: Set<number>, prefixes?: Map<string, StreamingPrefix>) {
  if (event.type === "toolcall_end" && Number.isInteger(event.contentIndex)) completed.add(event.contentIndex);
  const partial = maskMessage(event.partial, true, prefixes);
  const orig = event.partial?.content;
  if (Array.isArray(partial?.content) && Array.isArray(orig)) {
    orig.forEach((p: any, i: number) => { if (p?.type === "toolCall" && completed.has(i)) partial.content[i] = maskContent(p, false); });
  }
  return partial;
}

function maskStream(inner: any) {
  const out = createAssistantMessageEventStream();
  (async () => {
    let finished = false;
    const completed = new Set<number>(); // content indexes of tool calls whose toolcall_end has been seen
    const prefixes = new Map<string, StreamingPrefix>(); // per streamed text/thinking block: incremental masking
    try {
      for await (const event of inner) {
        if (event.type === "done") { out.push({ ...event, message: maskMessage(event.message) }); finished = true; }
        else if (event.type === "error") { out.push({ ...event, error: maskMessage(event.error) }); finished = true; }
        else out.push({ ...event, ...(event.partial ? { partial: maskPartial(event, completed, prefixes) } : {}), ...("delta" in event ? { delta: "" } : {}), ...("toolCall" in event ? { toolCall: maskContent(event.toolCall, false) } : {}), ...("content" in event && typeof event.content === "string" ? { content: "" } : {}) } as any);
      }
      out.end(maskMessage(await inner.result()));
    } catch (e) {
      // Propagate instead of swallowing: the consumer sees a terminal error event and result() resolves to it.
      const msg = errorMessageFor(e);
      if (!finished) out.push({ type: "error", reason: "error", error: msg } as any);
      out.end(msg);
    }
  })();
  return out;
}

/**
 * True when the current tool loop (messages after the last assistant message without a tool call) holds a non-empty thinking block without a
 * signature: one whose signature we dropped because it contained an exact known secret, or an aborted stream's.
 * pi-ai (anthropic-messages) replays such a block as plain text, and Anthropic answers 400 when thinking is enabled
 * and the assistant turn being continued does not start with a signed thinking block.
 */
export function needsThinkingOff(context: any): boolean {
  const msgs: any[] = Array.isArray(context?.messages) ? context.messages : [];
  // The tool loop ends at the last assistant message WITHOUT a tool call (a final answer). A user message alone is not a
  // boundary: a steer can be inserted after a tool result while the loop continues.
  // Assistant messages that ended in error/aborted are skipped (pi-ai's transform-messages drops them from the request),
  // so they are neither a boundary nor a source of unsigned thinking.
  let i = msgs.length - 1;
  const hasToolCall = (m: any) => Array.isArray(m?.content) && m.content.some((p: any) => p?.type === "toolCall");
  const dropped = (m: any) => m?.role === "assistant" && (m.stopReason === "error" || m.stopReason === "aborted");
  while (i >= 0 && !(msgs[i]?.role === "assistant" && !dropped(msgs[i]) && !hasToolCall(msgs[i]))) i--;
  return msgs.slice(i + 1).some((m) => m?.role === "assistant" && !dropped(m) && Array.isArray(m.content) && m.content.some((p: any) =>
    p?.type === "thinking" && !p.redacted && !(p.thinkingSignature ?? "").trim() && (p.thinking ?? "").trim().length > 0));
}

/** Disable thinking for this one request when needsThinkingOff (Anthropic Messages API only). */
export function thinkingGuard(prop: "stream" | "streamSimple", a: any[]): any[] {
  const [model, context, options] = a;
  // Anthropic Messages only; the stub provider too, so qa.sh can check the guard end to end without a real model.
  if ((model?.api !== "anthropic-messages" && model?.provider !== STUB_PROVIDER) || !needsThinkingOff(context)) return a;
  const opts = prop === "streamSimple" ? { ...options, reasoning: undefined } : { ...options, thinkingEnabled: false };
  return [model, context, opts, ...a.slice(3)];
}

export function maskingModels<M extends object>(models: M): M {
  return new Proxy(models, {
    get(target: any, prop, receiver) {
      if (prop === "streamSimple" || prop === "stream") {
        return (...a: any[]) => {
          try { return maskStream(target[prop](...thinkingGuard(prop, a))); }
          catch (e) { const s = createAssistantMessageEventStream(); const msg = errorMessageFor(e); s.push({ type: "error", reason: "error", error: msg } as any); s.end(msg); return s; }
        };
      }
      if (prop === "completeSimple" || prop === "complete") return async (...a: any[]) => maskMessage(await target[prop](...a));
      const v = Reflect.get(target, prop, receiver);
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
}

/** How a model request ended (observingModels): its provider (the request's model), stopReason and masked error text. */
export type ModelResult = { provider: string; stopReason: string; errorMessage?: string };
/**
 * Calls `observe` with how each stream / streamSimple request ended (Stage 2.5l: a run failing on an expired sign-in
 * marks its provider, one answered clears a stale mark). The stream itself is passed through untouched; `result()`
 * resolves at its end whether or not anyone reads its events. The provider is the request's model's, not the
 * message's (a setup error's message may say "unknown").
 */
export function observingModels<M extends object>(models: M, observe: (r: ModelResult) => void): M {
  return new Proxy(models, {
    get(target: any, prop, receiver) {
      if (prop === "streamSimple" || prop === "stream") {
        return (model: any, ...rest: any[]) => {
          const s = target[prop](model, ...rest);
          const provider = String(model?.provider ?? "");
          Promise.resolve(s?.result?.()).then((m: any) => {
            if (!m || !provider) return;
            observe({ provider, stopReason: String(m.stopReason ?? ""), ...(typeof m.errorMessage === "string" ? { errorMessage: m.errorMessage } : {}) });
          }).catch(() => {});
          return s;
        };
      }
      const v = Reflect.get(target, prop, receiver);
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// Stream timing (Stage 2.5o; adapted from pi-pocket (MIT) src/server/timing.ts measureModelStreams/forwardMeasured)

/**
 * Timing stamped onto a terminal provider message (its `piaynTiming`): when the request started, when the first content
 * arrived (absent: none came, e.g. an error before any), when the stream ended. Plain numbers (Date.now ms), so it
 * survives pi-durable's JSON copy into the pi.assistant entry; maskMessage's `{...message}` spread keeps it.
 */
export type StreamTiming = { startedAt: number; endedAt: number; firstTokenAt?: number; tier?: Tier };
export const TIMING_FIELD = "piaynTiming";
/** Shortest first-token-to-end window a tokens/s figure is computed over: a buffered flush would read as thousands. */
export const MIN_STREAM_WINDOW_MS = 250;

/**
 * Measures every stream / streamSimple request: the stream is forwarded event by event and its terminal message (the
 * done / error event's AND result(), which pi-durable stores; the same object in pi-ai, stamped either way) gets
 * TIMING_FIELD. Wraps INSIDE maskingModels (openAgent), i.e. the provider's own stream: masking holds back a streamed
 * tail, which must not count as the provider's latency. A provider that throws synchronously still throws (maskingModels
 * turns that into an error stream); one whose stream breaks without a terminal event gets one here, so the generation
 * waiting on it does not hang. Applies to every provider set later too (CLIProxyAPI, the stub), unlike wrapProvider.
 */
export function timingModels<M extends object>(models: M, now: () => number = Date.now): M {
  return new Proxy(models, {
    get(target: any, prop, receiver) {
      // (Stage 10.4s, D505) the body's service_tier as it went out (src/fast.ts watchTier) is stamped too
      if (prop === "streamSimple" || prop === "stream") return (model: any, ctx: any, options?: any) => { const [o, tier] = watchTier(options); return forwardMeasured(model, target[prop](model, ctx, o), now, tier); };
      const v = Reflect.get(target, prop, receiver);
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
}

function forwardMeasured(model: any, inner: any, now: () => number, tierOf: () => Tier | undefined = () => undefined) {
  const out = createAssistantMessageEventStream();
  const startedAt = now();
  let firstTokenAt: number | undefined;
  const stamp = (m: any) => {
    if (!m || typeof m !== "object" || m[TIMING_FIELD]) return m;
    const tier = tierOf();
    m[TIMING_FIELD] = { startedAt, endedAt: now(), ...(firstTokenAt !== undefined ? { firstTokenAt } : {}), ...(tier ? { tier } : {}) } satisfies StreamTiming;
    return m;
  };
  (async () => {
    let finished = false;
    try {
      for await (const event of inner) {
        if (event?.partial && Array.isArray(event.partial.content) && event.partial.content.length > 0) firstTokenAt ??= now();
        if (event?.type === "done") { stamp(event.message); finished = true; }
        else if (event?.type === "error") { stamp(event.error); finished = true; }
        out.push(event);
      }
      out.end(stamp(await inner.result()));
    } catch (e) {
      const msg = stamp({
        role: "assistant", content: [], api: model?.api ?? "unknown", provider: model?.provider ?? "unknown", model: model?.id ?? "unknown",
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        stopReason: "error", errorMessage: maskExec(String((e as any)?.message ?? e)), timestamp: startedAt,
      });
      if (!finished) out.push({ type: "error", reason: "error", error: msg } as any);
      out.end(msg);
    }
  })();
  return out;
}

/** A response's speed for the browser (numbers only): time to first token, and output tokens a second after it; `fast`: the tier it was asked with (D505). */
export type ResponseSpeed = { ttftMs?: number; tokensPerSec?: number; output?: number; fast?: Tier };
/**
 * The speed of a stored assistant message (its TIMING_FIELD and usage.output), or undefined: no stamp (older entries,
 * a partial converted after a restart), an error / aborted response, no first token. tokensPerSec only over a window of
 * at least MIN_STREAM_WINDOW_MS with output tokens (an answer that came in one flush has a TTFT only).
 */
export function responseSpeed(message: any): ResponseSpeed | undefined {
  const t = message?.[TIMING_FIELD];
  if (!t || typeof t !== "object" || message.stopReason === "error" || message.stopReason === "aborted") return undefined;
  const start = Number(t.startedAt), first = Number(t.firstTokenAt), end = Number(t.endedAt);
  if (!Number.isFinite(start) || !Number.isFinite(first) || !Number.isFinite(end)) return undefined;
  const output = Number(message.usage?.output);
  const out = Number.isFinite(output) && output > 0 ? output : 0;
  const win = end - first;
  return {
    ttftMs: Math.max(0, Math.round(first - start)),
    ...(win >= MIN_STREAM_WINDOW_MS && out > 0 ? { tokensPerSec: Math.round((out / (win / 1000)) * 10) / 10 } : {}),
    ...(out > 0 ? { output: out } : {}),
    ...(isTier(t.tier) ? { fast: t.tier } : {}),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Estimated prices at request time (Stage 3.4f, D105; src/prices.ts)

/**
 * How a stored response was priced (its `piaynPrice`): "models.dev" (key: the models.dev "<provider>/<model>" whose
 * list price was used, how: the candidate rule that found it), "catalog" (the model's own price, pi-ai computed it),
 * "none" (no price known: its tokens stay at $0). Absent: the switch was off, or an older response.
 */
export type PriceStamp = { src: "models.dev"; key: string; how: string; tier?: Tier; fast?: string } | { src: "catalog" } | { src: "none" };
export const PRICE_FIELD = "piaynPrice";

/** Whether a model's catalog cost has no positive rate (pi-ai's cost; absent counts as zero). */
export function zeroCost(cost: any): boolean {
  if (!cost || typeof cost !== "object") return true;
  const pos = (x: any) => typeof x === "number" && x > 0;
  if (pos(cost.input) || pos(cost.output) || pos(cost.cacheRead) || pos(cost.cacheWrite)) return false;
  return !(Array.isArray(cost.tiers) && cost.tiers.some((t: any) => pos(t?.input) || pos(t?.output) || pos(t?.cacheRead) || pos(t?.cacheWrite)));
}

/**
 * Prices every response of a model whose catalog price is all zero (CLIProxyAPI's models, the stub) from `book`
 * (src/prices.ts PriceBook), at the time of the call: the terminal message (the done / error event's AND result(), as
 * timingModels stamps) gets pi-ai calculateCost over the found rates (tiers included) on a COPY of its usage (faux shares
 * one usage object between messages), and PRICE_FIELD. pi-durable then stores that message and adds its usage to
 * pi.usage, so the estimate is frozen per call (a later price change does not move history). Aborted and failed
 * responses with tokens are priced too (the tokens were spent). A model with its own price is left alone; a total the
 * provider billed (usage.cost.totalFromProvider, Stage 4.7m) stays the total, only its parts are estimated. Wraps outside
 * timingModels (its terminal message always comes) and inside maskingModels. Off (book.isOn()): untouched.
 * The verbs: stream / streamSimple (run steps), and complete / completeSimple (Stage 3.5o: pi-durable's compaction
 * summary, PiP's summary, src/agent.ts title requests - whose reply nothing stores). pi-ai's completeSimple is
 * `this.streamSimple(...).result()` with `this` the inner models, so it never reaches the stream trap: it is trapped
 * itself and its result priced (priceMessage marks a message once, so nothing is priced twice).
 */
export function pricingModels<M extends object>(models: M, book?: PriceSource): M {
  if (!book) return models;
  /** The stamp and the rates for a request to `model` (rates only for a zero-cost model the book knows). */
  const rate = (model: any, tier?: Tier): [PriceStamp, Rates | undefined] => {
    // (Stage 5.0e, D264) the owner's own price, or "free" (an endpoint's model: piaynFree): no models.dev estimate
    if (!zeroCost(model?.cost) || model?.piaynFree === true) return [{ src: "catalog" }, undefined];
    const m = book.priceFor(String(model?.provider ?? ""), String(model?.id ?? ""));
    if (!m) return [{ src: "none" }, undefined];
    // (Stage 10.4s, D505) a Fast / Ultra Fast request (the tier its body went out with): src/fast.ts fastRates
    if (tier) { const f = fastRates(m, tier); return [{ src: "models.dev", key: m.key, how: m.how, tier, fast: f.label }, f.cost]; }
    return [{ src: "models.dev", key: m.key, how: m.how }, m.cost];
  };
  return new Proxy(models, {
    get(target: any, prop, receiver) {
      if (prop === "streamSimple" || prop === "stream") {
        return (model: any, ctx: any, options?: any) => {
          if (!book.isOn()) return target[prop](model, ctx, options);
          const [o, tier] = watchTier(options);
          let got: [PriceStamp, Rates | undefined] | undefined; // (asked once, at the first terminal message)
          return forwardPriced(target[prop](model, ctx, o), () => (got ??= rate(model, tier())));
        };
      }
      if (prop === "completeSimple" || prop === "complete") {
        return async (model: any, ...rest: any[]) => {
          const m = await target[prop](model, ...rest);
          return book.isOn() ? priceMessage(m, ...rate(model)) : m;
        };
      }
      const v = Reflect.get(target, prop, receiver);
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
}

const finiteTokens = (u: any) => ["input", "output", "cacheRead", "cacheWrite"].every((k) => typeof u?.[k] === "number" && Number.isFinite(u[k]) && u[k] >= 0);
/** Prices one terminal message in place of its usage (a priced copy) and stamps it; once per message object. */
export function priceMessage(m: any, stamp: PriceStamp, cost?: Rates): any {
  if (!m || typeof m !== "object" || m[PRICE_FIELD]) return m;
  const u = m.usage;
  if (cost && u && typeof u === "object" && finiteTokens(u) && u.input + u.output + u.cacheRead + u.cacheWrite > 0) {
    const usage = { ...u, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0, ...(u.cost && typeof u.cost === "object" ? u.cost : {}) } };
    // (Stage 4.7m, D225) a total the provider billed (pi-ai 1.5 usage.cost.totalFromProvider: OpenRouter's reported cost)
    // is kept: only the parts get the list-price estimate (pi-ai's own parts are catalog estimates too)
    const billed = u.cost?.totalFromProvider === true && typeof u.cost.total === "number" && Number.isFinite(u.cost.total) && u.cost.total >= 0 ? u.cost.total : undefined;
    calculateCost({ cost } as any, usage);
    if (billed !== undefined) { usage.cost.total = billed; usage.cost.totalFromProvider = true; }
    m.usage = usage;
  }
  m[PRICE_FIELD] = stamp;
  return m;
}

/** `rated`: the stamp and rates, asked at the terminal message (the body's tier is known by then). */
function forwardPriced(inner: any, rated: () => [PriceStamp, Rates | undefined]) {
  const out = createAssistantMessageEventStream();
  (async () => {
    try {
      for await (const event of inner) {
        if (event?.type === "done") priceMessage(event.message, ...rated());
        else if (event?.type === "error") priceMessage(event.error, ...rated());
        out.push(event);
      }
      out.end(priceMessage(await inner.result(), ...rated()));
    } catch (e) {
      // timingModels' stream never throws (it ends with an error message); a stream used without it still ends
      const msg = { role: "assistant", content: [], api: "unknown", provider: "unknown", model: "unknown", usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: "error", errorMessage: maskExec(String((e as any)?.message ?? e)), timestamp: Date.now() };
      out.push({ type: "error", reason: "error", error: msg } as any);
      out.end(msg as any);
    }
  })();
  return out;
}

/** The stub model's provider id (src/stub-models.ts: PIAYN_STUB's model and what its replies do); thinkingGuard reads it. */
export const STUB_PROVIDER = "piayn-stub";
