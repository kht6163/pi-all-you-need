/**
 * The server's own programs on this computer, outside any project's shell (Stage 6.3f, D349; wave 6.3, D348's design
 * §5.4 and §5.7): push's git steps (src/git-host.ts: the host steps and, since 6.3f, the steps that read the agent's
 * objects, which ran in a bwrap jail before), and with them every program the server starts for itself to check
 * something. One place, so the way leftovers are caught changes here alone (wave 6.4, D350: the server
 * becomes a systemd user service whose cgroup is the outer net; this stays its inner one).
 *
 * A launch gets:
 *  - exactly the environment it is given (Bun.spawn's env is the whole environment: nothing of the server's);
 *  - `prefix` first when given (push: prlimit's limits), then util-linux `setpriv --pdeathsig KILL` when there is one,
 *    so the program dies with the server from its first instruction on;
 *  - its own session and process group (detached), recorded as "<pid> <pid> <start>" in <pgids>/<tag>-<pid> while it
 *    runs: the boot reap and the 60 s prune (src/reap.ts reapProcessGroups) kill a group a dead server left, only
 *    while its leader is the recorded process;
 *  - kill(): SIGKILL to the whole group while its leader is the recorded process (src/mcp/procs.ts killGroup), and
 *    after the leader exited to what is still in the group (a member keeps the group id from being reused). A child
 *    that made a session of its own (setsid) is not in the group: the programs started here keep theirs in it (Chrome's
 *    processes stay in the group of whoever started it).
 * hostRun() is a whole run with its output: capped, a time limit, an abort, and what the leader left in its group
 * killed when it exits. The output is RAW: mask it before it reaches a log, the browser or the model.
 * Nothing here imports src/project-runner.ts, src/agent.ts or src/server.ts.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import type { Subprocess } from "bun";
import { killGroup, procStat } from "./mcp/procs.ts";
import { groupHasMembers } from "./reap.ts";

export const SETPRIV = "/usr/bin/setpriv";
/** How long a run's pipes may stay open after its leader exited and its group was killed (then the rest is dropped). */
export const HOST_PIPE_GRACE_MS = 1000;

/** What a launch's group file is named after (data/run/pgids/<tag>-<pid>). */
const TAG = /^[a-z]{1,20}$/;
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const bad = (s: unknown) => typeof s !== "string" || s.includes("\0");

export type HostLaunch = {
  /** The program and its arguments; argv[0] an absolute path (no PATH lookup). */
  argv: readonly string[];
  /** The whole environment. */
  env: Record<string, string>;
  /** An absolute folder. */
  cwd: string;
  /** data/run/pgids: where the group file goes. */
  pgids: string;
  /** The group file's name: <tag>-<pid> (push, archify, design, chrome). */
  tag: string;
  /** In front of setpriv (push: prlimit with its limits and "--"). */
  prefix?: readonly string[];
  /** Refuse (throw) when this computer has no setpriv now (push: it was there when the server started). */
  requirePdeath?: boolean;
  stdin?: "ignore" | Uint8Array;
};
export type HostProc = {
  proc: Subprocess<any, "pipe", "pipe">;
  /** The argv that was spawned (prefix, setpriv, the program). */
  argv: readonly string[];
  /** Kills the group (see the head of this file); safe to call again. */
  kill(): void;
  /** Removes the group file (once the run is over). */
  release(): void;
};

/** setpriv's prefix, or nothing when this computer has none. */
export const pdeathArgs = (): string[] => (existsSync(SETPRIV) ? [SETPRIV, "--pdeathsig", "KILL", "--"] : []);
/** The argv a launch spawns. */
export const hostArgv = (o: Pick<HostLaunch, "argv" | "prefix">): string[] => [...(o.prefix ?? []), ...pdeathArgs(), ...o.argv];

