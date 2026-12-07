/**
 * One ssh master per host (Stage 3.9c, D161; the wiki's SSH remote projects design §5.3): the process, its readiness
 * and its end. The transport (src/ssh/transport.ts) decides when one starts (after the client check, the socket path,
 * the resolve and its hash, the self check) and what its state is.
 *
 * - spawn: detached (its own session and process group: a ProxyCommand chain's children go with a group kill, review
 *   S12), stdin /dev/null, stdout ignored, stderr read up to SSH_LIMITS.stderrBytes (classify only). (Stage 10.5g, D519)
 *   No parent-death wrapper: the moment it is spawned it is named in data/run/pgids (src/reap.ts trackPid, run.ts track) — the
 *   server killed outright, the lifeline (src/lifeline.ts) ends its group and everything below it (a ProxyCommand's
 *   setsid child too), and the next start's reap what is left; Linux and macOS alike.
 * - ready: the control socket exists and `ssh -O check` answers 0; the master exiting first is a failure (its stderr
 *   says which); past the time it is killed (timeout).
 * - stop: `-O exit`, then SIGTERM to the group, then SIGKILL (src/mcp/procs.ts killGroup with the spawn's handle: no ps);
 *   the socket goes.
 * - its end, however it came (a stop, a kill, the connection dropped): what is left of its group is killed (Stage 6.6e,
 *   D359; run.ts endGroup) — ssh signals the ProxyCommand it started, not what that one started, and the group signals
 *   above reached the group only while the master itself was there; then its pgids file goes.
 * - startup (reapMasters): a previous run's sockets and its <hostId>.pid files (written until Stage 10.5g) are removed;
 *   nothing is killed there — the server's start reap ends what data/run/pgids names (the files there are the ones
 *   whose process is known by their mtime).
 */
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { killGroup } from "../mcp/procs.ts";
import { controlPathMax, pathFits } from "../platform/sun-path.ts";
import type { Os } from "../platform/index.ts";
import { spawnStart } from "../reap.ts";
import { controlArgs } from "./argv.ts";
import { madeEnv } from "./binary.ts";
import { endGroup, runShort, spawnCheck, track, type SpawnedGroup, type SshRunContext } from "./run.ts";
import { SSH_LIMITS } from "./types.ts";

export type MasterProc = {
  pid: number;
  start: string;
  /** the spawn's handle (Stage 10.5g: its group is signalled from it, no ps) */
  proc: SpawnedGroup;
  /** settles when the process ended */
  exited: Promise<number | null>;
  /** ssh's stderr so far (at most stderrBytes) */
  stderr: () => string;
  /** whether it ended */
  done: () => boolean;
  /** set once piayn asked it to stop (its end is then not a failure) */
  stopping: boolean;
};

export const pidFile = (run: string, hostId: string) => join(run, `${hostId}.pid`);
export const socketPath = (run: string, hostId: string) => join(run, `${hostId}.sock`);

/**
 * A socket path ssh can take as its ControlPath (§5.2): no %, $ or ~ (ssh expands them there), and (Stage 10.5g, D519)
 * at most src/platform/sun-path.ts controlPathMax bytes — 90 on Linux, 86 on macOS (`os`: tests) — the master binds it
 * with a 17-byte suffix first, and until 10.5g a limit of 100 let 91-100 through to ssh's "too long for Unix domain socket".
 */
