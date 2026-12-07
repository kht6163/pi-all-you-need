/**
 * Running the host ssh (Stage 3.9c, D161): the one spawn of a short ssh call (-G, -O check / exit, the scan) and the
 * context every SSH spawn shares — the pinned client, the made environment, the run folder as cwd, and the argv
 * recheck (src/ssh/argv.ts allowedSshArgs) right before the spawn. ssh's stderr is read up to SSH_LIMITS.stderrBytes
 * (for classify only; never shown raw), stdout up to the caller's cap; a call past its time is killed.
 *
 * (Stage 6.6e, D359) A short call leads its own process group (spawned detached, as a master): past its time the whole
 * group is killed, and when ssh ends what the owner's config made it start and left there (a Match exec's background
 * child, the ProxyCommand's children: ssh signals the proxy it started, not what that one started) goes too; the
 * transport's close() ends the calls in flight the same way. A program meant to outlive the call leaves the group
 * itself (setsid, a daemon).
 * (Stage 10.5g, D519) No parent-death wrapper (the same code on Linux and macOS): a call that reads the owner's config
 * (-G, the scan) names itself in data/run/pgids the moment it is spawned (src/reap.ts trackPid) — a server killed outright leaves it
 * to the lifeline (src/lifeline.ts: its group and everything below it, a setsid child too) and the next start's reap;
 * -O and forward's calls read no config and start nothing. No ps and no procfs on a call's end (endGroup).
 */
import type { Subprocess } from "bun";
import { allowedSshArgs, type ArgvKind } from "./argv.ts";
import { madeEnv, stillPinned, type SshBin } from "./binary.ts";
import { SSH_LIMITS } from "./types.ts";
import { groupOrphaned, ownPgid, trackPid } from "../reap.ts";
import { PIPE_GRACE_MS } from "../stream-read.ts";

export type SshRunContext = {
  ssh: SshBin;
  /** data/run/ssh: the cwd of every ssh */
  cwd: string;
  /** the server's environment (madeEnv takes SSH_AUTH_SOCK and PATH from it) */
  from: Record<string, string | undefined>;
  /** (Stage 10.5g) data/run/pgids: a master and a call that reads the config name themselves there (src/reap.ts trackPid) */
  pgids?: string;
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

/** What endGroup needs of a process this one spawned detached (Bun's Subprocess). */
export type SpawnedGroup = { pid: number; exitCode: number | null; signalCode: unknown };
/**
 * Kills (SIGKILL) the process group an ssh this process spawned detached leads (its own session and group: both ids its
 * pid) — also after ssh itself ended while what it started is still there (Stage 6.6e, D359). (Stage 10.5g, D519) From
 * the spawn's handle, no ps and no procfs: not reaped yet, the pid and its group are still this spawn's (a zombie at
 * worst); reaped, the group's members only while no process holds the pid (src/reap.ts groupOrphaned: a group id is
 * not reused while it has a member, and a group lives in one session — the one the spawn led). Never this process's
 * own group. A child that left the group (setsid, a daemon) is not reached (the lifeline's tree is). True when the
 * signal went.
 */
export function endGroup(p: SpawnedGroup): boolean {
  const pid = p.pid;
  if (!Number.isSafeInteger(pid) || pid <= 1 || pid === process.pid || pid === ownPgid()) return false;
  const reaped = p.exitCode !== null || p.signalCode !== null;
  if (reaped && !groupOrphaned(pid)) return false;
  try { process.kill(-pid, "SIGKILL"); return true; } catch { return false; }
}
/** (Stage 6.6e) Kills a detached spawn's whole group, then the process itself in case the group signal could not go. */
export function killSpawn(p: Subprocess): void {
  endGroup(p);
  try { p.kill("SIGKILL"); } catch {}
}
/** (Stage 10.5g) Names a spawn for the lifeline and the next start's reap (src/reap.ts trackPid); the release, or none. */
export function track(ctx: SshRunContext, pid: number): () => void {
  if (!ctx.pgids) return () => {};
  try { return trackPid(ctx.pgids, "ssh", pid); } catch { return () => {}; }
}

/**
 * A short ssh call: checked, spawned with the made env in the run folder, stdin closed (or `stdin`), killed after
 * `timeoutMs` with its process group; once ssh ended, what is left of its group goes (-G and the scan: the owner's
 * config ran; -O, forward's too, reads none). See the module comment.
 */
export async function runShort(ctx: SshRunContext, kind: ArgvKind, argv: string[], o: { timeoutMs: number; outMax?: number; env?: Record<string, string> }): Promise<ShortResult> {
  spawnCheck(ctx, kind, argv);
  const p = Bun.spawn([ctx.ssh.real, ...argv], { cwd: ctx.cwd, env: { ...madeEnv(ctx.from), ...o.env }, detached: true, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  // (-O and forward's read no config: nothing of theirs can outlive them)
  const readsConfig = kind !== "control" && kind !== "forward";
  const release = readsConfig ? track(ctx, p.pid) : () => {};
  let timedOut = false;
  const kill = () => killSpawn(p);
  ctx.calls?.add(kill);
  const t = setTimeout(() => { timedOut = true; kill(); }, o.timeoutMs);
  const exited = p.exited.then((c) => { if (readsConfig) { endGroup(p); release(); } return c; });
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
