// Sign-in flows for built-in providers (API key and OAuth), driven over HTTP polling. pi-ai's AuthInteraction is bridged
// to an event list the browser polls: prompts become `{kind: "prompt", promptId, ...}` events answered by
// answer(flowId, promptId, value); notifications become `{kind: "event", ...}`. One flow per server (single user; also
// bounds the OAuth callback ports in use). Text is display-masked; URLs are validated instead (masking could break PKCE
// or state parameters). Answers never appear in events, logs or errors. Logs: "login start <provider> <type>",
// "login done <provider> <type>", "login failed <provider> <code>", "login bad_event <provider> <event type>".
import { randomBytes } from "node:crypto";
import type { AuthEvent, AuthPrompt, AuthType, Credential, LoginOptions, MutableModels } from "@earendil-works/pi-ai";
import { ModelsError } from "@earendil-works/pi-ai/models";
import { LoginError } from "./credentials.ts";
import { refuse } from "./refusal.ts";
import { clipMasked, containsKnownSecret, errLine, maskAll, maskClip, MIN_SECRET_LENGTH } from "./mask.ts";
import { HIDDEN_PROVIDERS, MAX_DEPLOYMENT_MAP, validSecretAnswer, validTextAnswer, type ProviderDirectory } from "./registry.ts";

type Log = (...a: unknown[]) => void;

export const FLOW_MS = 10 * 60_000;
export const IDLE_MS = 120_000;
export const KEEP_MS = 60_000;
export const MAX_URL = 4096;
export const MAX_MANUAL_CODE = 4096;
export const DETAIL_MAX = 300;
/** A select option a remote browser can complete (the loopback callback lives on the server). */
export const REMOTE_FRIENDLY = /headless|device|copy code|manual/i;
export const FLOW_ID = /^[0-9a-f]{32}$/;

export type PromptEvent = {
  seq: number; kind: "prompt"; promptId: string; type: AuthPrompt["type"]; message: string; placeholder?: string;
  options?: { id: string; label: string; description?: string }[];
  /** The option id to suggest when the browser is on another device. */
  recommended?: string;
};
type Notice =
  | { type: "info"; message: string; links?: { url: string; label?: string }[] }
  | { type: "auth_url"; url: string; instructions?: string }
  | { type: "device_code"; userCode: string; verificationUri: string; intervalSeconds?: number; expiresInSeconds?: number }
  | { type: "progress"; message: string };
export type NoticeEvent = { seq: number; kind: "event" } & Notice;
export type FlowEvent = PromptEvent | NoticeEvent;
export type FlowState = "running" | "done" | "failed";
export type FlowSnapshot = {
  flowId: string; state: FlowState; provider: string; type: AuthType; seq: number; events: FlowEvent[]; pending?: string;
  error?: { code: string; detail: string }; defaultSet?: boolean; warnings?: string[];
};

type Pending = { promptId: string; prompt: AuthPrompt; resolve: (v: string) => void; reject: (e: unknown) => void };
type Flow = {
  id: string; providerId: string; type: AuthType; seq: number; events: FlowEvent[]; pending?: Pending; state: FlowState;
  error?: { code: string; detail: string }; defaultSet?: boolean; warnings?: string[];
  startedAt: number; lastPollAt: number; ac: AbortController;
  cancelled: boolean; timedOut: boolean; answers: string[]; waiters: Set<() => void>; timers: ReturnType<typeof setTimeout>[];
};

export type LoginFlowsOptions = {
  models: MutableModels;
  directory?: ProviderDirectory;
  log?: Log;
  getDeviceId?: () => string;
  agentName?: string;
  /** After a successful sign-in (Phase 2: set the first default model). */
  onSuccess?: (providerId: string, type: AuthType) => Promise<{ defaultSet?: boolean } | void> | { defaultSet?: boolean } | void;
  flowMs?: number; idleMs?: number; keepMs?: number;
  now?: () => number;
};

/** A notification URL is sent as is: https (or the localhost loopback note), at most 4 KB, holding no known secret. */
export function safeEventUrl(u: unknown): boolean {
  if (typeof u !== "string" || u.length > MAX_URL || containsKnownSecret(u)) return false;
  let url: URL;
  try { url = new URL(u); } catch { return false; }
  if (url.protocol === "https:") return true;
  return url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1");
}

/** Masks first, then cuts: cutting first would leave the head of a known secret that crosses the cut unrecognisable. */
const maskText = (v: unknown, max = 2000) => (typeof v === "string" ? maskClip(v, max) : undefined);
const bounded = (n: unknown) => (typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 86_400 ? n : undefined);

