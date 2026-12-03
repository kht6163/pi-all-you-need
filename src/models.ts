// Model access through CLIProxyAPI, configured in $PIAYN_HOME/models.json (Pi's models.json schema; see home.ts).
// The API key is read at request time and never printed, logged, or stored elsewhere.
import { existsSync, readFileSync } from "node:fs";
import { modelsJsonPath, providerKeyPath } from "./home.ts";
import { containsKnownSecret, containsKnownSecretDeep, maskExec, maskExecDeep, maskedStreamingPrefix, maskSecrets, StreamingPrefix, registerSecret } from "./mask.ts";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai/utils/event-stream";
import { createFauxCore, fauxAssistantMessage, fauxProvider, fauxText, fauxThinking, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { calculateCost, createModels, createProvider, type Model } from "@earendil-works/pi-ai/models";
import { getCurrentSystemPrompt } from "@earendil-works/pi-ai/utils/transcript";
import { anthropicMessagesApi } from "@earendil-works/pi-ai/api/anthropic-messages.lazy";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { TITLE_PROMPT } from "./titles.ts";
import type { PriceSource, Rates } from "./prices.ts";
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
    // Claude models: anthropic-messages (/v1/messages, baseUrl without /v1); others: openai-completions (/v1/chat/completions).
    // ownedBy / hidden: piayn's own fields (provider page grouping), not pi-ai's.
    const { apiKey: _drop, headers, ownedBy: _o, hidden: _h, ...rest } = m;
    const h = { ...(resolveHeaders(p.headers, "provider") ?? {}), ...(resolveHeaders(headers, `model ${m.id}`) ?? {}) };
    // (Stage 5.8b, D312) pi-ai 1.6 gives a reasoning openai-completions model's system prompt the "developer" role only
    // on api.openai.com (1.5: on every host it did not know as non-standard, CLIProxyAPI's too): CLIProxyAPI's models keep
    // "developer", what the proxy took until now; models.json's own compat.supportsDeveloperRole wins
    const role = api === "openai-completions" && rest.compat?.supportsDeveloperRole === undefined ? { compat: { ...(rest.compat ?? {}), supportsDeveloperRole: true } } : {};
    return {
      ...rest,
      ...role,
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
  return createProvider({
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
    } as any,
  });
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
const maskContent = (part: any, streaming: boolean, prefix?: StreamingPrefix) => {
  if (part?.type === "text") return { ...part, text: streaming ? streamed(part.text ?? "", prefix) : maskExec(part.text) };
  if (part?.type === "thinking") {
    // While streaming, a secret could arrive split across chunks: release only the safe prefix (as for text).
    if (streaming && !part.redacted) return { ...part, thinking: streamed(part.thinking ?? "", prefix) };
    // Signed thinking is stored and resent verbatim (masking would break the provider's signature). Exception: an
    // exact known secret (API key, token, header value) is masked and the signature dropped, so pi-ai replays the
    // block as plain text instead of a signed thinking block (see thinkingGuard: the next request then runs without
    // thinking, because Anthropic rejects a thinking-enabled tool loop whose last assistant turn lacks a signed block).
    if (part.redacted || !containsKnownSecret(part.thinking ?? "")) return part;
    const { thinkingSignature: _sig, ...rest } = part;
    return { ...rest, thinking: maskExec(part.thinking) };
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
export type StreamTiming = { startedAt: number; endedAt: number; firstTokenAt?: number };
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
      if (prop === "streamSimple" || prop === "stream") return (model: any, ...rest: any[]) => forwardMeasured(model, target[prop](model, ...rest), now);
      const v = Reflect.get(target, prop, receiver);
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
}

function forwardMeasured(model: any, inner: any, now: () => number) {
  const out = createAssistantMessageEventStream();
  const startedAt = now();
  let firstTokenAt: number | undefined;
  const stamp = (m: any) => {
    if (!m || typeof m !== "object" || m[TIMING_FIELD]) return m;
    m[TIMING_FIELD] = { startedAt, endedAt: now(), ...(firstTokenAt !== undefined ? { firstTokenAt } : {}) } satisfies StreamTiming;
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

/** A response's speed for the browser (numbers only): time to first token, and output tokens a second after it. */
export type ResponseSpeed = { ttftMs?: number; tokensPerSec?: number; output?: number };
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
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Estimated prices at request time (Stage 3.4f, D105; src/prices.ts)

/**
 * How a stored response was priced (its `piaynPrice`): "models.dev" (key: the models.dev "<provider>/<model>" whose
 * list price was used, how: the candidate rule that found it), "catalog" (the model's own price, pi-ai computed it),
 * "none" (no price known: its tokens stay at $0). Absent: the switch was off, or an older response.
 */
export type PriceStamp = { src: "models.dev"; key: string; how: string } | { src: "catalog" } | { src: "none" };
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
  const rate = (model: any): [PriceStamp, Rates | undefined] => {
    // (Stage 5.0e, D264) the owner's own price, or "free" (an endpoint's model: piaynFree): no models.dev estimate
    if (!zeroCost(model?.cost) || model?.piaynFree === true) return [{ src: "catalog" }, undefined];
    const m = book.priceFor(String(model?.provider ?? ""), String(model?.id ?? ""));
    return [m ? { src: "models.dev", key: m.key, how: m.how } : { src: "none" }, m?.cost];
  };
  return new Proxy(models, {
    get(target: any, prop, receiver) {
      if (prop === "streamSimple" || prop === "stream") {
        return (model: any, ...rest: any[]) => {
          const inner = target[prop](model, ...rest);
          return book.isOn() ? forwardPriced(inner, ...rate(model)) : inner;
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

function forwardPriced(inner: any, stamp: PriceStamp, cost?: Rates) {
  const out = createAssistantMessageEventStream();
  (async () => {
    try {
      for await (const event of inner) {
        if (event?.type === "done") priceMessage(event.message, stamp, cost);
        else if (event?.type === "error") priceMessage(event.error, stamp, cost);
        out.push(event);
      }
      out.end(priceMessage(await inner.result(), stamp, cost));
    } catch (e) {
      // timingModels' stream never throws (it ends with an error message); a stream used without it still ends
      const msg = { role: "assistant", content: [], api: "unknown", provider: "unknown", model: "unknown", usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: "error", errorMessage: maskExec(String((e as any)?.message ?? e)), timestamp: Date.now() };
      out.push({ type: "error", reason: "error", error: msg } as any);
      out.end(msg as any);
    }
  })();
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Stub model for tests (PIAYN_STUB=1): no network, deterministic replies driven by the last message.
//   "STUB_BASH:<cmd>"  -> calls bash with <cmd>, then summarizes the result (Stage 6.2w: also a team message's text)
//   "STUB_TOOL:<name> <json args>" -> calls any tool (read/write/edit) with those arguments
//   "STUB_CALLS:<json [[name, args], ...]>" -> one answer that calls several tools at once (Stage 3.2h: subagents spawned together)
//   "STUB_READ_EDIT:<path>" -> read, then edit the first line exactly as the read result showed it
//   "STUB_LONG:<n>"    -> streams n numbered words (paced)
//   "STUB_LONG:<n>@<tps>" -> (Stage 7.8a, D408) the same words at <tps> tokens a second whatever PIAYN_STUB_TPS says: a
//                         test that watches an answer stream names its speed (the tests' default is 0, at once)
//   "STUB_HOLD:<absolute path>" -> (Stage 5.4a) streams STUB_HOLD_HEAD, then waits until that file exists (a test makes it:
//                         tests/helpers/gate.ts) or the request is stopped, then " released" and ends: a run a test
//                         holds open by a flag instead of a clock (a slow PIAYN_STUB_TPS); the file stays, so a rerun
//                         of the request (a retry, a restart's) passes at once (stubHoldOf, stubHoldStream)
//   "STUB_FAIL:<text>" -> (Stage 5.2g) a model error with <text> (stopReason "error"; not retried unless <text> says so)
//   "STUB_SECRET"      -> streams text containing $PIAYN_STUB_SECRET and a fake key, split across chunks
//   "STUB_SECRET_TOOL:<name> <json args>" -> like STUB_TOOL, with "@STUB_SECRET@" in the args replaced by the secret
//   "STUB_THINK_SECRET" / "STUB_THINK_PLAIN" -> signed thinking (with / without the secret) + a bash call; after the
//                         tool result it replies "thinking=<reasoning option it was called with>" (stubThinkingOn
//                         turns thinking on for these sessions, so the thinking guard can be observed)
//   "STUB_REASONING"   -> "reasoning=<reasoning option it was called with, or off>" (checks --thinking end to end)
//   "STUB_CWD"         -> "cwd=<the system prompt's cwd section>" (the folder the model is told it works in)
//   "STUB_CONTEXT"     -> "context=<the system prompt's project_context section, or (none)>" (AGENTS.md / CLAUDE.md)
//   "STUB_SKILLS"      -> "skills=<the system prompt's skills section, or (none)>" (the project's skills, prompts.ts)
//   "STUB_INSTRUCTIONS" -> "instructions=<the system prompt's instructions section, or (none)>" (per-session instructions)
//   "STUB_PLAN"        -> "plan=<the plan_mode section in effect, or (none)>" (plan mode, plan.ts PLANNING)
//   "STUB_SECTION:<key>" -> "<key>=<the tagged section <key> in effect, or (none)>" (like STUB_PLAN, for any section)
//   "STUB_SYSTEM"      -> "system=<sha256 of the whole system prompt in effect, 16 hex>" (Stage 3.8r: two sessions of a
//                         project share it, the provider's prompt-cache prefix)
//   "STUB_PROMPT_SIZES" -> "sizes=<JSON {system: the system prompt's characters, sections: {key: characters}, tools: {name: characters of {name, description,
//                         parameters} as JSON}}>" (Stage 4.1c, tests/prompt-budget.test.ts: the request's sections, the last
//                         patch winning, and its offered tools; sizes only, no text)
//   "STUB_BIG:<text>"  -> "big <n>" (n = the message's length): a large message with a short answer (compaction tests)
//   a compaction's summarization request (pi-durable's summarizer system prompt) -> "stub summary: focus=<the
//   "Additional focus" of a manual compaction, or none>"
//   PiP's own summary request (Stage 3.4m, src/pip-compact.ts: its system message starts "You write the notes PiP") ->
//                         "pip notes: leftOut=<how many "[left out: what a session said]" its source holds> canary=<yes|no:
//                         PIP_CANARY in it>"; STUB_PIP_SUMMARY_FAIL in it -> an error response (stopReason "error")
//   "STUB_CODE:<js>"   -> calls codemode with <js> as the script (the rest of the message, newlines kept)
//   "STUB_SAY_TOOL:<name> <json>\n<text>" -> (Stage 5.2d) one round with <text> as its words and a call of <name> with <json>
//   "STUB_NOTES"       -> "notes=<the user messages of the context starting "[note] ", joined by " | ", or (none)>"
//   "STUB_TOOLS"       -> "tools=<offered tool names, comma-separated> codemode=<yes|no>" (the <codemode> section)
//   a title request (titles.ts TITLE_PROMPT, Stage 2.5r) -> `Title: "Stub <the message's first three words>".` (cleaned to
//                         "Stub w1 w2 w3"); a message holding STUB_TITLE_PROSE -> a long sentence (no title),
//                         STUB_TITLE_SECRET -> a title with $PIAYN_STUB_SECRET in it, STUB_TITLE_CUT -> cut off at the
//                         token limit (stopReason "length")
//   a typed skill's message ("/skill:<name> STUB_...": prompts.ts skillMessage's <skill> block, then the request) whose
//                         request starts with STUB_ -> as that request alone (Stage 3.9h: "/skill:archify STUB_TOOL:archify {…}")
//   "STUB_LIMIT:<json>" -> (Stage 3.9u) while the harness clock (Date.now() + PIAYN_CLOCK_OFFSET_MS) is before json.until
//                         (epoch ms): a provider limit, an error before any content, its response's status (json.status,
//                         default 429) and headers (json.headers, default retry-after: the seconds left) given to the
//                         request's onResponse, its text json.text (default "429 rate_limit_error: Too Many Requests");
//                         from then on "stub reply: limit cleared" (json.words: then that many numbered words, " w1 w2 ...",
//                         paced as STUB_LONG: a streamed answer after the wait, Stage 3.9y)
//   anything else      -> "stub reply: <the input>"
export const STUB_PROVIDER = "piayn-stub";
/** A workflow node's brief ends with the server's line (src/workflows.ts nodeFooter, Stage 5.2g). */
const NODE_FOOTER = /\n\n\[workflow wf\d+, node [a-z0-9-]+: [^\n]*\]$/;
const textOfMsg = (m: any) => typeof m?.content === "string" ? m.content : (m?.content ?? []).filter((p: any) => p.type === "text").map((p: any) => p.text).join("");

function stubReply(context: any, options?: any) {
  // section patches (a changed cwd section, pi-durable's pi.system entries) arrive as mid-transcript system messages:
  // the reply is driven by the conversation's own messages
  const all = context.messages ?? [];
  const msgs = all.filter((m: any) => m?.role !== "system");
  const last = msgs[msgs.length - 1];
  // (Stage 6.0t) a time-gap note right after the person's message (src/time-gap.ts, "[note] …"): the stub answers the message
  const noteAfter = last?.role === "user" && textOfMsg(last).startsWith("[note] ") && msgs[msgs.length - 2]?.role === "user";
  const prompt = noteAfter ? msgs[msgs.length - 2] : last;
  const lastUser = noteAfter ? prompt : [...msgs].reverse().find((m: any) => m.role === "user");
  // PiP's own summary (Stage 3.4m, src/pip-compact.ts): what reached the summarizer, so a test can see a session's fenced
  // text left out (PIP_CANARY) and the decline path (STUB_PIP_SUMMARY_FAIL)
  if (all.some((m: any) => m?.role === "system" && /^You write the notes PiP/.test(textOfMsg(m)))) {
    const text = textOfMsg(lastUser);
    if (text.includes("STUB_PIP_SUMMARY_FAIL")) return fauxAssistantMessage("", { stopReason: "error", errorMessage: "stub summary model failed" });
    return fauxAssistantMessage(`pip notes: leftOut=${text.split("[left out: what a session said]").length - 1} canary=${text.includes("PIP_CANARY") ? "yes" : "no"}`);
  }
  // pi-durable's compaction summarizer (harness/compaction.js SUMMARIZATION_SYSTEM_PROMPT): a short summary that names
  // the focus it was given, so a test can see a manual compaction's instructions arrive
  // (its system prompt is the request's first message, role "system", not context.systemPrompt)
  if ([String(context.systemPrompt ?? ""), ...all.filter((m: any) => m?.role === "system").map(textOfMsg)].some((t) => /^You are a context summarization assistant/.test(t))) {
    const focus = /\n\nAdditional focus: ([\s\S]*)$/.exec(textOfMsg(lastUser));
    return fauxAssistantMessage(`stub summary: focus=${focus ? focus[1].trim() : "none"}`);
  }
  if (textOfMsg(lastUser).startsWith(TITLE_PROMPT)) {
    const message = /<message>\n([\s\S]*?)\n<\/message>/.exec(textOfMsg(lastUser))?.[1] ?? "";
    if (message.includes("STUB_TITLE_PROSE")) return fauxAssistantMessage("Well, I think this session is mostly about something the user wants done, so a title could be many things really.");
    if (message.includes("STUB_TITLE_SECRET")) return fauxAssistantMessage(`Title: ${process.env.PIAYN_STUB_SECRET ?? ""} rollout notes`);
    if (message.includes("STUB_TITLE_CUT")) return fauxAssistantMessage("Partial title words", { stopReason: "length" });
    return fauxAssistantMessage(`Title: "Stub ${message.trim().split(/\s+/).slice(0, 3).join(" ")}".`);
  }
  const readEdit = /^STUB_READ_EDIT:(\S+)$/.exec(textOfMsg(lastUser).trim());
  if (readEdit && last?.role === "toolResult" && last.toolName === "read") {
    // Like a model: take the first line exactly as the read result showed it and edit it.
    const first = textOfMsg(last).split("\n")[0];
    return fauxAssistantMessage(fauxToolCall("edit", { path: readEdit[1], edits: [{ oldText: first, newText: `${first} // edited` }] }), { stopReason: "toolUse" });
  }
  if (readEdit && last?.role === "user") return fauxAssistantMessage(fauxToolCall("read", { path: readEdit[1] }), { stopReason: "toolUse" });
  const think = /^STUB_THINK_(SECRET|PLAIN)$/.exec(textOfMsg(lastUser).trim());
  if (think && last?.role === "toolResult") return fauxAssistantMessage(`thinking=${options?.reasoning ?? "off"}`);
  if (think && last?.role === "user") {
    const secret = think[1] === "SECRET" ? ` the value is ${process.env.PIAYN_STUB_SECRET ?? ""}` : "";
    const thinking: any = { ...fauxThinking(`planning the next step${secret}`), thinkingSignature: "stub-signature-0123456789" };
    return fauxAssistantMessage([thinking, fauxToolCall("bash", { command: "echo think-ok", timeout: 30 })], { stopReason: "toolUse" });
  }
  if (last?.role === "toolResult") return fauxAssistantMessage(`tool finished: ${(textOfMsg(last) || JSON.stringify(last.content ?? "")).slice(0, 2000)}`);
  // (Stage 5.2g) a workflow node's brief ends with the server's line (src/workflows.ts nodeFooter): the brief alone
  const typed = textOfMsg(prompt).replace(NODE_FOOTER, "");
  const skillReq = typed.startsWith("<skill ") ? /^<skill [^>]*>[\s\S]*?\n<\/skill>\n\n(STUB_[\s\S]*)$/.exec(typed) : null;
  const input = skillReq ? skillReq[1] : typed;
  // (Stage 5.0h: also as the text of a team message, so a member's run on a lead's message can fail; Stage 6.2w: or run
  // a command, so a member started with one works until it ends)
  const teamText = /\n<team-message>\n([\s\S]*)\n<\/team-message>$/.exec(typed)?.[1];
  const bash = /^STUB_BASH:([\s\S]+)$/.exec(input.trim()) ?? (teamText !== undefined ? /^STUB_BASH:([\s\S]+)$/.exec(teamText.trim()) : null);
  if (bash) return fauxAssistantMessage(fauxToolCall("bash", { command: bash[1], timeout: 60 }), { stopReason: "toolUse" });
  const stool = /^STUB_SECRET_TOOL:(\w+) ([\s\S]+)$/.exec(input.trim());
  if (stool) {
    const args = JSON.parse(stool[2].split("@STUB_SECRET@").join(JSON.stringify(process.env.PIAYN_STUB_SECRET ?? "").slice(1, -1)));
    return fauxAssistantMessage(fauxToolCall(stool[1], args), { stopReason: "toolUse" });
  }
  const calls = /^STUB_CALLS:([\s\S]+)$/.exec(input.trim());
  if (calls) return fauxAssistantMessage((JSON.parse(calls[1]) as [string, any][]).map(([name, args]) => fauxToolCall(name, args)), { stopReason: "toolUse" });
  // (Stage 5.2d) words and a call in one round: the first line names the call, the rest is the round's text
  const say = /^STUB_SAY_TOOL:(\w+) (\{[^\n]*\})\n([\s\S]+)$/.exec(input.trim());
  if (say) return fauxAssistantMessage([fauxText(say[3]!), fauxToolCall(say[1]!, JSON.parse(say[2]!))], { stopReason: "toolUse" });
  const tool = /^STUB_TOOL:(\w+) ([\s\S]+)$/.exec(input.trim());
  if (tool) return fauxAssistantMessage(fauxToolCall(tool[1], JSON.parse(tool[2])), { stopReason: "toolUse" });
  const fail = /^STUB_FAIL:([\s\S]+)$/.exec(input.trim());
  if (fail) return fauxAssistantMessage([], { stopReason: "error", errorMessage: fail[1] });
  const long = /^STUB_LONG:(\d+)(?:@\d+)?$/.exec(input.trim());
  if (long) return fauxAssistantMessage(Array.from({ length: Number(long[1]) }, (_, i) => `w${i + 1}`).join(" "));
  if (input.trim() === "STUB_CWD") { // the cwd section in effect: the system prompt's, unless a later patch changed it
    const texts = [String(context.systemPrompt ?? ""), ...all.filter((m: any) => m?.role === "system").map((m: any) => `${textOfMsg(m)}\n${m.sections?.cwd ?? ""}`)];
    const found = [...texts.join("\n").matchAll(/<cwd>\n([\s\S]*?)\n<\/cwd>/g)];
    return fauxAssistantMessage(`cwd=${found.length ? found[found.length - 1][1] : "(none)"}`);
  }
  if (input.trim() === "STUB_CONTEXT") { // like STUB_CWD, for the project_context section
    const texts = [String(context.systemPrompt ?? ""), ...all.filter((m: any) => m?.role === "system").map((m: any) => `${textOfMsg(m)}\n${m.sections?.project_context ?? ""}`)];
    const found = [...texts.join("\n").matchAll(/<project_context>\n([\s\S]*?)\n<\/project_context>/g)];
    return fauxAssistantMessage(`context=${found.length ? found[found.length - 1][1] : "(none)"}`);
  }
  if (input.trim() === "STUB_SKILLS") { // like STUB_CONTEXT, for the skills section
    const texts = [String(context.systemPrompt ?? ""), ...all.filter((m: any) => m?.role === "system").map((m: any) => `${textOfMsg(m)}\n${m.sections?.skills ?? ""}`)];
    const found = [...texts.join("\n").matchAll(/<skills>\n([\s\S]*?)\n<\/skills>/g)];
    return fauxAssistantMessage(`skills=${found.length ? found[found.length - 1][1] : "(none)"}`);
  }
  if (input.trim() === "STUB_INSTRUCTIONS") { // like STUB_CONTEXT, for the instructions section (pi.agent.instructions)
    const texts = [String(context.systemPrompt ?? ""), ...all.filter((m: any) => m?.role === "system").map((m: any) => `${textOfMsg(m)}\n${m.sections?.instructions ?? ""}`)];
    const found = [...texts.join("\n").matchAll(/<instructions>\n([\s\S]*?)\n<\/instructions>/g)];
    // a patch that removed the section (null) after it was set: the last word is the removal
    const removed = all.some((m: any) => m?.role === "system" && m.sections && "instructions" in m.sections && m.sections.instructions === null);
    const lastPatch = [...all].reverse().find((m: any) => m?.role === "system" && m.sections && "instructions" in m.sections);
    return fauxAssistantMessage(`instructions=${lastPatch && lastPatch.sections.instructions === null && removed ? "(none)" : found.length ? found[found.length - 1][1] : "(none)"}`);
  }
  if (input.trim() === "STUB_PLAN") { // the plan_mode section in effect: the last patch wins (null: it was removed)
    let plan: string | undefined;
    const sp = /<plan_mode>\n([\s\S]*?)\n<\/plan_mode>/.exec(String(context.systemPrompt ?? ""));
    if (sp) plan = sp[1];
    for (const m of all) {
      if (m?.role !== "system") continue;
      if (m.sections && "plan_mode" in m.sections) { const v = m.sections.plan_mode; plan = v === null ? undefined : (/<plan_mode>\n([\s\S]*?)\n<\/plan_mode>/.exec(String(v))?.[1] ?? String(v)); }
      else { const f = /<plan_mode>\n([\s\S]*?)\n<\/plan_mode>/.exec(textOfMsg(m)); if (f) plan = f[1]; }
    }
    return fauxAssistantMessage(`plan=${plan ?? "(none)"}`);
  }
  if (input.trim() === "STUB_PROMPT_SIZES") {
    // replayed as STUB_TOOLS does: sections replaced / removed, tools added / removed
    const sections: Record<string, number> = {};
    const tools: Record<string, number> = {};
    const size = (t: any) => JSON.stringify({ name: t.name, description: t.description, parameters: t.parameters }).length;
    for (const t of context.tools ?? []) tools[t.name] = size(t);
    for (const m of all) {
      if (m?.role !== "system") continue;
      for (const [k, v] of Object.entries(m.sections ?? {})) { if (typeof v === "string") sections[k] = v.length; else delete sections[k]; }
      for (const t of m.toolsRemoved ?? []) delete tools[typeof t === "string" ? t : t?.name];
      for (const t of m.toolsAdded ?? []) tools[t.name] = size(t);
    }
    return fauxAssistantMessage(`sizes=${JSON.stringify({ system: String(context.systemPrompt ?? "").length, sections, tools })}`);
  }
  if (input.trim() === "STUB_SYSTEM") { // the system prompt as a provider without mid-conversation system messages gets it
    const text = `${String(context.systemPrompt ?? "")}\n${getCurrentSystemPrompt(all as any)}`;
    return fauxAssistantMessage(`system=${new Bun.CryptoHasher("sha256").update(text).digest("hex").slice(0, 16)}`);
  }
  const sec = /^STUB_SECTION:([a-z_]{1,40})$/.exec(input.trim());
  if (sec) { // any tagged section in effect, as STUB_PLAN: the last patch wins (null: it was removed)
    const key = sec[1]!, re = new RegExp(`<${key}>\\n([\\s\\S]*?)\\n</${key}>`);
    let v: string | undefined = re.exec(String(context.systemPrompt ?? ""))?.[1];
    for (const m of all) {
      if (m?.role !== "system") continue;
      if (m.sections && key in m.sections) { const x = m.sections[key]; v = x === null ? undefined : (re.exec(String(x))?.[1] ?? String(x)); }
      else { const f = re.exec(textOfMsg(m)); if (f) v = f[1]; }
    }
    return fauxAssistantMessage(`${key}=${v ?? "(none)"}`);
  }
  const limit = /^STUB_LIMIT:(\{[\s\S]*\})$/.exec(input.trim()) ?? (teamText !== undefined ? /^STUB_LIMIT:(\{[\s\S]*\})$/.exec(teamText.trim()) : null);
  if (limit) {
    let o: any = {};
    try { o = JSON.parse(limit[1]!); } catch { /* a broken directive: no limit */ }
    const now = Date.now() + (Number(process.env.PIAYN_CLOCK_OFFSET_MS) || 0);
    const words = Math.min(Math.max(0, Math.floor(Number(o.words) || 0)), 2000);
    if (!(Number(o.until) > now)) return fauxAssistantMessage(`stub reply: limit cleared${Array.from({ length: words }, (_, i) => ` w${i + 1}`).join("")}`);
    const status = Number(o.status) || 429;
    const headers = o.headers && typeof o.headers === "object" ? o.headers : { "retry-after": String(Math.ceil((Number(o.until) - now) / 1000)) };
    try { void options?.onResponse?.({ status, headers }, undefined); } catch { /* the stub's response is all the same */ }
    return fauxAssistantMessage([], { stopReason: "error", errorMessage: typeof o.text === "string" ? o.text : "429 rate_limit_error: Too Many Requests" });
  }
  if (input.startsWith("STUB_BIG:")) return fauxAssistantMessage(`big ${input.length}`);
  const code = /^STUB_CODE:([\s\S]+)$/.exec(input.trim());
  if (code) return fauxAssistantMessage(fauxToolCall("codemode", { code: code[1] }), { stopReason: "toolUse" });
  if (input.trim() === "STUB_NOTES") { // notes the server added for the model (a revert from the Changes view)
    const found = all.filter((m: any) => m?.role === "user").map(textOfMsg).filter((t: string) => t.startsWith("[note] "));
    return fauxAssistantMessage(`notes=${found.length ? found.join(" | ") : "(none)"}`);
  }
  if (input.trim() === "STUB_TOOLS") {
    // replay the system messages in order (pi-ai SystemMessage): sections replaced / removed (null), tools added / removed
    const tools = new Map<string, true>(((context.tools ?? []) as any[]).map((t) => [t.name, true]));
    const sections = new Map<string, string>();
    let text = String(context.systemPrompt ?? "");
    for (const m of all) {
      if (m?.role !== "system") continue;
      text += `\n${textOfMsg(m)}`;
      for (const [k, v] of Object.entries(m.sections ?? {})) { if (v === null) sections.delete(k); else sections.set(k, String(v)); }
      for (const t of m.toolsRemoved ?? []) tools.delete(typeof t === "string" ? t : t?.name);
      for (const t of m.toolsAdded ?? []) tools.set(t.name, true);
    }
    const cm = sections.has("codemode") || (!sections.size && text.includes("<codemode>"));
    return fauxAssistantMessage(`tools=${[...tools.keys()].join(",")} codemode=${cm ? "yes" : "no"}`);
  }
  if (input.trim() === "STUB_REASONING") return fauxAssistantMessage(`reasoning=${options?.reasoning ?? "off"}`);
  if (input.trim() === "STUB_SECRET") {
    const fake = "sk-ant-api03-" + "Z".repeat(40);
    return fauxAssistantMessage(fauxText(`begin ${process.env.PIAYN_STUB_SECRET ?? ""} middle ${fake} end ${"pad ".repeat(60)}`));
  }
  return fauxAssistantMessage(`stub reply: ${input}`);
}

/** Stub only: sessions driven by STUB_THINK_* run with reasoning "high", as a thinking-enabled real model would.
 * Wraps OUTSIDE maskingModels, so the thinking guard inside sees (and may switch off) that option. */
export function stubThinkingOn<M extends object>(models: M): M {
  return new Proxy(models, {
    get(target: any, prop, receiver) {
      if (prop === "streamSimple") {
        return (model: any, context: any, options: any, ...rest: any[]) => {
          const msgs: any[] = context?.messages ?? [];
          const lastUser = [...msgs].reverse().find((m) => m?.role === "user");
          const on = /^STUB_THINK_/.test(textOfMsg(lastUser).trim());
          return target.streamSimple(model, context, on ? { ...options, reasoning: "high" } : options, ...rest);
        };
      }
      const v = Reflect.get(target, prop, receiver);
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
}

/** (Stage 7.8a, D408) The speed a "STUB_LONG:<n>@<tps>" request names (its last message, a node's brief without the
 * server's line), or undefined: the request streams at PIAYN_STUB_TPS. */
function stubPaceOf(context: any): number | undefined {
  const msgs = (context?.messages ?? []).filter((m: any) => m?.role !== "system");
  const last = msgs[msgs.length - 1];
  if (last?.role !== "user") return undefined;
  const m = /^STUB_LONG:\d+@(\d+)$/.exec(textOfMsg(last).replace(NODE_FOOTER, "").trim());
  return m ? Number(m[1]) : undefined;
}

/** (Stage 5.4a) The file a "STUB_HOLD:<absolute path>" request waits for (its last message, a node's brief without the
 * server's line), or undefined: the request is no hold. */
function stubHoldOf(context: any): string | undefined {
  const msgs = (context?.messages ?? []).filter((m: any) => m?.role !== "system");
  const last = msgs[msgs.length - 1];
  if (last?.role !== "user") return undefined;
  return /^STUB_HOLD:(\/\S+)$/.exec(textOfMsg(last).replace(NODE_FOOTER, "").trim())?.[1];
}
/** How often a held stub answer looks for its file. */
const HOLD_LOOK_MS = 20;
/** What a held stub answer streams at once: longer than the masker holds back (HOLD_BACK), so some of it shows live. */
export const STUB_HOLD_HEAD = `stub hold:${Array.from({ length: 50 }, (_, i) => ` h${i + 1}`).join("")}`;
/** A held stub answer once its file was there. */
export const STUB_HOLD_TEXT = `${STUB_HOLD_HEAD} released`;
/**
 * (Stage 5.4a) A held stub answer: STUB_HOLD_HEAD at once (the run streams: a live answer), then nothing until `flag`
 * exists, then " released" and the end (stopReason "stop"); a stop (the request's signal) ends it as an aborted answer,
 * as the faux provider ends one between chunks (stopReason "aborted", the text so far).
 */
function stubHoldStream(model: any, flag: string, options: any) {
  const out = createAssistantMessageEventStream();
  const signal: AbortSignal | undefined = options?.signal;
  const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
  const partial: any = { role: "assistant", content: [], api: model?.api, provider: model?.provider, model: model?.id, usage, stopReason: "pending", timestamp: Date.now() };
  const aborted = () => {
    const m = { ...partial, content: partial.content.map((c: any) => ({ ...c })), stopReason: "aborted", errorMessage: "Request was aborted", timestamp: Date.now() };
    out.push({ type: "error", reason: "aborted", error: m } as any);
    out.end(m);
  };
  queueMicrotask(async () => {
    try { await options?.onResponse?.({ status: 200, headers: {} }, model); } catch { /* the stub's response is all the same */ }
    if (signal?.aborted) return aborted();
    out.push({ type: "start", partial: { ...partial } } as any);
    partial.content = [{ type: "text", text: "" }];
    out.push({ type: "text_start", contentIndex: 0, partial: { ...partial } } as any);
    partial.content[0].text = STUB_HOLD_HEAD;
    out.push({ type: "text_delta", contentIndex: 0, delta: STUB_HOLD_HEAD, partial: { ...partial } } as any);
    const released = await new Promise<boolean>((resolve) => {
      const done = (v: boolean) => { clearInterval(timer); signal?.removeEventListener("abort", stop); resolve(v); };
      const stop = () => done(false);
      const look = () => { if (signal?.aborted) done(false); else if (existsSync(flag)) done(true); };
      const timer = setInterval(look, HOLD_LOOK_MS);
      (timer as any).unref?.();
      signal?.addEventListener("abort", stop, { once: true });
      look();
    });
    if (!released) return aborted();
    partial.content[0].text += " released";
    out.push({ type: "text_delta", contentIndex: 0, delta: " released", partial: { ...partial } } as any);
    out.push({ type: "text_end", contentIndex: 0, content: partial.content[0].text, partial: { ...partial } } as any);
    const message = { ...partial, content: [{ type: "text", text: partial.content[0].text }], stopReason: "stop", timestamp: Date.now() };
    out.push({ type: "done", reason: "stop", message } as any);
    out.end(message);
  });
  return out;
}

/**
 * The stub provider ("piayn-stub", model "stub"), set into `registry` (default: a new empty one; the server passes its
 * full registry so the built-in and PIAYN_STUB_PROVIDERS providers sit next to it). The model reasons ("reasoning":
 * true) so the --thinking level survives clampThinkingLevel and STUB_REASONING can report it.
 */
export function createStubModels<M extends { setProvider(p: any): void }>(registry?: M): M {
  const tps = Number(process.env.PIAYN_STUB_TPS ?? 400);
  const models = [{ id: "stub", reasoning: true, contextWindow: 200000, maxTokens: 8000 }];
  const faux = fauxProvider({ provider: STUB_PROVIDER, models, tokensPerSecond: tps, tokenSize: { min: 3, max: 6 } });
  // (Stage 7.8a) a "STUB_LONG:<n>@<tps>" request streams from a core of its own speed (the same api and provider, so its
  // answer is stored as the stub's)
  const paced = new Map<number, ReturnType<typeof createFauxCore>>();
  const pacedCore = (speed: number) => {
    let core = paced.get(speed);
    if (!core) paced.set(speed, core = createFauxCore({ api: faux.api, provider: STUB_PROVIDER, models, tokensPerSecond: speed, tokenSize: { min: 3, max: 6 } }));
    return core;
  };
  registerSecret(process.env.PIAYN_STUB_SECRET, "PIAYN_STUB_SECRET");
  const reg: any = registry ?? createModels();
  reg.setProvider(faux.provider as any);
  const base: any = reg;
  return new Proxy(base, {
    get(target, prop, receiver) {
      if (prop === "streamSimple" || prop === "stream" || prop === "completeSimple" || prop === "complete") {
        return (model: any, context: any, ...rest: any[]) => {
          // only requests to the stub model take a scripted reply (other providers answer on their own); a held one
          // (Stage 5.4a, STUB_HOLD) is its own stream
          const hold = model?.provider === STUB_PROVIDER && (prop === "streamSimple" || prop === "stream") ? stubHoldOf(context) : undefined;
          if (hold) return stubHoldStream(model, hold, rest[0]);
          const pace = model?.provider === STUB_PROVIDER && (prop === "streamSimple" || prop === "stream") ? stubPaceOf(context) : undefined;
          if (pace !== undefined) {
            const core = pacedCore(pace);
            core.appendResponses([(ctx: any, options: any) => stubReply(ctx, options)]);
            return core.streamSimple(model, context, rest[0]);
          }
          if (model?.provider === STUB_PROVIDER) faux.appendResponses([(ctx: any, options: any) => stubReply(ctx, options)]);
          return target[prop](model, context, ...rest);
        };
      }
      const v = Reflect.get(target, prop, receiver);
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
}
