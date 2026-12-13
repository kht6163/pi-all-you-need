// The file helper pool (Stage 6.3o, D348: moved out of src/sandbox.ts): HelperPool runs file calls on helper processes
// (src/fs-helper.ts) one call per helper, with an optional budget across pools (HelperBudget), binary readers' leases
// (ReaderLease), timeouts and backoff. How a helper starts is the pool's `spawn`: hostHelperPool's, the helper on this
// computer (Stage 6.4b, D351: the one pool every local project, PiP's uploads and the Archify viewer share,
// src/project-runner.ts ProjectRunners.fs), or the SSH remote helper's channel (src/ssh/helper-client.ts remoteFsPool).
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { NO_ENV_FILE } from "./bun-env.ts";
import { LineSplitter } from "./line-split.ts";
import { Refusal, refuse } from "./refusal.ts";
import { utf8Locale } from "./platform/index.ts";

export const FS_CALL_TIMEOUT_MS = 30_000;

/** Build the fs helper bundle. Test builds keep the `__sleep` RPC; production builds drop it (dead-code eliminated). */
export async function buildFsHelper(outFile: string, test = false): Promise<void> {
  const built = await Bun.build({
    entrypoints: [join(import.meta.dir, "fs-helper.ts")], target: "bun",
    define: { PIAYN_TEST_BUILD: test ? "true" : "false" }, minify: { syntax: true },
  });
  if (!built.success) throw new Error(`cannot bundle fs helper: ${built.logs.map(String).join("; ")}`);
  writeFileSync(outFile, await built.outputs[0]!.text(), { mode: 0o600 });
}

export const FS_HELPER_MAX = 8;
const FS_HELPER_MAX_IDLE = 2;
const FS_HELPER_READY_MS = 10_000;
/** A binary reader that is never closed gives its helper back after this long (the helper is killed). */
const FS_READER_IDLE_MS = 60_000; // an open binary reader unused this long is reclaimed

/**
 * A running helper as the pool drives it (Stage 3.9b1): a Bun subprocess (the local bwrap helper) or anything with the
 * same four parts (the SSH remote helper's channel, 3.9e). stdin takes one JSON line per request; stdout answers lines.
 */
export type HelperProc = {
  readonly pid?: number;
  readonly stdin: { write(s: string): unknown; flush?(): unknown; end?(): unknown };
  readonly stdout: ReadableStream<Uint8Array>;
  readonly exited: Promise<number | null>;
  kill(signal?: number | NodeJS.Signals): void;
};
/** Starts one helper. It may wait (an SSH channel waits for its host and a slot): the ready timer starts after it resolves. */
export type HelperSpawn = () => Promise<HelperProc>;
/** A helper that could not start for a reason of its own (e.g. ssh_busy): call() answers with this code instead of "unknown". */
export class HelperStartError extends Refusal {
  static override status = 503; // (Stage 11.8k, D590: a marker, never answered as it is — call() answers its code)
}

type Helper = { proc: HelperProc; ready: Promise<void>; cb?: (r: any) => void; pending?: number; dead: boolean; leased: boolean; budgeted?: boolean; ping?: ReturnType<typeof setInterval> };
/**
 * spawn: how a helper starts (hostHelperPool's: the helper on this computer). The rest is for a helper the pool cannot
 * trust like its own (the SSH remote helper, 3.9e; off by default, the local protocol is unchanged):
 * - strict: an answer's id must be the pending request's (a late or extra line kills the helper instead of answering
 *   the next request), and `check(m, r)` must accept the answer's shape;
 * - lineMax: a longer stdout line kills the helper (the client's own cap, whatever the helper promised);
 * - pingMs: a {"m":"ping"} line this often on every live helper (the remote helper exits after a while without input).
 * A helper that says {"ready": false, "reason"} fails its start at once, in every mode.
 */
export type PoolOptions = {
  max?: number; maxIdle?: number; readyMs?: number; readerMs?: number; budget?: HelperBudget;
  spawn?: HelperSpawn; strict?: boolean; check?: (m: string, r: any) => boolean; lineMax?: number; pingMs?: number;
};

/**
 * One cap on file helpers across several pools (until Stage 6.4b every project's own; now unused by the server): a pool starts a helper only when both its own
 * `max` and the shared budget allow it. A pool that finds the budget full first stops an idle helper of another pool;
 * if there is none it waits until any pool gives a helper back (every waiter re-checks; no wake-up is lost).
 */
