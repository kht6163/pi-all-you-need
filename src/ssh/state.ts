/**
 * The host states (Stage 3.9c, D161; the wiki's SSH remote projects design §5.5): off / idle / connecting / auth /
 * ready / failed / latched, each with the time it was entered (since), a failed one's next try (retryAt, the backoff
 * 2 s, 4 s … 60 s) and a reason. Every change bumps `rev` and goes to the listeners (the SSE `event: ssh` {hosts, rev,
 * boot}, a remote project row's cache in 3.9e). `boot` is random per transport (a browser takes a list from another
 * boot whatever its rev, as for `event: extensions`).
 */
import { randomUUID } from "node:crypto";
import { SSH_FAILED_REASONS, SSH_LIMITS, type SshEvent, type SshHostState, type SshHostStatus, type SshReason } from "./types.ts";
import { stubEnv } from "../stub-env.ts";

/** A failed reason (retried after a backoff) — anything else latches. */
export const isFailedReason = (r: SshReason): boolean => (SSH_FAILED_REASONS as readonly string[]).includes(r);
/** The backoff after the n-th failure in a row (1-based): first, doubling, at most max. */
export const backoffMs = (n: number, first: number = SSH_LIMITS.backoffMs.first): number => Math.min(first * 2 ** Math.max(0, n - 1), SSH_LIMITS.backoffMs.max);
/**
 * (Stage 7.9d, D412) The first backoff: SSH_LIMITS.backoffMs.first (2 s), but a stub server's (PIAYN_STUB=1)
 * PIAYN_SSH_BACKOFF_MS (a positive whole number of ms) when set, so a test whose master drops does not wait 2 s for the
 * next one. Read nowhere else: a server that is not a stub keeps 2 s whatever the variable says (D409's rule).
 */
export function sshBackoffFirstMs(env: Record<string, string | undefined> = process.env): number {
  const v = Number(stubEnv("PIAYN_SSH_BACKOFF_MS", env));
  return Number.isInteger(v) && v > 0 ? v : SSH_LIMITS.backoffMs.first;
}

export type HostStatusFull = SshHostStatus & {
  /** the reason's params (client_too_old {version, min}, os_unsupported {os} …) for the refusal */
  params?: Record<string, unknown>;
  /** failures in a row (the backoff's n) */
  failures: number;
};

export class HostStates {
  private map = new Map<string, HostStatusFull>();
  private listeners = new Set<(s: SshHostStatus) => void>();
  private revNo = 1;
  readonly boot = randomUUID();
  constructor(private now: () => number = Date.now, private firstBackoffMs: number = SSH_LIMITS.backoffMs.first) {}

  get(id: string): HostStatusFull | undefined { return this.map.get(id); }
  /** A host's state (created as `initial` when unknown). */
  ensure(id: string, initial: SshHostState): HostStatusFull {
    let s = this.map.get(id);
    if (!s) { s = { id, state: initial, since: this.now(), failures: 0 }; this.map.set(id, s); this.revNo++; this.emit(s); }
    return s;
  }
  /** Sets a state; a failed one gets its retryAt from the failure count. Emits when anything changed. */
  set(id: string, state: SshHostState, reason?: SshReason, params?: Record<string, unknown>): HostStatusFull {
    const s = this.ensure(id, state);
    if (state === "failed") s.failures++;
    if (state === "ready" || state === "off") s.failures = 0;
    // one reading of the clock for both: retryAt - since is exactly the backoff (Stage 4.7f: two readings a
    // millisecond apart made it 1999 ms now and then)
    const now = this.now();
    const retryAt = state === "failed" ? now + backoffMs(s.failures, this.firstBackoffMs) : undefined;
    const same = s.state === state && s.reason === reason && s.retryAt === retryAt && JSON.stringify(s.params) === JSON.stringify(params);
    if (same) return s;
    s.state = state;
    s.since = now;
    if (reason === undefined) delete s.reason; else s.reason = reason;
    if (retryAt === undefined) delete s.retryAt; else s.retryAt = retryAt;
    if (params === undefined) delete s.params; else s.params = params;
    this.revNo++;
    this.emit(s);
    return s;
  }
  /** Clears the failure count (an owner's [test] or the latch's end: the next failure starts the backoff at 2 s). */
  resetFailures(id: string): void { const s = this.map.get(id); if (s) s.failures = 0; }
  delete(id: string): void { if (this.map.delete(id)) { this.revNo++; this.emit({ id, state: "off", since: this.now() }); } }
  rev(): number { return this.revNo; }
  /** The public view (no params, no counter). */
  view(id: string): SshHostStatus | undefined {
    const s = this.map.get(id);
    return s && { id: s.id, state: s.state, ...(s.reason ? { reason: s.reason } : {}), since: s.since, ...(s.retryAt !== undefined ? { retryAt: s.retryAt } : {}) };
  }
  /** `event: ssh`: the public views, a failed or latched host's params with it (Stage 6.6x, D361: as GET's detail). */
  event(ids: readonly string[]): SshEvent {
    const withParams = (v: SshHostStatus) => { const s = this.map.get(v.id); return s?.params && (s.state === "failed" || s.state === "latched") ? { ...v, params: s.params } : v; };
    return { hosts: ids.map((id) => this.view(id)).filter((x): x is SshHostStatus => !!x).map(withParams), rev: this.revNo, boot: this.boot };
  }
  on(fn: (s: SshHostStatus) => void): () => void { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; }
  private emit(s: Pick<HostStatusFull, "id" | "state" | "since">): void { // (a deleted host's: off, no failures)
    const v = this.view(s.id) ?? { id: s.id, state: s.state, since: s.since };
    for (const fn of this.listeners) { try { fn(v); } catch {} }
  }
}
