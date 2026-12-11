// (Stage 10.9g, D541; after pi-pocket (MIT) 0.33 a0bb2a90 / dc30b62e #493 and 08cbb2c2 #507) A background task that
// prints nothing but works (a build, a computation, a `--silent` test run) is not quiet: its quiet limit
// (src/background.ts QuietWatch) counts again while its processes use CPU.
// - One look for the whole server: while at least one task has a quiet limit, ONE asynchronous ps
//   (src/platform/proc.ts psCpuAsync: 5 s, 16 MiB at most; never a synchronous ps, never at a spawn) every
//   min(BG_CPU_LOOK_MS, the shortest limit / 4) (at least BG_CPU_MIN_LOOK_MS) serves every task; none: no timer, no ps.
// - A task's processes: its process group (it leads one: spawnLong, spawned detached), everything below them by the
//   parent PID (`timeout 600 make` makes a group of its own), and what the lifeline saw below its shell (its pidfile's
//   .seen, src/lifeline.ts: a child that left the group and whose parent ended since; its start must still match).
//   src/ssh/remote-tree.ts treeOf finds them, as the reaper does. The PIAYN_RUN marker is the server's, the same in every
//   command (src/project-runner.ts), so it names no task: not used here.
// - Its CPU: what each of them used since the look before (a process new since then: all it used), added up as a
//   counter that only grows. At work: since the oldest look kept (looks of the last BG_CPU_WINDOW_MS) it grew by
//   BG_CPU_SHARE of a core and by BG_CPU_MIN_S at least. pi-pocket's share is a fifteenth of a core over 15 s; Linux
//   ps prints whole seconds, so a 15 s window would take a process ticking over one second for a working one (1 s is a
//   fifteenth of 15 s): the window is 30 s and the least growth 2 s, still a fifteenth of a core (2 s in 30 s), and
//   one second of rounding never makes it alone.
// - Before a stop for quiet one more look (when the last is BG_CPU_FRESH_MS old or more), so the last seconds count.
// - A look that fails (no ps, it did not finish, a partial table) or a task whose process' time did not read changes
//   nothing: the quiet limit goes by its output, as it did before.
import { readFileSync } from "node:fs";
import { readSeen } from "./reap.ts";
import { treeOf } from "./ssh/remote-tree.ts";
import { psCpuAsync, type CpuTable } from "./platform/proc.ts";
import { stubEnv } from "./stub-env.ts";

/** The longest time between two looks (ms; pi-pocket's CPU_LOOK_MS). */
export const BG_CPU_LOOK_MS = 15_000;
/** The shortest (ms: a tests' quiet limit of a few seconds). */
export const BG_CPU_MIN_LOOK_MS = 200;
/** The share of one core a task at work uses (pi-pocket's CPU_SHARE). */
export const BG_CPU_SHARE = 1 / 15;
/** The window its use is measured over (ms) and the least growth that counts (s): see the head comment. */
export const BG_CPU_WINDOW_MS = 30_000;
export const BG_CPU_MIN_S = 2;
/** A look this recent serves the check before a stop (ms; pi-pocket's min(1000, its period)). */
export const BG_CPU_FRESH_MS = 1000;

/**
 * (Stage 11.8i) A test server's knob (PIAYN_STUB=1 only): PIAYN_BG_CPU_ADD names a JSON file `{"<pid>": s}` whose seconds
 * are added to ps' time of those processes (one whose time read) — the HTTP tests say what CPU a process used, whatever
 * the machine gives it; the table, the groups and the .seen stay ps' own. A file that does not read adds nothing.
 */
export function stubCpu(r: CpuTable | { why: string }, env: NodeJS.ProcessEnv = process.env): CpuTable | { why: string } {
  const file = stubEnv("PIAYN_BG_CPU_ADD", env);
  if (!file || "why" in r) return r;
  let add: Record<string, unknown>;
  try { add = JSON.parse(readFileSync(file, "utf8")); } catch { return r; }
  for (const [pid, s] of Object.entries(add ?? {})) {
    const was = r.cpu.get(Number(pid));
    if (was !== undefined && typeof s === "number") r.cpu.set(Number(pid), was + s);
  }
  return r;
}

/** A task the looks follow: its leader's PID (its group's id), its quiet limit, its pidfile (for the .seen). */
export type CpuJob = { pid: number; quietMs: number; pidfile?: string };
type Followed = CpuJob & {
  onBusy: () => void;
  /** PID -> [start, CPU s] at the last look; undefined before the first. */
  prev?: Map<number, [string, number]>;
  /** What it used since it was first looked at (s), and the looks of the window: [when, used]. */
  used: number;
  marks: [number, number][];
  /** Whether the last look found it at work. */
  busy: boolean;
};
export type BgCpuOpts = {
  /** One table (tests: a fake); a failure is `{ why }`. */
  look?: () => Promise<CpuTable | { why: string }>;
  now?: () => number;
  /** false: no timer (tests call look()). */
  timer?: boolean;
  /** A failed look, said once until a look works again. */
  log?: (line: string) => void;
  /** The server's PID (treeOf never takes it nor its ancestors). */
  self?: number;
};

