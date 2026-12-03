// What the remote helper does differently per OS (Stage 3.9d, 3.9d2; D163, D168; the wiki's SSH remote projects design
// §6.9): how a command's processes are killed, how a process's start time is read (the pidfile's and the reaper's
// guard against a reused PID), where the login environment comes from, and whether the account is an administrator
// (Windows: the key for `authorize` goes elsewhere). Bundled into the helper (node built-ins only). The adapters run
// their OS programs through an injected runner, so tests on Linux drive the macOS and Windows adapters with fakes.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { darwinTree, linuxTree, PS_ENV, type TreeOs } from "./remote-tree.ts";

/**
 * Runs a program (no shell), answers its exit status and stdout (at most `maxBuffer` of it: more fails it; default 1
 * MiB); `env`: variables set over the helper's own.
 */
export type OsRun = (file: string, args: string[], o?: { maxBuffer?: number; env?: Readonly<Record<string, string>> }) => { status: number | null; stdout: string };
const realRun: OsRun = (file, args, o) => {
  const r = spawnSync(file, args, { encoding: "utf8", timeout: 5000, windowsHide: true, ...(o?.maxBuffer ? { maxBuffer: o.maxBuffer } : {}), ...(o?.env ? { env: { ...process.env, ...o.env } } : {}) });
  return { status: r.status, stdout: r.stdout ?? "" };
};

export type OsAdapter = {
  readonly name: "linux" | "darwin" | "windows";
  /** The process's start time as an opaque string, undefined when it is gone (or cannot be read). */
  startTime(pid: number): string | undefined;
  /** The process's group (posix); Windows has none and answers the pid itself (a tree root stands for its group). */
  groupOf(pid: number): number | undefined;
  /**
   * Kills a command and what it started: posix SIGKILLs the process group the command leads (spawned detached).
   * Windows (Stage 6.9s, D374: never a taskkill by a PID alone, an ended process's PID may be another's now) kills the
   * command by its PID only while it is its own — `exited` false: the caller still holds its handle; not given (the
   * reaper): the process list shows it with `start` — and every process below it (the list now, and what `tracked` saw:
   * children whose parent already exited are no longer below it) that is still the process seen, by its start time.
   * Errors (already gone) are ignored.
   */
  killTree(pid: number, o?: { exited?: boolean; start?: string; tracked?: Tracking }): void;
  /**
   * Windows: collects the command's descendants (each with its start time) every second until stop(); `start`
   * answers the command's own start time (the pidfile's); (Stage 7.6h) `every`: another schedule (the mcp mode without
   * a job object, src/ssh/remote-mcp.ts: a server lives for hours, a look is a PowerShell). posix: nothing to do.
   */
  track(pid: number, start?: () => string | undefined, every?: TrackEvery): Tracking;
  /** login: the login shell's environment (env-dump); process: the helper's own (Windows: sshd gives the user's). */
  readonly envSource: "login" | "process";
  /** Windows: the account is in Administrators (sshd then reads administrators_authorized_keys). */
  isAdmin(): boolean;
  /**
   * (Stage 7.6c, D394) posix: the process table, the tree below a command, the nonce in an environment
   * (src/ssh/remote-tree.ts) — what the mcp mode and the reaper of its pidfiles end a server with, everything that left
   * its group included. Windows: none (Stage 7.6h, D401: the mcp mode puts a server there in a job object,
   * src/ssh/remote-winjob.ts, and without one ends it as the run mode does: track and killTree).
   */
  readonly tree?: TreeOs;
};

function procStat(pid: number): string[] | undefined {
  try {
    const s = readFileSync(`/proc/${pid}/stat`, "utf8");
    return s.slice(s.lastIndexOf(")") + 2).split(" ");
  } catch { return undefined; }
}
const killGroup = (pgid: number) => { if (pgid > 1) { try { process.kill(-pgid, "SIGKILL"); } catch { /* gone */ } } };
const none = (): Tracking => ({ stop: () => {} });

/** What track() gives back: stop() ends its looks; killTree takes it for what they saw (Windows: PID -> start time). */
export type Tracking = { stop(): void; readonly seen?: ReadonlyMap<number, string> };
/** (Stage 7.6h) A tracker's schedule: a look every `first` ms for the first `firstFor` ms, then every `every` ms. */
export type TrackEvery = { first: number; firstFor: number; every: number };

