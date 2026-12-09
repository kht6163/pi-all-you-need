// What a piayn server knows of processes (Stage 10.5a, D510; the wave 10.5 design, plan A §1.3): one POSIX ps on Linux
// and macOS alike — no /proc. Node built-ins and Bun's own API (Stage 10.6t, D528: piayn runs on bun alone, D510 — the
// layer's old "Node built-ins only" is gone): the lifeline (src/lifeline.ts) bundles this file with target bun and runs
// it with the server's bun; node never runs it (the SSH helper's node bundle takes index.ts and path-key.ts only).
// - Columns both ps print the same: pid ppid pgid uid lstart rss args. No session id (Linux procps' `sess` is one, macOS'
//   is a kernel pointer, 0 these days), no etime (it moves between two calls, rounded to the second).
// - ps runs with LC_ALL=C TZ=UTC0 (lstart is strftime's %c in local time: "Mon Dec  7 08:33:33 2026" on both), from
//   /bin/ps or /usr/bin/ps, never through PATH. One table is ~20 ms over 1,500 processes; a `-p <pid>` look costs about
//   the same with procps (it reads every /proc entry), so a command's shell script never calls ps.
// - Who a pidfile names (samePidfile): its first token is the PID; its mtime is when it was written — once, within ms of
//   the process' start, by the process itself or by the server just after the spawn — so the process is the same while
//   its lstart lies in [mtime - 5 s, mtime + 1 s]. A PID is not given to another process within 5 s (Linux pid_max 4M,
//   macOS 99,999: 20,000 forks a second would be needed). A pidfile is never written again (the tracker's memory goes to
//   `<pidfile>.seen`). A clock stepped back after the write (NTP at boot) moves lstart out of the window: the process is
//   then not killed (fail safe).
// - The tree (hostTree): src/ssh/remote-tree.ts's TreeOs over this ps, so endTree, trackTree and treeOf (the SSH
//   helper's, already run on macOS hosts, D394) end a group, what was seen below it and what carries a marker.
// - The marker (sweepMarked): NAME=<32 hex> in a process' environment, as a word of ps' environment output (Linux `e`,
//   macOS `-E`); this uid's processes only. macOS hides the environment of hardened, signed programs (/bin/bash,
//   /bin/sleep): a sweep there finds less (D394's limit).
// - Fail safe: a table that cannot be read (no ps, exit not 0, no row) is `{ why }`; a reaper then keeps its pidfiles and
//   says so in one line (reapKeptLine).
import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import type { OsRun } from "../ssh/remote-os.ts";
import { endTree, parsePsMarked, PS_ENV, type ProcRow, type ProcTable, type TreeOs } from "../ssh/remote-tree.ts";
import { hostOs, psBin, type Os } from "./index.ts";

export type { OsRun, ProcRow, ProcTable, TreeOs };

/** How far before a pidfile's mtime its process may have started (ms; lstart is whole seconds). */
export const PIDFILE_BEFORE_MS = 5000;
/** How far after it (ms). */
export const PIDFILE_AFTER_MS = 1000;
/** The marker in a local command's environment (src/host-shell.ts toolEnv; the MCP servers' is PIAYN_MCP_RUN). */
export const RUN_MARK = "PIAYN_RUN";

const PS_SPAWN_ENV = { ...PS_ENV, PATH: "/usr/bin:/bin" };
/**
 * ps through spawnSync: no shell, `ms` at most, ps' own environment (C locale, UTC). (Stage 10.7b) `ms` other than psRun's
 * 5 s: the lifeline's reap tried again (src/lifeline.ts — a process that waits for nothing else).
 */
export const psRunWithin = (ms: number): OsRun => (file, args, o) => {
  const r = spawnSync(file, args, { encoding: "utf8", timeout: ms, maxBuffer: o?.maxBuffer ?? 16 * 1024 * 1024, env: { ...PS_SPAWN_ENV, ...o?.env } });
  return { status: r.error ? null : r.status, stdout: r.stdout ?? "" };
};
/** ps through spawnSync: no shell, 5 s at most, ps' own environment (C locale, UTC). */
export const psRun: OsRun = psRunWithin(5000);

