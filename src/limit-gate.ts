// Waiting out provider limits (Stage 3.9u, D179; the gate's logic adapted from pi-pocket (MIT) src/server/limit-gate.ts,
// the waiting itself on pi-durable 1.4's durable sleeps instead of inside the stream).
//
// A model request of a run (every pi.generation request through the harness: main sessions, subagents, team members,
// PiP, scheduled and webhook runs) that fails before any content with a limit `classify` (src/limits.ts) says clears
// with time closes a gate for the limit's key: the provider for a limit of the sign-in (a Claude 5-hour window, a
// ChatGPT usage window, a plan's usage limit), provider/model for one of the model (a 429, an overload). The request
// then ends, not in an error, but as a DEFERRED response (pi-ai StopReason "deferred", a handle `piayn-limit:<id>`):
// pi-durable's generation commits it and sleeps durably until the handle's poll time (its `poll` phase, the same
// durable sleep its retry backoffs use since 1.4), holding no invocation, and across a restart. When it wakes it asks
// `fetchDeferred` (wrapped here): still closed -> deferred again (another sleep); its turn -> the request goes out again
// with the request remembered from the first try (the canary: one request per gate finds out; the others follow once
// it got content), or, after a restart (nothing remembered), the request rebuilt from the conversation (`rebuild`: its
// model context now, which a busy conversation keeps as it was, its provider session, the remembered thinking level).
// pi-durable's poll phase takes a whole message from fetchDeferred and commits no partials (only its request phase
// does), so the answer's partials are written into the conversation's pi.live (`partial`, as the request phase writes
// them, every 100 ms): the browser sees the answer stream as any other (Stage 3.9y, D183). Only when the request cannot
// be rebuilt (its session unknown) does it end in an error the generation's own retry sends again, a note the
// transcript hides (isLimitResend).
// Stop / Interrupt abort the sleeping generation; its abort handler calls `cancelDeferred`, which forgets the wait.
//
// A sleep lasts at most `sliceMs` (Retry now moves the gate's time to now; the waiting run sees it at its next wake: a
// sleeping pi-durable task wakes only when the Harness clock reaches its time, and 1.4 has no public way to move it).
// It never switches model and never waits for what time does not clear: a window of days (Claude's 7-day, a weekly
// Codex window, a daily/weekly/monthly plan limit), a reset beyond the owner's longest wait, billing, an expired sign-in
// fail at once, the window's reset time in the message (worded so pi-durable does not retry it: "quota exceeded").
// "Wait for a limit" (0 / 1 / 6 / 12 / 24 hours, default 6) is kept with the gates in $PIAYN_HOME/data/limits.json
// (0600); 0 is the older behaviour (no waiting: every request goes to the provider as before).
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import type { ReadableStreamDefaultReader as BodyReader } from "node:stream/web";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import { isContextOverflow } from "@earendil-works/pi-ai/utils/overflow";
//
// (Stage 3.9u2, D188) Every failed response the gate reads as a limit, or as another failure with status 429 / 503 / 529
// or limit-like words, is one observation: a server log line and the last SEEN_MAX in memory and limits.json (`seen`:
// provider, model, adapter, status, the limit HEADER NAMES with the parsed reset / retry times, the decision and why in
// fixed words; never another header value, never the request or the provider's text). And the owner may arm a
// simulated limit (`simulate`, PIAYN_LIMIT_SIMULATE or POST /api/limits/simulate): the next request (of one session, or
// any) is not sent; it fails with a response shaped as the provider's (`simulatedResponse`), so the whole path runs.
//
// (Stage 6.0b, D329; pi-pocket 0.30.0 #347 8da38fdd) A 5xx that says the provider could not continue this request's
// conversation (classify `request`: a gateway such as CLIProxyAPI can send previous_response / conversation not found as
// one) closes no shared gate: that request alone backs off (`Waiter.retry`, its own time and tries, memory only: a
// restart hands it to the generation's own retry); a shared gate's canary that meets it frees the gate for the next
// waiter without opening it. The wording (LimitWhat) tells a restart, server errors, a timeout and a conflict apart from
// load; a 5xx's body is read from a copy (errorHint: at most HINT_BYTES and HINT_MS) for its hint.
import { classify, type Classified, type ErrorHint, isGatewayLimit, resetHeaderAt, limitLike, messageStatus, responseFacts, type ResponseFacts, type Scope, serverErrorHint, type Source } from "./limits.ts";
import { NUM_ID } from "./ids.ts";

/** The handle id prefix of a limit wait (a pi-ai DeferredHandle's `id`): every other deferred handle is a provider's. */
export const LIMIT_HANDLE = "piayn-limit:";
/** The hours the owner may choose (0: no waiting). */
export const LIMIT_HOURS = [0, 1, 6, 12, 24] as const;
export const DEFAULT_LIMIT_HOURS = 6;
/** The least time between two Retry now of one gate (it is shared by every session of the account). */
export const MANUAL_GAP_MS = 30_000;

/** The adapters that send their requests through `options.fetch`, so the status and headers of a failure can be seen. */
const RECORDS_FETCH = new Set(["anthropic-messages", "openai-completions", "openai-responses", "azure-openai-responses", "openai-codex-responses", "mistral-conversations", "pi-messages"]);

export type LimitTuning = {
  /** The soonest a wait ends, so a reset of "now" cannot make a loop. */
  minWaitMs: number;
  /** Added to a known reset, so many sessions do not meet it at the same second: from, to. */
  resetJitterMs: [number, number];
  /** The waits when no time is known, in order; the last repeats. */
  backoffMs: number[];
  /** The longest total wait for overloads when no time is known. */
  maxBackoffMs: number;
  /** The retry interval for a subscription limit with no reset time, within the owner's wait. */
  subscriptionBackoffMs: number;
  /** How long a gate that gave up fails requests at once. */
  refuseMs: number;
  /** Tries of one gate before it gives up (not for a subscription limit: its deadline ends it). */
  maxTries: number;
  /** A wait this long or longer is told once (the `limit` event: a notice in every open tab). */
  longWaitMs: number;
  /** A canary out this long with no content no longer holds the others. */
  canaryStallMs: number;
  /** The longest durable sleep before a waiting run looks again (Retry now is seen then). */
  sliceMs: number;
  /** A waiter whose gate is due while another request finds out polls again after this: from, to. */
  followMs: [number, number];
  /** A wait nobody looked at for this long is gone (its run ended while the server was down). */
  staleMs: number;
};

export const DEFAULT_TUNING: LimitTuning = {
  minWaitMs: 5_000,
  resetJitterMs: [5_000, 30_000],
  backoffMs: [15_000, 30_000, 60_000, 120_000, 300_000, 600_000],
  maxBackoffMs: 30 * 60_000,
  subscriptionBackoffMs: 15 * 60_000,
  refuseMs: 5 * 60_000,
  maxTries: 40,
  longWaitMs: 10 * 60_000,
  canaryStallMs: 2 * 60_000,
  sliceMs: 15_000,
  followMs: [2_000, 6_000],
  staleMs: 60 * 60_000,
};

/**
 * What kind of limit, for the words the browser shows (never the provider's own text). Stage 6.0b: restart (a 503 of a
 * server draining or restarting), server (other 5xx), timeout (408), conflict (409 with a time), request (this request's
 * conversation could not continue: it waits alone).
 */
export type LimitWhat = "usage" | "rate" | "overload" | "restart" | "server" | "timeout" | "conflict" | "request";
export const LIMIT_WHATS: readonly LimitWhat[] = ["usage", "rate", "overload", "restart", "server", "timeout", "conflict", "request"];
/** Whose wait: the sign-in's, the model's, or (Stage 6.0b) this request's alone. */
export type GateScope = Scope | "request";

/** One failed response the gate looked at (Stage 3.9u2, D188): numbers, header names and fixed words only. */
export type LimitSeen = {
  at: number;
  provider: string;
  modelId: string;
  /** The adapter (pi-ai api). */
  api: string;
  /** undefined: no response was seen (an adapter that takes no fetch, or a failure before one). */
  status?: number;
  /** The limit headers the response had, by name (sorted). */
  headers: string[];
  /** The reset / retry headers among them, with the moment each names. */
  resets: { name: string; at: number }[];
  decision: "wait" | "fail";
  /** wait: when the next request goes. */
  until?: number;
  /** The reset the provider gave, when it gave one. */
  resetAt?: number;
  what?: LimitWhat;
  scope?: GateScope;
  /** Why, in piayn's fixed words. */
  why: string;
  /** A simulated limit (its kind): the provider was not asked. */
  simulated?: SimKind;
};
/** How many observations are kept. */
export const SEEN_MAX = 10;

/** The simulated limits the owner may arm: a provider's response as the gate would see it. */
export const SIM_KINDS = ["rate", "5h", "7d", "codex", "overloaded"] as const;
export type SimKind = (typeof SIM_KINDS)[number];
export const SIM_DEFAULT_SECONDS = 30;
const SIM_MAX_SECONDS = 7 * 86_400;
const SIM_MAX_ARMED = 10;
/** An armed simulated limit (memory only: a restart forgets it; PIAYN_LIMIT_SIMULATE arms again). */
export type Sim = { kind: SimKind; seconds: number; conv?: string; armedAt: number };

