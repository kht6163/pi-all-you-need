// A command's process tree on a posix SSH host (Stage 7.6c, D394; the wave 7.6 design §4.2 and the owner's decision 8:
// on macOS too, what left the group is ended with it). Bundled into the helper (node built-ins only); its mcp mode
// (src/ssh/remote-mcp.ts) and reap (src/ssh/remote-helper.ts reapDir) use it.
// - The process table: Linux /proc/<pid>/stat, macOS `ps -A -o pid=,ppid=,pgid=,uid=,lstart=` (no /proc; ps reads it
//   for every process with no restriction; LC_ALL=C TZ=UTC0, src/ssh/remote-os.ts darwinAdapter: a time zone change on
//   the host moves no start time). A process is its PID with its start time (the pidfile's).
// - The tree (treeOf): the group's members, and everything below the roots (the server, and what the tracker saw) by the
//   parent PID. On posix a process' parent PID is always a live parent (an orphan's is init's, launchd's or a
//   subreaper's), so walking down from a root that is still itself finds its descendants as they are now — no ordering
//   guard as on Windows (remote-os.ts below). Never this helper, its ancestors or pid 1. The group is the server's
//   while the server is (its PID held with its start time) or while no process holds its PID: a group's id is its
//   leader's PID, which is not given to another process while the group has a member (groupOk).
// - The tracker (trackTree): looks every second for the first 10 s, then every 5 s (SSH_MCP_LIMITS.track; measured:
//   a look is 10-30 ms over 1500 processes), and remembers each descendant it saw by its start time — a process that
//   left the group (setsid) and whose parent ended since is no longer below the server, only in this memory. The memory
//   goes into the pidfile (`desc`) when it changes, for the reaper of a helper that died.
// - The nonce (marked): PIAYN_MCP_RUN=<nonce> in a process' environment — Linux /proc/<pid>/environ (this uid's; a
//   process in uninterruptible sleep is passed over: reading its environment could block the helper), macOS `ps -E` at
//   best: since Big Sur the kernel shows no environment of a cs_restricted process (a hardened, signed program: psutil
//   #2084), so there it finds the unsigned node or python of a server, not every process.
// - The end (endTree): what the tree, the memory and the nonce find is SIGSTOPped, and the look is done again until it
//   finds nothing new (a process that forked between two looks: its child is below a stopped one now; the nonce is
//   looked for once more then), then every stopped process that is still itself is SIGKILLed, the deepest first, and
//   the group last (no stopped group is orphaned and woken by the kernel first); one found stopped that is another
//   process now is continued. What remains: a process that started and was orphaned between two looks of the tracker
//   and whose environment hides the nonce (Linux: one that emptied it; macOS: a hardened program's) — the documented
//   remaining risk — and, on purpose, nothing else: a daemon the server started (an agent, a build daemon) is ended
//   with it.
import { closeSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import type { OsRun } from "./remote-os.ts";

/** A process in the table: its parent, group, owner and start time (an opaque string, the pidfile's). */
export type ProcRow = { ppid: number; pgid: number; uid: number; start: string };
export type ProcTable = Map<number, ProcRow>;
/** What the tree needs of the OS. */
export type TreeOs = {
  /** every process now; undefined: the table could not be read */
  table(): ProcTable | undefined;
  /** this uid's processes whose environment carries PIAYN_MCP_RUN=<nonce> (macOS: those whose environment it may read) */
  marked(nonce: string): number[];
  /**
   * The boot a start time belongs to, when start times count from the boot (Linux: ticks since it — a pidfile in
   * ~/.cache outlives a reboot, and its (pid, start) may name another process after one); undefined: start times are
   * dates (macOS).
   */
  bootId?(): string | undefined;
};

const NONCE = /^[0-9a-f]{32}$/;
const MARK = "PIAYN_MCP_RUN";

// ---- Linux ------------------------------------------------------------------------------------------------------------

/** /proc/<pid>/stat's fields after the command's closing parenthesis (f[0] the state, f[1] the parent...). */
function statFields(pid: string): string[] | undefined {
  try { const s = readFileSync(`/proc/${pid}/stat`, "utf8"); return s.slice(s.lastIndexOf(")") + 2).split(" "); } catch { return undefined; }
}
const ENVIRON_MAX = 256 * 1024;
let environBuf: Buffer | undefined;
/** The first ENVIRON_MAX bytes of /proc/<pid>/environ (undefined: unreadable); a view of one shared buffer. */
function environ(pid: string): Buffer | undefined {
  let fd: number | undefined;
  try {
    fd = openSync(`/proc/${pid}/environ`, "r");
    const buf = (environBuf ??= Buffer.allocUnsafe(ENVIRON_MAX));
    let n = 0;
    for (let r = 1; r > 0 && n < ENVIRON_MAX; n += r) r = readSync(fd, buf, n, ENVIRON_MAX - n, null);
    return buf.subarray(0, n);
  } catch { return undefined; } finally { if (fd !== undefined) { try { closeSync(fd); } catch {} } }
}
/** Whether an environment block holds `entry` (NAME=value\0) whole. */
const hasEntry = (env: Buffer, entry: Buffer): boolean => {
  for (let i = env.indexOf(entry); i >= 0; i = env.indexOf(entry, i + 1)) if (i === 0 || env[i - 1] === 0) return true;
  return false;
};
const procPids = (): string[] | undefined => { try { return readdirSync("/proc").filter((n) => /^[0-9]+$/.test(n)); } catch { return undefined; } };

export const linuxTree: TreeOs = {
  table: () => {
    const pids = procPids();
    if (!pids) return undefined;
    const t: ProcTable = new Map();
    // (the owner is not read here: a look is every process, and statSync doubles its cost; endTree signals what is
    // below this account's own processes, which a process of another account cannot be but by setuid — a signal to it fails)
    for (const name of pids) {
      const f = statFields(name);
      if (f) t.set(Number(name), { ppid: Number(f[1]), pgid: Number(f[2]), uid: -1, start: f[19]! });
    }
    return t;
  },
  marked: (nonce) => {
    if (!NONCE.test(nonce)) return [];
    const entry = Buffer.from(`${MARK}=${nonce}\0`);
    const uid = process.getuid?.();
    const out: number[] = [];
    for (const name of procPids() ?? []) {
      if (Number(name) === process.pid) continue;
      try { if (uid !== undefined && statSync(`/proc/${name}`).uid !== uid) continue; } catch { continue; }
      if (statFields(name)?.[0] === "D") continue;
      const env = environ(name);
      if (env && hasEntry(env, entry)) out.push(Number(name));
    }
    return out;
  },
  bootId: () => { try { return readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim() || undefined; } catch { return undefined; } },
};

// ---- macOS ------------------------------------------------------------------------------------------------------------

/** `ps -A -o pid=,ppid=,pgid=,uid=,lstart=` (lstart last: its blanks are kept, trimmed as startTime trims its own). */
export function parsePsTable(out: string): ProcTable {
  const t: ProcTable = new Map();
  for (const line of out.split("\n")) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\S.*?)\s*$/.exec(line);
    if (m) t.set(Number(m[1]), { ppid: Number(m[2]), pgid: Number(m[3]), uid: Number(m[4]), start: m[5]! });
  }
  return t;
}
/**
 * `ps -A -E -ww -o pid=,uid=,command=`: the PIDs of `uid` whose line has the entry PIAYN_MCP_RUN=<nonce> as a word of its
 * own (ps prints the environment it may read beside the arguments; an argument holding the random nonce is one of the
 * server's own processes too). `mark`: another variable's name (Stage 10.5a: the local commands' PIAYN_RUN,
 * src/platform/proc.ts — Linux procps `e` prints the same line).
 */