/** How a caller reaches ps: the runner and the program (tests give fakes; `ps` null: there is none). */
export type PsOpts = { run?: OsRun; ps?: string | null; os?: Os; caller?: number };
const prog = (o: PsOpts | undefined) => (o?.ps === undefined ? psBin() : o.ps ?? undefined);
/** Runs ps with `args`: its output, or why not. */
function ps(args: string[], o: PsOpts | undefined, maxBuffer?: number): { out: string } | { why: string } {
  const bin = prog(o);
  if (!bin) return { why: "no ps in /bin or /usr/bin" };
  let r: ReturnType<OsRun>;
  try { r = (o?.run ?? psRun)(bin, args, maxBuffer ? { maxBuffer } : undefined); } catch (e) { return { why: `${bin} failed: ${(e as Error).message}` }; }
  if (r.status !== 0) return { why: `${bin} ${r.status === null ? "did not finish" : `exited ${r.status}`}` };
  return { out: r.stdout };
}

/** A line of `pid=,ppid=,pgid=,uid=,lstart=[,command=]`: lstart is the fixed 24 characters of the C locale's %c. The uid
 * may be negative: macOS ps prints uid_t signed (nobody, 4294967294, is -2 — the Mac's /usr/sbin/distnoted agent). */
const ROW_LINE = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(-?\d+)\s+([A-Z][a-z]{2} [A-Z][a-z]{2} [ \d]\d \d{2}:\d{2}:\d{2} \d{4})(?:\s(.*))?$/;
/** A line whose first four columns read and something follows them (its lstart in another shape). */
const ROW_HEAD = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(-?\d+)\s+\S/;
/**
 * ps' table from `out`, only when it is whole (Stage 10.5d c2; pi-pocket's "an inconclusive lookup does not finish a
 * watch"): no process, a line that does not read (cut short) that could be one of this account's processes, or the
 * process that ran ps missing (`ps -A` always lists it: a table without it was cut) is why, never a table — a reaper
 * that read a partial one would take a living group for gone and drop its pidfile. The caller: `caller`, else this
 * process with the real ps (a fake `run`'s table is taken as given). `rest`: each row's text after lstart (the
 * environment table's command and environment).
 * (Stage 10.5aa) A line whose pid, ppid, pgid and uid read, of another account (`uid`, this process' own, not it), with
 * more after the uid, is a row whatever its lstart (kept as printed, so it is never the start a pidfile or a .seen
 * names): this process can signal none of that account's processes, and the PID is that process' — not one of ours,
 * gone or alive. Only a line that could be ours (its uid ours, or not read) makes the table partial. (One such line of
 * the Mac's, a uid printed -2, turned every table partial: no reap, no lifeline, no sweep on macOS from 10.5d to 10.5x.)
 */
function readTable(out: string, o: { caller?: number; run?: unknown; runAsync?: unknown } | undefined, uid = process.getuid?.()): { table: ProcTable; rest: Map<number, string> } | { why: string } {
  const table: ProcTable = new Map(), rest = new Map<number, string>();
  let bad = 0;
  for (const line of out.split("\n")) {
    if (!line.trim()) continue;
    const m = ROW_LINE.exec(line);
    if (m) {
      const pid = Number(m[1]);
      table.set(pid, { ppid: Number(m[2]), pgid: Number(m[3]), uid: Number(m[4]), start: m[5]! });
      if (m[6] !== undefined) rest.set(pid, m[6]);
      continue;
    }
    const h = ROW_HEAD.exec(line);
    if (h && uid !== undefined && Number(h[4]) !== uid) table.set(Number(h[1]), { ppid: Number(h[2]), pgid: Number(h[3]), uid: Number(h[4]), start: line.slice(h[0].length - 1).trim() });
    else bad++;
  }
  if (!table.size) return { why: "ps printed no process" };
  if (bad) return { why: `ps printed ${bad} line(s) it could not read (a partial table)` };
  const caller = o?.caller ?? (o?.run || o?.runAsync ? undefined : process.pid);
  if (caller !== undefined && !table.has(caller)) return { why: `ps printed a partial table (pid ${caller}, which ran it, is not in it)` };
  return { table, rest };
}
function wholeTable(out: string, o: { caller?: number; run?: unknown; runAsync?: unknown } | undefined): { table: ProcTable } | { why: string } {
  const r = readTable(out, o);
  return "why" in r ? r : { table: r.table };
}
/** Every process now (pid -> parent, group, owner, lstart), or why it could not be read. */
export function psTable(o?: PsOpts): { table: ProcTable } | { why: string } {
  const r = ps(["-A", "-o", "pid=,ppid=,pgid=,uid=,lstart="], o);
  if ("why" in r) return r;
  return wholeTable(r.out, o);
}
/** Why ps cannot be used here, undefined when it can (the server's start-up check). */
export function psProblem(o?: PsOpts): string | undefined {
  const r = psTable(o);
  return "why" in r ? r.why : undefined;
}
/**
 * The start-up warning when ps cannot be used. The way out only when there is no ps: Linux' is in procps; macOS' is
 * part of the system (/bin/ps) — a table it printed that did not read is this code's to fix, not the user's.
 */
