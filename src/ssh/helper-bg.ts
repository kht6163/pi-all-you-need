// The server's side of the SSH remote helper's bg mode (Stage 12.3m, D629; the helper's side is src/ssh/remote-bg.ts):
// a session's background task on a Linux or macOS host as src/features/background.ts runs a local one — a LongProc
// whose output comes from the host's log through the host's one watch channel (HostBg), whose kill is the op stop.
// - The task runs under its keeper on the host whatever happens to the connection. While the watch channel is not
//   there (the host dropped, a reconnection under way) the task is `blind` (its quiet limit does not count: nothing
//   can be seen) and the watch is opened again — at once when the host's next probe is done (poke), else after a
//   wait that doubles from BG_RETRY_MS.first to .max — from the byte each task was read to: what it printed meanwhile
//   comes then, as far as the host's log keeps it; its end too.
// - A stop that cannot reach the host ends the task here at once (exited: null) and its id waits for the host's next
//   probe, whose sweep kills it (src/ssh/remote.ts: pending). The sweep also ends every task of another server run
//   (BG_BOOT): a server stop's tasks are lost (as a local task's group dies with its server) — killed by the stop when
//   it reached the host, else at the next connection after the restart.
// Nothing the helper sends is trusted: a frame of another shape or of no task of this watch is a violation (the
// channel is killed and opened again), an `o` frame is a task's 32 hex and at most a frame of bytes.
import { randomBytes } from "node:crypto";
import { FrameError, frameJson, jsonFrame } from "./frames.ts";
import { errLine } from "../mask.ts";
import { refuse } from "../refusal.ts";
import { drainStderr, frameCall, helperCommand, HelperError, helperFrames, newNonce, readyOf, type HelperHost } from "./helper-client.ts";
import { BG_SSH_SESSION, SSH_FRAME, type SshChannel } from "./types.ts";
import type { LongKill, LongProc } from "../project-runner.ts";

/** This server run's id on its hosts' tasks (a task of another run is a stopped server's: swept). */
export const BG_BOOT = randomBytes(16).toString("hex");
/** A watch that could not be opened (or ended) is tried again after this, doubling up to max. */
export const BG_RETRY_MS = { first: 2000, max: 60_000 };
const TASK = /^[0-9a-f]{32}$/;
const dec = new TextDecoder();

/** A background task on a host as background.ts holds it: a LongProc, and whether its output cannot be seen now. */
export type RemoteBgProc = LongProc & { blind(): boolean };

/** One op of the bg mode (start, stop, sweep) on a short channel; a refusal throws HelperError with its code. */
export async function bgCall(h: HelperHost, params: Record<string, unknown>, ms = 30_000): Promise<any> {
  const ch = await h.open({ command: helperCommand(h.family, h.runtime, h.bundle.sha12, "bg"), kind: "short" });
  return frameCall(ch, { ...params, serverId: h.serverId, host: h.host, nonce: newNonce() }, ms);
}
/** The op sweep (the probe's): another run's tasks and the `stop` ones killed and removed there. */
export async function bgSweep(h: HelperHost, stop: readonly string[]): Promise<{ killed: number; removed: number }> {
  const v = await bgCall(h, { op: "sweep", boot: BG_BOOT, stop: [...stop] });
  const n = (x: unknown) => (Number.isSafeInteger(x) && (x as number) >= 0 ? (x as number) : 0);
  return { killed: n(v?.killed), removed: n(v?.removed) };
}

type Follow = { at: number; data(b: Uint8Array): void; skipped(n: number): void; end(code: number | null): void };

/**
 * A host's watch: one long channel (session BG_SSH_SESSION) for every task of this server there, opened while there
 * is one and opened again with the new set when the set changes (see the head comment).
 */