export const LINUX: OsAdapter = {
  name: "linux",
  // field 22 of /proc/<pid>/stat (starttime, clock ticks since boot): 19 after the command's closing parenthesis
  startTime: (pid) => procStat(pid)?.[19],
  groupOf: (pid) => { const f = procStat(pid); return f ? Number(f[2]) : undefined; },
  killTree: killGroup,
  track: none,
  envSource: "login",
  isAdmin: () => false,
  tree: linuxTree,
};

/**
 * macOS has no /proc: ps(1) answers (lstart: the start time to the second, which with the PID is unique enough; Stage
 * 7.6c: in the C locale and UTC, PS_ENV, as the process table of the mcp mode's tree reads it — a time zone change on
 * the host moves no start time).
 */
export function darwinAdapter(run: OsRun = realRun): OsAdapter {
  const ps = (field: string, pid: number) => { const r = run("/bin/ps", ["-o", `${field}=`, "-p", String(pid)], { env: PS_ENV }); return r.status === 0 ? r.stdout.trim() : ""; };
  return {
    name: "darwin",
    startTime: (pid) => ps("lstart", pid) || undefined,
    groupOf: (pid) => { const n = Number(ps("pgid", pid)); return Number.isInteger(n) && n > 0 ? n : undefined; },
    killTree: killGroup,
    track: none,
    envSource: "login",
    isAdmin: () => false,
    tree: darwinTree(run),
  };
}

/**
 * Windows: no process groups and no Job Object from node, so a tree kill takes every process below the command in the
 * process list (Win32_Process ParentProcessId) plus the descendants gathered every second for the ones a dead parent
 * orphaned. No guarantee (T18: a process that starts and detaches between two looks survives).
 * (Stage 6.9s, D374) Windows hands an ended process's PID to a new one soon, and a process keeps naming its parent's
 * PID after that parent ended: a PID is a process only with its start time (CreationDate, as startTime reads it). So
 * a look goes below a PID only while the process found there still holds it, and takes a child only when it started
 * no earlier than its parent (an older one named an earlier holder of that PID: a csrss.exe or an explorer.exe whose
 * parent ended long ago would be "below" a command that got that PID); a kill sends taskkill without /T (it follows the
 * parent PID alone) to each process found that way that still has the start time it was found with, and to the
 * command itself only while its PID is its own. What it misses (a child that a descendant which ended had started)
 * survives, as before (T18).
 */
