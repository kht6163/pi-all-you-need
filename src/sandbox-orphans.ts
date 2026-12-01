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
// - its program is bwrap (/proc/<pid>/exe is bwrapPath(), or that path " (deleted)" after an upgrade; never argv[0]);
// - its argv, read as bwrap reads its options, binds a file right in this home's data/run at /run/piayn/... (entry.sh:
//   every command sandbox; fs-helper.js: every file helper). No sandbox of another home has that (its own data/run,
//   even one whose home is somewhere inside this one's), nor any other bwrap (a project's folder is bound at its own
//   path, a scratch HOME from homes/).
// So another home's (its server gone too), another user's and a live server's are never touched. Each is killed as
// killSandbox() kills a run() (project-sandbox.ts killSandboxPid: SIGSTOP, its children, then it), all of the above and
// its start time read again just before and after the stop (Stage 5.8j); a zombie is left to init; nothing when this
// process is pid 1 itself (a container without an init: its own live sandboxes would have it for their parent). Not here: push's jail (it binds data/push folders at their own paths,
// has no fwd.py, and its git ends by itself). The server logs the count.
import { readdirSync, readFileSync, readlinkSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { killSandboxPid } from "./project-sandbox.ts";
import { bwrapPath } from "./sandbox.ts";

/** What the reaper reads of a process: its parent, start time (stat field 22), the four uids, program and argv. */
export type ProcRow = { pid: number; ppid: number; start: string; uids: number[]; exe: string; argv: string[] };

/**
 * The bwrap options the server's sandboxes are built of (sandbox.ts bwrapArgs, commandBwrapArgs, the file helper's
 * bind, archify, design and lsp binds) and how many arguments each takes. Reading stops at anything else: the command,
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
 * says how many. `bwrap`: the program to look for (default sandbox.ts bwrapPath(); none found: nothing to look for).
 */
export function reapOrphanSandboxes(runDir: string, o: { bwrap?: string } = {}): number {
  // (pid 1 itself, e.g. a container without an init: its own live sandboxes would have it for their parent)
  if (process.pid === 1) return 0;
  let bwrap: string;
  try { bwrap = o.bwrap ?? bwrapPath(); } catch { return 0; }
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