export const socketPathOk = (p: string, os?: Os): boolean => pathFits(p, controlPathMax(os)) && !/[%$~\s"'\\]/.test(p);

/** Spawns a master with the built argv (checked again here) and `env` (the made env, plus the relay's in 3.9c2). */
export function spawnMaster(ctx: SshRunContext, o: { hostId: string; argv: string[]; env?: Record<string, string> }): MasterProc {
  spawnCheck(ctx, "master", o.argv);
  const run = ctx.cwd;
  mkdirSync(run, { recursive: true, mode: 0o700 });
  const p = Bun.spawn([ctx.ssh.real, ...o.argv], { cwd: run, env: { ...madeEnv(ctx.from), ...o.env }, detached: true, stdin: "ignore", stdout: "ignore", stderr: "pipe" });
  // (Stage 10.5g, D519) named for the lifeline at once (its mtime names the process: no ps)
  const release = track(ctx, p.pid);
  const start = spawnStart();
  // (Stage 6.6e, D359) once it ended, what it started that is still in its group goes, and then its pgids file (a file
  // left after a clean end would name a pid that may be someone else's by the next start)
  void p.exited.then(() => { endGroup(p); release(); });
  let err = "";
  let ended = false;
  // ssh's stderr as it comes, at most stderrBytes (the rest drained); the reading stops a moment after the exit (a
  // ProxyCommand child may keep the pipe)
  const dec = new TextDecoder();
  const reading = (async () => {
    const reader = (p.stderr as ReadableStream<Uint8Array>).getReader();
    const cut = p.exited.then(() => Bun.sleep(300)).then(() => "cut" as const);
    try {
      for (;;) {
        const got = await Promise.race([reader.read(), cut]);
        if (got === "cut") { await reader.cancel().catch(() => {}); break; }
        if (got.done) break;
        if (err.length < SSH_LIMITS.stderrBytes) err = (err + dec.decode(got.value, { stream: true })).slice(0, SSH_LIMITS.stderrBytes);
      }
    } catch {} finally { try { reader.releaseLock(); } catch {} }
  })();
  const m: MasterProc = {
    pid: p.pid, start, proc: p,
    exited: p.exited.then(async (c) => { ended = true; await Promise.race([reading, Bun.sleep(500)]); return c; }),
    stderr: () => err,
    done: () => ended,
    stopping: false,
  };
  return m;
}

/**
 * Waits for the master's socket and `-O check`: "ready", "exited" (it ended first) or "timeout". `ms`: the time, or a
 * function of the deadline (the auth relay moves it while a login question waits, §5.8).
 */
export async function waitReady(ctx: SshRunContext, m: MasterProc, sock: string, ms: number | (() => number), cancelled: () => boolean = () => false): Promise<"ready" | "exited" | "timeout" | "cancelled"> {
  const start = Date.now();
  const deadline = typeof ms === "number" ? () => start + ms : ms;
  for (let step = 10; ; step = Math.min(step * 2, 100)) {
    if (m.done()) return "exited";
    if (cancelled()) return "cancelled";
    let isSock = false;
    try { isSock = statSync(sock).isSocket(); } catch {}
    if (isSock) {
      const r = await runShort(ctx, "control", controlArgs(sock, "check"), { timeoutMs: 5_000 }).catch(() => undefined);
      if (r?.code === 0) return "ready";
      if (m.done()) return "exited";
    }
    if (Date.now() > deadline()) return "timeout";
    await Promise.race([Bun.sleep(step), m.exited]);
  }
}

/** Stops a master: -O exit, SIGTERM to its group, SIGKILL; the socket goes. */
export async function stopMaster(ctx: SshRunContext, m: MasterProc, o: { hostId: string; sock: string; graceMs?: number }): Promise<void> {
  m.stopping = true;
  const grace = o.graceMs ?? 2_000;
  const gone = (ms: number) => Promise.race([m.exited.then(() => true), Bun.sleep(ms).then(() => m.done())]);
  if (!m.done()) {
    let asked = false;
    try { if (existsSync(o.sock)) asked = (await runShort(ctx, "control", controlArgs(o.sock, "exit"), { timeoutMs: 5_000 })).code === 0; } catch {}
    if (!(asked && (await gone(grace)))) {
      signal(m, "SIGTERM");
      if (!(await gone(grace))) {
        signal(m, "SIGKILL");
        await gone(grace);
      }
    }
  }
  // what is left of its group (a ProxyCommand's child), also once the master ended (Stage 6.6e: spawnMaster's end does
  // it too; here before the pidfile goes)
  endGroup(m.proc);
  rmSync(pidFile(ctx.cwd, o.hostId), { force: true });
  rmSync(o.sock, { force: true });
}
/** The master's group signalled from its handle (no ps), then the master itself in case the group could not be. */
function signal(m: MasterProc, sig: NodeJS.Signals): void {
  if (!killGroup(m.pid, m.start, sig, m.proc)) { try { process.kill(m.pid, sig); } catch {} }
}
/** Kills a master at once (the server's teardown when -O would take too long; a ready-wait past its time). */
export function killMaster(m: MasterProc): void {
  m.stopping = true;
  signal(m, "SIGKILL");
}

/**
 * Startup (§5.3): what a previous run left in the run folder — its sockets and (until Stage 10.5g) its <hostId>.pid
 * files — removed. (Stage 10.5g, D519) Nothing is killed here: a master now names itself in data/run/pgids (the
 * server's start reap ends it, its group and what is below it); an old pidfile's process is left alone (the old server's
 * parent-death signal ended its master; telling its group from another one would take ps or procfs). Returns what was removed.
 */
export function reapMasters(run: string): { removed: number } {
  let names: string[] = [];
  try { names = readdirSync(run); } catch { return { removed: 0 }; }
  let removed = 0;
  for (const n of names) {
    if (/^h[a-z0-9]{10}\.(?:pid|sock(?:\.fake)?)$/.test(n)) {
      rmSync(join(run, n), { force: true });
      removed++;
    }
  }
  return { removed };
}