export const psWarning = (why: string, os: Os | undefined = hostOs()) => {
  const hint = !why.startsWith("no ps") ? "" : os === "darwin" ? " (macOS' own /bin/ps is missing)" : " (install procps)";
  return `no usable ps (${why}): what a server leaves behind when it dies cannot be cleaned up at the next start${hint}`;
};
/** A reaper's line when it kept its pidfiles because the table could not be read. */
export const reapKeptLine = (why: string, n: number) => `reap: ps unusable (${why}): ${n} pidfile(s) kept`;

/** ps' environment output for the marker: Linux procps `e` (after the arguments), macOS `-E`. */
const markedArgs = (os: Os | undefined) =>
  os === "darwin" ? ["-A", "-E", "-ww", "-o", "pid=,uid=,command="] : ["-A", "-ww", "-o", "pid=,uid=,args=", "e"];
/**
 * The process tree of this computer as src/ssh/remote-tree.ts needs it (endTree, trackTree): the table from ps, the
 * processes of this uid carrying `mark`=<nonce> (default RUN_MARK). No boot id: lstart is a date.
 */
export function hostTree(o: PsOpts & { mark?: string } = {}): TreeOs {
  const os = o.os ?? hostOs();
  return {
    table: () => { const r = psTable(o); return "table" in r ? r.table : undefined; },
    marked: (nonce) => {
      const uid = process.getuid?.();
      if (uid === undefined) return [];
      const r = ps(markedArgs(os), o, 64 * 1024 * 1024);
      return "out" in r ? parsePsMarked(r.out, nonce, uid, o.mark ?? RUN_MARK).filter((p) => p !== process.pid) : [];
    },
  };
}
/** ps' table with each process' environment after its arguments: Linux procps `e`, macOS `-E`. */
const bothArgs = (os: Os | undefined) =>
  os === "darwin" ? ["-A", "-E", "-ww", "-o", "pid=,ppid=,pgid=,uid=,lstart=,command="] : ["-A", "-ww", "-o", "pid=,ppid=,pgid=,uid=,lstart=,args=", "e"];
/**
 * (Stage 10.5u) psTable and hostTree's marked() for every one of `marks` from ONE ps — the environment table with the
 * table's columns (a reap's look took the two one after the other: 4 ps of 25-35 ms idle, 150-350 ms under load, before
 * a server's lifeline killed anything). The table is psTable's (readTable: a line that could be this account's and does
 * not read makes it partial, `{ why }`); marked: this uid's PIDs whose environment has one of the marks as a word of its
 * own (parsePsMarked's rule), never this process.
 */
export function psTableMarked(marks: readonly { mark: string; nonce: string }[], o?: PsOpts): { table: ProcTable; marked: number[] } | { why: string } {
  const r = ps(bothArgs(o?.os ?? hostOs()), o, 64 * 1024 * 1024);
  if ("why" in r) return r;
  const uid = process.getuid?.();
  const entries = new Set(marks.filter((m) => /^[0-9a-f]{32}$/.test(m.nonce) && /^[A-Z_][A-Z0-9_]*$/.test(m.mark)).map((m) => `${m.mark}=${m.nonce}`));
  const t = readTable(r.out, o, uid);
  if ("why" in t) return t;
  const marked: number[] = [];
  if (uid !== undefined && entries.size) {
    for (const [pid, text] of t.rest) if (pid !== process.pid && t.table.get(pid)?.uid === uid && text.split(/\s+/).some((w) => entries.has(w))) marked.push(pid);
  }
  return { table: t.table, marked };
}

/**
 * Ends every process of this uid whose environment carries `mark`=<nonce> and what is below it (endTree: stopped first,
 * then killed while still itself). looked false: the table could not be read.
 */
export function sweepMarked(nonce: string, o: PsOpts & { mark?: string; signal?: (pid: number, sig: NodeJS.Signals) => void; self?: number } = {}): { killed: number; looked: boolean } {
  return endTree(hostTree(o), { nonce, signal: o.signal, self: o.self });
}