export class HelperBudget {
  used = 0;
  private waiters: Array<() => void> = [];
  readonly pools = new Set<HelperPool>();
  constructor(readonly max: number) {}
  take(): boolean { if (this.used >= this.max) return false; this.used++; return true; }
  give(): void { this.used = Math.max(0, this.used - 1); this.notify(); }
  /** Wakes every waiter (each re-checks its own pool and the budget). */
  notify(): void { for (const w of this.waiters.splice(0)) w(); }
  wait(): Promise<void> { return new Promise((r) => this.waiters.push(r)); }
  /** Stops one idle helper of another pool; true if one was stopped (its slot is free now). */
  reclaim(except: HelperPool): boolean {
    for (const p of this.pools) if (p !== except && p._dropIdle()) return true;
    return false;
  }
}

/** One helper exclusively owned by an open binary reader: every reader call goes to that helper only. */
export class ReaderLease {
  closed = false;
  private why = "";
  private timer: ReturnType<typeof setTimeout> | undefined;
  constructor(private pool: HelperPool, private h: Helper, readonly handle: number) {
    this.arm();
  }
  /** Forced reclaim after `readerMs` without use (measured from the last call, not from open); logged. */
  private arm() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (this.closed) return;
      this.closed = true;
      this.why = `idle for ${this.pool.readerMs / 1000}s, reclaimed`;
      this.pool.log(`fs binary reader ${this.handle} ${this.why}`);
      this.pool._kill(this.h, "idle binary reader reclaimed", false); // not a helper failure: no backoff
    }, this.pool.readerMs);
    (this.timer as any).unref?.();
  }
  private queue: Promise<unknown> = Promise.resolve();
  /** The helper serves one request at a time: calls on one reader are serialized. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.queue.then(fn, fn);
    this.queue = p.catch(() => {});
    return p;
  }
  private closedError() {
    return { ok: false, error: { code: "invalid", message: this.why ? `reader is closed (${this.why})` : "reader is closed" } };
  }
  call(m: string, a: unknown[]): Promise<any> {
    return this.serial(async () => {
      if (this.closed) return this.closedError();
      if (this.h.dead) { this.why ||= "its helper is gone"; this.finish(); return this.closedError(); }
      clearTimeout(this.timer); // no reclaim while a call is in flight (the call has its own deadline)
      const r = await this.pool._send(this.h, m, a);
      if (this.h.dead) { this.why ||= "its helper is gone"; this.finish(); } // timeout / crash: its descriptors died with it
      else this.arm();
      return r;
    });
  }
  /** Close the reader in the helper, then return the helper to the pool (or kill it if the close fails). */
  close(): Promise<void> {
    return this.serial(async () => {
      if (this.closed) return;
      if (!this.h.dead) {
        const r = await this.pool._send(this.h, "r.close", [this.handle]);
        if (!r?.ok && !this.h.dead) this.pool._kill(this.h, "reader close failed", false);
      }
      this.finish();
    });
  }
  private finish() {
    if (this.closed && !this.h.leased) return;
    this.closed = true;
    clearTimeout(this.timer);
    this.h.leased = false;
    this.pool._release(this.h);
  }
}

/**
 * File-operation helpers (each its own process). Each helper serves ONE call at a time (a small
 * pool: up to `max` helpers, `maxIdle` kept warm), so a call that times out or a helper that prints an unparsable
 * line only takes down that call: the helper is killed and other calls continue on their own helpers. An open binary
 * reader leases one helper exclusively until it is closed (or errors/times out), so its handle is always valid there
 * and its descriptor dies with the helper at worst. Abnormal helper deaths in the last minute delay the next start
 * (100 ms doubling up to 5 s); a slot is reserved during that wait, so the pool never exceeds `max`.
 */
