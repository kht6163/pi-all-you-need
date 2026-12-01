// Sandboxes a dead server of this $PIAYN_HOME left behind (Stage 5.8h, D314). Every bwrap the server starts dies with
// it (setpriv --pdeathsig KILL in front, host-shell.ts pdeathPrefix; bwrap's own --die-with-parent) but for two windows:
// the sandbox's pid 1 while bwrap sets it up (a clone() clears the death signal and bwrap arms it there only once its
// setup is done: a server dying in those few ms leaves it with PPID 1, running the command — with the proxy, fwd.py
// keeps it for good — or waiting for good for the outer bwrap's go-ahead), and the first fraction of a millisecond
// before setpriv armed (the bash tool's shell: its script's run; the whole sandbox is left). At start (server.ts, before anything is spawned) reapOrphanSandboxes
// kills those of this home, and only those:
// - its parent is pid 1: a live server's sandbox is that server's child (its pid 1 the outer bwrap's), and nothing in a
//   sandbox can get the host's pid 1 for a parent (an orphan in a pid namespace goes to that namespace's pid 1);
// - it is this process's user (the real, effective, saved and filesystem uid);
// - its program is bwrap (/proc/<pid>/exe is bwrapPath() below, or that path " (deleted)" after an upgrade; never argv[0]);
// - its argv, read as bwrap reads its options, binds a file right in this home's data/run at /run/piayn/... (entry.sh:
//   every command sandbox; fs-helper.js: every file helper). No sandbox of another home has that (its own data/run,
//   even one whose home is somewhere inside this one's), nor any other bwrap (a project's folder is bound at its own
//   path, a scratch HOME from homes/).
// So another home's (its server gone too), another user's and a live server's are never touched. Each is killed by
// killSandboxPid (below: SIGSTOP, its children, then it), all of the above and
// its start time read again just before and after the stop (Stage 5.8j); a zombie is left to init; nothing when this
// process is pid 1 itself (a container without an init: its own live sandboxes would have it for their parent). Not here: push's jail (it binds data/push folders at their own paths,
// has no fwd.py, and its git ends by itself). The server logs the count.
// (Stage 6.4a, D351) The server starts no sandbox any more; this stays for one release so the first start after an
// upgrade still kills what the old version left (wave 6.5 or later removes it with its kill below).
import { lstatSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

/**
 * The bwrap an older version started (Stage 6.4e: src/sandbox.ts bwrapPath, gone with it, resolved it the same way):
 * PIAYN_BWRAP, else bwrap on /usr/bin:/bin:/usr/local/bin, by its real path; undefined when there is none.
 */
export function bwrapPath(): string | undefined {
  const found = process.env.PIAYN_BWRAP ?? Bun.which("bwrap", { PATH: "/usr/bin:/bin:/usr/local/bin" });
  if (!found) return undefined;
  try { return realpathSync(found); } catch { return undefined; }
}

/** What the reaper reads of a process: its parent, start time (stat field 22), the four uids, program and argv. */
export type ProcRow = { pid: number; ppid: number; start: string; uids: number[]; exe: string; argv: string[] };

/**
 * The bwrap options the server's sandboxes were built of (until Stage 6.4e: src/sandbox.ts bwrapArgs, commandBwrapArgs,
 * the file helper's bind, archify, design and lsp binds) and how many arguments each takes. Reading stops at anything else: the command,
 * or an option the server never gives (whatever follows it is not read as options: fewer matches, never more).
 */
const BWRAP_OPTIONS: ReadonlyMap<string, number> = new Map(Object.entries({
  "--bind": 2, "--ro-bind": 2, "--ro-bind-try": 2, "--symlink": 2, "--setenv": 2,
  "--proc": 1, "--dev": 1, "--tmpfs": 1, "--chdir": 1, "--hostname": 1,
  "--unshare-all": 0, "--die-with-parent": 0, "--new-session": 0, "--clearenv": 0,
})); // (a Map: an argv word like "constructor" is no option)
const BINDS = new Set(["--bind", "--ro-bind", "--ro-bind-try"]);

/**
 * The binds of a bwrap argv ([source, destination]; argv[0] is the program), read as bwrap reads its options, and
 * where the reading stopped (`end`: the command's index when the argv holds only BWRAP_OPTIONS).
 */
export function bwrapBinds(argv: readonly string[]): { binds: [string, string][]; end: number } {
  const binds: [string, string][] = [];
  let i = 1;
  for (; i < argv.length; ) {
    const n = BWRAP_OPTIONS.get(argv[i]!);
    if (n === undefined || i + n >= argv.length) break;
    if (BINDS.has(argv[i]!)) binds.push([argv[i + 1]!, argv[i + 2]!]);
    i += 1 + n;
  }
  return { binds, end: i };
}

/** Whether `p` is a sandbox a dead server of the home whose data/run is `runDir` left (the head of this file). */
export function isOrphanSandbox(p: ProcRow, o: { runDir: string; uid: number; bwrap: string }): boolean {
  if (p.ppid !== 1 || p.uids.length !== 4 || p.uids.some((u) => u !== o.uid)) return false;
  if (p.exe !== o.bwrap && p.exe !== `${o.bwrap} (deleted)`) return false;
  const run = resolve(o.runDir);
  // a file right in data/run as it is written (no "..", no "//": resolve() leaves it the same), at /run/piayn/...
  return bwrapBinds(p.argv).binds.some(([src, dst]) => resolve(src) === src && dirname(src) === run && src !== run && dst.startsWith("/run/piayn/"));
}

/**
 * /proc's row of a live process whose parent is pid 1 (the reaper's first filter), or undefined (another parent, gone,
 * a zombie: init reaps it, nothing to kill; unreadable).
 */
function orphanRow(pid: number): ProcRow | undefined {
  try {
    const st = readFileSync(`/proc/${pid}/stat`, "utf8");
    const f = st.slice(st.lastIndexOf(")") + 2).split(" ");
    if (f[1] !== "1" || f[0] === "Z" || f[0] === "X") return undefined;
    const uids = (/^Uid:\s+(.*)$/m.exec(readFileSync(`/proc/${pid}/status`, "utf8"))?.[1] ?? "").trim().split(/\s+/).map(Number);
    const exe = readlinkSync(`/proc/${pid}/exe`);
    const argv = readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0");
    if (argv.at(-1) === "") argv.pop();
    return { pid, ppid: 1, start: f[19]!, uids, exe, argv };
  } catch { return undefined; }
}

/**
 * Kills the sandboxes a dead server of this home left (the home whose data/run is `runDir`; the head of this file) and
 * says how many. `bwrap`: the program to look for (default bwrapPath(); none found: nothing to look for).
 */
export function reapOrphanSandboxes(runDir: string, o: { bwrap?: string } = {}): number {
  // (pid 1 itself, e.g. a container without an init: its own live sandboxes would have it for their parent)
  if (process.pid === 1) return 0;
  const bwrap = o.bwrap ?? bwrapPath();
  if (!bwrap) return 0;
  const uid = process.getuid?.();
  if (uid === undefined) return 0;
  let names: string[];
  try { names = readdirSync("/proc"); } catch { return 0; }
  // the whole list first: a killed outer bwrap's pid 1, still dying when the scan came to it, would have PPID 1 by then
  const found: ProcRow[] = [];
  const is = (p: ProcRow | undefined): p is ProcRow => !!p && isOrphanSandbox(p, { runDir, uid, bwrap });
  for (const n of names) {
    if (!/^\d+$/.test(n)) continue;
    const p = orphanRow(Number(n));
    if (is(p)) found.push(p);
  }
  // read again just before and after the stop: the same process (start time), still all of the above
  const still = (p: ProcRow) => { const now = orphanRow(p.pid); return is(now) && now.start === p.start; };
  let killed = 0;
  for (const p of found) if (still(p) && killSandboxPid(p.pid, () => still(p))) killed++;
  return killed;
}

/**
 * Kills an orphaned bwrap by pid (Stage 5.8h; until Stage 6.4a in project-sandbox.ts (now project-runner.ts), beside the kill of a live
 * run()'s sandbox): SIGSTOP it, then `same()` again (still the process the caller checked: its start time; a pid that
 * came round between the check and the stop is someone else's: sent SIGCONT and left), wait until it has stopped,
 * SIGKILL its children (under an outer bwrap: the sandbox's pid 1, which ends everything in its pid namespace), then
 * it. False when it was not killed. The wait matters: since Linux 5.0 only a fatal signal aborts a clone() in
 * progress, so a bwrap inside its clone() when the SIGSTOP comes finishes it and only stops on the way back to user
 * mode; a children list read before that could miss the new child. A stopped bwrap reaps nothing, so a child's pid is
 * not reused under us.
 */
export function killSandboxPid(pid: number, same: () => boolean): boolean {
  try { process.kill(pid, "SIGSTOP"); } catch { return false; }
  if (!same()) { try { process.kill(pid, "SIGCONT"); } catch {} return false; }
  waitStopped(pid);
  for (const c of childPids(pid)) { try { process.kill(c, "SIGKILL"); } catch {} }
  try { process.kill(pid, "SIGKILL"); } catch {}
  return true;
}
/**
 * How long killSandboxPid() waits for the SIGSTOPped bwrap to stop before it reads the children anyway (blocking: the
 * stop normally lands within a millisecond; the cap only bounds a task stuck in the kernel).
 */
const KILL_STOP_WAIT_MS = 100;
/** Blocks until every thread of pid is stopped (state T or t), a zombie or gone; at most KILL_STOP_WAIT_MS. */
function waitStopped(pid: number): void {
  const until = performance.now() + KILL_STOP_WAIT_MS;
  for (let i = 0; !isStopped(pid) && performance.now() < until; i++) if (i >= 20) Bun.sleepSync(1);
}
function isStopped(pid: number): boolean {
  let tids: string[];
  try { tids = readdirSync(`/proc/${pid}/task`); } catch { return true; }
  for (const tid of tids) {
    let stat: string;
    try { stat = readFileSync(`/proc/${pid}/task/${tid}/stat`, "utf8"); } catch { continue; } // that thread is gone
    if (!/^[TtZX]$/.test(stat.charAt(stat.lastIndexOf(")") + 2))) return false;
  }
  return true;
}
/** The children of pid (every thread's /proc/<pid>/task/<tid>/children); [] when they cannot be read. */
function childPids(pid: number): number[] {
  const out: number[] = [];
  try {
    for (const tid of readdirSync(`/proc/${pid}/task`)) {
      try { for (const c of readFileSync(`/proc/${pid}/task/${tid}/children`, "utf8").split(" ")) if (/^\d+$/.test(c)) out.push(Number(c)); } catch {}
    }
  } catch {}
  return out;
}

/**
 * The files an older version's sandbox kept in data/run (`runDir`) that nothing reads any more (Stage 6.4f, D351): the
 * in-sandbox entry (entry.sh), the proxy's forwarder (fwd.py) and Node preload (node-proxy.cjs), the proxy's socket
 * folder (proxy/). Removed at the start, before anything else runs (a link there is removed, never followed); the
 * names that were there, for the log. entry-host.sh and sh/ stay: the projects' shells use them. Kept, the owner's or
 * a later cleanup's: sandbox-allowlist.txt, homes/ (the scratch HOMEs), logs/proxy.log.
 */
export function dropSandboxFiles(runDir: string): string[] {
  const gone: string[] = [];
  for (const name of SANDBOX_FILES) {
    const p = join(runDir, name);
    try { lstatSync(p); } catch { continue; }
    try { rmSync(p, { recursive: true, force: true }); gone.push(name); } catch {}
  }
  return gone;
}
/** What dropSandboxFiles removes (in data/run). */
export const SANDBOX_FILES = ["entry.sh", "fwd.py", "node-proxy.cjs", "proxy"] as const;