export class LoginFlows {
  private flows = new Map<string, Flow>();
  private readonly o: LoginFlowsOptions;
  private readonly log: Log;
  private readonly now: () => number;
  private readonly flowMs: number;
  private readonly idleMs: number;
  private readonly keepMs: number;

  constructor(o: LoginFlowsOptions) {
    this.o = o;
    this.log = o.log ?? (() => {});
    this.now = o.now ?? Date.now;
    this.flowMs = o.flowMs ?? FLOW_MS;
    this.idleMs = o.idleMs ?? IDLE_MS;
    this.keepMs = o.keepMs ?? KEEP_MS;
  }

  /** The running flow's id, if any. */
  running(): string | undefined {
    for (const f of this.flows.values()) if (f.state === "running") return f.id;
    return undefined;
  }

  /** Starts a sign-in. Throws LoginError unknown_provider / login_unsupported / login_busy. */
  start(providerId: string, type: AuthType | string): { flowId: string } {
    const p = HIDDEN_PROVIDERS.includes(providerId) ? undefined : this.o.models.getProvider(providerId);
    if (!p) throw refuse(LoginError, "unknown_provider", "Unknown provider");
    const supported = type === "oauth" ? !!p.auth.oauth : type === "api_key" ? !!p.auth.apiKey?.login : false;
    if (!supported) throw refuse(LoginError, "login_unsupported", "This provider does not support that sign-in method");
    if (this.running()) throw refuse(LoginError, "login_busy", "Another sign-in is in progress");
    const t = this.now();
    const flow: Flow = {
      id: randomBytes(16).toString("hex"), providerId, type: type as AuthType, seq: 0, events: [], state: "running",
      startedAt: t, lastPollAt: t, ac: new AbortController(), cancelled: false, timedOut: false, answers: [], waiters: new Set(), timers: [],
    };
    this.flows.set(flow.id, flow);
    this.log(`login start ${providerId} ${type}`);
    const total = setTimeout(() => { if (flow.state === "running") { flow.timedOut = true; flow.ac.abort(refuse(LoginError, "login_timeout", "login_timeout")); } }, this.flowMs);
    const idleEvery = Math.max(10, Math.min(5000, Math.floor(this.idleMs / 4)));
    const idle = setInterval(() => {
      if (flow.state !== "running") return clearInterval(idle);
      if (this.now() - flow.lastPollAt > this.idleMs) { flow.cancelled = true; flow.ac.abort(refuse(LoginError, "login_cancelled", "login_cancelled")); }
    }, idleEvery);
    for (const tm of [total, idle]) (tm as any).unref?.();
    flow.timers.push(total, idle as any);
    flow.ac.signal.addEventListener("abort", () => {
      const pend = flow.pending;
      if (pend) { flow.pending = undefined; pend.reject(flow.ac.signal.reason); this.changed(flow); }
    }, { once: true });
    const options: LoginOptions = { agentName: this.o.agentName ?? "piayn", ...(this.o.getDeviceId ? { getDeviceId: this.o.getDeviceId } : {}) };
    void this.o.models.login(providerId, flow.type, { signal: flow.ac.signal, prompt: (pr) => this.prompt(flow, pr), notify: (e) => this.notify(flow, e) }, options)
      .then((cred) => this.succeed(flow, cred), (e) => this.fail(flow, e));
    return { flowId: flow.id };
  }

  private changed(flow: Flow) {
    const ws = [...flow.waiters];
    flow.waiters.clear();
    for (const w of ws) w();
  }
  private push(flow: Flow, ev: Omit<PromptEvent, "seq"> | ({ kind: "event" } & Notice)) {
    flow.seq++;
    flow.events.push({ ...(ev as any), seq: flow.seq });
    this.changed(flow);
  }