/** Starts a launch (throws when its options are not ones or the program cannot start). */
export function hostSpawn(o: HostLaunch): HostProc {
  if (!Array.isArray(o.argv) || !o.argv.length || o.argv.some(bad) || !isAbsolute(o.argv[0]!)) throw new Error("host launch: invalid argv");
  if (bad(o.cwd) || !isAbsolute(o.cwd) || !TAG.test(o.tag) || bad(o.pgids) || !isAbsolute(o.pgids)) throw new Error("host launch: invalid options");
  for (const [k, v] of Object.entries(o.env)) if (!ENV_NAME.test(k) || bad(v)) throw new Error(`host launch: invalid environment variable: ${k}`);
  const argv = hostArgv(o);
  if (o.requirePdeath && !argv.includes(SETPRIV)) throw new Error("host launch: setpriv is missing");
  const proc = Bun.spawn(argv, { cwd: o.cwd, env: { ...o.env }, stdin: o.stdin ?? "ignore", stdout: "pipe", stderr: "pipe", detached: true });
  const pid = proc.pid;
  // (read at once: the leader is at least a zombie until this process's loop reaps it)
  const start = procStat(pid)?.start ?? "";
  const file = join(o.pgids, `${o.tag}-${pid}`);
  if (start) { try { mkdirSync(o.pgids, { recursive: true, mode: 0o700 }); writeFileSync(file, `${pid} ${pid} ${start}\n`, { mode: 0o600 }); } catch {} }
  const kill = () => {
    const exited = proc.exitCode !== null || proc.signalCode !== null;
    if (!exited) {
      if (!(start && killGroup(pid, start, "SIGKILL"))) { try { proc.kill("SIGKILL"); } catch {} }
    } else {
      // (a leader gone: its group id cannot be taken while a member lives, so these are still its; a process that has
      // the number now with another start time is someone else's, and so may be a group it leads)
      const now = procStat(pid);
      if (now && now.start !== start) return;
      if (groupHasMembers(pid)) { try { process.kill(-pid, "SIGKILL"); } catch {} }
    }
  };
  return { proc, argv, kill, release: () => { if (start) rmSync(file, { force: true }); } };
}

/**
 * code: the exit status, null when the run was killed (its time limit, an abort, `until`). answered: `until` held on its
 * output and the run was killed for it (Stage 9.3o). stuck (Stage 9.4a, with `snapshot`): when the time limit killed
 * it, what was in its group just before (groupProcesses).
 */
export type HostRunResult = { code: number | null; stdout: string; stderr: string; truncated: boolean; timedOut: boolean; answered?: boolean; stuck?: string[] };

/** How many processes groupProcesses names at most. */
const GROUP_NAMES = 24;
/**
 * What is in process group `pgid` now (Stage 9.4a): one "<name> <state>[/<wchan>]" per process, the leader first, then
 * by pid, GROUP_NAMES at most — name: the value of its --type= argument (Chrome's zygote, renderer, gpu-process, ...),
 * else its comm; state: /proc's letter (R running, S sleeping, D in the kernel uninterruptibly, T stopped, Z zombie);
 * wchan: the kernel function it waits in. Nothing else of its command line (no paths, no values). A run that hung
 * printing nothing says which of its processes held it and where.
 */
export function groupProcesses(pgid: number): string[] {
  const found: { pid: number; line: string }[] = [];
  let names: string[] = [];
  try { names = readdirSync("/proc"); } catch { return []; }
  for (const n of names) {
    if (!/^\d+$/.test(n)) continue;
    try {
      const s = readFileSync(`/proc/${n}/stat`, "utf8");
      const close = s.lastIndexOf(")");
      const f = s.slice(close + 2).split(" ");
      if (Number(f[2]) !== pgid) continue;
      let name = s.slice(s.indexOf("(") + 1, close);
      try { const t = /(?:^|\0)--type=([a-z0-9-]{1,40})(?:\0|$)/.exec(readFileSync(`/proc/${n}/cmdline`, "latin1")); if (t) name = t[1]!; } catch {}
      let wchan = "";
      try { wchan = readFileSync(`/proc/${n}/wchan`, "utf8").trim(); } catch {}
      const clean = (v: string) => v.replace(/[^\w.:-]/g, "?").slice(0, 40);
      found.push({ pid: Number(n), line: `${clean(name)} ${clean(f[0] ?? "?")}${wchan && wchan !== "0" ? `/${clean(wchan)}` : ""}` });
    } catch {}
  }
  found.sort((a, b) => (a.pid === pgid ? -1 : b.pid === pgid ? 1 : a.pid - b.pid));
  const lines = found.slice(0, GROUP_NAMES).map((p) => p.line);
  if (found.length > GROUP_NAMES) lines.push(`… ${found.length - GROUP_NAMES} more`);
  return lines;
}