const MONTHS: Record<string, number> = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };
/** ps' lstart in the C locale and UTC ("Mon Dec  7 08:33:33 2026") as ms since the epoch; undefined: another shape. */
export function parseLstart(s: string): number | undefined {
  const m = /^[A-Z][a-z]{2}\s+([A-Z][a-z]{2})\s+(\d{1,2})\s+(\d{2}):(\d{2}):(\d{2})\s+(\d{4})$/.exec(s.trim());
  const mon = m ? MONTHS[m[1]!] : undefined;
  if (!m || mon === undefined) return undefined;
  const t = Date.UTC(Number(m[6]), mon, Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5]));
  return Number.isFinite(t) ? t : undefined;
}
/** Whether a process started at `lstart` (ps') is the one whose pidfile was written at `mtimeMs`. */
export function samePidfile(lstart: string, mtimeMs: number): boolean {
  const t = parseLstart(lstart);
  return t !== undefined && t >= mtimeMs - PIDFILE_BEFORE_MS && t <= mtimeMs + PIDFILE_AFTER_MS;
}
/** A pidfile's PID (its first token; "pid pgid ticks" of the older format reads the same) and mtime, or undefined. */
export function readPidfile(file: string): { pid: number; mtimeMs: number } | undefined {
  try {
    const pid = Number(readFileSync(file, "utf8").trim().split(/\s+/)[0]);
    if (!Number.isSafeInteger(pid) || pid <= 1) return undefined;
    return { pid, mtimeMs: statSync(file).mtimeMs };
  } catch { return undefined; }
}
/**
 * The process a pidfile names, in `table`: "same" (alive, and its start fits the pidfile's mtime: row given), "other"
 * (its PID is another process' now), "gone"; undefined: not a pidfile (unreadable, no PID).
 */
export function pidfileProc(file: string, table: ProcTable): { pid: number; state: "same"; row: ProcRow } | { pid: number; state: "other" | "gone" } | undefined {
  const f = readPidfile(file);
  if (!f) return undefined;
  const row = table.get(f.pid);
  if (!row) return { pid: f.pid, state: "gone" };
  return samePidfile(row.start, f.mtimeMs) ? { pid: f.pid, state: "same", row } : { pid: f.pid, state: "other" };
}

/** errno of a signal 0, undefined when it went through. */
const probe = (target: number): string | undefined => {
  try { process.kill(target, 0); return undefined; } catch (e) { return (e as NodeJS.ErrnoException).code ?? "E"; }
};
/** Whether process group `pgid` has a process (a signal 0 to it reaches one; EPERM: one of another account). */
export function groupAlive(pgid: number): boolean {
  if (!(pgid > 1)) return false;
  const e = probe(-pgid);
  return e === undefined || e === "EPERM";
}
/**
 * Whether a process other than `pgid` itself is in group `pgid` (a leader that ended: its group's signal is safe then):
 * no process in the group: no; the leader's PID free: yes (the group has a member, and the id is not reused while it
 * has one); else the table — not readable: no (nothing is killed on a guess).
 */
export function groupHasMembers(pgid: number, o?: PsOpts): boolean {
  if (!groupAlive(pgid)) return false;
  if (probe(pgid) === "ESRCH") return true;
  const r = psTable(o);
  if ("why" in r) return false;
  for (const [pid, row] of r.table) if (row.pgid === pgid && pid !== pgid) return true;
  return false;
}