  private prompt(flow: Flow, p: AuthPrompt): Promise<string> {
    if (flow.state !== "running" || flow.ac.signal.aborted) return Promise.reject(flow.ac.signal.reason ?? refuse(LoginError, "flow_gone", "flow_gone"));
    if (p.signal?.aborted) return Promise.reject(p.signal.reason);
    return new Promise<string>((resolve, reject) => {
      const promptId = randomBytes(8).toString("hex");
      const done = () => p.signal?.removeEventListener("abort", onPromptAbort);
      const pend: Pending = { promptId, prompt: p, resolve: (v) => { done(); resolve(v); }, reject: (e) => { done(); reject(e); } };
      // A callback won the race (e.g. the OAuth redirect reached the loopback server): drop the prompt.
      const onPromptAbort = () => { if (flow.pending === pend) { flow.pending = undefined; this.changed(flow); } reject(p.signal!.reason); };
      p.signal?.addEventListener("abort", onPromptAbort, { once: true });
      if (flow.pending) flow.pending.reject(refuse(LoginError, "prompt_gone", "prompt_gone")); // pi-ai prompts one at a time; never two pending
      flow.pending = pend;
      const ev: Omit<PromptEvent, "seq"> = { kind: "prompt", promptId, type: p.type, message: maskText(p.message) ?? "" };
      if ("placeholder" in p && typeof p.placeholder === "string") ev.placeholder = maskText(p.placeholder, 200);
      if (p.type === "select") {
        ev.options = p.options.map((o) => ({ id: String(o.id), label: maskText(o.label, 200) ?? "", ...(o.description ? { description: maskText(o.description, 500) } : {}) }));
        const rec = p.options.find((o) => REMOTE_FRIENDLY.test(o.id) || REMOTE_FRIENDLY.test(o.label));
        if (rec) ev.recommended = rec.id;
      }
      this.push(flow, ev);
    });
  }

  private notify(flow: Flow, e: AuthEvent) {
    if (flow.state !== "running") return;
    const drop = () => this.log(`login bad_event ${flow.providerId} ${String((e as any)?.type ?? "?").slice(0, 32)}`);
    switch (e?.type) {
      case "info": {
        const links = e.links?.map((l) => ({ url: l.url, ...(l.label ? { label: maskText(l.label, 200) } : {}) }));
        if (links?.some((l) => !safeEventUrl(l.url))) return drop();
        return this.push(flow, { kind: "event", type: "info", message: maskText(e.message) ?? "", ...(links?.length ? { links } : {}) });
      }
      case "auth_url":
        if (!safeEventUrl(e.url)) return drop();
        return this.push(flow, { kind: "event", type: "auth_url", url: e.url, ...(e.instructions ? { instructions: maskText(e.instructions) } : {}) });
      case "device_code":
        if (!safeEventUrl(e.verificationUri) || typeof e.userCode !== "string" || e.userCode.length > 64) return drop();
        return this.push(flow, {
          kind: "event", type: "device_code", userCode: maskAll(e.userCode), verificationUri: e.verificationUri,
          ...(bounded(e.intervalSeconds) !== undefined ? { intervalSeconds: bounded(e.intervalSeconds) } : {}),
          ...(bounded(e.expiresInSeconds) !== undefined ? { expiresInSeconds: bounded(e.expiresInSeconds) } : {}),
        });
      case "progress":
        return this.push(flow, { kind: "event", type: "progress", message: maskText(e.message) ?? "" });
      default:
        return drop();
    }
  }

  private finish(flow: Flow) {
    for (const t of flow.timers) clearTimeout(t as any), clearInterval(t as any);
    flow.timers = [];
    flow.answers = [];
    flow.pending = undefined;
    const keep = setTimeout(() => { if (this.flows.get(flow.id) === flow) this.flows.delete(flow.id); }, this.keepMs);
    (keep as any).unref?.();
    this.changed(flow);
  }

  private async succeed(flow: Flow, cred: Credential) {
    if (cred?.type === "api_key" && typeof cred.key === "string" && cred.key.length < MIN_SECRET_LENGTH) flow.warnings = ["short_key"];
    const d = this.o.directory;
    if (d) {
      d.markSignedIn(flow.providerId);
      if (cred?.type === "oauth") void d.checkOne(flow.providerId).catch(() => {});
    }
    try {
      const r = await this.o.onSuccess?.(flow.providerId, flow.type);
      if (r && r.defaultSet) flow.defaultSet = true;
    } catch (e: any) {
      this.log(`login onSuccess failed ${flow.providerId}: ${errLine(e, DETAIL_MAX)}`);
    }
    flow.state = "done";
    this.log(`login done ${flow.providerId} ${flow.type}`);
    this.finish(flow);
  }

  private fail(flow: Flow, e: unknown) {
    const code = this.classify(flow, e);
    let detail = maskClip(String((e as any)?.message ?? e ?? ""), 4 * DETAIL_MAX);
    for (const a of flow.answers) if (a.length >= 4) detail = detail.split(a).join("[answer]");
    flow.error = { code, detail: clipMasked(detail, DETAIL_MAX) }; // (Stage 6.2n, D345: no marker or pair split)
    flow.state = "failed";
    this.log(`login failed ${flow.providerId} ${code}`);
    this.finish(flow);
  }