export class HelperPool {
  private idle: Helper[] = [];
  private all = new Set<Helper>();
  private reserved = 0;
  private waiters: Array<() => void> = [];
  private wakers: Array<() => void> = [];
  private recentFailures: number[] = [];
  private next = 1;
  private stopped = false;
  private max: number;
  private maxIdle: number;
  private readyMs: number;
  readonly readerMs: number;
  private budget: HelperBudget | undefined;
  private startHelper: HelperSpawn;
  private strict: boolean;
  private check: ((m: string, r: any) => boolean) | undefined;
  private lineMax: number;
  private pingMs: number;
  restarts = 0;
  /** Last acquire (ms). */
  lastUsed = Date.now();
  /** pool.spawn: how its helpers start (hostHelperPool gives the helper on this computer unless it is given). */
  constructor(readonly log: (s: string) => void = () => {}, private timeoutMs = FS_CALL_TIMEOUT_MS, pool: PoolOptions & { spawn: HelperSpawn }) {
    this.max = pool.max ?? FS_HELPER_MAX;
    this.maxIdle = pool.maxIdle ?? FS_HELPER_MAX_IDLE;
    this.readyMs = pool.readyMs ?? FS_HELPER_READY_MS;
    this.readerMs = pool.readerMs ?? FS_READER_IDLE_MS;
    this.budget = pool.budget;
    this.startHelper = pool.spawn;
    this.strict = pool.strict ?? false;
    this.check = pool.check;
    this.lineMax = pool.lineMax ?? Infinity;
    this.pingMs = pool.pingMs ?? 0;
    this.budget?.pools.add(this);
  }
  /** Helpers serving a call or leased to a reader (not idle). */
  get active() { return this.all.size - this.idle.length; }
  get isStopped() { return this.stopped; }
  /** Internal (HelperBudget). Stops one idle helper; true if there was one. */
  _dropIdle(): boolean {
    const h = this.idle.pop();
    if (!h) return false;
    this._kill(h, "budget reclaim", false);
    return true;
  }

  /** Current restart delay in ms. */
  backoffMs(now = Date.now()): number {
    this.recentFailures = this.recentFailures.filter((t) => now - t < 60_000);
    const k = this.recentFailures.length;
    return k === 0 ? 0 : Math.min(5000, 100 * 2 ** (k - 1));
  }
  get helpers() { return this.all.size; }
  /** Helpers alive plus slots reserved for helpers being started (never above `max`). */
  get slots() { return this.all.size + this.reserved; }
  /** Process ids of the live helpers' outer processes (tests). */
  get helperPids() { return [...this.all].map((h) => h.proc.pid).filter((p): p is number => typeof p === "number"); }

  /** Internal (ReaderLease). Kills a helper; abnormal deaths count once toward the backoff. */
  _kill(h: Helper, why: string, abnormal = true) {
    if (h.dead) return;
    h.dead = true;
    this.all.delete(h);
    this.idle = this.idle.filter((x) => x !== h);
    if (abnormal) { this.log(`fs helper killed: ${why}`); this.restarts++; this.recentFailures.push(Date.now()); }
    clearInterval(h.ping);
    const cb = h.cb; h.cb = undefined;
    cb?.({ ok: false, error: { code: "unknown", message: `file helper restarted (${why})` } });
    try { h.proc.kill(9); } catch {}
    this.waiters.shift()?.();
    if (h.budgeted) { h.budgeted = false; this.budget?.give(); }
  }

  /** Starts a helper (the spawn may wait: an SSH channel); its ready timer starts once the process is there. */
  private async spawn(): Promise<Helper> {
    const proc = await this.startHelper();
    let resolveReady!: () => void;
    let rejectReady!: (e: Error) => void;
    const readyP = new Promise<void>((r, j) => { resolveReady = r; rejectReady = j; });
    const h: Helper = { proc, ready: readyP, dead: false, leased: false };
    let readyTimer: ReturnType<typeof setTimeout> | undefined;
    h.ready = Promise.race([
      readyP,
      proc.exited.then(() => { throw new Error("file helper failed to start"); }),
      new Promise<never>((_, rej) => { readyTimer = setTimeout(() => rej(new Error(`file helper not ready after ${this.readyMs / 1000}s`)), this.readyMs); }),
    ]).finally(() => clearTimeout(readyTimer));
    h.ready.catch(() => {});
    this.all.add(h);
    if (this.pingMs > 0) {
      h.ping = setInterval(() => { try { proc.stdin.write(`${JSON.stringify({ m: "ping" })}\n`); proc.stdin.flush?.(); } catch {} }, this.pingMs);
      (h.ping as any).unref?.();
    }
    (async () => {
      // (a line or an unfinished one over lineMax bytes: LineTooLong; Stage 11.4r, AU3 #14: O(n), src/line-split.ts)
      const split = new LineSplitter(this.lineMax);
      for await (const chunk of proc.stdout) {
        let lines: string[];
        try { lines = split.push(chunk); } catch { this._kill(h, "response line too long"); return; }
        for (const line of lines) {
          let msg: any;
          try { msg = JSON.parse(line); } catch { this._kill(h, "unparsable response"); return; }
          if (msg?.ready === true) { resolveReady(); continue; }
          if (msg?.ready === false) {
            const reason = typeof msg.reason === "string" && /^[a-z_]{1,40}$/.test(msg.reason) ? msg.reason : "helper_failed";
            rejectReady(refuse(HelperStartError, reason, `file helper refused to start (${reason})`));
            continue;
          }
          if (this.strict && (h.pending === undefined || msg?.id !== h.pending)) { this._kill(h, "unexpected response id"); return; }
          const cb = h.cb; h.cb = undefined; h.pending = undefined;
          cb?.(msg?.r);
        }
      }
    })().catch(() => this._kill(h, "stdout error"));
    proc.exited.then((code) => { if (!h.dead) this._kill(h, `exited (${code})`); });
    return h;
  }

