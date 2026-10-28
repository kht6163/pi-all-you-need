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
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import { isContextOverflow } from "@earendil-works/pi-ai/utils/overflow";
import { classify, type Classified, responseFacts, type ResponseFacts, type Scope, type Source } from "./limits.ts";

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

/** What kind of limit, for the words the browser shows (never the provider's own text). */
export type LimitWhat = "usage" | "rate" | "overload";

/** What a session's waiting line shows (GET /state `limit`, the `limit` event). Numbers and fixed words only. */
export type WaitView = {
  provider: string;
  /** The provider as people know it (Claude, ChatGPT, ...). */
  name: string;
  modelId?: string;
  scope: Scope;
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

type Gate = {
  key: string;
  scope: Scope;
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

/** What a limit is, in fixed words: the plan's usage, the rate, or a provider that is overloaded. */
function whatOf(verdict: { scope: Scope; reason: string }): LimitWhat {
  if (verdict.scope === "account") return "usage";
  return /overload|unavailable|busy|capacity|high demand|\b5\d\d\b/i.test(verdict.reason) ? "overload" : "rate";
}
/** The gate's fixed English wording (errors, the log): never the provider's text. */
function describe(gate: { provider: string; what: LimitWhat }): string {
  const name = providerName(gate.provider);
  return gate.what === "usage" ? `${name}'s usage limit` : gate.what === "overload" ? `${name} is overloaded` : `${name}'s rate limit`;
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

  /** The wait a session's run is in (not one a gate refuses), for its waiting line. */
  waitFor(conv: string): WaitView | undefined {
    this.#gc();
    for (const w of this.#waiters.values()) {
      if (w.conv !== String(conv) || w.key === undefined) continue;
      const gate = this.#gates.get(w.key);
      if (gate && gate.state !== "refusing") return this.#view(gate);
    }
    return undefined;
  }
  /** Every session in a wait, with when its next request goes out. */
  waits(): Map<string, number> {
    this.#gc();
    const out = new Map<string, number>();
    for (const w of this.#waiters.values()) {
      const gate = w.key === undefined ? undefined : this.#gates.get(w.key);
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
      if (w.conv !== String(conv) || w.key === undefined) continue;
      const gate = this.#gates.get(w.key);
      if (!gate || gate.state === "refusing") continue;
      const now = this.#now();
      if (gate.state !== "waiting" || now - (gate.manualAt ?? -Infinity) < MANUAL_GAP_MS) return "soon";
      gate.until = now;
      gate.manualAt = now;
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
      const verdict = classify({ provider: String(model?.provider ?? ""), message: attempt.message.errorMessage ?? "", facts: attempt.facts, now: this.#now(), contextOverflow: isContextOverflow(attempt.message) });
      if (verdict.type === "other" || isAborted(signal)) {
        if (canary) this.#free(canary, w);
        this.#forget(w);
        return this.#flush(attempt, out);
      }
      const limited = this.#limited(model, verdict, w, canary);
      if (limited.state === "refusing") {
        this.#forget(w);
        const provider = String(attempt.message.errorMessage ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
        return this.#flush(attempt, out, `${limited.refusal ?? refusalText(limited, "it did not clear")}${provider ? ` Provider: ${provider}` : ""}`);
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
  async #attempt(inner: any, model: any, context: any, options: any, out: any, onContent: () => void): Promise<{ type: "done" } | { type: "failed"; message: any; held: any[]; facts: ResponseFacts | undefined }> {
    let facts: ResponseFacts | undefined;
    const record = (status: number, headers: any) => {
      try {
        const h = headers && typeof headers.forEach === "function" ? headers : { forEach: (f: (v: string, k: string) => void) => { for (const [k, v] of Object.entries(headers ?? {})) f(String(v), k); } };
        facts = responseFacts(status, h);
      } catch { /* a response we cannot read tells nothing */ }
    };
    const base = options?.fetch;
    const fetchRecording = async (input: any, init: any) => {
      const response = await (base ?? globalThis.fetch)(input, init);
      record(response.status, response.headers);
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

  /** A waiting request at `gate`: remembered (its request), kept in the file, its session told. */
  #park(gate: Gate, w: Waiter, held: Held): void {
    const first = !this.#waiters.has(w.id);
    w.key = gate.key;
    w.seenAt = this.#now();
    w.since ??= gate.since;
    const { signal: _s, telemetry: _t, fetch: _f, onResponse: _o, ...options } = held.options ?? {};
    this.#held.set(w.id, { model: held.model, context: held.context, options });
    if (typeof options.reasoning === "string" && REASONING.test(options.reasoning)) w.reasoning = options.reasoning;
    this.#waiters.set(w.id, w);
    if (gate.canary === w.id) this.#free(gate, w);
    this.#save();
    if (w.conv !== undefined) { this.#changed([w]); this.#tell(gate, w); return; }
    if (!first || w.sessionId === undefined || !this.#deps.conversationOf) { this.#changed(this.#at(gate)); return; }
    void Promise.resolve(this.#deps.conversationOf(w.sessionId)).then((conv) => {
      if (conv === undefined || !this.#waiters.has(w.id)) return;
      w.conv = String(conv);
      this.#save();
      this.#changed([w]);
      const g = w.key === undefined ? undefined : this.#gates.get(w.key);
      if (g) this.#tell(g, w);
    }, () => {});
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

  /** The closed gate a request for this model meets: its account's first, then its model's. */
  #closed(model: any): Gate | undefined {
    for (const key of [this.#accountKey(String(model?.provider ?? "")), this.#modelKey(String(model?.provider ?? ""), String(model?.id ?? ""))]) {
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
  #limited(model: any, verdict: Extract<Classified, { type: "limit" }>, w: Waiter, held: Gate | undefined): Gate {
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
      gate = { key, scope: verdict.scope, provider, ...(verdict.scope === "model" ? { modelId } : {}), kind: "backoff", what: whatOf(verdict), since: Math.min(now, w.since, owned?.since ?? now), until: now, tries: 0, state: "waiting" };
      this.#gates.set(key, gate);
      // the provider's own text goes to the owner's log only
      this.#deps.log(`limit at ${key}: ${verdict.reason}`);
    }
    if (!manual) gate.tries++;
    gate.since = Math.min(gate.since, w.since);
    gate.what = whatOf(verdict);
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
    if (why === undefined && !gate.subscription && Math.max(gate.tries, w.tries) > tuning.maxTries) why = `it did not clear after ${tuning.maxTries} tries`;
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
    const waiters = [...this.#waiters.values()].map((w) => { w.savedSeen = w.seenAt; return { id: w.id, key: w.key, conv: w.conv, since: w.since, tries: w.tries, told: w.told, seenAt: w.seenAt, reasoning: w.reasoning }; });
    try {
      writeFileSync(`${file}.tmp`, JSON.stringify({ version: 1, hours: this.#hours, gates, waiters }), { mode: 0o600 });
      renameSync(`${file}.tmp`, file);
    } catch (e) { this.#deps.log("limits not saved:", String((e as any)?.message ?? e)); }
  }

  /** The hours, gates and waiters of the last run. A missing, unreadable or odd file means no limit is known. */
  #load(): void {
    const file = this.#deps.file;
    if (!file) return;
    let saved: any;
    try { saved = JSON.parse(readFileSync(file, "utf8")); } catch { return; }
    if (!saved || saved.version !== 1) return;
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
      const refusing = each.state === "refusing";
      if (refusing && until <= now) continue;
      const what: LimitWhat = each.what === "usage" || each.what === "overload" ? each.what : "rate";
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