export class HostBg {
  private tasks = new Map<string, Follow>();
  private ch: SshChannel | undefined;
  private looping = false;
  private dirty = false;
  private stopped = false;
  private wake: (() => void) | undefined;
  /** No watch channel open now: the tasks' output cannot be seen. */
  blind = true;
  constructor(private o: { host: () => Promise<HelperHost>; log: (l: string) => void; retryMs?: { first: number; max: number } }) {}
  get size(): number { return this.tasks.size; }
  add(t: string, f: Follow): void { this.tasks.set(t, f); this.again(); }
  remove(t: string): void { if (this.tasks.delete(t)) this.again(); }
  /** The host is ready again: a watch that waits is opened now. */
  poke(): void { this.wake?.(); }
  stop(): void { this.stopped = true; this.tasks.clear(); this.ch?.kill(); this.wake?.(); }
  private again(): void {
    this.dirty = true;
    this.ch?.kill();
    this.wake?.();
    if (!this.looping && !this.stopped) void this.loop();
  }
  private pause(ms: number): Promise<void> {
    return new Promise((r) => {
      const t = setTimeout(() => { this.wake = undefined; r(); }, ms);
      this.wake = () => { clearTimeout(t); this.wake = undefined; r(); };
    });
  }
  private async loop(): Promise<void> {
    this.looping = true;
    const retry = this.o.retryMs ?? BG_RETRY_MS;
    let wait = retry.first;
    try {
      while (!this.stopped && this.tasks.size) {
        this.dirty = false;
        let ch: SshChannel;
        try {
          const h = await this.o.host();
          ch = await h.open({ command: helperCommand(h.family, h.runtime, h.bundle.sha12, "bg"), kind: "long", session: BG_SSH_SESSION });
          if (this.stopped || this.dirty) { ch.kill(); continue; }
          this.ch = ch;
          await this.follow(ch, h);
        } catch (e: any) {
          if (!this.dirty && !this.stopped) this.o.log(`background: the watch of the host's tasks ended (${errLine(e, 200)}); again in ${Math.round(wait / 1000)} s or when the host is ready`);
        } finally {
          this.blind = true;
          this.ch?.kill();
          this.ch = undefined;
        }
        if (this.dirty || this.stopped || !this.tasks.size) continue;
        await this.pause(wait);
        wait = Math.min(wait * 2, retry.max);
      }
    } finally {
      this.looping = false;
      this.blind = true;
    }
  }
  /** Reads one watch channel until it ends (throws on a violation or a refusal). */
  private async follow(ch: SshChannel, h: HelperHost): Promise<void> {
    drainStderr(ch);
    const nonce = newNonce();
    await ch.write(jsonFrame(SSH_FRAME.params, { op: "watch", nonce, serverId: h.serverId, host: h.host, tasks: [...this.tasks].map(([t, f]) => ({ t, at: f.at })) }));
    let ready = false;
    for await (const f of helperFrames(ch, nonce)) {
      if (!ready) {
        if (f.type !== SSH_FRAME.ready) throw new FrameError("unexpected", `frame ${f.type} before the ready frame`);
        const r = readyOf(f);
        if (!r.ok) throw refuse(HelperError, r.code, r.message);
        ready = true;
        this.blind = false;
        continue;
      }
      if (f.type === SSH_FRAME.stdout) {
        const t = f.payload.length > 32 ? dec.decode(f.payload.subarray(0, 32)) : "";
        const fo = TASK.test(t) ? this.tasks.get(t) : undefined;
        if (!fo) throw new FrameError("unexpected", "output of no task of this watch");
        fo.at += f.payload.length - 32;
        fo.data(f.payload.slice(32));
      } else if (f.type === SSH_FRAME.skipped || f.type === SSH_FRAME.exit) {
        const v = frameJson(f);
        const fo = typeof v?.t === "string" && TASK.test(v.t) ? this.tasks.get(v.t) : undefined;
        if (!fo) throw new FrameError("unexpected", "a frame of no task of this watch");
        if (f.type === SSH_FRAME.skipped) {
          if (!Number.isSafeInteger(v.skipped) || v.skipped <= 0) throw new FrameError("bad_json", "a skipped frame of the wrong shape");
          fo.at += v.skipped;
          fo.skipped(v.skipped);
        } else {
          this.tasks.delete(v.t);
          fo.end(v.gone === true || !Number.isInteger(v.code) ? null : v.code);
          if (!this.tasks.size) return; // (no task left: the channel goes, the master may go idle)
        }
      } else throw new FrameError("unexpected", `frame ${f.type} in a watch`);
    }
  }
}

/**
 * Starts a task on the host (op start) and follows it on `watch`: the LongProc background.ts runs. `kill` asks the
 * host (op stop; a kind's SIGINT first, its grace there); one that cannot reach it ends the task here and leaves its
 * id to `pending` (the next probe's sweep). Its stdout carries everything it printed (stderr is empty: the keeper
 * writes both into one log, in the order they came); no pid (it is the host's: never this computer's ps).
 */
export async function bgSpawnRemote(host: () => Promise<HelperHost>, watch: HostBg, p: { argv: readonly string[]; cwd: string[]; root: string; env: Record<string, string>; bytes: number }, o: { log: (l: string) => void; pending: (t: string) => void }): Promise<RemoteBgProc> {
  const t = randomBytes(16).toString("hex");
  await bgCall(await host(), { op: "start", argv: [...p.argv], cwd: p.cwd, root: p.root, env: p.env, bytes: p.bytes, t, boot: BG_BOOT });
  let out!: ReadableStreamDefaultController<Uint8Array>;
  const stdout = new ReadableStream<Uint8Array>({ start: (c) => { out = c; } });
  const stderr = new ReadableStream<Uint8Array>({ start: (c) => c.close() });
  let settle!: (code: number | null) => void;
  const exited = new Promise<number | null>((r) => { settle = r; });
  let over = false, killing = false, skippedAll = 0;
  const finish = (code: number | null) => {
    if (over) return;
    over = true;
    try { out.close(); } catch {}
    settle(code);
  };
  watch.add(t, {
    at: 0,
    data: (b) => { try { out.enqueue(b); } catch {} },
    skipped: (n) => { skippedAll += n; o.log(`background: ${skippedAll} byte(s) of a task's output were not kept on the host while it was not followed`); },
    end: (code) => finish(code),
  });
  const kill = (k?: LongKill) => {
    if (over || killing) return;
    killing = true;
    void (async () => {
      try { await bgCall(await host(), { op: "stop", t, ...(k?.signal === "SIGINT" ? { graceMs: Math.max(0, Math.min(600_000, Math.round(k.graceMs))) } : {}) }, 30_000 + (k?.graceMs ?? 0)); }
      catch (e: any) {
        // (the host cannot be reached: stopped here, killed there at its next connection)
        o.log(`background: a task's stop could not reach the host (${errLine(e, 200)}): it is killed at the host's next connection`);
        o.pending(t);
        watch.remove(t);
        finish(null);
      }
    })();
  };
  return {
    write: () => {}, end: () => {}, stdout, stderr, exited, kill,
    blind: () => !over && watch.blind,
  };
}
