/**
 * (Stage 11.2a, D565) [Update] and [Restart] "when idle": wait until no work a restart would cut off is going on, then
 * update (or restart) as at once. What is waited for (DrainCounts): conversations at work (a session's run, its
 * subagents', team members' — every live non-background task of the task graph, src/activity.ts workingConversations),
 * running background tasks (src/features/background.ts), a skill install job (src/skills/job.ts).
 *
 * The order is the point: idle first, then the update's git / `bun add`, its check, the restart. Applied first and
 * waited after, the new code on disk and the old in memory would meet (the dynamic imports of src/ load the new files).
 *
 * The race (an idle moment, then a run starts before the update moved the code): once the counts are 0, `hold()` makes
 * every send refused (src/features/drain.ts holdSends: a send gate, SendRefused server_restarting with `until`, which
 * sendMessage asks under the session lock before anything is stored — a person's send is refused, piayn's own (a
 * background task's message, a schedule, a team message) waits for it as for a worktree being made), then the counts are
 * read again: still 0, the run goes; not 0 (a run that started just before the gate, a queued follow-up), the hold goes
 * and the wait goes on.
 *
 * The wait has a limit (DRAIN_MAX_MS): past it nothing is forced — the drain ends ("timeout", with the counts it saw) and
 * the person chooses again (now, or wait again). [Now] skips the wait; [Cancel] ends it. While it waits it holds the
 * restart gate (src/features/about.ts), so another update or restart is refused (409 update_busy / restart_busy).
 * A run that worked restarts the process (the gate and the hold stay until it ends); one that failed (a refused update,
 * a check that failed) lets both go and is told in `last`. State of this process only: a restart forgets it.
 */
import type { RestartGate } from "./features/about.ts";
import type { DrainCounts, DrainKind, DrainView } from "./shared/drain.ts";

export type { DrainCounts, DrainKind, DrainView };
/** The update or restart itself (the route's own, as for "now"): ok means the process restarts. */
export type DrainRun = () => Promise<{ ok: true } | { ok: false; code: string; error: string }>;
/** (Stage 11.8q, D590) The drain's own code: its run threw (drain.failed shows the run's words). */
export const DRAIN_ERRORS = { drain_failed: {} } as const;

/** The longest wait (agent turns of 30–90 minutes are common): then it stops and the person chooses. */
export const DRAIN_MAX_MS = 60 * 60_000;
/** How often the counts are read while waiting. */
export const DRAIN_POLL_MS = 1000;

export const drainTotal = (c: DrainCounts): number => c.sessions + c.background + c.skills;

export type DrainDeps = {
  counts: () => DrainCounts;
  gate: RestartGate;
  /** Refuses every send until the returned function is called. */
  hold: () => () => void;
  log: (line: string) => void;
  onChange?: (v: DrainView) => void;
  now?: () => number;
  maxMs?: number;
  pollMs?: number;
};

type Cur = { kind: DrainKind; tag?: string; since: number; until: number; phase: "waiting" | "applying"; run: DrainRun; force: boolean };

export class Drain {
  private cur: Cur | undefined;
  private last: DrainView["last"];
  private seen: DrainCounts = { sessions: 0, background: 0, skills: 0 };
  private timer: ReturnType<typeof setTimeout> | undefined;
  private closed = false;
  private readonly now: () => number;
  constructor(private d: DrainDeps) { this.now = d.now ?? Date.now; }

