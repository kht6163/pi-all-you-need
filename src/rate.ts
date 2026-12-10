/**
 * A rolling time window of takes (Stage 5.5k, review S6): the per-hour and per-minute caps that kept a list of times,
 * dropped the ones out of the window from the front and refused at `max` — the gh read runner's calls and its
 * Enterprise sign-in asks (src/github.ts), the write runner's (src/github-write.ts), pushes and previews (src/push.ts),
 * PR comments (src/pr-comment.ts), SSH config reads (src/features/ssh.ts), a remote MCP server's requests
 * (src/mcp/fetch.ts), each webhook's posts (src/features/webhooks.ts, one window a hook; its HookRate until Stage
 * 11.4n). Each window is where its list was (one per runner, per server, per process: D117's shared budgets stay as
 * shared as they were). Not here: HourlyCap (src/pip.ts, whose list lives in a durable doc).
 * No imports.
 */
export class RollingWindow {
  private times: number[] = [];
  constructor(readonly max: number, readonly windowMs: number) {}
  /** The takes still in the window at `now` (the older ones dropped from the front). */
  count(now: number): number {
    while (this.times.length && now - this.times[0]! >= this.windowMs) this.times.shift();
    return this.times.length;
  }
  /** Whether the window is full at `now` (count >= max). */
  full(now: number): boolean { return this.count(now) >= this.max; }
  /** One more take, at `at`. */
  add(at: number): void { this.times.push(at); }
  /** The take made at `at` given back (the first one at that time), when it is still there. */
  giveBack(at: number): void { const i = this.times.indexOf(at); if (i >= 0) this.times.splice(i, 1); }
  /** Seconds until the oldest take leaves the window, at least 1 (a 429's retryAfter). */
  retryAfterSec(now: number): number { return Math.max(1, Math.ceil((this.times[0]! + this.windowMs - now) / 1000)); }
}