export class BgCpu {
  private jobs = new Map<string, Followed>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private pending: Promise<void> | undefined;
  private lastAt = -Infinity;
  private failing = false;
  private readonly now: () => number;
  /** How many tables were read (tests). */
  looks = 0;
  constructor(private o: BgCpuOpts = {}) { this.now = o.now ?? (() => performance.now()); }

  /** Follows task `id` (`onBusy`: it was found at work); the answer stops following it. */
  add(id: string, job: CpuJob, onBusy: () => void): () => void {
    this.jobs.set(id, { ...job, onBusy, used: 0, marks: [], busy: false });
    this.schedule();
    return () => { this.jobs.delete(id); if (!this.jobs.size) this.unschedule(); };
  }
  get size(): number { return this.jobs.size; }
  /** The time between two looks now: min(BG_CPU_LOOK_MS, the shortest limit / 4), at least BG_CPU_MIN_LOOK_MS. */
  period(): number {
    let p = BG_CPU_LOOK_MS;
    for (const j of this.jobs.values()) p = Math.min(p, j.quietMs / 4);
    return Math.max(BG_CPU_MIN_LOOK_MS, p);
  }
  private schedule(): void {
    if (this.o.timer === false || this.timer !== undefined || !this.jobs.size) return;
    this.timer = setTimeout(() => { this.timer = undefined; void this.look().finally(() => this.schedule()); }, this.period());
    (this.timer as any).unref?.();
  }
  private unschedule(): void { if (this.timer !== undefined) { clearTimeout(this.timer); this.timer = undefined; } }

  /** One table for every task followed (a look already on its way serves this call too). */
  look(): Promise<void> {
    return (this.pending ??= this.lookOnce().finally(() => { this.pending = undefined; }));
  }
  private async lookOnce(): Promise<void> {
    if (!this.jobs.size) return;
    this.looks++;
    const r = await (this.o.look ?? (async () => stubCpu(await psCpuAsync())))().catch((e: any) => ({ why: String(e?.message ?? e) }));
    const at = this.now();
    this.lastAt = at;
    if ("why" in r) {
      if (!this.failing) this.o.log?.(`background: the CPU look failed (${r.why}): quiet limits go by output alone until one works`);
      this.failing = true;
      for (const j of this.jobs.values()) j.busy = false;
      return;
    }
    this.failing = false;
    for (const j of this.jobs.values()) {
      j.busy = this.measure(j, r, at);
      if (j.busy) { try { j.onBusy(); } catch {} }
    }
  }
  /** Task `j` at this look: its counter moved on, its window's looks; whether it is at work. */
  private measure(j: Followed, r: CpuTable, at: number): boolean {
    const leader = r.table.get(j.pid);
    // (its leader gone: it is ending, nothing to measure)
    if (!leader || leader.pgid !== j.pid) { j.prev = undefined; return false; }
    const roots = new Map<number, string>([[j.pid, leader.start]]);
    if (j.pidfile) for (const [pid, start] of readSeen(j.pidfile)) roots.set(pid, start);
    const tree = treeOf(r.table, roots, j.pid, this.o.self ?? process.pid);
    const now = new Map<number, [string, number]>();
    let grew = 0;
    for (const [pid, start] of tree) {
      const s = r.cpu.get(pid);
      if (s === undefined) { j.prev = undefined; j.marks = []; return false; } // (a time that did not read: no judgement)
      now.set(pid, [start, s]);
      const before = j.prev?.get(pid);
      grew += before && before[0] === start ? Math.max(0, s - before[1]) : s;
    }
    const first = j.prev === undefined;
    j.prev = now;
    // (the first look is the baseline: what it used before it is not counted)
    if (!first) j.used += grew;
    j.marks.push([at, j.used]);
    while (j.marks.length > 1 && at - j.marks[1]![0] >= BG_CPU_WINDOW_MS) j.marks.shift();
    const [since, base] = j.marks[0]!;
    const d = j.used - base;
    return d >= BG_CPU_MIN_S && d >= ((at - since) / 1000) * BG_CPU_SHARE;
  }
  /**
   * Before task `id` is stopped for quiet: whether it is at work, by a look of now (one at most BG_CPU_FRESH_MS old
   * serves). false when it cannot be told (not followed, the look failed): the quiet limit then goes by output.
   */
  async busyNow(id: string): Promise<boolean> {
    if (!this.jobs.has(id)) return false;
    if (this.now() - this.lastAt >= BG_CPU_FRESH_MS) await this.look();
    return this.jobs.get(id)?.busy ?? false;
  }
}