/** A process' parent PID, 0 when it is gone or ps cannot tell. */
export function parentPid(pid: number, o?: PsOpts): number {
  if (!(pid > 0)) return 0;
  const r = ps(["-o", "ppid=", "-p", String(pid)], o);
  return "out" in r ? Number(r.out.trim()) || 0 : 0;
}
/** A process' command line as ps prints it (arguments joined by blanks), undefined when it is gone. */
export function argsOf(pid: number, o?: PsOpts): string | undefined {
  if (!(pid > 0)) return undefined;
  const r = ps(["-ww", "-o", "args=", "-p", String(pid)], o);
  return "out" in r && r.out.trim() ? r.out.trim() : undefined;
}
/** The resident memory (KiB) of a process and everything below it (`ps -A -o pid=,ppid=,rss=`), undefined: gone. */
export function rssTreeKb(pid: number, o?: PsOpts): number | undefined {
  const r = ps(["-A", "-o", "pid=,ppid=,rss="], o);
  if ("why" in r) return undefined;
  const rows = new Map<number, { ppid: number; rss: number }>();
  for (const line of r.out.split("\n")) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s*$/.exec(line);
    if (m) rows.set(Number(m[1]), { ppid: Number(m[2]), rss: Number(m[3]) });
  }
  if (!rows.has(pid)) return undefined;
  const kids = new Map<number, number[]>();
  for (const [p, { ppid }] of rows) if (p !== ppid) { const k = kids.get(ppid); if (k) k.push(p); else kids.set(ppid, [p]); }
  let kb = 0;
  const seen = new Set<number>();
  for (const stack = [pid]; stack.length;) {
    const p = stack.pop()!;
    if (seen.has(p)) continue;
    seen.add(p);
    kb += rows.get(p)?.rss ?? 0;
    stack.push(...(kids.get(p) ?? []));
  }
  return kb;
}
/**
 * The names of the environment this process was started with — what the exec gave it, before bun put a .env file's
 * values in (Linux procps `e`, macOS `-E`: the process' first environment). undefined when ps shows none (no ps, or an
 * environment hidden: no PATH= in it).
 */
export function startupEnvNames(o?: PsOpts & { pid?: number }): Set<string> | undefined {
  const os = o?.os ?? hostOs();
  const pid = String(o?.pid ?? process.pid);
  const r = ps(os === "darwin" ? ["-E", "-ww", "-o", "command=", "-p", pid] : ["-ww", "-o", "args=", "e", "-p", pid], o, 16 * 1024 * 1024);
  if ("why" in r) return undefined;
  const names = new Set<string>();
  for (const w of r.out.split(/\s+/)) { const m = /^([A-Za-z_][A-Za-z0-9_]*)=/.exec(w); if (m) names.add(m[1]!); }
  return names.has("PATH") ? names : undefined;
}

// ---- without blocking (Stage 10.5l) -----------------------------------------------------------------------------------
// A synchronous ps stops the server's event loop for 20-50 ms (procps reads all of /proc even for -p): a request path
// (Settings > LSP, an MCP or endpoint request, a project's release) and a spawn's aftermath use these instead.
// (Stage 10.6t, D528) Through Bun.spawn and its `exited`, not node:child_process execFile: under macOS `bun test` an
// async child_process call can lose its exit (oven-sh/bun#45483, bun 1.4.3 — the callback never came, 5 s in CI);
// Bun.spawn's `exited` is not touched by it. The shapes are execFile's (tests/platform-proc.test.ts "psRunAsync").

/** psRun's asynchronous twin: the same environment, 5 s at most; status null: it did not finish. */
export type OsRunAsync = (file: string, args: string[], o?: { maxBuffer?: number; timeoutMs?: number }) => Promise<{ status: number | null; stdout: string }>;
/**
 * Exit code and output; null when it was not run, ended by a signal, printed more than maxBuffer bytes (16 MiB; the
 * first maxBuffer bytes are its stdout) or ran past timeoutMs (5000; what it printed so far) — those two are killed.
 */
