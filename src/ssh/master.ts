/**
 * One ssh master per host (Stage 3.9c, D161; the wiki's SSH remote projects design §5.3): the process, its readiness
 * and its end. The transport (src/ssh/transport.ts) decides when one starts (after the client check, the socket path,
 * the resolve and its hash, the self check) and what its state is.
 *
 * - spawn: `setpriv --pdeathsig KILL --` in front when setpriv is there (the server dying kills it; src/mcp/stdio.ts),
 *   detached (its own session and process group: a ProxyCommand chain's children go with a group kill — pdeathsig does
 *   not reach them, review S12), stdin /dev/null, stdout ignored, stderr read up to SSH_LIMITS.stderrBytes (classify
 *   only). The pidfile data/run/ssh/<hostId>.pid holds "pid pgid start" (the start: src/reap.ts spawnStart, read back with sameStart).
 * - ready: the control socket exists and `ssh -O check` answers 0; the master exiting first is a failure (its stderr
 *   says which); past the time it is killed (timeout).
 * - stop: `-O exit`, then SIGTERM to the group (its leader checked against the recorded start time), then SIGKILL; the
 *   pidfile and the socket go.
 * - its end, however it came (a stop, a kill, the connection dropped): what is left of its group is killed (Stage 6.6e,
 *   D359; run.ts endGroup) — ssh signals the ProxyCommand it started, not what that one started, and the group signals
 *   above reached the group only while the master itself was there.
 * - reap (startup): every pidfile's group is killed — its leader the recorded process, or (Stage 6.6e) gone with members
 *   left (a previous server's master killed by pdeathsig, its ProxyCommand's children not) — and the files go.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { killGroup } from "../mcp/procs.ts";
import { spawnStart } from "../reap.ts";
import { controlArgs } from "./argv.ts";
import { madeEnv } from "./binary.ts";
import { endGroup, runShort, spawnCheck, type SshRunContext } from "./run.ts";
import { SSH_LIMITS } from "./types.ts";

export type MasterProc = {
  pid: number;
  start: string;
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

/** A socket path ssh can take (§5.2): at most SSH_LIMITS.socketPath bytes, no %, $ or ~ (ssh expands them in ControlPath). */
export const socketPathOk = (p: string): boolean => Buffer.byteLength(p) <= SSH_LIMITS.socketPath && !/[%$~\s"'\\]/.test(p);

/** Spawns a master with the built argv (checked again here) and `env` (the made env, plus the relay's in 3.9c2). */
export function spawnMaster(ctx: SshRunContext, o: { hostId: string; argv: string[]; setpriv?: string; env?: Record<string, string> }): MasterProc {
  spawnCheck(ctx, "master", o.argv);
  const run = ctx.cwd;
  mkdirSync(run, { recursive: true, mode: 0o700 });
  const cmd = o.setpriv ? [o.setpriv, "--pdeathsig", "KILL", "--", ctx.ssh.real, ...o.argv] : [ctx.ssh.real, ...o.argv];
  const p = Bun.spawn(cmd, { cwd: run, env: { ...madeEnv(ctx.from), ...o.env }, detached: true, stdin: "ignore", stdout: "ignore", stderr: "pipe" });
  // (Stage 10.5b) its start from the clock (src/reap.ts spawnStart; checked within the pidfile window): no ps on a start
  const start = spawnStart();
  // detached: its own session, so its group id is its pid
  try { writeFileSync(pidFile(run, o.hostId), `${p.pid} ${p.pid} ${start}\n`, { mode: 0o600 }); } catch {}
  // (Stage 6.6e, D359) once it ended (reaped: `ended`), what it started that is still in its group goes, and so does its
  // pidfile while it is still this master's (a later master of the host writes its own): a pidfile left after a clean
  // end would name a pid that may be someone else's by the next start
  void p.exited.then(() => {
    endGroup(p.pid, start, true);
    try { if (readFileSync(pidFile(run, o.hostId), "utf8") === `${p.pid} ${p.pid} ${start}\n`) rmSync(pidFile(run, o.hostId), { force: true }); } catch {}
  });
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
    pid: p.pid, start,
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

/** Stops a master: -O exit, SIGTERM to its group, SIGKILL; the pidfile and the socket go. */
export async function stopMaster(ctx: SshRunContext, m: MasterProc, o: { hostId: string; sock: string; graceMs?: number }): Promise<void> {
  m.stopping = true;
  const grace = o.graceMs ?? 2_000;
  const gone = (ms: number) => Promise.race([m.exited.then(() => true), Bun.sleep(ms).then(() => m.done())]);
  if (!m.done()) {
    let asked = false;
    try { if (existsSync(o.sock)) asked = (await runShort(ctx, "control", controlArgs(o.sock, "exit"), { timeoutMs: 5_000 })).code === 0; } catch {}
    if (!(asked && (await gone(grace)))) {
      if (m.start) killGroup(m.pid, m.start, "SIGTERM"); else { try { process.kill(m.pid, "SIGTERM"); } catch {} }
      if (!(await gone(grace))) {
        if (m.start) killGroup(m.pid, m.start, "SIGKILL"); else { try { process.kill(m.pid, "SIGKILL"); } catch {} }
        await gone(grace);
      }
    }
  }
  // what is left of its group (a ProxyCommand's child), also once the master ended (Stage 6.6e: spawnMaster's end does
  // it too; here before the pidfile goes)
  endGroup(m.pid, m.start, m.done());
  rmSync(pidFile(ctx.cwd, o.hostId), { force: true });
  rmSync(o.sock, { force: true });
}
/** Kills a master at once (the server's teardown when -O would take too long; a ready-wait past its time). */
export function killMaster(m: MasterProc): void {
  m.stopping = true;
  if (m.start) killGroup(m.pid, m.start, "SIGKILL"); else { try { process.kill(m.pid, "SIGKILL"); } catch {} }
}

/**
 * Startup (§5.3): the masters a previous run left — every <hostId>.pid in the run folder, its group killed (run.ts
 * endGroup): its leader the recorded process (a reused pid is left alone), or (Stage 6.6e) gone with members left in its
 * group and session (the previous server died: setpriv's pdeathsig killed the master, not its ProxyCommand's children);
 * the pidfiles and the sockets removed. Returns the killed.
 */
export function reapMasters(run: string): { killed: number[]; removed: number } {
  let names: string[] = [];
  try { names = readdirSync(run); } catch { return { killed: [], removed: 0 }; }
  const killed: number[] = [];
  let removed = 0;
  for (const n of names) {
    if (/^h[a-z0-9]{10}\.pid$/.test(n)) {
      try {
        const [pid, pgid, start] = readFileSync(join(run, n), "utf8").slice(0, 200).trim().split(/\s+/);
        const g = Number(pgid);
        // (a leader there is killed with its group only when it is the recorded process; a leader gone: its group's members)
        if (Number(pid) === g && Number.isInteger(g) && g > 1 && start && endGroup(g, start)) killed.push(g);
      } catch {}
      rmSync(join(run, n), { force: true });
      removed++;
    } else if (/^h[a-z0-9]{10}\.sock(?:\.fake)?$/.test(n)) {
      rmSync(join(run, n), { force: true });
      removed++;
    }
  }
  return { killed, removed };
}
