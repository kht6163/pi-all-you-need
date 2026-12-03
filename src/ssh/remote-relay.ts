// The helper's side of the TCP relay (Stage 7.6i, D405; the wire: src/ssh/relay-wire.ts). Runs on the SSH host inside
// the helper (bundled: node or bun, no Bun API), with the remote account's rights: it connects only to the one target
// the params named — an IP literal (no zone) and a port, checked here again (the server checked the address class and
// the self targets before; the helper trusts no name and resolves nothing) — once per OPEN, at most RELAY_STREAMS at
// once, each within RELAY_CONNECT_MS, and carries the bytes with the wire's flow control (it stops reading a connection
// whose credit ran out, so it never holds more than a window per stream). It ends — every connection destroyed — when
// the channel's stdin ends, at a `k` frame, after helperIdleMs without a frame (the heartbeat lost: the server is gone),
// or at a protocol violation (exit 3, as a bad frame). The target and its check are the reach's (src/ssh/remote-reach.ts).
import { connect, type Socket } from "node:net";
import {
  creditMessage, creditOf, readRelay, RELAY_CONNECT_MS, RELAY_OP, RELAY_STREAMS, RelayReceiver, RelaySender, RelayViolation, relayMessage,
} from "./relay-wire.ts";
import { reachCode as failCode, type HostTarget } from "./remote-reach.ts";
import type { RunIo } from "./remote-run.ts";
import { SSH_FRAME, SSH_LIMITS } from "./types.ts";

/**
 * One stream here: its connection (`c`, from the OPEN; `s` once made), the bytes the server sent before that (`early`,
 * within the window) and its FIN (`fin`: no DATA may follow it); `closed`: the connection closed cleanly while bytes
 * still wait for credit (freed once FIN went).
 */
type Stream = { c: Socket; s?: Socket; sender: RelaySender; recv: RelayReceiver; early: Uint8Array[]; fin: boolean; closed: boolean; gone: boolean; timer?: ReturnType<typeof setTimeout> };

/**
 * The relay on an open helper channel (the params read and checked by the caller): the ready answer, then the streams
 * until the channel ends. `exit`: the process's end (the caller's: the helper exits; tests: a stand-in).
 */
export function relayMode(t: HostTarget, io: Pick<RunIo, "send" | "frames">, o: { idleMs?: number; connectMs?: number; exit: (code: number) => void }): void {
  const streams = new Map<number, Stream>();
  let maxSeen = 0, over = false;
  const send = (m: Uint8Array) => { if (!over) io.send(SSH_FRAME.stdout, m); };
  const end = (code: number) => {
    if (over) return;
    over = true;
    clearTimeout(idle);
    for (const st of streams.values()) { clearTimeout(st.timer); st.c.destroy(); }
    streams.clear();
    o.exit(code);
  };
  const idleMs = o.idleMs ?? SSH_LIMITS.helperIdleMs;
  let idle: ReturnType<typeof setTimeout> | undefined;
  const touch = () => { clearTimeout(idle); idle = setTimeout(() => end(0), idleMs); };
  touch();
  /** The stream is gone here: its connection destroyed; RST to the server unless it said RST itself or the end was clean. */
  const drop = (id: number, st: Stream, rst: boolean) => {
    if (st.gone) return;
    st.gone = true;
    clearTimeout(st.timer);
    streams.delete(id);
    st.c.destroy();
    if (rst) send(relayMessage(RELAY_OP.rst, id));
  };
  /** A connection that closed cleanly: freed once its last bytes and FIN went (the server's RST then finds nothing). */
  const settle = (id: number, st: Stream) => { if (st.closed && st.sender.finished) drop(id, st, false); };
  const open = (id: number) => {
    if (streams.size >= RELAY_STREAMS) { send(relayMessage(RELAY_OP.fail, id, "limit")); return; }
    const s = connect({ host: t.ip, port: t.port, allowHalfOpen: true } as any);
    const st: Stream = { c: s, sender: new RelaySender(id, send, () => s.pause(), () => s.resume()), recv: new RelayReceiver(), early: [], fin: false, closed: false, gone: false };
    streams.set(id, st);
    let up = false;
    st.timer = setTimeout(() => { if (!up) { st.gone = true; streams.delete(id); s.destroy(); send(relayMessage(RELAY_OP.fail, id, "timeout")); } }, o.connectMs ?? RELAY_CONNECT_MS);
    s.on("connect", () => {
      if (st.gone) { s.destroy(); return; }
      up = true;
      clearTimeout(st.timer);
      st.s = s;
      send(relayMessage(RELAY_OP.opened, id));
      for (const b of st.early.splice(0)) deliver(id, st, b);
      if (st.fin) s.end();
    });
    s.on("data", (b: Uint8Array) => { if (!st.gone && !st.sender.push(new Uint8Array(b.buffer, b.byteOffset, b.length))) drop(id, st, true); });
    s.on("end", () => { if (!st.gone) st.sender.end(); });
    s.on("error", (e) => {
      if (st.gone) return;
      if (!up) { st.gone = true; clearTimeout(st.timer); streams.delete(id); send(relayMessage(RELAY_OP.fail, id, failCode(e))); return; }
      drop(id, st, true);
    });
    s.on("close", (hadError: boolean) => {
      if (!up || st.gone) return;
      if (hadError) return drop(id, st, true);
      st.closed = true;
      st.sender.end();
      settle(id, st);
    });
  };
  /** DATA for a stream: written to its connection; CREDIT back once it went (before the connection: kept until then). */
  const deliver = (id: number, st: Stream, b: Uint8Array) => {
    if (!st.s) { st.early.push(b); return; }
    st.s.write(b, () => { if (!st.gone) send(creditMessage(id, st.recv.delivered(b.length))); });
  };
  io.frames((type, payload) => {
    touch();
    if (over) return;
    if (type === SSH_FRAME.heartbeat) return;
    if (type === SSH_FRAME.kill || type === SSH_FRAME.stdinEnd) return end(0);
    if (type !== SSH_FRAME.stdin) return end(3);
    try {
      const m = readRelay(payload);
      if (m.op === RELAY_OP.open) {
        if (m.stream <= maxSeen) throw new RelayViolation("a stream id used again");
        maxSeen = m.stream;
        return open(m.stream);
      }
      if (m.stream > maxSeen) throw new RelayViolation("a stream never opened");
      if (m.op === RELAY_OP.opened || m.op === RELAY_OP.fail) throw new RelayViolation("the server's side does not send that");
      const st = streams.get(m.stream);
      if (!st) return; // closed already: in flight when it closed
      if (m.op === RELAY_OP.data) {
        if (st.fin) throw new RelayViolation("DATA after FIN");
        st.recv.take(m.body.length);
        deliver(m.stream, st, m.body);
      }
      else if (m.op === RELAY_OP.credit) { st.sender.grant(creditOf(m)); settle(m.stream, st); }
      else if (m.op === RELAY_OP.fin) { st.fin = true; if (st.s) st.s.end(); }
      else if (m.op === RELAY_OP.rst) drop(m.stream, st, false);
    } catch { end(3); }
  }, () => end(0));
  io.send(SSH_FRAME.ready, JSON.stringify({ ok: true }));
}
