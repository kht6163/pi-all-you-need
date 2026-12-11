/**
 * The server's side of the helper TCP relay (Stage 7.6i, D405; the wire: src/ssh/relay-wire.ts, the helper's side:
 * src/ssh/remote-relay.ts). An HTTP MCP server reached through an SSH host whose sshd refuses forwardings gets, instead
 * of the master's `-O forward` socket (Stage 7.6e), a unix socket this process listens on: every connection made to it
 * is one stream over ONE helper channel (one channel per MCP server instance, whatever its connections: the host's
 * channel budget), to the one target the helper's params named. src/mcp/fetch.ts connects to either socket the same way
 * (fetch's `unix`), so the checks, caps and redirects of an HTTP MCP server stay its own.
 * - The socket: `sock` (the caller's path, in data/run/ssh/fwd/<hostId>/, 700), 600 once listening; at most
 *   RELAY_STREAMS connections at once (more are closed at once).
 * - Flow control both ways (the wire's credit): a local connection is not read while its stream's credit is out.
 * - The channel: the params frame, the helper's ready answer within readyMs (a refusal: RelayRefused with its code),
 *   a heartbeat every heartbeatMs (the helper's watchdog), its frames checked (a violation, an unknown frame or the
 *   channel's end close the relay: every local connection destroyed, the socket removed, onClose called).
 * Nothing here decides where to connect: the caller checked the address class and the self targets before.
 */