export function parsePsMarked(out: string, nonce: string, uid: number, mark: string = MARK): number[] {
  if (!NONCE.test(nonce) || !/^[A-Z_][A-Z0-9_]*$/.test(mark)) return [];
  const entry = `${mark}=${nonce}`;
  const pids: number[] = [];
  for (const line of out.split("\n")) {
    const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    if (m && Number(m[2]) === uid && m[3]!.split(/\s+/).includes(entry)) pids.push(Number(m[1]));
  }
  return pids;
}
/** ps's environment on macOS: the C locale and UTC (lstart is strftime's %c in local time). */
export const PS_ENV = { LC_ALL: "C", TZ: "UTC0" } as const;
/** macOS: ps(1) (its environment output may be large: up to 64 MiB of it read). */
export function darwinTree(run: OsRun): TreeOs {
  return {
    table: () => {
      const r = run("/bin/ps", ["-A", "-o", "pid=,ppid=,pgid=,uid=,lstart="], { maxBuffer: 16 * 1024 * 1024, env: PS_ENV });
      return r.status === 0 ? parsePsTable(r.stdout) : undefined;
    },
    marked: (nonce) => {
      const uid = process.getuid?.();
      if (uid === undefined || !NONCE.test(nonce)) return [];
      const r = run("/bin/ps", ["-A", "-E", "-ww", "-o", "pid=,uid=,command="], { maxBuffer: 64 * 1024 * 1024, env: PS_ENV });
      return r.status === 0 ? parsePsMarked(r.stdout, nonce, uid).filter((p) => p !== process.pid) : [];
    },
  };
}