/**
 * The response a simulated limit fails with, shaped as the provider sends it and as pi-ai's adapter leaves it (the error
 * text; the status and headers the recording fetch / onResponse see), `seconds` from `now` to its reset:
 * - rate: Anthropic API 429 rate_limit_error, retry-after and the anthropic-ratelimit-requests/tokens/input-tokens/
 *   output-tokens -limit/-remaining/-reset (RFC 3339) headers (the model's rate limit).
 * - 5h / 7d: a Claude subscription 429 with the anthropic-ratelimit-unified-* headers (epoch seconds), the 5-hour window
 *   (the sign-in waits) or the 7-day one (fails at once: a limit of days).
 * - codex: a ChatGPT sign-in's usage_limit_reached as pi-ai's openai-codex-responses words it ("Try again in ~N min."),
 *   with the x-codex-primary-* (full) and -secondary-* headers.
 * - overloaded: Anthropic 529 overloaded_error, no reset time (backoff; `seconds` is not used).
 */
export function simulatedResponse(kind: SimKind, seconds: number, now: number): { status: number; headers: Record<string, string>; text: string } {
  const at = now + seconds * 1000;
  const iso = (t: number) => new Date(t).toISOString().replace(/\.\d{3}Z$/, "Z");
  const epoch = (t: number) => String(Math.ceil(t / 1000));
  const anthropic = (type: string, msg: string, status: number) => `${status} ${JSON.stringify({ type: "error", error: { type, message: msg }, request_id: "req_piayn_simulated" })}`;
  if (kind === "rate") {
    const soon = iso(now + Math.min(seconds, 10) * 1000);
    return {
      status: 429,
      headers: {
        "retry-after": String(seconds), "x-should-retry": "true",
        "anthropic-ratelimit-requests-limit": "50", "anthropic-ratelimit-requests-remaining": "0", "anthropic-ratelimit-requests-reset": iso(at),
        "anthropic-ratelimit-tokens-limit": "50000", "anthropic-ratelimit-tokens-remaining": "48000", "anthropic-ratelimit-tokens-reset": soon,
        "anthropic-ratelimit-input-tokens-limit": "40000", "anthropic-ratelimit-input-tokens-remaining": "39000", "anthropic-ratelimit-input-tokens-reset": soon,
        "anthropic-ratelimit-output-tokens-limit": "10000", "anthropic-ratelimit-output-tokens-remaining": "9000", "anthropic-ratelimit-output-tokens-reset": soon,
      },
      text: anthropic("rate_limit_error", "This request would exceed the rate limit for your organization of 50 requests per minute. For details, refer to: https://docs.claude.com/en/api/rate-limits.", 429),
    };
  }
  if (kind === "5h" || kind === "7d") {
    const week = kind === "7d";
    const later = epoch(now + 4 * 86_400_000);
    return {
      status: 429,
      headers: {
        "anthropic-ratelimit-unified-status": "rejected", "anthropic-ratelimit-unified-reset": epoch(at),
        "anthropic-ratelimit-unified-representative-claim": week ? "seven_day" : "five_hour",
        "anthropic-ratelimit-unified-5h-status": week ? "allowed" : "rejected", "anthropic-ratelimit-unified-5h-reset": week ? epoch(now + 3_600_000) : epoch(at), "anthropic-ratelimit-unified-5h-utilization": week ? "0.4" : "1.0",
        "anthropic-ratelimit-unified-7d-status": week ? "rejected" : "allowed", "anthropic-ratelimit-unified-7d-reset": week ? epoch(at) : later, "anthropic-ratelimit-unified-7d-utilization": week ? "1.0" : "0.6",
      },
      text: anthropic("rate_limit_error", "This request would exceed your account's rate limit. Please try again later.", 429),
    };
  }
  if (kind === "codex") {
    return {
      status: 429,
      headers: {
        "x-codex-primary-used-percent": "100", "x-codex-primary-window-minutes": "300", "x-codex-primary-reset-after-seconds": String(seconds), "x-codex-primary-reset-at": epoch(at),
        "x-codex-secondary-used-percent": "35", "x-codex-secondary-window-minutes": "10080", "x-codex-secondary-reset-after-seconds": String(4 * 86_400),
      },
      text: `You have hit your ChatGPT usage limit (plus plan). Try again in ~${Math.max(0, Math.round(seconds / 60))} min.`,
    };
  }
  return { status: 529, headers: { "x-should-retry": "true" }, text: anthropic("overloaded_error", "Overloaded", 529) };
}

/**
 * PIAYN_LIMIT_SIMULATE: `<kind>[:<seconds>][@<session>]`, comma-separated ("rate:30,codex:60@12"). Unknown or broken
 * entries are left out (and named in `bad`).
 */
export function parseSimulate(text: string | undefined): { sims: { kind: SimKind; seconds: number; conv?: string }[]; bad: string[] } {
  const sims: { kind: SimKind; seconds: number; conv?: string }[] = [], bad: string[] = [];
  for (const raw of String(text ?? "").split(",").map((x) => x.trim()).filter(Boolean)) {
    const m = /^([a-z0-9]+)(?::(\d{1,7}))?(?:@(\d{1,15}))?$/i.exec(raw);
    const kind = m?.[1]?.toLowerCase() as SimKind | undefined;
    const seconds = m?.[2] === undefined ? SIM_DEFAULT_SECONDS : Number(m[2]);
    if (!m || !(SIM_KINDS as readonly string[]).includes(kind!) || seconds < 1 || seconds > SIM_MAX_SECONDS) { bad.push(raw.slice(0, 40)); continue; }
    sims.push({ kind: kind!, seconds, ...(m[3] === undefined ? {} : { conv: String(Number(m[3])) }) });
  }
  return { sims, bad };
}

/** What a session's waiting line shows (GET /state `limit`, the `limit` event). Numbers and fixed words only. */
export type WaitView = {
  provider: string;
  /** The provider as people know it (Claude, ChatGPT, ...). */
  name: string;
  modelId?: string;
  scope: GateScope;
  what: LimitWhat;
  /** `reset`: until a known time. `backoff`: no time is known; it tries again. */
  kind: "reset" | "backoff";
  since: number;
  /** When the next request goes out. */
  until: number;
  /** The time the provider gave, when it gave one. */
  resetAt?: number;
  tries: number;
  /** A request is out now finding out whether it cleared. */
  probing: boolean;
  /** The earliest Retry now (MANUAL_GAP_MS after the last one). */
  retryAt: number;
};

/** A shared gate (in #gates, kept in the file), or (scope "request") one request's own backoff (its Waiter's `retry`). */
type Gate = {
  key: string;
  scope: GateScope;
  provider: string;
  modelId?: string;
  kind: "reset" | "backoff";
  what: LimitWhat;
  since: number;
  until: number;
  resetAt?: number;
  source?: Source;
  subscription?: true;
  tries: number;
  state: "waiting" | "probing" | "refusing";
  /** What a request meeting a refusing gate fails with. */
  refusal?: string;
  /** The waiter whose request finds out now, and since when. */
  canary?: string;
  canarySince?: number;
  /** A Retry now try is out: its failure counts toward no cap. */
  manual?: boolean;
  manualAt?: number;
  timer?: ReturnType<typeof setTimeout>;
};

/** One run's request that waits (one generation; kept across its sleeps, and across a restart in the file). */
type Waiter = {
  id: string;
  /** The gate it waits at (undefined: not parked). */
  key?: string;
  /** Its session (conversation id), once known. */
  conv?: string;
  sessionId?: string;
  /** When it first met a limit; how many limit failures it had since. */
  since?: number;
  tries: number;
  /** The long wait was told. */
  told?: boolean;
  /** When its run last looked (a park or a poll). */
  seenAt: number;
  /** The request's thinking level (a fixed word: the request is rebuilt with it after a restart). */
  reasoning?: string;
  /** seenAt as last written to the file (a poll that changes nothing else writes it at most every few minutes). */
  savedSeen?: number;
  /**
   * (Stage 6.0b) Its own backoff after the provider could not continue its conversation: a gate of scope "request",
   * apart from the shared gates' time and tries, never in the file (a waiter without a key is not saved).
   */
  retry?: Gate;
};

/** The request a waiter sends again when it may (memory only: a restart forgets it). */
type Held = { model: any; context: any; options: any };

export type GateDeps = {
  now?: () => number;
  random?: () => number;
  log: (...a: unknown[]) => void;
  /** Where the hours, gates and waiters are kept (absent: memory only, tests). */
  file?: string;
  tuning?: Partial<LimitTuning>;
  /** The session of a request with this provider session id (pi.provider sessionId), if it can be found. */
  conversationOf?: (sessionId: string) => Promise<string | undefined> | string | undefined;
  /** These sessions' waits began, changed, or ended. */
  changed?: (convs: string[]) => void;
  /** A wait of longWaitMs or more began for this session (told once per wait). */
  longWait?: (conv: string, view: WaitView) => void;
  /**
   * Show the answer's partial (a copy) as this session's running generation (pi.live), as pi-durable's request phase
   * does; absent: the answer shows when it is done.
   */
  partial?: (conv: string, message: any) => Promise<void>;
  /**
   * The request a session's waiting generation would send, from the conversation (after a restart, when nothing is
   * remembered): its model context and provider session. undefined: it cannot be found.
   */
  rebuild?: (conv: string) => Promise<{ context: any; sessionId?: string } | undefined>;
};

