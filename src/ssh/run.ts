/**
 * Running the host ssh (Stage 3.9c, D161): the one spawn of a short ssh call (-G, -O check / exit, the scan) and the
 * context every SSH spawn shares — the pinned client, the made environment, the run folder as cwd, and the argv
 * recheck (src/ssh/argv.ts allowedSshArgs) right before the spawn. ssh's stderr is read up to SSH_LIMITS.stderrBytes
 * (for classify only; never shown raw), stdout up to the caller's cap; a call past its time is killed.
 *
 * (Stage 6.6e, D359) A short call leads its own process group (spawned detached, under `setpriv --pdeathsig KILL` when
 * there, as a master): past its time the whole group is killed, and when ssh ends what the owner's config made it start
 * and left there (a Match exec's background child, the ProxyCommand's children: ssh signals the proxy it started, not
 * what that one started) goes too; the transport's close() ends the calls in flight the same way. A program meant to
 * outlive the call leaves the group itself (setsid, a daemon).
 */
import { readdirSync, readFileSync } from "node:fs";
import type { Subprocess } from "bun";
import { allowedSshArgs, type ArgvKind } from "./argv.ts";
import { madeEnv, stillPinned, type SshBin } from "./binary.ts";
import { SSH_LIMITS } from "./types.ts";
import { procStat } from "../mcp/procs.ts";
import { ownPgid, sameStart } from "../reap.ts";
import { PIPE_GRACE_MS } from "../stream-read.ts";

export type SshRunContext = {
  ssh: SshBin;
  /** data/run/ssh: the cwd of every ssh */
  cwd: string;
  /** the server's environment (madeEnv takes SSH_AUTH_SOCK and PATH from it) */
  from: Record<string, string | undefined>;
  /** (Stage 6.6e) setpriv, when there: a short call's ssh dies with the server (masters and channels get it apart) */
  setpriv?: string;
  /** (Stage 6.6e) the transport's short calls in flight: its close() ends each with its group */
  calls?: Set<() => void>;
};
export type ShortResult = { code: number | null; out: string; err: string; timedOut: boolean };

/** Thrown when an argv is not one a builder makes, or the client is not the pinned file: nothing is spawned. */
export class SpawnRefused extends Error {}

/** The checks before any ssh spawn: the client still the pinned file, the argv a builder's. */
export function spawnCheck(ctx: SshRunContext, kind: ArgvKind, argv: readonly string[]): void {
  if (!stillPinned(ctx.ssh)) throw new SpawnRefused("ssh's file changed since the server started (restart the server)");
  if (!allowedSshArgs(kind, argv)) throw new SpawnRefused(`not a ${kind} argv the builders make`);
}

/**
 * Reads a stream to its end, keeping at most `max` bytes (the rest is drained). `cut` settles: the reading stops there
 * (a ProxyCommand child left holding the pipe does not keep the caller waiting).
 */
export async function readCapped(s: ReadableStream<Uint8Array> | null | undefined, max: number, cut?: Promise<unknown>): Promise<{ bytes: Uint8Array; more: boolean }> {
  if (!s) return { bytes: new Uint8Array(), more: false };
  const parts: Uint8Array[] = [];
  let n = 0, more = false;
  const reader = s.getReader();
  const stop = cut?.then(() => "cut" as const);
  try {
    for (;;) {
      const got = await (stop ? Promise.race([reader.read(), stop]) : reader.read());
      if (got === "cut") { await reader.cancel().catch(() => {}); break; }
      if (got.done) break;
      const c = got.value;
      if (n >= max) { more = true; continue; }
      const take = c.subarray(0, max - n);
      parts.push(take);
      n += take.byteLength;
      if (take.byteLength < c.byteLength) more = true;
    }
  } catch {} finally { try { reader.releaseLock(); } catch {} }
  return { bytes: Buffer.concat(parts), more };
}
/** How long the pipes may stay open after ssh exited: src/stream-read.ts's. */
export { PIPE_GRACE_MS } from "../stream-read.ts";

/**
 * Whether a process other than `pid` is in process group `pid` of session `pid`: what is left of a group a detached
 * spawn led (its session and group ids are its pid). A shell's job, a pipeline's, has its group in the shell's session.
 */
