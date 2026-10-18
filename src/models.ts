// Model access through CLIProxyAPI, configured in $PIAYN_HOME/models.json (Pi's models.json schema; see home.ts).
// The API key is read at request time and never printed, logged, or stored elsewhere.
import { existsSync, readFileSync } from "node:fs";
import { modelsJsonPath } from "./home.ts";
import { containsKnownSecret, containsKnownSecretDeep, maskExec, maskExecDeep, maskedStreamingPrefix, maskSecrets, StreamingPrefix, registerSecret } from "./mask.ts";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai/utils/event-stream";
import { fauxAssistantMessage, fauxProvider, fauxText, fauxThinking, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { createModels, createProvider, type Model } from "@earendil-works/pi-ai/models";
import { anthropicMessagesApi } from "@earendil-works/pi-ai/api/anthropic-messages.lazy";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";

export const PROVIDER_ID = "cliproxyapi";

type RawProvider = { name?: string; baseUrl: string; api: string; apiKey?: string; headers?: Record<string, string>; models: Array<Record<string, any>> };

function readProvider(): RawProvider {
  const file = modelsJsonPath();
  if (!existsSync(file)) throw new Error(`${file} not found: run \`piayn init --import-pi\` (or create it with a "cliproxyapi" provider)`);
  let raw: any;
  try { raw = JSON.parse(readFileSync(file, "utf8")); } catch (e: any) { throw new Error(`cannot parse ${file}: ${e.message}`); }
  const p = raw?.providers?.[PROVIDER_ID];
  if (!p) throw new Error(`provider "${PROVIDER_ID}" not found in ${file}`);
  return p;
}

const ENV_REF = /^\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?$/;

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

// apiKey must be a "$VAR" (or "${VAR}") reference to an environment variable; plaintext keys on disk are refused.
function resolveKey(value: string | undefined): string {
  if (!value) throw new Error(`no apiKey for provider "${PROVIDER_ID}" in models.json`);
  const ref = ENV_REF.exec(value);
  if (ref) {
    const v = process.env[ref[1]];
    if (!v) throw new Error(`models.json apiKey refers to env var ${ref[1]}, which is not set`);
    return v;
  }
  throw new Error(`models.json apiKey for "${PROVIDER_ID}" must be an env reference like "$CLIPROXYAPI_API_KEY" (plaintext keys are refused)`);
}

/** The resolved CLIProxyAPI key, for server-side masking only. Never log or return it. */
export function resolveProviderKey(): string {
  return resolveKey(readProvider().apiKey);
}

/** Validates models.json (key reference, header values) and registers every resolved secret for masking. */
export function validateModelsConfig(): void {
  const p = readProvider();
  registerSecret(resolveKey(p.apiKey), `apiKey (${p.apiKey})`);
  resolveHeaders(p.headers, "provider");
  for (const m of p.models) resolveHeaders(m.headers, `model ${m.id}`);
}

/**
 * Startup check for `--thinking`: a warning when a level other than "off" is set but models.json does not declare the
 * model with `reasoning: true` (pi-ai then ignores the level for it). Undefined when there is nothing to warn about.
 */
export function thinkingWarning(modelId: string, level: string): string | undefined {
  if (level === "off") return undefined;
  const m = readProvider().models.find((x: any) => x.id === modelId);
  if (!m) return `warning: --thinking ${level} is set, but model ${modelId} is not in models.json`;
  if ((m as any).reasoning !== true) return `warning: --thinking ${level} is set, but model ${modelId} has no "reasoning": true in models.json, so the level is ignored for it`;
  return undefined;
}

export function createCliproxyModels() {
  const p = readProvider();
  const models = p.models.map((m) => {
    const api = m.api ?? p.api;
    // Claude models: anthropic-messages (/v1/messages, baseUrl without /v1); others: openai-completions (/v1/chat/completions).
    const { apiKey: _drop, headers, ...rest } = m;
    const h = { ...(resolveHeaders(p.headers, "provider") ?? {}), ...(resolveHeaders(headers, `model ${m.id}`) ?? {}) };
    return {
      ...rest,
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
  const provider = createProvider({
    id: PROVIDER_ID,
    name: p.name ?? "CLIProxyAPI",
    baseUrl: p.baseUrl,
    auth: {
      apiKey: {
        name: "CLIProxyAPI ($PIAYN_HOME/models.json)",
        // Re-read on every resolve so a rotated key is picked up; never logged.
        resolve: async () => ({ auth: { apiKey: resolveKey(readProvider().apiKey) } }),
      },
    },
    models,
    api: {
      "anthropic-messages": anthropicMessagesApi(),
      "openai-completions": openAICompletionsApi(),
    } as any,
  });
  const registry = createModels();
  registry.setProvider(provider as any);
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

// ---------------------------------------------------------------------------------------------------------------------
// Stub model for tests (PIAYN_STUB=1): no network, deterministic replies driven by the last message.
//   "STUB_BASH:<cmd>"  -> calls bash with <cmd>, then summarizes the result
//   "STUB_TOOL:<name> <json args>" -> calls any tool (read/write/edit) with those arguments
//   "STUB_READ_EDIT:<path>" -> read, then edit the first line exactly as the read result showed it
//   "STUB_LONG:<n>"    -> streams n numbered words (paced)
//   "STUB_SECRET"      -> streams text containing $PIAYN_STUB_SECRET and a fake key, split across chunks
//   "STUB_SECRET_TOOL:<name> <json args>" -> like STUB_TOOL, with "@STUB_SECRET@" in the args replaced by the secret
//   "STUB_THINK_SECRET" / "STUB_THINK_PLAIN" -> signed thinking (with / without the secret) + a bash call; after the
//                         tool result it replies "thinking=<reasoning option it was called with>" (stubThinkingOn
//                         turns thinking on for these sessions, so the thinking guard can be observed)
//   "STUB_REASONING"   -> "reasoning=<reasoning option it was called with, or off>" (checks --thinking end to end)
//   anything else      -> "stub reply: <the input>"
export const STUB_PROVIDER = "piayn-stub";
const textOfMsg = (m: any) => typeof m?.content === "string" ? m.content : (m?.content ?? []).filter((p: any) => p.type === "text").map((p: any) => p.text).join("");

function stubReply(context: any, options?: any) {
  const msgs = context.messages ?? [];
  const last = msgs[msgs.length - 1];
  const lastUser = [...msgs].reverse().find((m: any) => m.role === "user");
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
  const input = textOfMsg(last);
  const bash = /^STUB_BASH:([\s\S]+)$/.exec(input.trim());
  if (bash) return fauxAssistantMessage(fauxToolCall("bash", { command: bash[1], timeout: 60 }), { stopReason: "toolUse" });
  const stool = /^STUB_SECRET_TOOL:(\w+) ([\s\S]+)$/.exec(input.trim());
  if (stool) {
    const args = JSON.parse(stool[2].split("@STUB_SECRET@").join(JSON.stringify(process.env.PIAYN_STUB_SECRET ?? "").slice(1, -1)));
    return fauxAssistantMessage(fauxToolCall(stool[1], args), { stopReason: "toolUse" });
  }
  const tool = /^STUB_TOOL:(\w+) ([\s\S]+)$/.exec(input.trim());
  if (tool) return fauxAssistantMessage(fauxToolCall(tool[1], JSON.parse(tool[2])), { stopReason: "toolUse" });
  const long = /^STUB_LONG:(\d+)$/.exec(input.trim());
  if (long) return fauxAssistantMessage(Array.from({ length: Number(long[1]) }, (_, i) => `w${i + 1}`).join(" "));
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

export function createStubModels() {
  const tps = Number(process.env.PIAYN_STUB_TPS ?? 400);
  const faux = fauxProvider({ provider: STUB_PROVIDER, models: [{ id: "stub", contextWindow: 200000, maxTokens: 8000 }], tokensPerSecond: tps, tokenSize: { min: 3, max: 6 } });
  registerSecret(process.env.PIAYN_STUB_SECRET, "PIAYN_STUB_SECRET");
  const registry = createModels();
  registry.setProvider(faux.provider as any);
  const base: any = registry;
  return new Proxy(base, {
    get(target, prop, receiver) {
      if (prop === "streamSimple" || prop === "stream" || prop === "completeSimple" || prop === "complete") {
        return (model: any, context: any, ...rest: any[]) => {
          faux.appendResponses([(ctx: any, options: any) => stubReply(ctx, options)]);
          return target[prop](model, context, ...rest);
        };
      }
      const v = Reflect.get(target, prop, receiver);
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
}