// ---- the tree ---------------------------------------------------------------------------------------------------------

/** This process, its ancestors in the table, init: never part of a tree. */
function guarded(table: ProcTable, self: number): Set<number> {
  const out = new Set<number>([0, 1, self]);
  for (let p = table.get(self)?.ppid, n = 0; p !== undefined && p > 1 && !out.has(p) && n < 4096; p = table.get(p)?.ppid, n++) out.add(p);
  return out;
}
/**
 * Whether the group `pgid` is still the server's in `table`: its PID is held by the server itself (`start`, its leader's
 * start time) or by no process (the group's id is not reused while it has a member); never one of `no` (this helper,
 * its ancestors) or a group this helper is in.
 */
export function groupOk(table: ProcTable, pgid: number, start: string | undefined, self: number = process.pid): boolean {
  if (!(pgid > 1) || guarded(table, self).has(pgid) || table.get(self)?.pgid === pgid) return false;
  const holder = table.get(pgid);
  return holder === undefined || (start !== undefined && holder.start === start);
}
/**
 * PID -> start of the group `pgid`'s members and of everything below `roots` (PID -> start) whose root is still that
 * process (its start the same), by the parent PID; never `self` (this helper), its ancestors or pid 1. The caller has
 * checked the group (groupOk); `pgid` may be several groups (Stage 10.5k: a reap's whole end in one look).
 */
export function treeOf(table: ProcTable, roots: ReadonlyMap<number, string>, pgid?: number | readonly number[], self: number = process.pid): Map<number, string> {
  const no = guarded(table, self);
  const kids = new Map<number, number[]>();
  for (const [pid, r] of table) if (pid !== r.ppid) { const k = kids.get(r.ppid); if (k) k.push(pid); else kids.set(r.ppid, [pid]); }
  const out = new Map<number, string>();
  const stack: number[] = [];
  const add = (pid: number, start: string) => { if (!no.has(pid) && !out.has(pid)) { out.set(pid, start); stack.push(pid); } };
  for (const [pid, start] of roots) if (table.get(pid)?.start === start) add(pid, start);
  const groups = new Set((pgid === undefined ? [] : typeof pgid === "number" ? [pgid] : pgid).filter((g) => g > 1 && !no.has(g)));
  if (groups.size) for (const [pid, r] of table) if (groups.has(r.pgid)) add(pid, r.start);
  while (stack.length) for (const c of kids.get(stack.pop()!) ?? []) add(c, table.get(c)!.start);
  return out;
}

const send = (pid: number, sig: NodeJS.Signals) => { try { process.kill(pid, sig); } catch { /* gone, or not ours */ } };
/**
 * What endTree ends: the group `pgid` (while groupOk says it is the server's: `leader` given — the caller holds the
 * server or checked it — or `groupStart`, the leader's recorded start, with the table), the server, what was seen, what
 * carries the nonce.
 */
export type TreeEnd = TreeGroup & {
  /**
   * (Stage 10.5k) more groups and leaders ended in the same steps: one look serves them all (a reaper ending its
   * pidfiles one endTree each looked 3-4 times a pidfile, and a lifeline's reap of a killed server took that many ps)
   */
  groups?: readonly TreeGroup[];
  seen?: ReadonlyMap<number, string>; nonce?: string;
  /**
   * (Stage 10.5u) What the caller SIGSTOPped before the first look (the lifeline the moment its server's pipe ended: the
   * processes and groups it knew — src/lifeline.ts): PID -> its start (undefined: a leader, confirmed when it is one of
   * the leaders here, by its start in the table), and groups. Stopped before the first look, they cannot have forked
   * since: that look shows all that is below them, so each still itself is killed right after it (the rest after the
   * look that finds nothing new) — one that is not (its start, or a group not ours by that look) is continued.
   * (Stage 10.5y) With `held` given (the lifeline's end), what that first look finds and confirms ours and whose children
   * a later look still finds — it carries the marker (this uid's, `nonce`: a child inherits it) or is a member of a
   * group ended here (a child inherits the group) — is killed right after it is stopped too: a process the lifeline had
   * not seen yet waited for the second look (150-450 ms on a loaded core). The looks after that find only what forked
   * between the first look and its SIGSTOP.
   */
  held?: { pids: ReadonlyMap<number, string | undefined>; groups: readonly number[] };
  /** tests: this process (default process.pid), the signal sender (default process.kill; a negative PID is a group) */
  self?: number; signal?: (pid: number, sig: NodeJS.Signals) => void; passes?: number;
};
/** A group (and its leader) endTree ends — see TreeEnd. */
export type TreeGroup = { pgid?: number; leader?: { pid: number; start: string }; groupStart?: string };
/**
 * Stops everything found and looks again until a look finds nothing new (at most `passes` looks; the nonce at the
 * first and once more when the tree stopped growing), then SIGKILLs each stopped process still itself (the last found
 * first), continues one that is another process now, and SIGKILLs the group. killed: processes killed by PID; looked:
 * the table could be read (a reaper that could not look keeps the pidfile).
 */