function sessionGroupLeft(pid: number): boolean {
  let names: string[] = [];
  try { names = readdirSync("/proc"); } catch { return false; }
  for (const n of names) {
    if (!/^\d+$/.test(n) || Number(n) === pid) continue;
    try {
      const s = readFileSync(`/proc/${n}/stat`, "utf8");
      const f = s.slice(s.lastIndexOf(")") + 2).split(" ");
      if (Number(f[2]) === pid && Number(f[3]) === pid) return true;
    } catch {}
  }
  return false;
}

/**
 * Kills (SIGKILL) the process group an ssh leads (spawned detached: its own session and group, both ids its pid;
 * `start`: its start time when spawned) — also after ssh itself ended while what it started is still there (Stage 6.6e,
 * D359). The leader there: only when it is the recorded process (`ended`: this server reaped it, so a process with
 * that pid now is someone else's). The leader gone: only when its group, in its session, still has a member — a member
 * keeps the id from being taken, so the group is still the one ssh led (src/host-launch.ts hostSpawn's kill, src/reap.ts
 * groupHasMembers; the session too, as src/reap.ts reapHostSessions). Never this process's own group. A child that
 * left the group (setsid, a daemon) is not reached. True when the signal went. (Stage 10.5b) `ended` asks no ps: whether
 * any process holds the pid is signal 0's answer — a synchronous ps on every short call's end stalled the event loop.
 */
export function endGroup(pid: number, start: string, ended = false): boolean {
  if (!Number.isInteger(pid) || pid <= 1 || pid === process.pid || pid === ownPgid()) return false;
  const now = ended ? (held(pid) ? "someone's" : undefined) : procStat(pid);
  if (now) { if (now === "someone's" || now.pgid !== pid || (start !== "" && !sameStart(start, now.start))) return false; }
  else if (!sessionGroupLeft(pid)) return false;
  try { process.kill(-pid, "SIGKILL"); return true; } catch { return false; }
}
/** Whether some process has `pid` (signal 0: a check only; EPERM: someone else's). */
function held(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (e: any) { return e?.code === "EPERM"; }
}
/**
 * (Stage 6.6e) Kills a detached spawn's whole group, then the process itself in case the group signal could not go.
 * (Stage 10.5b) Not reaped yet, the pid is still this spawn's (a zombie at worst) and its group id is its pid (spawned
 * detached): no ps is asked.
 */
export function killSpawn(p: Subprocess): void {
  const ended = p.exitCode !== null || p.signalCode !== null;
  if (ended) { endGroup(p.pid, "", true); return; }
  if (p.pid > 1 && p.pid !== process.pid && p.pid !== ownPgid()) { try { process.kill(-p.pid, "SIGKILL"); } catch {} }
  try { p.kill("SIGKILL"); } catch {}
}

/**
 * A short ssh call: checked, spawned with the made env in the run folder, stdin closed (or `stdin`), killed after
 * `timeoutMs` with its process group; once ssh ended, what is left of its group goes (-G and the scan: the owner's
 * config ran; -O, forward's too, reads none). See the module comment.
 */
export async function runShort(ctx: SshRunContext, kind: ArgvKind, argv: string[], o: { timeoutMs: number; outMax?: number; env?: Record<string, string> }): Promise<ShortResult> {
  spawnCheck(ctx, kind, argv);
  const cmd = ctx.setpriv ? [ctx.setpriv, "--pdeathsig", "KILL", "--", ctx.ssh.real, ...argv] : [ctx.ssh.real, ...argv];
  const p = Bun.spawn(cmd, { cwd: ctx.cwd, env: { ...madeEnv(ctx.from), ...o.env }, detached: true, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  let timedOut = false;
  const kill = () => killSpawn(p);
  ctx.calls?.add(kill);
  const t = setTimeout(() => { timedOut = true; kill(); }, o.timeoutMs);
  const exited = p.exited.then((c) => { if (kind !== "control" && kind !== "forward") endGroup(p.pid, "", true); return c; });
  try {
    const cut = exited.then(() => Bun.sleep(PIPE_GRACE_MS));
    const [out, err, code] = await Promise.all([readCapped(p.stdout as ReadableStream<Uint8Array>, o.outMax ?? 65_536, cut), readCapped(p.stderr as ReadableStream<Uint8Array>, SSH_LIMITS.stderrBytes, cut), exited]);
    const dec = new TextDecoder();
    return { code: timedOut ? null : code, out: dec.decode(out.bytes), err: dec.decode(err.bytes), timedOut };
  } finally {
    clearTimeout(t);
    ctx.calls?.delete(kill);
  }
}