  private classify(flow: Flow, e: unknown): string {
    if (flow.cancelled) return "login_cancelled";
    if (flow.timedOut) return "login_timeout";
    const coded = (x: unknown) => (x instanceof LoginError ? x.code : undefined);
    const own = coded(e) ?? (e instanceof ModelsError ? coded((e as any).cause) : undefined);
    if (own) return own;
    const msg = String((e as any)?.message ?? e ?? "");
    // pi-ai's openai-chatgpt rewrites EADDRINUSE as "Port 1455 is in use, ..." (no code, no cause).
    const portBusy = (x: any) => x?.code === "EADDRINUSE" || /EADDRINUSE|\bport \d+ is (?:already )?in use\b/i.test(String(x?.message ?? ""));
    if (/EADDRINUSE|\bport \d+ is (?:already )?in use\b/i.test(msg) || portBusy(e) || portBusy((e as any)?.cause)) return "oauth_port_in_use";
    if ((e as any)?.name === "TimeoutError") return "login_timeout";
    if (e instanceof ModelsError && e.code === "auth" && /Credential store/.test(msg)) return "credentials_fs";
    return "login_failed";
  }

  private get(flowId: string): Flow {
    const f = typeof flowId === "string" && FLOW_ID.test(flowId) ? this.flows.get(flowId) : undefined;
    if (!f) throw refuse(LoginError, "flow_gone", "This sign-in has ended");
    return f;
  }

  /** The flow's state and the events after `after` (marks the flow as polled). Throws flow_gone. */
  snapshot(flowId: string, after = 0): FlowSnapshot {
    const f = this.get(flowId);
    f.lastPollAt = this.now();
    return {
      flowId: f.id, state: f.state, provider: f.providerId, type: f.type, seq: f.seq,
      events: f.events.filter((e) => e.seq > after),
      ...(f.pending ? { pending: f.pending.promptId } : {}),
      ...(f.error ? { error: f.error } : {}),
      ...(f.defaultSet ? { defaultSet: true } : {}),
      ...(f.warnings ? { warnings: f.warnings } : {}),
    };
  }

  /** Long poll: resolves when events after `after` exist, the flow is no longer running, or after `ms`. */
  async wait(flowId: string, after = 0, ms = 25_000): Promise<FlowSnapshot> {
    const f = this.get(flowId);
    f.lastPollAt = this.now();
    if (f.state === "running" && f.seq <= after) {
      await new Promise<void>((res) => {
        const t = setTimeout(() => { f.waiters.delete(wake); res(); }, ms);
        const wake = () => { clearTimeout(t); res(); };
        f.waiters.add(wake);
      });
    }
    return this.snapshot(flowId, after);
  }

  /**
   * Answers the pending prompt. Throws flow_gone, prompt_gone, empty_answer (secret, manual_code, select) or
   * bad_answer (shape: secret = printable ASCII without whitespace up to 8192; text without control characters;
   * manual_code up to 4096; select = an offered id).
   */
  answer(flowId: string, promptId: string, value: unknown): void {
    const f = this.get(flowId);
    f.lastPollAt = this.now();
    const pend = f.pending;
    if (f.state !== "running" || !pend || pend.promptId !== promptId) throw refuse(LoginError, "prompt_gone", "That step was already answered");
    if (typeof value !== "string") throw refuse(LoginError, "bad_answer", "The value is not valid");
    const p = pend.prompt;
    if (value === "" && p.type !== "text") throw refuse(LoginError, "empty_answer", "Enter a value");
    let ok: boolean;
    let v = value;
    switch (p.type) {
      case "secret": ok = validSecretAnswer(v); break;
      case "text": ok = validTextAnswer(v, MAX_DEPLOYMENT_MAP); break;
      case "manual_code": v = v.trim(); ok = v.length >= 1 && v.length <= MAX_MANUAL_CODE && !/[\x00-\x1f\x7f]/.test(v); break;
      case "select": ok = p.options.some((o) => o.id === v); break;
      default: ok = false;
    }
    if (!ok) throw refuse(LoginError, "bad_answer", "The value is not valid");
    if (p.type !== "select") f.answers.push(v);
    f.pending = undefined;
    pend.resolve(v);
    this.changed(f);
  }

  /** Aborts the flow (pi-ai closes its callback server, freeing the port). Throws flow_gone. Idempotent. */
  cancel(flowId: string): void {
    const f = this.get(flowId);
    if (f.state !== "running") return;
    f.cancelled = true;
    f.ac.abort(refuse(LoginError, "login_cancelled", "login_cancelled"));
  }

  /** Cancels every running flow (server shutdown). */
  close(): void {
    for (const f of this.flows.values()) if (f.state === "running") { f.cancelled = true; f.ac.abort(refuse(LoginError, "login_cancelled", "login_cancelled")); }
  }
}