  view(): DrainView {
    const counts = this.read();
    const c = this.cur;
    return { counts, ...(c ? { waiting: { kind: c.kind, ...(c.tag ? { tag: c.tag } : {}), since: c.since, until: c.until, phase: c.phase } } : {}), ...(this.last ? { last: this.last } : {}) };
  }
  /** Whether a drain waits or applies now. */
  active(): boolean { return !!this.cur; }
  /**
   * Waits, then `run`: takes the restart gate (undefined when it is held: another update or restart). The first look is
   * at once (nothing at work: the run starts now).
   */
  begin(kind: DrainKind, run: DrainRun, tag?: string): DrainView | undefined {
    if (this.closed || this.cur || !this.d.gate.take(kind)) return undefined;
    const at = this.now();
    this.cur = { kind, ...(tag ? { tag } : {}), since: at, until: at + (this.d.maxMs ?? DRAIN_MAX_MS), phase: "waiting", run, force: false };
    this.last = undefined;
    this.d.log(`${kind}${tag ? ` ${tag}` : ""}: waiting until no work is going on (at most ${Math.round((this.d.maxMs ?? DRAIN_MAX_MS) / 60_000)} min)`);
    this.push();
    this.schedule(0);
    return this.view();
  }
  /** [Now]: the waiting one goes at once. False: none waits (or it applies already). */
  goNow(): boolean {
    const c = this.cur;
    if (!c || c.phase !== "waiting") return false;
    c.force = true;
    this.d.log(`${c.kind}: the wait was skipped ([Now])`);
    this.schedule(0);
    return true;
  }
  /** [Cancel]: the waiting one ends, nothing done. False: none waits (one that applies cannot be cancelled). */
  cancel(): boolean {
    const c = this.cur;
    if (!c || c.phase !== "waiting") return false;
    this.end("cancelled", this.read());
    return true;
  }
  /** The server stops: no more looks (the gate goes with the process). */
  close(): void { this.closed = true; clearTimeout(this.timer); this.timer = undefined; }

  private read(): DrainCounts {
    try {
      const c = this.d.counts();
      return { sessions: c.sessions | 0, background: c.background | 0, skills: c.skills | 0 };
    } catch { return { sessions: 0, background: 0, skills: 1 }; } // (unreadable: counted as at work)
  }
  private schedule(ms: number) {
    if (this.closed) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.timer = undefined; void this.tick(); }, ms);
  }
  private push() {
    try { this.d.onChange?.(this.view()); } catch { /* its own */ }
  }
  private end(why: "timeout" | "cancelled" | "failed", counts?: DrainCounts, code?: string, error?: string) {
    const c = this.cur!;
    clearTimeout(this.timer);
    this.timer = undefined;
    this.cur = undefined;
    this.last = { kind: c.kind, ...(c.tag ? { tag: c.tag } : {}), at: this.now(), why, ...(counts ? { counts } : {}), ...(code ? { code } : {}), ...(error ? { error: error.slice(0, 500) } : {}) };
    this.d.gate.release();
    this.d.log(`${c.kind}: the wait ended (${why}${code ? ` ${code}` : ""})${counts ? `: ${counts.sessions} conversation(s), ${counts.background} background task(s), ${counts.skills} skill job(s) at work` : ""}`);
    this.push();
  }
  private async tick(): Promise<void> {
    const c = this.cur;
    if (!c || c.phase !== "waiting" || this.closed) return;
    const counts = this.read();
    const changed = counts.sessions !== this.seen.sessions || counts.background !== this.seen.background || counts.skills !== this.seen.skills;
    this.seen = counts;
    if (!c.force && drainTotal(counts) > 0) {
      if (this.now() >= c.until) { this.end("timeout", counts); return; }
      if (changed) this.push();
      this.schedule(this.d.pollMs ?? DRAIN_POLL_MS);
      return;
    }
    // idle (or [Now]): sends stop, then a second look (a run that started a moment ago, a queued follow-up)
    const release = this.d.hold();
    const again = this.read();
    if (!c.force && drainTotal(again) > 0) {
      release();
      this.seen = again;
      this.push();
      this.schedule(this.d.pollMs ?? DRAIN_POLL_MS);
      return;
    }
    c.phase = "applying";
    this.push();
    let r: Awaited<ReturnType<DrainRun>>;
    try { r = await c.run(); } catch (e: any) { r = { ok: false, code: "drain_failed", error: String(e?.message ?? e) }; }
    if (r.ok) return; // the process restarts: the gate and the hold stay until it ends
    release();
    this.end("failed", undefined, r.code, r.error);
  }
}
