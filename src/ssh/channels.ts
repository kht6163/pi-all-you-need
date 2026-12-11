/**
 * A host's channels (Stage 3.9c, D161; the wiki's SSH remote projects design §5.4, reviews S9 / I2 / I3): the channel
 * budget and the mux client of one remote command.
 *
 * The budget: `channels` slots per host (default 8 = sshd's MaxSessions 10 - 2). SSH_LIMITS.shortSlots of them are
 * kept for short work (an fs helper start, a run of <= 10 s: git status, HEAD, ls-files), so long runs cannot block a
 * host; a session has at most longRunsPerSession long runs at a time. No slot: an idle fs helper is asked to go first
 * (the reclaim callback, 3.9e's, HelperBudget.reclaim's shape), then the request waits in line up to channelWaitMs and
 * fails alone with ssh_busy — the host state does not change. A "Session open refused by peer" (sshd's MaxSessions
 * lower than the budget) lowers the host's working limit by one (not under channelsFloor) and the open is tried once
 * more.
 *
 * The channel: `ssh -F /dev/null … -T -- piayn <command>` (src/ssh/argv.ts channelArgs), run with the made env in the
 * run folder. (Stage 10.5g, D519) No parent-death wrapper and no pidfile: the client (-F /dev/null, ProxyCommand=/bin/false) can
 * start nothing, and it ends when its master's socket goes — a server killed outright has its masters ended by the
 * lifeline (src/ssh/master.ts), and the remote commands then see stdin end.
 * stdout and stdin are the remote command's; stderr is ssh's own (at most stderrBytes). A refusal can only be retried
 * while the remote command has said nothing: what was written meanwhile is kept and written again to the new client.
 */
import { channelArgs } from "./argv.ts";
import { madeEnv } from "./binary.ts";
import { SESSION_REFUSED } from "./classify.ts";
import { SshError } from "./errors.ts";
import { refuse } from "../refusal.ts";
import { spawnCheck, type SshRunContext } from "./run.ts";
import { SSH_LIMITS, type SshChannel, type SshChannelRequest } from "./types.ts";
import { errLine } from "../mask.ts";

export type Slot = { kind: "short" | "long"; session?: string };

/** One host's slots (see the module comment). `now` and the wait are injectable for tests. */
export class ChannelBudget {
  private open = new Set<Slot>();
  private waiting: { slot: Slot; go: () => void; fail: (e: Error) => void }[] = [];
  /** the working limit (lowered by refusals) */
  working: number;
  constructor(public limit: number, private onCount: (n: number) => void = () => {}) { this.working = limit; }

  get count(): number { return this.open.size; }
  /** Long runs may use all but the short slots (at least one). */
  private longMax(): number { return Math.max(1, this.working - SSH_LIMITS.shortSlots); }
  private fits(s: Slot): boolean {
    if (this.open.size >= this.working) return false;
    if (s.kind === "short") return true;
    let long = 0, mine = 0;
    for (const o of this.open) if (o.kind === "long") { long++; if (s.session !== undefined && o.session === s.session) mine++; }
    return long < this.longMax() && (s.session === undefined || mine < SSH_LIMITS.longRunsPerSession);
  }
  /** Takes a slot now, or undefined. */
  tryTake(s: Slot): Slot | undefined {
    if (!this.fits(s)) return undefined;
    const slot = { ...s };
    this.open.add(slot);
    this.onCount(this.open.size);
    return slot;
  }
  /**
   * Takes a slot: at once, after `reclaim` freed one, or by waiting in line (FIFO) up to `waitMs`; ssh_busy past it.
   * An aborted signal ends the wait.
   */
  async take(s: Slot, o: { reclaim?: () => Promise<boolean>; waitMs?: number; signal?: AbortSignal } = {}): Promise<Slot> {
    // (a waiter that fits was woken at the last release: a request that fits now jumps no one that could go)
    const now = this.tryTake(s);
    if (now) return now;
    if (o.reclaim) {
      try { if (await o.reclaim()) { const again = this.tryTake(s); if (again) return again; } } catch {}
    }
    return new Promise<Slot>((resolve, reject) => {
      const w = {
        slot: s,
        go: () => { clear(); const t = this.tryTake(s); if (t) resolve(t); else { this.waiting.unshift(w); arm(); } },
        fail: (e: Error) => { clear(); reject(e); },
      };
      let timer: ReturnType<typeof setTimeout> | undefined;
      const onAbort = () => { this.drop(w); w.fail(refuse(SshError, "ssh_busy", "the request was cancelled while it waited for a channel")); };
      const clear = () => { if (timer) clearTimeout(timer); timer = undefined; o.signal?.removeEventListener("abort", onAbort); };
      const arm = () => {
        timer = setTimeout(() => { this.drop(w); w.fail(refuse(SshError, "ssh_busy", "no SSH channel came free in time (the host is busy)")); }, o.waitMs ?? SSH_LIMITS.channelWaitMs);
        o.signal?.addEventListener("abort", onAbort, { once: true });
      };
      if (o.signal?.aborted) { reject(refuse(SshError, "ssh_busy", "the request was cancelled")); return; }
      this.waiting.push(w);
      arm();
    });
  }
  private drop(w: unknown): void { this.waiting = this.waiting.filter((x) => x !== w); }
  /** Gives a slot back and lets the first waiters that fit go (in line order). */
  release(slot: Slot): void {
    if (!this.open.delete(slot)) return;
    this.onCount(this.open.size);
    this.wake();
  }
  private wake(): void {
    for (const w of [...this.waiting]) {
      if (!this.fits(w.slot)) continue;
      this.drop(w);
      w.go();
    }
  }
  /** A refusal: one slot less (not under channelsFloor, nor over the limit); the new working limit. */
  lower(): number {
    this.working = Math.max(Math.min(this.limit, SSH_LIMITS.channelsFloor), this.working - 1);
    return this.working;
  }
  /** A new budget from the host's setting (an edit); the working limit starts again from it. */
  setLimit(limit: number): void { this.limit = limit; this.working = limit; this.wake(); }
  /** Every waiter fails with `e` (the switch went off, the host was removed or disconnected). */
  failAll(e: Error): void { const w = this.waiting; this.waiting = []; for (const x of w) x.fail(e); }
}