export function endTree(t: TreeOs, o: TreeEnd): { killed: number; looked: boolean } {
  const g = endSteps(o);
  for (let r = g.next(); ;) {
    if (r.done) return r.value;
    let v: ProcTable | number[] | undefined;
    try { v = r.value === TABLE ? t.table() : t.marked(r.value); } catch (e) { r = g.throw(e); continue; }
    r = g.next(v);
  }
}
/**
 * (Stage 10.5b c2) endTree on an OS whose looks do not block (the server's own kills: src/project-runner.ts killGroup,
 * an asynchronous ps); the same steps. `marked` only when `o.nonce` is given.
 */
export async function endTreeAsync(t: { table(): Promise<ProcTable | undefined>; marked?(nonce: string): Promise<number[]> }, o: TreeEnd): Promise<{ killed: number; looked: boolean }> {
  const g = endSteps(o);
  for (let r = g.next(); ;) {
    if (r.done) return r.value;
    let v: ProcTable | number[] | undefined;
    try { v = r.value === TABLE ? await t.table() : ((await t.marked?.(r.value)) ?? []); } catch (e) { r = g.throw(e); continue; }
    r = g.next(v);
  }
}
const TABLE = Symbol("table");
/** endTree's steps: it yields what it wants to see (TABLE: a table; a nonce: the marked PIDs) and gets the answer. */
function* endSteps(o: TreeEnd): Generator<typeof TABLE | string, { killed: number; looked: boolean }, any> {
  const sig = o.signal ?? send;
  const self = o.self ?? process.pid;
  const stopped = new Map<number, string>();
  const ends: TreeGroup[] = [o, ...(o.groups ?? [])];
  const leaders = ends.flatMap((e): [number, string][] => (e.leader ? [[e.leader.pid, e.leader.start]] : []));
  let last: ProcTable | undefined;
  let groups: number[] = [];
  let settled = false;
  // (what was killed after the first look: a zombie a later table may still show is not stopped again)
  const held = new Map<number, string>(), heldGroups: number[] = [], gone = new Set<number>(), marked = new Set<number>();
  try {
    let table: ProcTable | undefined = yield TABLE;
    if (table) last = table;
    groups = [...new Set(ends.filter((e) => e.pgid !== undefined && (table ? groupOk(table, e.pgid, e.leader?.start ?? e.groupStart, self) : e.leader !== undefined && e.pgid > 1 && e.pgid !== self)).map((e) => e.pgid!))];
    for (const g of groups) sig(-g, "SIGSTOP");
    // (Stage 10.5u) what was held: kept stopped while this look says it is ours, continued else (no table: continued —
    // nothing is killed on a guess)
    if (o.held) {
      const lead = new Map(leaders), no = table ? guarded(table, self) : undefined;
      for (const g of o.held.groups) if (groups.includes(g) && table) heldGroups.push(g); else sig(-g, "SIGCONT");
      for (const [pid, s] of o.held.pids) {
        const want = s ?? lead.get(pid), r = table?.get(pid);
        if (r && want !== undefined && r.start === want && !no!.has(pid)) { held.set(pid, want); stopped.set(pid, want); }
        else if (r || !table) sig(pid, "SIGCONT");
      }
    }
    // (Stage 10.5k: each look is a ps of 25 ms idle and 100+ under load, and the kills wait for all of them) the second
    // nonce look is read against the same table as the look that found the tree no longer growing, and a last look
    // that stopped nothing is the table the kills check against — both had a look of their own before
    let sweeps = 0;
    for (let pass = 0; pass < (o.passes ?? 8) && table; pass++, table = yield TABLE) {
      last = table;
      const roots = new Map<number, string>([...leaders, ...(o.seen ?? []), ...stopped]);
      const found = treeOf(table, roots, groups, self);
      const stop = () => { let n = 0; for (const [pid, start] of found) if (!stopped.has(pid) && !gone.has(pid)) { sig(pid, "SIGSTOP"); stopped.set(pid, start); n++; } return n; };
      let fresh = pass === 0 ? 0 : stop();
      if (o.nonce && sweeps < 2 && (pass === 0 || fresh === 0)) {
        sweeps++;
        const no = guarded(table, self);
        const roots = new Map<number, string>();
        for (const pid of (yield o.nonce) as number[]) {
          const r = table.get(pid);
          if (r && !no.has(pid)) { if (pass === 0) marked.add(pid); roots.set(pid, r.start); }
        }
        // (Stage 10.5aa) and what is below them in this table, stopped with them: a child need not show the marker
        // (macOS hides the environment of hardened programs, /bin/sleep below a homebrew timeout) — a marked process
        // killed right after this look would leave it re-parented to launchd, with no link a later look could find
        for (const [pid, start] of treeOf(table, roots, undefined, self)) if (!found.has(pid)) found.set(pid, start);
      }
      fresh += stop();
      // (Stage 10.5u) held since before this look: everything below them is stopped now — killed at once
      if (pass === 0 && o.held) {
        const ours = new Set(groups);
        for (const [pid] of [...held].reverse()) { stopped.delete(pid); gone.add(pid); sig(pid, "SIGKILL"); }
        for (const g of heldGroups) { sig(-g, "SIGKILL"); groups.splice(groups.indexOf(g), 1); }
        // (Stage 10.5y) found by this look and ours by it, what it forks since found again by the marker or the group
        for (const [pid] of [...stopped].reverse()) {
          if (marked.has(pid) || ours.has(table.get(pid)?.pgid ?? 0)) { stopped.delete(pid); gone.add(pid); sig(pid, "SIGKILL"); }
        }
      }
      if (fresh === 0 && !(o.nonce && sweeps < 2)) { settled = true; break; }
    }
  } catch { /* a look that failed: what was stopped is killed all the same */ }
  let now = last;
  // (settled: the last look came after every SIGSTOP — a stopped process cannot become another one but by dying, which
  // a fresh look would not rule out either)
  try { if (stopped.size && !settled) now = (yield TABLE) ?? last; } catch {}
  let killed = 0;
  for (const [pid, start] of [...stopped].reverse()) {
    const r = now?.get(pid);
    if (!now || r?.start === start) { sig(pid, "SIGKILL"); killed++; } else if (r) sig(pid, "SIGCONT");
  }
  for (const g of groups.reverse()) sig(-g, "SIGKILL");
  return { killed: killed + gone.size, looked: last !== undefined };
}