export function windowsAdapter(run: OsRun = realRun, root = process.env.SystemRoot || "C:\\Windows", trackMs = 1000): OsAdapter {
  const ps = (script: string) => run(`${root}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script]);
  type Procs = Map<number, { parent: number; start?: string }>;
  /** Every process now: PID -> its parent's PID and its start time; undefined when the list could not be read. */
  const processes = (): Procs | undefined => {
    const r = ps("Get-CimInstance Win32_Process | ForEach-Object { \"$($_.ProcessId) $($_.ParentProcessId) $(if ($_.CreationDate) { $_.CreationDate.ToString('o') })\" }");
    if (r.status !== 0) return undefined;
    const m: Procs = new Map();
    for (const line of r.stdout.split(/\r?\n/)) {
      const [a, b, s] = line.trim().split(" ");
      const pid = Number(a), parent = Number(b);
      if (!a || !b || !Number.isInteger(pid) || !Number.isInteger(parent)) continue;
      m.set(pid, { parent, ...(s ? { start: s } : {}) });
    }
    return m;
  };
  /** One process's start time twice: the same string, or the same instant (the offset WMI prints may change). */
  const same = (a: string | undefined, b: string | undefined) => a !== undefined && b !== undefined && (a === b || (ticksOf(a) !== undefined && ticksOf(a) === ticksOf(b)));
  /**
   * Adds to `into` (PID -> start time) every process below `pid` (start time `start`) in `now`: down only through a
   * PID the process found there still holds (one no process holds is not walked below: a later holder that ended may
   * have left its children naming it) — except the command's own while its handle is held (`held`) — and to a child
   * only when its start time is known and no earlier than its parent's (an older one named an earlier holder).
   */
  const below = (pid: number, start: string, now: Procs, into: Map<number, string>, held = false) => {
    const kids = new Map<number, number[]>();
    for (const [c, x] of now) if (c !== x.parent) kids.set(x.parent, [...(kids.get(x.parent) ?? []), c]);
    const visited = new Set<number>([pid]);
    const walk = (p: number, s: string, mine: boolean) => {
      const holder = now.get(p);
      if (holder ? !same(holder.start, s) : !mine) return;
      const born = ticksOf(s);
      if (born === undefined) return;
      for (const c of kids.get(p) ?? []) {
        const cs = now.get(c)!.start;
        const t = cs === undefined ? undefined : ticksOf(cs);
        if (visited.has(c) || t === undefined || t < born) continue; // older than p: an earlier holder's child
        visited.add(c);
        into.set(c, cs!);
        walk(c, cs!, false);
      }
    };
    walk(pid, start, held);
  };
  const taskkill = (pid: number) => run(`${root}\\System32\\taskkill.exe`, ["/F", "/PID", String(pid)]);
  return {
    name: "windows",
    startTime: (pid) => {
      const r = ps(`(Get-CimInstance Win32_Process -Filter "ProcessId=${Math.floor(pid)}").CreationDate.ToString('o')`);
      const t = r.status === 0 ? r.stdout.trim() : "";
      return t || undefined;
    },
    groupOf: (pid) => pid,
    killTree: (pid, o = {}) => {
      // (an ended command nothing was seen below: no look — a run's end on Windows costs no PowerShell; the old /T on an
      // ended PID found nothing either)
      if (o.exited === true && !o.tracked?.seen?.size) return;
      const held = o.exited === false; // the caller holds its handle: no other process can have its PID
      const now = processes();
      if (!now) { if (held) taskkill(pid); return; } // not known which are still themselves: none by its PID alone
      const holder = now.get(pid);
      // its start: the pidfile's (while its handle is held and that is not known, the list's for its PID); its PID is its
      // own while the list shows it with that start, or (held) shows nothing there: it ended, the handle keeps the PID
      const start = o.start ?? (held ? holder?.start : undefined);
      const own = o.exited !== true && (holder ? same(holder.start, start) : held);
      const targets = new Map<number, string>(o.tracked?.seen ?? []);
      if (own && start !== undefined) below(pid, start, now, targets, held);
      if (own) taskkill(pid);
      for (const [d, s] of targets) if (d !== pid && same(now.get(d)?.start, s)) taskkill(d);
    },
    track: (pid, start = () => undefined, every = { first: trackMs, firstFor: 0, every: trackMs }) => {
      const seen = new Map<number, string>();
      const t0 = Date.now();
      let t: ReturnType<typeof setTimeout> | undefined, stopped = false;
      const look = () => {
        if (stopped) return;
        const s = start();
        const now = s === undefined ? undefined : processes();
        if (now) below(pid, s!, now, seen);
        if (stopped) return;
        t = setTimeout(look, Date.now() - t0 < every.firstFor ? every.first : every.every);
        (t as any).unref?.();
      };
      t = setTimeout(look, every.first);
      (t as any).unref?.();
      return { stop: () => { stopped = true; clearTimeout(t); }, seen };
    },
    envSource: "process",
    // the well-known SID of BUILTIN\Administrators in the account's token
    isAdmin: () => { const r = run(`${root}\\System32\\whoami.exe`, ["/groups"]); return r.status === 0 && /\bS-1-5-32-544\b/.test(r.stdout); },
  };
}

/**
 * (Stage 6.9s) A start time as startTime and the process list print it (.NET's round-trip "o": a local time with its
 * offset, or Z) in 100 ns ticks since 1970 UTC, so two can be ordered; undefined for any other form (one without an
 * offset says no instant).
 */
export function ticksOf(s: string): bigint | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,7}))?(Z|([+-])(\d{2}):(\d{2}))$/.exec(s);
  if (!m) return undefined;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]));
  if (!Number.isFinite(ms)) return undefined;
  const offset = m[8] === "Z" ? 0 : (m[9] === "-" ? -1 : 1) * (Number(m[10]) * 60 + Number(m[11]));
  return BigInt(ms) * 10_000n + BigInt((m[7] ?? "").padEnd(7, "0")) - BigInt(offset) * 600_000_000n;
}

/** The adapter of the OS the helper runs on. */
export function hostAdapter(platform: string = process.platform): OsAdapter {
  if (platform === "linux") return LINUX;
  if (platform === "darwin") return darwinAdapter();
  if (platform === "win32") return windowsAdapter();
  throw new Error(`unsupported OS: ${platform}`);
}