  private async acquire(): Promise<Helper> {
    this.lastUsed = Date.now();
    for (;;) {
      if (this.stopped) throw new Error("file helper stopped");
      const h = this.idle.pop();
      if (h && !h.dead) return h;
      if (this.slots < this.max) {
        const b = this.budget;
        if (b && !b.take() && !(b.reclaim(this) && b.take())) { await b.wait(); continue; }
        this.reserved++; // hold the slot through the backoff wait and the start
        let n: Helper | undefined;
        try {
          const wait = this.backoffMs();
          if (wait) {
            await new Promise<void>((r) => {
              const wake = () => { clearTimeout(t); r(); };
              const t = setTimeout(() => { this.wakers = this.wakers.filter((w) => w !== wake); r(); }, wait);
              this.wakers.push(wake); // stop() wakes it
            });
          }
          if (this.stopped) throw new Error("file helper stopped");
          n = await this.spawn();
          // stopped while the spawn waited: drop it (its budget slot goes back in the finally, as for a failed spawn)
          if (this.stopped) { this._kill(n, "stop", false); n = undefined; throw new Error("file helper stopped"); }
          if (b) n.budgeted = true;
        } finally {
          this.reserved--;
          if (b && !n) b.give(); // stopped during the backoff wait: the budget slot was never used
        }
        try { await n.ready; } catch (e) { this._kill(n, String((e as any)?.message ?? e)); throw e; } // counted once, in _kill
        return n;
      }
      await new Promise<void>((r) => this.waiters.push(r));
    }
  }

  /** Internal (ReaderLease). Back to the idle list, to a waiter, or killed when surplus. */
  _release(h: Helper) {
    if (h.dead || h.leased) return;
    const w = this.waiters.shift();
    if (w) { this.idle.push(h); w(); return; }
    if (this.idle.length < this.maxIdle && !this.stopped) { this.idle.push(h); this.budget?.notify(); } // a budget waiter may reclaim it
    else this._kill(h, "surplus", false);
  }

  /**
   * Internal. One request on one helper with the per-call deadline; on timeout the helper is killed. `c`: the call's
   * cwd candidates (the remote helper's confinement, §6.4; absent from the line when not given, as the local helper has
   * always been sent). `timeoutMs`: this call's deadline instead of the pool's (Stage 6.8d: an SSH worktree's steps).
   */
  _send(h: Helper, m: string, a: unknown[], c?: readonly string[], timeoutMs = this.timeoutMs): Promise<any> {
    const id = this.next++;
    const enc = (v: unknown) => (v instanceof Uint8Array ? { __b64: Buffer.from(v).toString("base64") } : v);
    return new Promise((res) => {
      if (h.dead) return res({ ok: false, error: { code: "unknown", message: "file helper is gone" } });
      const timer = setTimeout(() => {
        h.cb = undefined;
        res({ ok: false, error: { code: "timeout", message: `file operation ${m} timed out after ${timeoutMs / 1000}s` } });
        this._kill(h, `${m} timed out`);
      }, timeoutMs);
      h.pending = id;
      h.cb = (r) => {
        clearTimeout(timer);
        if (this.check && !this.check(m, r)) {
          res({ ok: false, error: { code: "unknown", message: `file helper answered ${m} in a wrong shape` } });
          this._kill(h, `${m}: wrong answer shape`);
          return;
        }
        res(r);
      };
      try {
        h.proc.stdin.write(`${JSON.stringify(c === undefined ? { id, m, a: a.map(enc) } : { id, m, a: a.map(enc), c })}\n`);
        h.proc.stdin.flush?.();
      } catch {
        this._kill(h, "stdin closed");
      }
    });
  }