/**
 * A stream's first `max` bytes (the rest drained, `more` set), until its end or `cut` settles; decoded once. `seen`, when
 * given, gets the kept text so far after each chunk (decoded as it comes: a character split between chunks waits).
 */
async function collect(stream: ReadableStream<Uint8Array>, max: number, cut: Promise<unknown>, seen?: (text: string) => void): Promise<{ text: string; more: boolean }> {
  const parts: Uint8Array[] = [];
  let kept = 0, more = false, sofar = "";
  const live = seen ? new TextDecoder() : undefined;
  const reader = stream.getReader();
  const stop = cut.then(() => "cut" as const);
  try {
    for (;;) {
      const got = await Promise.race([reader.read(), stop]);
      // (cut: something outside the group still held the pipe; what it may have written is dropped)
      if (got === "cut") { more = true; await reader.cancel().catch(() => {}); break; }
      if (got.done) break;
      const chunk = got.value;
      if (kept >= max) { if (chunk.length) more = true; continue; }
      const take = Math.min(chunk.length, max - kept);
      if (take < chunk.length) more = true;
      parts.push(take === chunk.length ? chunk : chunk.subarray(0, take));
      kept += take;
      if (live) { sofar += live.decode(take === chunk.length ? chunk : chunk.subarray(0, take), { stream: true }); seen!(sofar); }
    }
  } finally { try { reader.releaseLock(); } catch {} }
  return { text: new TextDecoder().decode(Buffer.concat(parts)), more };
}

/**
 * A whole run (Archify's finalize, design mode's check, Chrome's probe): at most `maxBytes` of stdout and of stderr
 * each (the rest read and dropped: truncated), killed with its group after `timeoutMs` or on `signal`; when the leader
 * exits, what it left in its group is killed too and its pipes are read for at most HOST_PIPE_GRACE_MS more.
 * `until` (Stage 9.3o): a run whose answer is its output (Chrome's probe: the page printed) — once it holds on the stdout
 * kept so far while the leader still runs, the group is killed as on the time limit (answered; code null): a program that
 * hangs after printing its answer is not waited for to `timeoutMs`.
 * `snapshot` (Stage 9.4a): when the time limit kills it, the result's `stuck` names what was in its group first.
 * Rejects (nothing started) when the signal is already aborted or the program cannot start.
 */
export async function hostRun(o: HostLaunch & { timeoutMs: number; maxBytes: number; signal?: AbortSignal; until?: (stdout: string) => boolean; snapshot?: boolean }): Promise<HostRunResult> {
  if (o.signal?.aborted) throw new Error("aborted");
  const h = hostSpawn(o);
  let timedOut = false, killed = false, answered = false, stuck: string[] | undefined;
  const kill = () => { killed = true; h.kill(); };
  const until = o.until;
  const seen = until ? (text: string) => {
    if (killed || h.proc.exitCode !== null || h.proc.signalCode !== null || !until(text)) return;
    answered = true; kill();
  } : undefined;
  const timer = setTimeout(() => { timedOut = true; if (o.snapshot) stuck = groupProcesses(h.proc.pid); kill(); }, o.timeoutMs);
  const onAbort = () => kill();
  o.signal?.addEventListener("abort", onAbort, { once: true });
  let grace: ReturnType<typeof setTimeout> | undefined;
  try {
    const exited = h.proc.exited.then((code) => { h.kill(); return code; });
    const cut = exited.then(() => new Promise<void>((r) => { grace = setTimeout(r, HOST_PIPE_GRACE_MS); }));
    const [out, err, code] = await Promise.all([collect(h.proc.stdout, o.maxBytes, cut, seen), collect(h.proc.stderr, o.maxBytes, cut), exited]);
    return { code: killed ? null : code, stdout: out.text, stderr: err.text, truncated: out.more || err.more, timedOut, ...(until ? { answered } : {}), ...(stuck ? { stuck } : {}) };
  } finally {
    clearTimeout(timer);
    clearTimeout(grace);
    o.signal?.removeEventListener("abort", onAbort);
    h.kill(); // (a read that failed leaves nothing running; once all is gone, nothing)
    h.release();
  }
}