export const psRunAsync: OsRunAsync = async (file, args, o) => {
  const max = o?.maxBuffer ?? 16 * 1024 * 1024;
  let p: Bun.Subprocess<"ignore", "pipe", "ignore">;
  try { p = Bun.spawn({ cmd: [file, ...args], stdin: "ignore", stdout: "pipe", stderr: "ignore", env: { ...PS_SPAWN_ENV } }); } catch { return { status: null, stdout: "" }; }
  const reader = p.stdout.getReader();
  let cut = false;
  const stop = () => { cut = true; try { p.kill("SIGKILL"); } catch {} reader.cancel().catch(() => {}); };
  const timer = setTimeout(stop, o?.timeoutMs ?? 5000);
  const chunks: Uint8Array[] = [];
  let n = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (n + value.byteLength > max) { chunks.push(value.subarray(0, max - n)); stop(); break; }
      chunks.push(value);
      n += value.byteLength;
    }
  } catch { cut = true; }
  const code = await p.exited;
  clearTimeout(timer);
  const stdout = Buffer.concat(chunks).toString("utf8");
  return { status: cut || p.signalCode ? null : code, stdout };
};
/** How a caller reaches ps without blocking (tests give a fake `runAsync`). */
export type PsAsyncOpts = { runAsync?: OsRunAsync; ps?: string | null; caller?: number };
/** Runs ps with `args` without blocking: its output, or why not. */
export async function psAsync(args: string[], o?: PsAsyncOpts, maxBuffer?: number): Promise<{ out: string } | { why: string }> {
  const bin = prog(o);
  if (!bin) return { why: "no ps in /bin or /usr/bin" };
  let r: Awaited<ReturnType<OsRunAsync>>;
  try { r = await (o?.runAsync ?? psRunAsync)(bin, args, maxBuffer ? { maxBuffer } : undefined); } catch (e) { return { why: `${bin} failed: ${(e as Error).message}` }; }
  if (r.status !== 0) return { why: `${bin} ${r.status === null ? "did not finish" : `exited ${r.status}`}` };
  return { out: r.stdout };
}
/** psTable without blocking. */
export async function psTableAsync(o?: PsAsyncOpts): Promise<{ table: ProcTable } | { why: string }> {
  const r = await psAsync(["-A", "-o", "pid=,ppid=,pgid=,uid=,lstart="], o);
  if ("why" in r) return r;
  return wholeTable(r.out, o);
}
/** groupHasMembers without blocking: the signals at once, the table (only when the leader's PID is held) asynchronously. */
export async function groupHasMembersAsync(pgid: number, o?: PsAsyncOpts): Promise<boolean> {
  if (!groupAlive(pgid)) return false;
  if (probe(pgid) === "ESRCH") return true;
  const r = await psTableAsync(o);
  if ("why" in r) return false;
  for (const [pid, row] of r.table) if (row.pgid === pgid && pid !== pgid) return true;
  return false;
}
// ---- CPU time (Stage 10.9g, D541) -----------------------------------------------------------------------------------
/**
 * ps' table with each process' CPU time, user and system, its own and that of the children it waited for (a `make` whose
 * compilers each lived between two looks still shows their work): Linux procps `bsdtime` ("MMM:SS", whole seconds) with
 * the BSD option S — procps' `time` and `cputime` do not take S (measured with procps-ng 4.0.4: `ps S -o time` 0 where
 * `bsdtime` showed 0:02) —, macOS `-S` with `time` ("M:SS.ss"). The table's columns come first, so readTable checks it
 * whole as psTable's; the time is each row's text after lstart.
 */
const cpuArgs = (os: Os | undefined) =>
  os === "darwin" ? ["-A", "-S", "-o", "pid=,ppid=,pgid=,uid=,lstart=,time="] : ["-A", "-o", "pid=,ppid=,pgid=,uid=,lstart=,bsdtime=", "S"];
/** A CPU time ps printed ("[DD-][HH:]MM:SS[.ss]", Linux' bsdtime "MMM:SS", macOS' "M:SS.ss") in seconds; undefined: another shape. */
export function parseCpuTime(s: string): number | undefined {
  const m = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)$/.exec(s.trim());
  if (!m) return undefined;
  const t = Number(m[1] ?? 0) * 86400 + Number(m[2] ?? 0) * 3600 + Number(m[3]) * 60 + Number(m[4]);
  return Number.isFinite(t) ? t : undefined;
}
/** What psCpuAsync reads: the table, and each process' CPU time in seconds (a row whose time did not read has none). */
export type CpuTable = { table: ProcTable; cpu: Map<number, number> };
/** ps' table with CPU times (cpuArgs), without blocking (psAsync: 5 s, 16 MiB at most), or why it could not be read. */
export async function psCpuAsync(o?: PsAsyncOpts & { os?: Os }): Promise<CpuTable | { why: string }> {
  const r = await psAsync(cpuArgs(o?.os ?? hostOs()), o);
  if ("why" in r) return r;
  const t = readTable(r.out, o);
  if ("why" in t) return t;
  const cpu = new Map<number, number>();
  for (const [pid, text] of t.rest) { const s = parseCpuTime(text); if (s !== undefined) cpu.set(pid, s); }
  return { table: t.table, cpu };
}

/** rssTreeKb of each of `pids` from one ps table read without blocking (rssTreeKb itself over its output). */
export async function rssTreesKbAsync(pids: readonly number[], o?: PsAsyncOpts): Promise<Map<number, number | undefined>> {
  const out = new Map<number, number | undefined>();
  if (!pids.length) return out;
  const r = await psAsync(["-A", "-o", "pid=,ppid=,rss="], o);
  const given: PsOpts = "out" in r ? { ps: "ps", run: () => ({ status: 0, stdout: r.out }) } : { ps: null };
  for (const pid of pids) out.set(pid, rssTreeKb(pid, given));
  return out;
}