const ZERO_USAGE = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
const NAMES: Record<string, string> = { anthropic: "Claude", "openai-codex": "ChatGPT", openai: "OpenAI", "opencode-go": "OpenCode Go", openrouter: "OpenRouter", google: "Gemini", cliproxyapi: "CLIProxyAPI" };
/** The provider as people know it. */
export const providerName = (provider: string): string => NAMES[provider] ?? provider;

/**
 * What a limit is, in fixed words (Stage 6.0b; pi-pocket describeLimit): a restart, the plan's usage, an overload, server
 * errors, a timeout, a conflict, the rate; from the status the response had (or the text starts with) and what its body
 * or text says (`hint`), never from the provider's other words.
 */
function whatOf(scope: GateScope, message: string, facts: ResponseFacts | undefined, usage = false): LimitWhat {
  if (scope === "request") return "request";
  const status = facts !== undefined && facts.status >= 400 ? facts.status : messageStatus(message);
  const hint = facts?.hint ?? serverErrorHint(status, message);
  if (hint === "restart") return "restart";
  if (scope === "account" || usage) return "usage";
  if (status === 529 || hint === "overload") return "overload";
  if (status !== undefined && status >= 500) return "server";
  if (status === 408) return "timeout";
  if (status === 409) return "conflict";
  if (status === undefined && /server[ _-]error|internal[ _-]error|service.*unavailable/i.test(message)) return "server";
  return "rate";
}
const WHAT_WORDS: Record<LimitWhat, (name: string) => string> = {
  usage: (n) => `${n}'s usage limit`,
  rate: (n) => `${n}'s rate limit`,
  overload: (n) => `${n} is overloaded`,
  restart: (n) => `${n} is restarting`,
  server: (n) => `${n} returned server errors`,
  timeout: (n) => `${n} timed out`,
  conflict: (n) => `${n} reported a request conflict`,
  request: (n) => `${n} could not continue this conversation`,
};
/** The gate's fixed English wording (errors, the log): never the provider's text. */
function describe(gate: { provider: string; what: LimitWhat }): string {
  return (WHAT_WORDS[gate.what] ?? WHAT_WORDS.rate)(providerName(gate.provider));
}
const triesExhausted = (tries: number) => `it did not clear after ${tries} ${tries === 1 ? "try" : "tries"}`;

/** (Stage 6.0b) How much of a 5xx body is read for its hint, and for how long. */
export const HINT_BYTES = 8 * 1024;
export const HINT_MS = 1000;
/**
 * (Stage 6.0b, D329) What a 5xx response's body says (not a 529's: an overload): a copy (clone) of it is read, at most
 * `bytes` and `ms` (an unfinished body is not waited for), then cancelled; the adapter reads the response itself. Any
 * other status: undefined, nothing copied (a streamed answer is never teed).
 */
export async function errorHint(response: Response, limits: { bytes: number; ms: number } = { bytes: HINT_BYTES, ms: HINT_MS }): Promise<ErrorHint | undefined> {
  const status = response.status;
  if (status < 500 || status >= 600 || status === 529) return undefined;
  // (Bun's global reader type adds readMany; a body's getReader() is typed with node:stream/web's, which has not)
  let reader: BodyReader<Uint8Array> | undefined;
  try { reader = response.clone().body?.getReader(); } catch { return undefined; }
  if (!reader) return undefined;
  const r = reader;
  // (not awaited: cancelling one branch of a teed body can wait for the other)
  const cancel = () => void r.cancel().catch(() => {});
  const timer = setTimeout(cancel, limits.ms);
  (timer as any).unref?.();
  const decoder = new TextDecoder();
  let bytes = 0, text = "";
  try {
    for (;;) {
      const { done, value } = await r.read();
      if (done) return serverErrorHint(status, text + decoder.decode());
      bytes += value.byteLength;
      if (bytes > limits.bytes) return undefined;
      text += decoder.decode(value, { stream: true });
    }
  } catch {
    return undefined; // a copy that cannot be read: the adapter's error and the status still reach classify
  } finally {
    clearTimeout(timer);
    cancel();
  }
}

/** A failure the gate did not wait for is still observed with one of these statuses. */
const SEEN_STATUS = new Set([429, 503, 529]);
/** Why a limit is waited for, in fixed words: what it is, whose, and where its time came from. */
function waitWhy(gate: { provider: string; what: LimitWhat }, verdict: { scope: GateScope; resetAt?: number; source?: Source; subscription?: true }): string {
  const whose = verdict.scope === "account" ? "the whole sign-in" : verdict.scope === "request" ? "this request only" : "the model";
  const how = verdict.resetAt !== undefined
    ? `reset from the ${verdict.source === "header" ? "response headers" : verdict.source === "body" ? "error's body fields" : "error text"}`
    : verdict.subscription ? "no reset time: a usage limit, tried again every few minutes" : "no reset time: backing off";
  return `${describe(gate)} (${whose}), ${how}`;
}