/** What a channel needs from the transport: spawn one client, the slot rules, the refusal's log line. */
export type ChannelHost = {
  ctx: SshRunContext;
  sock: string;
  budget: ChannelBudget;
  reclaim?: () => Promise<boolean>;
  /** the wait for a slot (SSH_LIMITS.channelWaitMs; tests) */
  waitMs?: number;
  refused: (limit: number) => void;
};

const REPLAY_MAX = 64 * 1024 * 1024;

/** Opens a channel on a ready host (the slot first; see the module comment). */
export async function openChannel(h: ChannelHost, req: SshChannelRequest): Promise<SshChannel> {
  const slot = await h.budget.take({ kind: req.kind, ...(req.session !== undefined ? { session: req.session } : {}) }, { reclaim: h.reclaim, signal: req.signal, waitMs: h.waitMs });
  return new MuxChannel(h, req, slot);
}

class MuxChannel implements SshChannel {
  readonly stdout: ReadableStream<Uint8Array>;
  readonly stderr: ReadableStream<Uint8Array>;
  readonly exited: Promise<{ code: number | null; signal: string | number | null }>;
  private out!: ReadableStreamDefaultController<Uint8Array>;
  private err!: ReadableStreamDefaultController<Uint8Array>;
  private proc!: ReturnType<typeof Bun.spawn>;
  /** set at the first stdout byte: from then on a refusal cannot be the reason it ended */
  private said = false;
  private replay: Uint8Array[] = [];
  private replayBytes = 0;
  private ended = false;
  private killed = false;
  private retried = false;
  /** between a refusal and the retry's client: there is no stdin to write to, writes only go to `replay` */
  private respawning = false;
  private errHeld: Uint8Array[] = [];
  private errBytes = 0;
  private done!: (v: { code: number | null; signal: string | number | null }) => void;

  constructor(private h: ChannelHost, private req: SshChannelRequest, private slot: Slot) {
    this.stdout = new ReadableStream<Uint8Array>({ start: (c) => { this.out = c; } });
    this.stderr = new ReadableStream<Uint8Array>({ start: (c) => { this.err = c; } });
    this.exited = new Promise((r) => { this.done = r; });
    req.signal?.addEventListener("abort", () => this.kill(), { once: true });
    this.attempt();
  }