  /** One call on an idle helper (one started when none is); `o.timeoutMs`: its deadline instead of the pool's. */
  async call(m: string, a: unknown[], c?: readonly string[], o: { timeoutMs?: number } = {}): Promise<any> {
    if (m.startsWith("r.") || m === "openBinaryReader") return { ok: false, error: { code: "invalid", message: `${m}: use openReader()` } };
    let h: Helper;
    try { h = await this.acquire(); } catch (e: any) {
      return { ok: false, error: { code: startCode(e), message: String(e?.message ?? e) } };
    }
    const r = await this._send(h, m, a, c, o.timeoutMs);
    this._release(h);
    return r;
  }

  /** Open a binary reader on a helper it owns exclusively until close(); errors give the helper back at once. */
  async openReader(path: string, options: unknown, c?: readonly string[]): Promise<{ ok: true; lease: ReaderLease } | { ok: false; error: any }> {
    let h: Helper;
    try { h = await this.acquire(); } catch (e: any) {
      return { ok: false, error: { code: startCode(e), message: String(e?.message ?? e) } };
    }
    h.leased = true;
    const r = await this._send(h, "openBinaryReader", [path, options ?? null], c);
    if (!r?.ok) { h.leased = false; this._release(h); return { ok: false, error: r?.error }; }
    return { ok: true, lease: new ReaderLease(this, h, r.value.handle) };
  }

  stop() {
    this.stopped = true;
    for (const h of [...this.all]) this._kill(h, "stop", false);
    for (const w of this.waiters.splice(0)) w();
    for (const w of this.wakers.splice(0)) w();
    this.budget?.pools.delete(this);
    this.budget?.notify();
  }
}

/** The code of a helper that could not be acquired: its own (HelperStartError), else "unknown" (as always). */
const startCode = (e: unknown) => (e instanceof HelperStartError ? e.code : "unknown");

/**
 * (Stage 6.4b, D351) A file helper on this computer: fs-helper.js with the server's bun, exactly `env` (the spawn's
 * environment: none of the server's variables; the helper is piayn's own code, no shell reads it), in "/". (Stage 10.5b
 * c2, D512: the same on Linux and macOS, no parent-death signal in front) It ends by itself when the server is gone —
 * the end of its input, its parent changing (src/fs-helper.ts) — and one stuck in a blocking call carries the server's
 * marker in `env` (src/project-runner.ts), which the lifeline sweeps. It serves calls on any path (the file tools are
 * not confined); it is still a process of its own so a FIFO or a huge file can only hang or fill it, never the server
 * (the per-call timeout kills it). (Stage 7.3f, D383) bun with --no-env-file: no .env of "/" (src/bun-env.ts).
 */
export function hostHelper(helperJs: string, env: Record<string, string>): HelperProc {
  return Bun.spawn([process.execPath, NO_ENV_FILE, helperJs, "/"], {
    stdin: "pipe", stdout: "pipe", stderr: "ignore", cwd: "/", env: { ...env },
  }) as unknown as HelperProc;
}
/** The environment of hostHelperPool's helpers when none is given (tests): PATH and LANG only. */
export const HELPER_ENV: Readonly<Record<string, string>> = { PATH: "/usr/local/bin:/usr/bin:/bin", LANG: utf8Locale() };
/**
 * (Stage 6.4b) A pool of hostHelper()s: `env` their environment (default HELPER_ENV), `log`, `timeoutMs` (the per-call
 * deadline, default FS_CALL_TIMEOUT_MS) and the pool's options (a `spawn` given replaces hostHelper). (Stage 12.1k) `env` a
 * function: read as each helper starts (ProjectRunners: its run marker given then, src/run-mark.ts).
 */
export function hostHelperPool(helperJs: string, o: PoolOptions & { env?: Record<string, string> | (() => Record<string, string>); log?: (s: string) => void; timeoutMs?: number } = {}): HelperPool {
  const { env, log, timeoutMs, ...pool } = o;
  const e = env ?? HELPER_ENV;
  return new HelperPool(log ?? (() => {}), timeoutMs ?? FS_CALL_TIMEOUT_MS, { ...pool, spawn: pool.spawn ?? (async () => hostHelper(helperJs, typeof e === "function" ? e() : e)) });
}