/** A span as people read it: `2 h 10 min`, `45 s`. */
export function span(ms: number): string {
  if (!Number.isFinite(ms) || ms > 1e12) return "a very long time";
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 90) return `${seconds} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 90) return `${minutes} min`;
  const hours = Math.floor(minutes / 60), rest = minutes % 60;
  if (hours < 48) return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
  return `${Math.floor(hours / 24)} d ${hours % 24} h`;
}
/** A moment as text in brackets, or nothing when no date can hold it. */
const when = (at: number) => (Number.isFinite(at) && Math.abs(at) <= 8.64e15 ? ` (${new Date(at).toISOString().slice(0, 16).replace("T", " ")} UTC)` : "");

/** Whether a partial answer has begun (a block of any kind: masking holds a streamed text's tail back, so its text may be empty). */
const hasContent = (partial: any): boolean => Array.isArray(partial?.content) && partial.content.length > 0;
const isAborted = (signal: AbortSignal | undefined): boolean => signal?.aborted === true;

function message(model: any, at: number, stopReason: string, extra: Record<string, unknown> = {}): any {
  return { role: "assistant", content: [], api: model?.api ?? "unknown", provider: model?.provider ?? "unknown", model: model?.id ?? "unknown", usage: { ...ZERO_USAGE, cost: { ...ZERO_USAGE.cost } }, stopReason, timestamp: at, ...extra };
}
/**
 * The text of a request a gate will not wait for. "quota exceeded" keeps pi-durable from retrying it (pi-ai's
 * isRetryableAssistantError reads it as not retryable before any "429" or "rate limit" in the provider's own text).
 */
export function refusalText(gate: { provider: string; what: LimitWhat }, why: string): string {
  return `${describe(gate)}: quota exceeded. Not waiting: ${why}.`;
}
/** The text the generation's own retry sends again (pi-ai reads "retry delay" as retryable). */
const AGAIN_TAIL = ": the wait is over (retry delay done); sending the request again.";
const AGAIN = (gate: { provider: string; what: LimitWhat } | undefined) => `${gate ? describe(gate) : "A provider limit"}${AGAIN_TAIL}`;
/** A stored error that only hands a waited request to the generation's own retry (the transcript shows no note for it). */
export function isLimitResend(message: any): boolean {
  return message?.stopReason === "error" && typeof message.errorMessage === "string" && message.errorMessage.endsWith(AGAIN_TAIL) && message.errorMessage.length < 120;
}
/** How often a streamed answer's partial is shown (pi-durable's default progress.partialIntervalMs). */
const PARTIAL_MS = 100;
/** A poll that changes nothing writes the file at most this often (seenAt only matters to the hour-long staleMs). */
const SEEN_SAVE_MS = 5 * 60_000;
const REASONING = /^[a-z]{1,16}$/;

export class LimitGate {
  readonly #deps: GateDeps;
  readonly #tuning: LimitTuning;
  readonly #now: () => number;
  readonly #random: () => number;
  readonly #gates = new Map<string, Gate>();
  readonly #waiters = new Map<string, Waiter>();
  readonly #held = new Map<string, Held>();
  /** The last SEEN_MAX observations, newest last. */
  #observed: LimitSeen[] = [];
  /** The armed simulated limits, oldest first. */
  readonly #sims: Sim[] = [];
  #hours = DEFAULT_LIMIT_HOURS;
  #seq = 0;

  constructor(deps: GateDeps) {
    this.#deps = deps;
    this.#tuning = { ...DEFAULT_TUNING, ...deps.tuning };
    this.#now = deps.now ?? Date.now;
    this.#random = deps.random ?? Math.random;
    this.#load();
  }

  // ---- what the server asks -------------------------------------------------------------------------------------------

  /** The owner's longest wait in hours (0: no waiting). */
  hours(): number { return this.#hours; }
  /** Change it: 0 lets every waiting run go at its next look; a shorter one cuts each wait to its new deadline. */
  setHours(hours: number): void {
    if (!(LIMIT_HOURS as readonly number[]).includes(hours)) throw new Error(`hours must be one of ${LIMIT_HOURS.join(", ")}`);
    if (hours === this.#hours) return;
    this.#hours = hours;
    if (hours === 0) for (const gate of [...this.#gates.values()]) this.#drop(gate);
    else this.#reconsider();
    this.#save();
    this.#changed([...this.#waiters.values()]);
  }

  /** The wait a session's run is in (not one a gate refuses), for its waiting line: a shared gate's, or its own backoff. */
  waitFor(conv: string): WaitView | undefined {
    this.#gc();
    for (const w of this.#waiters.values()) {
      if (w.conv !== String(conv)) continue;
      const gate = this.#gateOf(w);
      if (gate && gate.state !== "refusing") return this.#view(gate);
    }
    return undefined;
  }
  /** Every session in a wait, with when its next request goes out. */
  waits(): Map<string, number> {
    this.#gc();
    const out = new Map<string, number>();
    for (const w of this.#waiters.values()) {
      const gate = this.#gateOf(w);
      if (w.conv === undefined || !gate || gate.state === "refusing") continue;
      out.set(w.conv, Math.min(out.get(w.conv) ?? Infinity, gate.until));
    }
    return out;
  }
  /**
   * Retry now: the gate this session waits at lets its next request go now rather than at its time (the run sees it at
   * its next look, within sliceMs). "ok" | "none" (no wait) | "soon" (one within MANUAL_GAP_MS, or a request is out).
   */
  retryNow(conv: string): "ok" | "none" | "soon" {
    for (const w of this.#waiters.values()) {
      if (w.conv !== String(conv)) continue;
      const gate = this.#gateOf(w);
      if (!gate || gate.state === "refusing") continue;
      const now = this.#now();
      if (gate.state !== "waiting" || now - (gate.manualAt ?? -Infinity) < MANUAL_GAP_MS) return "soon";
      gate.until = now;
      gate.manualAt = now;
      if (gate === w.retry) {
        // (Stage 6.0b) its own backoff: the try counts (there is no shared gate to keep from giving up)
        this.#changed([w]);
        return "ok";
      }
      gate.manual = true;
      this.#save();
      this.#changed(this.#at(gate));
      return "ok";
    }
    return "none";
  }
  /** The gates now (tests, debugging). */
  gates(): (WaitView & { key: string; state: string; waiters: number })[] {
    return [...this.#gates.values()].map((g) => ({ ...this.#view(g), key: g.key, state: g.state, waiters: this.#at(g).length }));
  }
  /** Stop every timer (shutdown). */
  close(): void { for (const g of this.#gates.values()) clearTimeout(g.timer); }

  /** The failed responses the gate looked at, newest first (Stage 3.9u2). */
  seen(): LimitSeen[] { return this.#observed.map((s) => ({ ...s, headers: [...s.headers], resets: s.resets.map((r) => ({ ...r })) })).reverse(); }
  /** The armed simulated limits, the next to fire first. */
  simulations(): Sim[] { return this.#sims.map((s) => ({ ...s })); }
  /**
   * Arm a simulated limit: the next request (of session `conv`, or any) that the gate sends is not sent; it fails with
   * `simulatedResponse(kind, seconds)`. One-shot; fires only while waiting is on (hours above 0).
   */
  simulate(kind: SimKind, o: { seconds?: number; conv?: string } = {}): Sim {
    if (!(SIM_KINDS as readonly string[]).includes(kind)) throw new Error(`kind must be one of ${SIM_KINDS.join(", ")}`);
    const seconds = o.seconds ?? SIM_DEFAULT_SECONDS;
    if (!Number.isInteger(seconds) || seconds < 1 || seconds > SIM_MAX_SECONDS) throw new Error(`seconds must be a whole number from 1 to ${SIM_MAX_SECONDS}`);
    if (o.conv !== undefined && !NUM_ID.test(o.conv)) throw new Error("session must be a session id");
    if (this.#sims.length >= SIM_MAX_ARMED) throw new Error(`at most ${SIM_MAX_ARMED} simulated limits wait to fire`);
    const sim: Sim = { kind, seconds, ...(o.conv === undefined ? {} : { conv: String(Number(o.conv)) }), armedAt: this.#now() };
    this.#sims.push(sim);
    this.#deps.log(`limits: simulated limit armed: ${kind}, ${seconds} s, for ${sim.conv === undefined ? "the next request" : `session ${sim.conv}'s next request`}${this.#hours <= 0 ? " (waiting is off: it fires once waiting is on)" : ""}`);
    return { ...sim };
  }
  /** Disarm every simulated limit; how many there were. */
  clearSimulations(): number {
    const n = this.#sims.splice(0).length;
    if (n) this.#deps.log(`limits: ${n} simulated limit(s) disarmed`);
    return n;
  }

  /** The armed simulation this request takes (and disarms), if one is for it: one for its session first, then any. */
  async #takeSim(model: any, options: any): Promise<Sim | undefined> {
    if (this.#sims.length === 0) return undefined;
    let conv: string | undefined;
    if (this.#sims.some((s) => s.conv !== undefined) && typeof options?.sessionId === "string" && this.#deps.conversationOf) {
      conv = await Promise.resolve(this.#deps.conversationOf(options.sessionId)).then((c) => (c === undefined ? undefined : String(c)), () => undefined);
    }
    let i = conv === undefined ? -1 : this.#sims.findIndex((s) => s.conv === conv);
    if (i < 0) i = this.#sims.findIndex((s) => s.conv === undefined);
    if (i < 0) return undefined;
    const [sim] = this.#sims.splice(i, 1);
    this.#deps.log(`limits: simulated limit fired: ${sim!.kind} for ${String(model?.provider ?? "")}/${String(model?.id ?? "")}${conv === undefined ? "" : ` (session ${conv})`}; the provider was not asked`);
    return sim;
  }

  /**
   * One observation: a failed response the gate read as a limit (and what it decided), or another failure that looks
   * like one (status 429 / 503 / 529, limit words). Logged as one line and kept (the last SEEN_MAX).
   */
  #observe(model: any, attempt: { message: any; facts: ResponseFacts | undefined; simulated?: SimKind }, d: { decision: "wait" | "fail"; why: string; until?: number; verdict?: Extract<Classified, { type: "limit" }>; what?: LimitWhat; scope?: GateScope }): void {
    const now = this.#now();
    const status = attempt.facts?.status;
    const names = Object.keys(attempt.facts?.headers ?? {}).sort().slice(0, 40);
    const resets: { name: string; at: number }[] = [];
    for (const name of names) {
      const at = resetHeaderAt(name, attempt.facts!.headers[name]!, now);
      if (at !== undefined) resets.push({ name, at });
    }
    const v = d.verdict;
    const seen: LimitSeen = {
      at: now, provider: String(model?.provider ?? "").slice(0, 100), modelId: String(model?.id ?? "").slice(0, 200), api: String(model?.api ?? "").slice(0, 100),
      ...(typeof status === "number" ? { status } : {}), headers: names, resets, decision: d.decision,
      ...(d.until === undefined ? {} : { until: d.until }), ...(v?.resetAt === undefined ? {} : { resetAt: v.resetAt }),
      ...(d.what === undefined ? {} : { what: d.what }), ...((d.scope ?? v?.scope) === undefined ? {} : { scope: d.scope ?? v!.scope }), why: d.why.slice(0, 400),
      ...(attempt.simulated ? { simulated: attempt.simulated } : {}),
    };
    this.#observed.push(seen);
    if (this.#observed.length > SEEN_MAX) this.#observed.splice(0, this.#observed.length - SEEN_MAX);
    const iso = (t: number) => (Number.isFinite(t) && Math.abs(t) <= 8.64e15 ? new Date(t).toISOString() : String(t));
    const heads = names.map((n) => { const r = resets.find((x) => x.name === n); return r ? `${n}=${iso(r.at)}` : n; }).join(", ");
    this.#deps.log(`limits: seen ${seen.provider}/${seen.modelId} (${seen.api || "?"}): ${status === undefined ? "no HTTP status seen" : `HTTP ${status}`}, headers [${heads || "none"}] -> ${d.decision === "wait" ? `wait until ${iso(d.until ?? now)}` : "fail"}: ${seen.why}${attempt.simulated ? ` (simulated ${attempt.simulated})` : ""}`);
    this.#save();
  }

  /**
   * `models` (the harness's Models) with its streamSimple, fetchDeferred and cancelDeferred going through the gate.
   * Outermost: the masked, priced, timed request inside it is the one sent; completeSimple (compaction, PiP's notes,
   * titles) is not wrapped (pi-ai's completeSimple calls the inner streamSimple) and never waits.
   */
  wrap<M extends object>(models: M): M {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const gate = this;
    return new Proxy(models, {
      get(target: any, prop, receiver) {
        if (prop === "streamSimple") {
          return (model: any, context: any, options?: any) => {
            if (gate.#hours <= 0) return target.streamSimple(model, context, options);
            const out = createAssistantMessageEventStream();
            gate.#request(target, model, context, options, out, undefined).catch((e) => gate.#crash(out, model, e));
            return out;
          };
        }
        if (prop === "fetchDeferred") {
          return (model: any, handle: any, options?: any) => {
            if (typeof handle?.id === "string" && handle.id.startsWith(LIMIT_HANDLE)) return gate.#poll(target, model, handle, options);
            return target.fetchDeferred(model, handle, options);
          };
        }
        if (prop === "cancelDeferred") {
          return async (model: any, handle: any, options?: any) => {
            if (typeof handle?.id === "string" && handle.id.startsWith(LIMIT_HANDLE)) { gate.#cancel(handle.id); return; }
            return target.cancelDeferred(model, handle, options);
          };
        }
        const v = Reflect.get(target, prop, receiver);
        return typeof v === "function" ? v.bind(target) : v;
      },
    });
  }

  // ---- the request --------------------------------------------------------------------------------------------------

  #crash(out: any, model: any, e: unknown): void {
    const m = message(model, this.#now(), "error", { errorMessage: String((e as any)?.message ?? e) });
    out.push({ type: "error", reason: "error", error: m });
    out.end(m);
  }

  /**
   * Send the request (or not, while its gate is closed) and end `out`: with the provider's stream, a deferred
   * response (this run waits: the generation sleeps), or a failure. `w`: the run's waiter when it waited before.
   */
  async #request(inner: any, model: any, context: any, options: any, out: any, w: Waiter | undefined): Promise<void> {
    const signal: AbortSignal | undefined = options?.signal;
    const started = this.#now();
    const end = (m: any) => {
      out.push(m.stopReason === "error" || m.stopReason === "aborted" ? { type: "error", reason: m.stopReason, error: m } : { type: "done", reason: m.stopReason, message: m });
      out.end(m);
    };
    w ??= { id: `${LIMIT_HANDLE}${this.#now().toString(36)}-${(++this.#seq).toString(36)}-${Math.floor(this.#random() * 1e9).toString(36)}`, tries: 0, seenAt: started, ...(typeof options?.sessionId === "string" ? { sessionId: options.sessionId } : {}) };
    for (;;) {
      if (isAborted(signal)) { this.#forget(w); return end(message(model, started, "aborted", { errorMessage: "Request was aborted" })); }
      if (this.#hours <= 0) {
        // waiting was turned off meanwhile: the request goes as it would without the gate
        this.#forget(w);
        return this.#pipe(inner.streamSimple(model, context, options), out);
      }
      // (Stage 6.0b) its own backoff first (the provider could not continue its conversation): then the shared gates
      const own = w.retry;
      if (own && own.until > this.#now()) {
        this.#park(own, w, { model, context, options });
        return end(this.#deferred(model, own, w));
      }
      const gate = this.#closed(model);
      let canary: Gate | undefined;
      if (gate) {
        if (gate.state === "refusing") { this.#forget(w); return end(message(model, started, "error", { errorMessage: gate.refusal ?? refusalText(gate, "it did not clear") })); }
        const now = this.#now();
        const stalled = gate.canary !== undefined && gate.canary !== w.id && now - (gate.canarySince ?? 0) >= this.#tuning.canaryStallMs;
        if (gate.until > now || (gate.canary !== undefined && gate.canary !== w.id && !stalled)) {
          this.#park(gate, w, { model, context, options });
          return end(this.#deferred(model, gate, w));
        }
        // its turn: this request finds out for every waiter of the gate
        gate.canary = w.id;
        gate.canarySince = now;
        gate.state = "probing";
        canary = gate;
        this.#changed(this.#at(gate));
      }
      const attempt = await this.#attempt(inner, model, context, options, out, () => { if (canary) this.#open(canary); });
      if (attempt.type === "done") { this.#forget(w); return; }
      const text = String(attempt.message.errorMessage ?? "");
      const verdict = classify({ provider: String(model?.provider ?? ""), modelId: String(model?.id ?? ""), message: text, facts: attempt.facts, now: this.#now(), contextOverflow: isContextOverflow(attempt.message) });
      if (verdict.type === "other" || isAborted(signal)) {
        const status = attempt.facts?.status;
        if (verdict.type === "other" && !isAborted(signal) && ((status !== undefined && SEEN_STATUS.has(status)) || limitLike(text))) this.#observe(model, attempt, { decision: "fail", why: `not waited for: ${verdict.why}` });
        if (canary) this.#free(canary, w);
        this.#forget(w);
        return this.#flush(attempt, out);
      }
      const provider = () => { const p = text.replace(/\s+/g, " ").trim().slice(0, 300); return p ? ` Provider: ${p}` : ""; };
      if (verdict.type === "request") {
        // (Stage 6.0b) this conversation only: a gate it was the canary of may let its next waiter try (this failure
        // says nothing of that limit); the request backs off alone
        if (canary) this.#free(canary, w);
        const own = this.#retryAlone(model, w);
        if (own.state === "refusing") {
          this.#observe(model, attempt, { decision: "fail", why: own.refusal!, what: "request", scope: "request" });
          this.#forget(w);
          return this.#flush(attempt, out, `${own.refusal}${provider()}`);
        }
        this.#observe(model, attempt, { decision: "wait", until: own.until, why: waitWhy(own, own), what: "request", scope: "request" });
        continue; // the next turn meets its own time and parks
      }
      const what = whatOf(verdict.scope, text, attempt.facts, verdict.usage === true);
      const limited = this.#limited(model, verdict, w, canary, what);
      if (limited.state === "refusing") this.#observe(model, attempt, { decision: "fail", why: limited.refusal ?? refusalText(limited, "it did not clear"), verdict, what });
      else this.#observe(model, attempt, { decision: "wait", until: limited.until, why: waitWhy(limited, verdict), verdict, what });
      if (limited.state === "refusing") {
        this.#forget(w);
        return this.#flush(attempt, out, `${limited.refusal ?? refusalText(limited, "it did not clear")}${provider()}`);
      }
      // the next turn meets the gate closed and parks
    }
  }

  /** Forward a stream as it is (no gate). */
  async #pipe(s: any, out: any): Promise<void> {
    for await (const event of s) out.push(event);
    out.end(await s.result());
  }

  /**
   * One request, forwarded once content shows. Before that its events are held, so a failure leaves nothing behind
   * (the run sees one request). `done`: it ended (content, an error after content, an abort, or a success).
   */
  async #attempt(inner: any, model: any, context: any, options: any, out: any, onContent: () => void): Promise<{ type: "done" } | { type: "failed"; message: any; held: any[]; facts: ResponseFacts | undefined; simulated?: SimKind }> {
    const sim = this.#sims.length > 0 ? await this.#takeSim(model, options) : undefined;
    if (sim) {
      // a simulated limit: this request is not sent; it fails as the provider's response would make it fail
      const shape = simulatedResponse(sim.kind, sim.seconds, this.#now());
      return { type: "failed", message: message(model, this.#now(), "error", { errorMessage: shape.text }), held: [], facts: responseFacts(shape.status, new Headers(shape.headers)), simulated: sim.kind };
    }
    let facts: ResponseFacts | undefined;
    // (Stage 6.0b) what the recorded 5xx's body says (errorHint), for the response it came with
    let hint: Promise<{ status: number; hint: ErrorHint | undefined }> | undefined;
    const record = (status: number, headers: any) => {
      try {
        const h = headers && typeof headers.forEach === "function" ? headers : { forEach: (f: (v: string, k: string) => void) => { for (const [k, v] of Object.entries(headers ?? {})) f(String(v), k); } };
        facts = responseFacts(status, h);
      } catch { /* a response we cannot read tells nothing */ }
    };
    const base = options?.fetch;
    const fetchRecording = async (input: any, init: any) => {
      // (Stage 6.0b) an adapter that tries again itself: a later failure (one with no response) is not read by this one
      facts = undefined;
      hint = undefined;
      const response = await (base ?? globalThis.fetch)(input, init);
      record(response.status, response.headers);
      // (the copy is taken now, before the adapter reads the body)
      hint = errorHint(response).then((h) => ({ status: response.status, hint: h }), () => ({ status: response.status, hint: undefined }));
      return response;
    };
    const onResponse = options?.onResponse;
    const opts = {
      ...options,
      ...(RECORDS_FETCH.has(model?.api) ? { fetch: fetchRecording } : {}),
      onResponse: (r: any, m: any) => { if (r && typeof r.status === "number") record(r.status, r.headers); return onResponse?.(r, m); },
    };
    const held: any[] = [];
    let flowing = false;
    let terminal: any;
    try {
      const stream = inner.streamSimple(model, context, opts);
      for await (const event of stream) {
        if (event.type === "error") {
          terminal = event.error;
          if (flowing || terminal?.stopReason === "aborted") out.push(event);
        } else if (event.type === "done") {
          terminal = event.message;
          if (!flowing) { flowing = true; onContent(); }
          for (const e of held.splice(0)) out.push(e);
          out.push(event);
        } else if (flowing) out.push(event);
        else if (!hasContent(event.partial)) held.push(event);
        else {
          flowing = true;
          onContent();
          for (const e of held.splice(0)) out.push(e);
          out.push(event);
        }
      }
      terminal ??= await stream.result();
    } catch (e) {
      terminal = message(model, this.#now(), "error", { errorMessage: String((e as any)?.message ?? e) });
    }
    if (flowing || terminal?.stopReason !== "error") {
      // (an abort before content: its error event went out above)
      out.end(terminal);
      return { type: "done" };
    }
    const read = hint === undefined ? undefined : await hint;
    if (facts !== undefined && read?.hint !== undefined && read.status === facts.status) facts = { ...facts, hint: read.hint };
    return { type: "failed", message: terminal, held, facts };
  }

  /** End `out` with a failed attempt as it was, or with `text` as its error. */
  #flush(attempt: { message: any; held: any[] }, out: any, text?: string): void {
    const m = text === undefined ? attempt.message : { ...attempt.message, errorMessage: text };
    for (const e of attempt.held) out.push(e);
    out.push({ type: "error", reason: "error", error: m });
    out.end(m);
  }

  /** The deferred response a waiting run ends its request with: it sleeps until the poll time, then asks again. */
  #deferred(model: any, gate: Gate, w: Waiter): any {
    const now = this.#now();
    const [from, to] = this.#tuning.followMs;
    const left = gate.until - now;
    const after = left > 0 ? Math.min(left, this.#tuning.sliceMs) : from + this.#random() * (to - from);
    const handle = { provider: String(model?.provider ?? ""), modelId: String(model?.id ?? ""), api: String(model?.api ?? ""), id: w.id, pollAfterMs: Math.max(50, Math.round(after)) };
    return message(model, now, "deferred", { deferred: handle });
  }

  /** A sleeping run looks again (pi-durable's poll phase): still waiting, its turn, or gone. */
  async #poll(inner: any, model: any, handle: any, options: any): Promise<any> {
    const now = this.#now();
    const w = this.#waiters.get(handle.id);
    if (isAborted(options?.signal)) return message(model, now, "aborted", { errorMessage: "Request was aborted" });
    if (!w) return message(model, now, "error", { errorMessage: AGAIN(undefined) });
    w.seenAt = now;
    let held = this.#held.get(w.id);
    const gate = w.key === undefined ? undefined : this.#gates.get(w.key);
    if (!held) {
      // After a restart (nothing remembered). While closed it sleeps on; on its turn the request is rebuilt from the
      // conversation and goes from here (it meets the gate due, and finds out).
      if (gate?.state === "refusing") { this.#forget(w); return message(model, now, "error", { errorMessage: gate.refusal ?? refusalText(gate, "it did not clear") }); }
      if (gate && this.#hours > 0) {
        const stalled = gate.canary !== undefined && gate.canary !== w.id && now - (gate.canarySince ?? 0) >= this.#tuning.canaryStallMs;
        if (gate.until > now || (gate.canary !== undefined && gate.canary !== w.id && !stalled)) { this.#seen(w); return this.#deferred(model, gate, w); }
      }
      const rebuilt = w.conv === undefined ? undefined : await this.#deps.rebuild?.(w.conv).catch((e) => { this.#deps.log("limits: the request was not rebuilt:", String((e as any)?.message ?? e)); return undefined; });
      if (isAborted(options?.signal)) { this.#forget(w); return message(model, this.#now(), "aborted", { errorMessage: "Request was aborted" }); }
      if (!rebuilt || !Array.isArray(rebuilt.context?.messages)) {
        // the generation's own retry sends it again (a new request: it meets the gate due, and finds out)
        this.#forget(w);
        return message(model, now, "error", { errorMessage: AGAIN(gate) });
      }
      held = { model, context: rebuilt.context, options: { ...(rebuilt.sessionId === undefined ? {} : { sessionId: rebuilt.sessionId }), ...(w.reasoning === undefined ? {} : { reasoning: w.reasoning }) } };
      this.#held.set(w.id, held);
    }
    const req = held;
    const opts = { ...req.options, signal: options?.signal, telemetry: options?.telemetry };
    const out = createAssistantMessageEventStream();
    const sending = (async () => {
      if (this.#hours > 0) return this.#request(inner, req.model ?? model, req.context, opts, out, w);
      // waiting was turned off: the remembered request goes as it is
      this.#forget(w);
      return this.#pipe(inner.streamSimple(req.model ?? model, req.context, opts), out);
    })();
    const shown = this.#show(w, out, options?.signal);
    await sending.catch((e) => this.#crash(out, model, e));
    await shown;
    return out.result();
  }

  /** A poll that changed nothing else: its look is written now and then (the file is not written every slice). */
  #seen(w: Waiter): void {
    if (w.savedSeen !== undefined && w.seenAt - w.savedSeen < SEEN_SAVE_MS) return;
    this.#save();
  }

  /**
   * Show the answer `out` streams as its session's running generation, as pi-durable's request phase does (at most every
   * PARTIAL_MS, one write at a time); done once the last write landed, so none lands after the answer is stored.
   */
  async #show(w: Waiter, out: any, signal: AbortSignal | undefined): Promise<void> {
    const write = this.#deps.partial;
    let conv = w.conv;
    let pending: any, timer: ReturnType<typeof setTimeout> | undefined, inFlight: Promise<void> | undefined, stopped = false;
    const flush = () => {
      timer = undefined;
      const partial = pending;
      pending = undefined;
      if (partial === undefined || stopped || conv === undefined || !write || isAborted(signal)) return;
      let copy: any;
      try { copy = JSON.parse(JSON.stringify(partial)); } catch { return; }
      inFlight = write(conv, copy)
        .catch((e) => { if (!isAborted(signal)) this.#deps.log("limits: a partial was not shown:", String((e as any)?.message ?? e)); })
        .finally(() => {
          inFlight = undefined;
          if (pending !== undefined && !stopped) timer = setTimeout(flush, PARTIAL_MS);
        });
    };
    try {
      for await (const event of out) {
        if (event.type === "done" || event.type === "error" || !hasContent(event.partial)) continue;
        if (conv === undefined && w.sessionId !== undefined && this.#deps.conversationOf) conv = await Promise.resolve(this.#deps.conversationOf(w.sessionId)).catch(() => undefined);
        pending = event.partial;
        if (timer === undefined && inFlight === undefined) timer = setTimeout(flush, PARTIAL_MS);
      }
    } finally {
      stopped = true;
      clearTimeout(timer);
      await inFlight;
    }
  }

  /** Stop / Interrupt (the generation's abort handler): the wait is forgotten. */
  #cancel(id: string): void {
    const w = this.#waiters.get(id);
    if (w) this.#forget(w);
  }

  // ---- gates --------------------------------------------------------------------------------------------------------

  /** The waiters parked at a gate. */
  #at(gate: Gate): Waiter[] { return [...this.#waiters.values()].filter((w) => w.key === gate.key); }
  /** The gate a waiter waits at: its shared gate, or (Stage 6.0b) its own backoff. */
  #gateOf(w: Waiter): Gate | undefined { return w.key !== undefined ? this.#gates.get(w.key) : w.retry; }

  /**
   * A waiting request at `gate`: remembered (its request), kept in the file, its session told. At its own backoff
   * (`w.retry`, Stage 6.0b) it is at no shared gate: not in the file, not counted with a gate's waiters.
   */
  #park(gate: Gate, w: Waiter, held: Held): void {
    const first = !this.#waiters.has(w.id);
    const alone = gate === w.retry;
    const wasAt = w.key;
    // (Stage 11.4o) a sleeping run that looked again and waits on at the same gate: only its look changed (#seen)
    const same = !first && !alone && wasAt === gate.key && gate.canary !== w.id;
    if (alone) delete w.key;
    else { w.key = gate.key; w.since ??= gate.since; }
    w.seenAt = this.#now();
    const { signal: _s, telemetry: _t, fetch: _f, onResponse: _o, ...options } = held.options ?? {};
    this.#held.set(w.id, { model: held.model, context: held.context, options });
    if (typeof options.reasoning === "string" && REASONING.test(options.reasoning)) w.reasoning = options.reasoning;
    this.#waiters.set(w.id, w);
    if (gate.canary === w.id) this.#free(gate, w);
    if (same) { this.#seen(w); this.#tell(gate, w); return; }
    if (!alone || wasAt !== undefined) this.#save();
    if (w.conv !== undefined) { this.#changed([w]); this.#tell(gate, w); return; }
    if (!first || w.sessionId === undefined || !this.#deps.conversationOf) { this.#changed(alone ? [w] : this.#at(gate)); return; }
    void Promise.resolve(this.#deps.conversationOf(w.sessionId)).then((conv) => {
      if (conv === undefined || !this.#waiters.has(w.id)) return;
      w.conv = String(conv);
      if (w.key !== undefined) this.#save();
      this.#changed([w]);
      const g = this.#gateOf(w);
      if (g) this.#tell(g, w);
    }, () => {});
  }

  /**
   * (Stage 6.0b, D329) The provider could not continue this request's conversation: it backs off alone (its own gate of
   * scope "request" in `w.retry`, with its own time and tries, apart from the shared gates' `w.since` / `w.tries`), at
   * the backoff steps, at most maxBackoffMs (and the owner's longest wait) and maxTries; past them it refuses (its why).
   */
  #retryAlone(model: any, w: Waiter): Gate {
    const tuning = this.#tuning, now = this.#now();
    const provider = String(model?.provider ?? ""), modelId = String(model?.id ?? "");
    const own: Gate = (w.retry ??= { key: `request:${w.id}`, scope: "request", provider, modelId, kind: "backoff", what: "request", since: now, until: now, tries: 0, state: "waiting" });
    own.tries++;
    const deadline = own.since + Math.min(tuning.maxBackoffMs, this.#hours * 3_600_000);
    const why = own.tries > tuning.maxTries ? triesExhausted(tuning.maxTries) : now >= deadline ? `it did not clear in ${span(now - own.since)}` : undefined;
    if (why !== undefined) {
      own.state = "refusing";
      own.refusal = refusalText(own, why);
      return own;
    }
    const step = Math.max(0, Math.min(own.tries - 1, tuning.backoffMs.length - 1));
    const delay = tuning.backoffMs[step]! * (0.8 + this.#random() * 0.4);
    own.until = Math.min(now + Math.max(Number.isFinite(delay) ? delay : 0, tuning.minWaitMs), deadline);
    own.state = "waiting";
    return own;
  }

  /** A long wait (longWaitMs or more) is told once per wait. */
  #tell(gate: Gate, w: Waiter): void {
    if (w.told || w.conv === undefined || gate.state === "refusing" || gate.until - this.#now() < this.#tuning.longWaitMs) return;
    w.told = true;
    this.#save();
    try { this.#deps.longWait?.(w.conv, this.#view(gate)); } catch { /* a notice that fails changes nothing */ }
  }

  /** The waiter's request is no longer waiting: it went on, ended, or was stopped. */
  #forget(w: Waiter): void {
    this.#held.delete(w.id);
    const gate = w.key === undefined ? undefined : this.#gates.get(w.key);
    if (gate) this.#free(gate, w);
    if (!this.#waiters.delete(w.id)) return;
    delete w.key;
    this.#save();
    this.#changed([w]);
  }

  #changed(ws: Waiter[]): void {
    const convs = [...new Set(ws.map((w) => w.conv).filter((c): c is string => c !== undefined))];
    if (convs.length) try { this.#deps.changed?.(convs); } catch { /* the views follow at their next change */ }
  }

  #accountKey(provider: string): string { return provider; }
  #modelKey(provider: string, modelId: string): string { return `${provider}/${modelId}`; }

  /** When a wait that began at `since` must end: the owner's longest wait for a known reset, less for load with no time. */
  #deadline(gate: Gate): number {
    const max = this.#hours * 3_600_000;
    return gate.since + (gate.kind === "reset" || gate.subscription ? max : Math.min(this.#tuning.maxBackoffMs, max));
  }

  /** The closed gate a request for this model meets: its account's first (none for a gateway's model, D448), then its model's. */
  #closed(model: any): Gate | undefined {
    const provider = String(model?.provider ?? ""), modelId = String(model?.id ?? "");
    const keys = isGatewayLimit(provider, modelId) ? [this.#modelKey(provider, modelId)] : [this.#accountKey(provider), this.#modelKey(provider, modelId)];
    for (const key of keys) {
      const gate = this.#gates.get(key);
      if (!gate) continue;
      // A gate nobody waits at, past its deadline (stopped waits, or one kept from before a restart): the limit may have
      // cleared; one request goes now, and a canary that meets the limit again finds the deadline passed and gives up.
      if (this.#at(gate).length === 0 && gate.state === "waiting" && this.#now() >= this.#deadline(gate)) gate.until = Math.min(gate.until, this.#now());
      return gate;
    }
    return undefined;
  }

  /** A request failed on a limit: open its key's gate (or move it on). A gate that gives up refuses. */
  #limited(model: any, verdict: Extract<Classified, { type: "limit" }>, w: Waiter, held: Gate | undefined, what: LimitWhat): Gate {
    const tuning = this.#tuning, now = this.#now();
    const provider = String(model?.provider ?? ""), modelId = String(model?.id ?? "");
    w.since ??= now;
    const key = verdict.scope === "account" ? this.#accountKey(provider) : this.#modelKey(provider, modelId);
    const owned = held?.canary === w.id ? held : undefined;
    // the scope moved (an overload, then a plan's limit): the old gate opens, its waiters go on to the new one
    if (owned && owned.key !== key) this.#open(owned);
    const manual = owned?.manual === true;
    if (!manual) w.tries++;
    if (owned) delete owned.manual;
    let gate = this.#gates.get(key);
    const jitter = () => tuning.resetJitterMs[0] + this.#random() * (tuning.resetJitterMs[1] - tuning.resetJitterMs[0]);
    // A failure of a request that was out before this gate's canary went says nothing about the canary: it can only move
    // the time on (to a later reset within the deadline).
    if (gate && gate !== owned) {
      if (verdict.subscription) gate.subscription = true;
      if (gate.state !== "refusing" && verdict.resetAt !== undefined) {
        const later = Math.max(verdict.resetAt + jitter(), now + tuning.minWaitMs);
        const far = this.#tooFar(verdict, gate.since, later, now);
        if (far !== undefined) { this.#giveUp(gate, far); return gate; }
        if (later > gate.until) {
          gate.until = later;
          gate.kind = "reset";
          gate.resetAt = verdict.resetAt;
          this.#changed(this.#at(gate));
        }
      }
      this.#save();
      return gate;
    }
    if (!gate) {
      gate = { key, scope: verdict.scope, provider, ...(verdict.scope === "model" ? { modelId } : {}), kind: "backoff", what, since: Math.min(now, w.since, owned?.since ?? now), until: now, tries: 0, state: "waiting" };
      this.#gates.set(key, gate);
      // the provider's own text goes to the owner's log only
      this.#deps.log(`limit at ${key}: ${verdict.reason}`);
    }
    if (!manual) gate.tries++;
    gate.since = Math.min(gate.since, w.since);
    gate.what = what;
    if (gate.canary === w.id || gate.canary === undefined) { delete gate.canary; delete gate.canarySince; }
    if (verdict.subscription) gate.subscription = true;
    const max = this.#hours * 3_600_000;
    let until: number, why: string | undefined;
    if (verdict.resetAt !== undefined) {
      until = Math.max(verdict.resetAt + jitter(), now + tuning.minWaitMs);
      gate.kind = "reset";
      gate.resetAt = verdict.resetAt;
      if (verdict.source !== undefined) gate.source = verdict.source;
      why = this.#tooFar(verdict, gate.since, until, now);
    } else {
      const deadline = gate.since + (gate.subscription ? max : Math.min(tuning.maxBackoffMs, max));
      const step = Math.max(0, Math.min(gate.tries - 1, tuning.backoffMs.length - 1));
      const delay = (gate.subscription ? tuning.subscriptionBackoffMs : tuning.backoffMs[step]!) * (0.8 + this.#random() * 0.4);
      until = Math.min(now + Math.max(delay, tuning.minWaitMs), deadline);
      gate.kind = "backoff";
      delete gate.resetAt;
      delete gate.source;
      if (now >= deadline) why = `it did not clear in ${span(now - gate.since)}`;
    }
    if (why === undefined && !gate.subscription && Math.max(gate.tries, w.tries) > tuning.maxTries) why = triesExhausted(tuning.maxTries);
    if (why !== undefined) { this.#giveUp(gate, why); return gate; }
    gate.until = Number.isFinite(until) ? until : now + tuning.minWaitMs;
    gate.state = "waiting";
    this.#save();
    this.#changed(this.#at(gate));
    return gate;
  }

  /** Why a reset is not waited for: a window of days, or after the owner's longest wait (from `since`). */
  #tooFar(verdict: Extract<Classified, { type: "limit" }>, since: number, until: number, now: number): string | undefined {
    if (verdict.resetAt === undefined) return undefined;
    const max = this.#hours * 3_600_000;
    const resets = `it resets in ${span(verdict.resetAt - now)}${when(verdict.resetAt)}`;
    if (verdict.long) return `${resets}, a limit of days that piayn does not wait for`;
    return until > since + max ? `${resets}, and piayn waits at most ${span(max)}` : undefined;
  }

  /** A gate that will not wait: its requests fail at once, with why, for refuseMs; its waiters fail at their next look. */
  #giveUp(gate: Gate, why: string): void {
    gate.state = "refusing";
    gate.refusal = refusalText(gate, why);
    delete gate.canary;
    gate.until = this.#now() + this.#tuning.refuseMs;
    clearTimeout(gate.timer);
    gate.timer = setTimeout(() => this.#drop(gate), this.#tuning.refuseMs);
    (gate.timer as any).unref?.();
    this.#deps.log(`limit at ${gate.key}: ${gate.refusal}`);
    this.#save();
    this.#changed(this.#at(gate));
  }

  /** The canary got content (or the scope moved): the gate goes; its waiters go on at their next look. */
  #open(gate: Gate): void { if (this.#gates.get(gate.key) === gate) this.#drop(gate); }

  /** The canary failed for another reason, or parked, or was stopped: the next waiter may try. */
  #free(gate: Gate, w: Waiter): void {
    if (gate.canary !== w.id) return;
    delete gate.canary;
    delete gate.canarySince;
    delete gate.manual;
    if (gate.state === "probing") gate.state = "waiting";
    this.#changed(this.#at(gate));
  }

  #drop(gate: Gate): void {
    clearTimeout(gate.timer);
    if (this.#gates.get(gate.key) === gate) this.#gates.delete(gate.key);
    this.#save();
    this.#changed(this.#at(gate));
  }

  /** The owner shortened the wait: each gate's time is cut to its new deadline, one past it gives up. */
  #reconsider(): void {
    const now = this.#now();
    for (const gate of [...this.#gates.values()]) {
      if (gate.state === "refusing") continue;
      const deadline = this.#deadline(gate);
      if (now >= deadline) { if (this.#at(gate).length) this.#giveUp(gate, `it did not clear in ${span(now - gate.since)}`); }
      else if (gate.until > deadline) gate.until = deadline;
    }
  }

  /** Waits nobody looked at for staleMs (their run ended while the server was down), and old unused gates, go. */
  #gc(): void {
    const now = this.#now();
    let gone = false;
    for (const w of [...this.#waiters.values()]) if (now - w.seenAt > this.#tuning.staleMs) { this.#held.delete(w.id); this.#waiters.delete(w.id); gone = true; }
    for (const g of [...this.#gates.values()]) if (g.state !== "refusing" && !this.#at(g).length && now - Math.max(g.until, g.since) > this.#tuning.staleMs) { this.#gates.delete(g.key); gone = true; }
    if (gone) this.#save();
  }

  #view(gate: Gate): WaitView {
    return {
      provider: gate.provider, name: providerName(gate.provider), ...(gate.modelId === undefined ? {} : { modelId: gate.modelId }),
      scope: gate.scope, what: gate.what, kind: gate.kind, since: gate.since, until: gate.until,
      ...(gate.resetAt === undefined ? {} : { resetAt: gate.resetAt }), tries: gate.tries, probing: gate.state === "probing",
      retryAt: gate.manualAt === undefined ? 0 : gate.manualAt + MANUAL_GAP_MS,
    };
  }

  // ---- the file -----------------------------------------------------------------------------------------------------

  #save(): void {
    const file = this.#deps.file;
    if (!file) return;
    const gates = [...this.#gates.values()].map((g) => ({
      key: g.key, scope: g.scope, provider: g.provider, modelId: g.modelId, kind: g.kind, what: g.what, since: g.since, until: g.until,
      resetAt: g.resetAt, source: g.source, subscription: g.subscription, tries: g.tries, state: g.state === "refusing" ? "refusing" : "waiting", refusal: g.refusal, manualAt: g.manualAt,
    }));
    // (a waiter at its own backoff, Stage 6.0b, has no key: not kept, a restart hands it to the generation's retry)
    const waiters = [...this.#waiters.values()].filter((w) => w.key !== undefined).map((w) => { w.savedSeen = w.seenAt; return { id: w.id, key: w.key, conv: w.conv, since: w.since, tries: w.tries, told: w.told, seenAt: w.seenAt, reasoning: w.reasoning }; });
    try {
      writeFileSync(`${file}.tmp`, JSON.stringify({ version: 3, hours: this.#hours, gates, waiters, seen: this.#observed }), { mode: 0o600 });
      renameSync(`${file}.tmp`, file);
    } catch (e) { this.#deps.log("limits not saved:", String((e as any)?.message ?? e)); }
  }

  /**
   * The hours, gates and waiters of the last run. A missing, unreadable or odd file means no limit is known. Version 1
   * (before Stage 6.0a, D328) may hold a Claude Fable limit as the whole sign-in's: its Anthropic gates of the sign-in are
   * dropped, once (the next save is version 2); one canary finds out again, and their waiters send at their next look.
   * Versions 1 and 2 (before Stage 9.5a, D448) may hold a gateway's usage limit (CLIProxyAPI, OpenRouter) as the whole
   * sign-in's: those gates are dropped the same way (the next save is version 3).
   */
  #load(): void {
    const file = this.#deps.file;
    if (!file) return;
    let saved: any;
    try { saved = JSON.parse(readFileSync(file, "utf8")); } catch { return; }
    if (!saved || (saved.version !== 1 && saved.version !== 2 && saved.version !== 3)) return;
    if ((LIMIT_HOURS as readonly number[]).includes(saved.hours)) this.#hours = saved.hours;
    const now = this.#now();
    const text = (v: unknown, max = 300) => (typeof v === "string" && v.length <= max ? v : undefined);
    const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
    for (const each of (Array.isArray(saved.gates) ? saved.gates : []).slice(0, 200)) {
      const key = text(each?.key, 200), provider = text(each?.provider, 100), since = num(each?.since), until = num(each?.until), tries = num(each?.tries);
      if (key === undefined || provider === undefined || since === undefined || until === undefined || tries === undefined) continue;
      if ((each.scope !== "account" && each.scope !== "model") || (each.kind !== "reset" && each.kind !== "backoff")) continue;
      if (this.#hours <= 0 || since > now + 60_000 || since < now - 7 * 86_400_000 || until > since + 25 * 3_600_000) continue;
      const modelId = text(each.modelId, 200);
      if (key !== (each.scope === "account" ? provider : `${provider}/${modelId ?? ""}`)) continue;
      if (saved.version === 1 && provider === "anthropic" && each.scope === "account") continue;
      if (saved.version < 3 && each.scope === "account" && isGatewayLimit(provider, modelId)) continue;
      const refusing = each.state === "refusing";
      if (refusing && until <= now) continue;
      const what: LimitWhat = LIMIT_WHATS.includes(each.what) && each.what !== "request" ? each.what : "rate";
      const gate: Gate = {
        key, scope: each.scope, provider, ...(modelId === undefined ? {} : { modelId }), kind: each.kind, what, since, until,
        ...(num(each.resetAt) === undefined ? {} : { resetAt: num(each.resetAt) }),
        ...(each.source === "header" || each.source === "body" || each.source === "text" ? { source: each.source } : {}),
        ...(each.subscription === true ? { subscription: true as const } : {}),
        ...(num(each.manualAt) === undefined ? {} : { manualAt: num(each.manualAt) }),
        tries, state: refusing ? "refusing" : "waiting",
      };
      if (refusing) {
        gate.refusal = text(each.refusal, 700) ?? refusalText(gate, "it did not clear");
        gate.timer = setTimeout(() => this.#drop(gate), until - now);
        (gate.timer as any).unref?.();
      } else if (now >= this.#deadline(gate)) gate.until = Math.min(gate.until, now);
      this.#gates.set(key, gate);
    }
    for (const each of (Array.isArray(saved.seen) ? saved.seen : []).slice(-SEEN_MAX)) {
      const at = num(each?.at), provider = text(each?.provider, 100), modelId = text(each?.modelId, 200), api = text(each?.api, 100), why = text(each?.why, 400);
      if (at === undefined || provider === undefined || modelId === undefined || api === undefined || why === undefined || (each.decision !== "wait" && each.decision !== "fail")) continue;
      const names = Array.isArray(each.headers) ? each.headers.filter((h: unknown) => typeof h === "string" && /^[a-z0-9-]{1,80}$/.test(h)).slice(0, 40) : [];
      const resets = (Array.isArray(each.resets) ? each.resets : []).filter((r: any) => typeof r?.name === "string" && names.includes(r.name) && num(r.at) !== undefined).map((r: any) => ({ name: r.name, at: r.at })).slice(0, 40);
      this.#observed.push({
        at, provider, modelId, api, headers: names, resets, decision: each.decision, why,
        ...(num(each.status) === undefined ? {} : { status: num(each.status) }), ...(num(each.until) === undefined ? {} : { until: num(each.until) }),
        ...(num(each.resetAt) === undefined ? {} : { resetAt: num(each.resetAt) }),
        ...(LIMIT_WHATS.includes(each.what) ? { what: each.what } : {}),
        ...(each.scope === "account" || each.scope === "model" || each.scope === "request" ? { scope: each.scope } : {}),
        ...((SIM_KINDS as readonly unknown[]).includes(each.simulated) ? { simulated: each.simulated } : {}),
      });
    }
    for (const each of (Array.isArray(saved.waiters) ? saved.waiters : []).slice(0, 1000)) {
      const id = text(each?.id, 200), seenAt = num(each?.seenAt);
      if (id === undefined || !id.startsWith(LIMIT_HANDLE) || seenAt === undefined) continue;
      const key = text(each.key, 200), conv = text(each.conv, 40), since = num(each.since), tries = num(each.tries) ?? 0;
      const reasoning = typeof each.reasoning === "string" && REASONING.test(each.reasoning) ? each.reasoning : undefined;
      if (key === undefined) continue;
      // the server was down meanwhile: its run looks again soon (pi-durable resumes its sleep), counted from now. A waiter
      // whose gate is gone (it opened: its turn; its request may have been streaming) sends its request at that look.
      this.#waiters.set(id, { id, key, ...(conv === undefined ? {} : { conv }), ...(since === undefined ? {} : { since }), tries, ...(each.told === true ? { told: true } : {}), seenAt: Math.max(seenAt, now), ...(reasoning === undefined ? {} : { reasoning }) });
    }
  }
}