  private attempt(): void {
    let p: ReturnType<typeof Bun.spawn>;
    try {
      const argv = channelArgs(this.h.sock, this.req.command);
      spawnCheck(this.h.ctx, "channel", argv);
      p = Bun.spawn([this.h.ctx.ssh.real, ...argv], { cwd: this.h.ctx.cwd, env: madeEnv(this.h.ctx.from), stdin: "pipe", stdout: "pipe", stderr: "pipe" });
    } catch (e: any) {
      // (the channel's stderr: the host's output, which the model may read: exec level, Stage 6.2l)
      const msg = new TextEncoder().encode(`piayn: the channel could not start: ${errLine(e, 200, { exec: true })}\n`);
      this.finish({ code: 255, signal: null }, msg);
      return;
    }
    this.proc = p;
    for (const b of this.replay) (p.stdin as any).write(b);
    if (this.replay.length) void (p.stdin as any).flush?.();
    if (this.ended) { try { (p.stdin as any).end(); } catch {} }
    if (this.killed) { try { p.kill("SIGKILL"); } catch {} }
    let errText = "";
    const dec = new TextDecoder();
    const outDone = (async () => {
      try {
        for await (const c of p.stdout as ReadableStream<Uint8Array>) {
          if (!this.said) { this.said = true; this.wipeReplay(); this.flushErr(); }
          try { this.out.enqueue(c); } catch {}
        }
      } catch {}
    })();
    const errDone = (async () => {
      try {
        for await (const c of p.stderr as ReadableStream<Uint8Array>) {
          if (errText.length < 4096) errText += dec.decode(c, { stream: true });
          this.errChunk(c);
        }
      } catch {}
    })();
    void p.exited.then(async (code) => {
      await Promise.race([Promise.all([outDone, errDone]), Bun.sleep(1000)]);
      const refused = code === 255 && !this.said && !this.killed && SESSION_REFUSED.test(errText);
      if (refused && !this.retried) {
        this.retried = true;
        this.errHeld = []; this.errBytes = 0;
        this.h.budget.release(this.slot);
        const limit = this.h.budget.lower();
        this.h.refused(limit);
        this.respawning = true;
        try {
          this.slot = await this.h.budget.take(this.slot, { reclaim: this.h.reclaim, signal: this.req.signal, waitMs: this.h.waitMs });
        } catch (e: any) {
          this.respawning = false;
          this.finish({ code: 255, signal: null }, new TextEncoder().encode(`piayn: ${String(e?.message ?? e)}\n`), true);
          return;
        }
        this.respawning = false;
        this.attempt();
        return;
      }
      this.finish({ code: p.signalCode ? null : code, signal: p.signalCode ?? null });
    });
  }
  /** ssh's stderr: held back while a refusal may still be retried, then passed on (at most stderrBytes in all). */
  private errChunk(c: Uint8Array): void {
    const room = SSH_LIMITS.stderrBytes - this.errBytes;
    if (room <= 0) return;
    const part = c.subarray(0, room);
    this.errBytes += part.byteLength;
    if (this.said) { try { this.err.enqueue(part); } catch {} } else this.errHeld.push(part);
  }
  private flushErr(): void {
    for (const b of this.errHeld) { try { this.err.enqueue(b); } catch {} }
    this.errHeld = [];
  }
  /**
   * (Stage 10.6r, D527) The copies kept for a retry, zeroed and dropped: no longer needed once the host said something or
   * the channel ended (what was written may be a macOS keychain password: src/ssh/keychain.ts zeroes its own bytes).
   */
  private wipeReplay(): void { for (const b of this.replay) b.fill(0); this.replay = []; }
  private finish(v: { code: number | null; signal: string | number | null }, note?: Uint8Array, released = false): void {
    this.wipeReplay();
    this.flushErr();
    if (note) { try { this.err.enqueue(note); } catch {} }
    try { this.out.close(); } catch {}
    try { this.err.close(); } catch {}
    if (!released) this.h.budget.release(this.slot);
    this.done(v);
  }

  async write(bytes: Uint8Array): Promise<void> {
    if (this.ended) throw new Error("the channel's stdin is closed");
    if (this.respawning) { this.replay.push(bytes.slice()); return; }
    if (!this.said && !this.retried) {
      this.replayBytes += bytes.byteLength;
      if (this.replayBytes <= REPLAY_MAX) this.replay.push(bytes.slice());
      else { this.retried = true; this.wipeReplay(); } // too much to write again: no retry for this one
    }
    const stdin = this.proc?.stdin as any;
    if (!stdin) return;
    try { stdin.write(bytes); await stdin.flush(); } catch {}
  }
  end(): void {
    if (this.ended) return;
    this.ended = true;
    try { (this.proc?.stdin as any)?.end(); } catch {}
  }
  kill(): void {
    this.killed = true;
    try { this.proc?.kill("SIGKILL"); } catch {}
  }
}