import { chmodSync, rmSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { errLine, maskClip } from "../mask.ts";
import { Refusal, refuse } from "../refusal.ts";
import { encodeFrame, FrameDecoder, FROM_HELPER, frameJson, jsonFrame, SyncStripper } from "./frames.ts";
import { helperCommand, newNonce, type HelperHost } from "./helper-client.ts";
import {
  creditMessage, creditOf, readRelay, RELAY_FRAME_MAX, RELAY_OP, RELAY_STREAMS, RelayReceiver, RelaySender, RelayViolation, relayMessage, type RelayFailCode,
} from "./relay-wire.ts";
import { MCP_SSH_SESSION, SSH_FRAME, SSH_LIMITS, type SshChannel } from "./types.ts";

/**
 * (Stage 7.6i) The helper's relay on a host (its mcp mode, op relay; a long channel of MCP_SSH_SESSION) to ip:port, its
 * local socket at `sock` (openRelay).
 */
export async function mcpRelay(h: HelperHost, ip: string, port: number, sock: string, o: { log?: (l: string) => void } = {}): Promise<LocalRelay> {
  // (the session of the mcp mode's long channels: three a host, stdio servers and relays together)
  const ch = await h.open({ command: helperCommand(h.family, h.runtime, h.bundle.sha12, "mcp"), kind: "long", session: MCP_SSH_SESSION });
  try { return await openRelay(ch, { nonce: newNonce(), op: "relay", ip, port }, sock, o); }
  catch (e) { ch.kill(); throw e; }
}

/** The helper refused the relay (its ready answer's code), or did not answer in time (ssh_helper_failed). */
export class RelayRefused extends Refusal {
  static override status = 502; // (Stage 11.8k, D590: a marker, never answered as it is)
}

export type LocalRelay = {
  /** the unix socket a connection to the target goes through */
  readonly sock: string;
  /** set once the relay ended (close(), the channel's end, a violation) */
  readonly closed: boolean;
  /** The last stream the helper could not open: why (refused, timeout, unreachable, limit). */
  lastFail(): RelayFailCode | undefined;
  /** Streams open now. */
  streams(): number;
  /** Called once when the relay ends (not after close()). */
  onClose(cb: (why: string) => void): void;
  /** Ends the relay: the helper's stdin ends (it destroys its connections), the channel is killed after a grace. */
  close(): Promise<void>;
};

/** One local connection's stream: `fin` once the helper's FIN came (no DATA may follow it). */
type LS = { sock: Socket; sender: RelaySender; recv: RelayReceiver; gone: boolean; fin: boolean };
const u8 = (b: Uint8Array) => new Uint8Array(b.buffer, b.byteOffset, b.length);

/**
 * Starts the relay on `ch` (a channel running the helper in its relay mode): sends `params`, waits for the ready
 * answer, then listens on `sock`.
 */
export async function openRelay(ch: SshChannel, params: Record<string, unknown> & { nonce: string }, sock: string, o: { readyMs?: number; heartbeatMs?: number; log?: (l: string) => void } = {}): Promise<LocalRelay> {
  // ssh's own stderr: read so the pipe never fills (the helper's goes in frames)
  void (async () => { try { for await (const _ of ch.stderr as any) { /* dropped */ } } catch {} })();
  const write = (type: (typeof SSH_FRAME)[keyof typeof SSH_FRAME], payload?: Uint8Array) => { void ch.write(encodeFrame(type, payload)).catch(() => {}); };
  const streams = new Map<number, LS>();
  let next = 0, closed = false, server: Server | undefined, lastFail: RelayFailCode | undefined;
  let hb: ReturnType<typeof setInterval> | undefined;
  const listeners: ((why: string) => void)[] = [];
  let ready!: (v: { ok: true } | { ok: false; code: string; message: string }) => void;
  const answered = new Promise<{ ok: true } | { ok: false; code: string; message: string }>((r) => { ready = r; });

  const shutdown = (why: string, notify: boolean) => {
    if (closed) return;
    closed = true;
    clearInterval(hb);
    server?.close();
    for (const st of streams.values()) { st.gone = true; st.sock.destroy(); }
    streams.clear();
    rmSync(sock, { force: true });
    ch.kill();
    ready({ ok: false, code: "ssh_helper_failed", message: `the relay ended before it was ready (${why})` });
    if (notify) for (const l of listeners.splice(0)) { try { l(why); } catch {} }
  };
  const sendMsg = (m: Uint8Array) => { if (!closed) write(SSH_FRAME.stdin, m); };

  /** A message from the helper (see the wire's comment for each op). */
  const onMessage = (payload: Uint8Array) => {
    const m = readRelay(payload);
    if (m.stream > next) throw new RelayViolation("a stream never opened");
    if (m.op === RELAY_OP.open) throw new RelayViolation("the helper does not open streams");
    const st = streams.get(m.stream);
    if (!st) return; // closed already
    if (m.op === RELAY_OP.opened) return;
    if (m.op === RELAY_OP.fail) {
      lastFail = new TextDecoder().decode(m.body) as RelayFailCode;
      st.gone = true; streams.delete(m.stream); st.sock.destroy();
    } else if (m.op === RELAY_OP.data) {
      if (st.fin) throw new RelayViolation("DATA after FIN");
      st.recv.take(m.body.length);
      const n = m.body.length;
      st.sock.write(m.body, () => { if (!st.gone && !closed) sendMsg(creditMessage(m.stream, st.recv.delivered(n))); });
    } else if (m.op === RELAY_OP.fin) { st.fin = true; st.sock.end(); }
    else if (m.op === RELAY_OP.rst) { st.gone = true; streams.delete(m.stream); st.sock.destroy(); }
    else if (m.op === RELAY_OP.credit) st.sender.grant(creditOf(m));
  };

  // the helper's frames, as they come
  void (async () => {
    const sync = new SyncStripper(params.nonce);
    const dec = new FrameDecoder(FROM_HELPER, RELAY_FRAME_MAX);
    let gotReady = false;
    try {
      for await (const chunk of ch.stdout as any as AsyncIterable<Uint8Array>) {
        const rest = sync.push(chunk);
        if (rest === undefined) continue;
        for (const f of dec.push(rest)) {
          if (closed) return;
          if (!gotReady) {
            if (f.type !== SSH_FRAME.ready) throw new RelayViolation(`frame ${f.type} before the ready answer`);
            gotReady = true;
            const v = frameJson(f);
            if (v?.ok === true) ready({ ok: true });
            else {
              const code = typeof v?.error?.code === "string" && /^[a-z_]{1,40}$/.test(v.error.code) ? v.error.code : "ssh_helper_failed";
              ready({ ok: false, code, message: typeof v?.error?.message === "string" ? maskClip(v.error.message, 300, { exec: true }) : "the helper refused the relay" });
              return shutdown("refused", false);
            }
            continue;
          }
          if (f.type === SSH_FRAME.stdout) onMessage(f.payload);
          else if (f.type === SSH_FRAME.exit) return shutdown("the helper ended", true);
          else if (f.type === SSH_FRAME.stderr) continue; // (the helper says nothing there)
          else throw new RelayViolation(`frame ${f.type} during the relay`);
        }
      }
      shutdown("the channel ended", true);
    } catch (e: any) {
      o.log?.(`relay: ${e instanceof RelayViolation ? "protocol violation" : "broken"}: ${errLine(e, 200)}`);
      shutdown("protocol violation", true);
    }
  })();

  await ch.write(jsonFrame(SSH_FRAME.params, params)).catch(() => {});
  const timer = setTimeout(() => { if (!closed) { ready({ ok: false, code: "ssh_helper_failed", message: "the helper did not answer in time" }); shutdown("no answer", false); } }, o.readyMs ?? 20_000);
  const a = await answered;
  clearTimeout(timer);
  if (!a.ok) { shutdown("refused", false); throw refuse(RelayRefused, a.code, a.message); }

  // the local socket
  server = createServer({ allowHalfOpen: true } as any, (s: Socket) => {
    s.on("error", () => {});
    if (closed || streams.size >= RELAY_STREAMS) { s.destroy(); return; }
    const id = ++next;
    const st: LS = { sock: s, sender: new RelaySender(id, sendMsg, () => s.pause(), () => s.resume()), recv: new RelayReceiver(), gone: false, fin: false };
    streams.set(id, st);
    sendMsg(relayMessage(RELAY_OP.open, id));
    // (past the queue's cap: the connection is reset, its close sends RST)
    s.on("data", (b: Uint8Array) => { if (!st.gone && !st.sender.push(u8(b))) s.destroy(); });
    s.on("end", () => { if (!st.gone) st.sender.end(); });
    s.on("close", () => { if (!st.gone) { st.gone = true; streams.delete(id); sendMsg(relayMessage(RELAY_OP.rst, id)); } });
  });
  const listening = await new Promise<boolean>((res) => {
    server!.once("error", () => res(false));
    server!.listen(sock, () => res(true));
  });
  if (!listening) { shutdown("listen failed", false); throw refuse(RelayRefused, "ssh_helper_failed", "the relay's socket could not be made"); }
  try { chmodSync(sock, 0o600); } catch {}
  if (closed) { rmSync(sock, { force: true }); throw refuse(RelayRefused, "ssh_helper_failed", "the relay ended at once"); }
  hb = setInterval(() => write(SSH_FRAME.heartbeat), o.heartbeatMs ?? SSH_LIMITS.heartbeatMs);

  return {
    sock,
    get closed() { return closed; },
    lastFail: () => lastFail,
    streams: () => streams.size,
    onClose: (cb) => { if (closed) cb("closed"); else listeners.push(cb); },
    close: async () => {
      if (closed) return;
      listeners.length = 0;
      server?.close();
      try { ch.end(); } catch {}
      await Promise.race([ch.exited, Bun.sleep(2000)]);
      shutdown("closed", false);
    },
  };
}
