/**
 * Running the host ssh (Stage 3.9c, D161): the one spawn of a short ssh call (-G, -O check / exit, the scan) and the
 * context every SSH spawn shares — the pinned client, the made environment, the run folder as cwd, and the argv
 * recheck (src/ssh/argv.ts allowedSshArgs) right before the spawn. ssh's stderr is read up to SSH_LIMITS.stderrBytes
 * (for classify only; never shown raw), stdout up to the caller's cap; a call past its time is killed.
 */
import { allowedSshArgs, type ArgvKind } from "./argv.ts";
import { madeEnv, stillPinned, type SshBin } from "./binary.ts";
import { SSH_LIMITS } from "./types.ts";
import { PIPE_GRACE_MS } from "../stream-read.ts";

export type SshRunContext = {
  ssh: SshBin;
  /** data/run/ssh: the cwd of every ssh */
  cwd: string;
  /** the server's environment (madeEnv takes SSH_AUTH_SOCK and PATH from it) */
  from: Record<string, string | undefined>;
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

/** A short ssh call: checked, spawned with the made env in the run folder, stdin closed (or `stdin`), killed after `timeoutMs`. */
export async function runShort(ctx: SshRunContext, kind: ArgvKind, argv: string[], o: { timeoutMs: number; outMax?: number; env?: Record<string, string> }): Promise<ShortResult> {
  spawnCheck(ctx, kind, argv);
  const p = Bun.spawn([ctx.ssh.real, ...argv], { cwd: ctx.cwd, env: { ...madeEnv(ctx.from), ...o.env }, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  let timedOut = false;
  const t = setTimeout(() => { timedOut = true; try { p.kill("SIGKILL"); } catch {} }, o.timeoutMs);
  const cut = p.exited.then(() => Bun.sleep(PIPE_GRACE_MS));
  const [out, err, code] = await Promise.all([readCapped(p.stdout as ReadableStream<Uint8Array>, o.outMax ?? 65_536, cut), readCapped(p.stderr as ReadableStream<Uint8Array>, SSH_LIMITS.stderrBytes, cut), p.exited]);
  clearTimeout(t);
  const dec = new TextDecoder();
  return { code: timedOut ? null : code, out: dec.decode(out.bytes), err: dec.decode(err.bytes), timedOut };
}