/** What trackTree gives back: stop() ends its looks; `seen` is what it saw below the root (PID -> start). */
export type TreeTracking = { stop(): void; readonly seen: ReadonlyMap<number, string> };
/**
 * Looks below `root` (and its group while groupOk) every o.first ms for o.firstFor ms, then every o.every ms; remembers
 * each process found by its start time (at most o.max), forgets one that ended; onChange(seen) after a look that
 * changed it.
 */
export function trackTree(t: TreeOs, root: { pid: number; start: string }, o: { first: number; firstFor: number; every: number; max: number; onChange?: (seen: ReadonlyMap<number, string>) => void }): TreeTracking {
  const seen = new Map<number, string>();
  const t0 = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const look = () => {
    if (stopped) return;
    try {
      const table = t.table();
      if (table) {
        let changed = false;
        for (const [pid, s] of seen) if (table.get(pid)?.start !== s) { seen.delete(pid); changed = true; }
        const found = treeOf(table, new Map([[root.pid, root.start], ...seen]), groupOk(table, root.pid, root.start) ? root.pid : undefined);
        found.delete(root.pid);
        for (const [pid, s] of found) if (!seen.has(pid) && seen.size < o.max) { seen.set(pid, s); changed = true; }
        if (changed) o.onChange?.(seen);
      }
    } catch { /* the next look */ }
    timer = setTimeout(look, Date.now() - t0 < o.firstFor ? o.first : o.every);
    (timer as any).unref?.();
  };
  timer = setTimeout(look, o.first);
  (timer as any).unref?.();
  return { stop: () => { stopped = true; clearTimeout(timer); }, seen };
}
