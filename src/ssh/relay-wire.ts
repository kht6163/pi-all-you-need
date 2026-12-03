// The helper TCP relay's wire (Stage 7.6i, D405): an HTTP MCP server that only an SSH host reaches, on a host whose sshd
// refuses forwardings (AllowTcpForwarding no, DisableForwarding, PermitOpen): the helper connects to the server's checked
// IP and port on the host and carries the bytes over its one channel. Shared by the helper (bundled into it, so plain
// JavaScript: no Bun API, no Buffer) and the server's side (src/ssh/relay-client.ts).
//
// Many TCP connections go over one channel (one helper process per MCP server instance, not one per connection: the
// host's channel budget). Each is a stream with an id the server picks (counting up from 1, never reused on a channel).
// A relay message rides in the payload of the frames the channel has already: the server's `i` frames, the helper's
// `o` frames (src/ssh/frames.ts; no new frame type): [u8 op][u32 BE stream][body].
// - OPEN (server): connect a new stream to the target the params named (the helper takes no target per stream).
// - OPENED / FAIL (helper): the connection is up / could not be made (body: a code word, RELAY_FAIL_CODES).
// - DATA (both): bytes, at most RELAY_CHUNK, never more than the receiver granted (flow control below).
// - FIN (both): the sender's side of the stream is done (a half close); the stream stays for the other way.
// - RST (both): the stream is gone (the sender's connection closed or failed); the receiver closes its end, sends nothing.
// - CREDIT (both; body u32 BE): the receiver delivered that many more bytes: the sender may send that many more.
// Flow control: each side may have at most RELAY_WINDOW bytes of a stream unacknowledged; it stops reading its
// connection when the credit runs out and starts again when CREDIT comes. A receiver given more than it granted, an
// unknown op or a stream id that was never opened is a protocol violation: the channel is cut (the helper exits).
// Frames for a stream that closed already (in flight when it closed) are dropped.

export const RELAY_OP = { open: 1, opened: 2, fail: 3, data: 4, fin: 5, rst: 6, credit: 7 } as const;
export type RelayOp = (typeof RELAY_OP)[keyof typeof RELAY_OP];
/** Bytes of one stream a side may have in flight before the receiver grants more. */
export const RELAY_WINDOW = 256 * 1024;
/** One DATA message's bytes at most (a frame's payload is 5 more). */
export const RELAY_CHUNK = 64 * 1024;
/** A relay frame's payload at most (both sides decode frames with this cap: a DATA message and the ready answer fit). */
export const RELAY_FRAME_MAX = RELAY_CHUNK + 1024;
/**
 * Bytes of a stream that wait for credit at most: its connection is paused when the credit runs out, so this only holds
 * what came after the pause took effect; more resets the stream (a runtime whose pause did not stop the reads).
 */
export const RELAY_QUEUE_MAX = 2 * RELAY_WINDOW;
/** Streams open on one relay at once (an HTTP MCP client has at most 8 requests and its event stream). */
export const RELAY_STREAMS = 16;
/** A stream's connection on the host: made within this, else FAIL timeout. */
export const RELAY_CONNECT_MS = 10_000;
/** Why a stream could not be opened (FAIL's body). */
export const RELAY_FAIL_CODES = ["refused", "timeout", "unreachable", "limit"] as const;
export type RelayFailCode = (typeof RELAY_FAIL_CODES)[number];

export type RelayMessage = { op: RelayOp; stream: number; body: Uint8Array };
const HEAD = 5;
const enc = new TextEncoder();

/** One relay message (the payload of an `i` / `o` frame). */
export function relayMessage(op: RelayOp, stream: number, body: Uint8Array | string = new Uint8Array(0)): Uint8Array {
  const b = typeof body === "string" ? enc.encode(body) : body;
  const out = new Uint8Array(HEAD + b.length);
  out[0] = op;
  new DataView(out.buffer).setUint32(1, stream >>> 0);
  out.set(b, HEAD);
  return out;
}
/** A CREDIT message for `n` bytes. */
export function creditMessage(stream: number, n: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n >>> 0);
  return relayMessage(RELAY_OP.credit, stream, b);
}

/** Thrown for a message that breaks the protocol: the channel is cut. */
export class RelayViolation extends Error {}

/**
 * A frame payload read as a relay message: an op of RELAY_OP, a stream id >= 1, DATA at most RELAY_CHUNK, CREDIT four
 * bytes, FAIL a known code word, the others no body. Anything else throws RelayViolation.
 */
export function readRelay(payload: Uint8Array): RelayMessage {
  if (payload.length < HEAD) throw new RelayViolation("a relay message too short");
  const op = payload[0] as RelayOp;
  const stream = new DataView(payload.buffer, payload.byteOffset, payload.length).getUint32(1);
  const body = payload.subarray(HEAD);
  if (stream < 1) throw new RelayViolation("stream 0");
  switch (op) {
    case RELAY_OP.data: if (body.length > RELAY_CHUNK || body.length === 0) throw new RelayViolation("a DATA message of the wrong size"); break;
    case RELAY_OP.credit: if (body.length !== 4) throw new RelayViolation("a CREDIT message of the wrong size"); break;
    case RELAY_OP.fail: if (!(RELAY_FAIL_CODES as readonly string[]).includes(new TextDecoder().decode(body))) throw new RelayViolation("a FAIL message with an unknown code"); break;
    case RELAY_OP.open: case RELAY_OP.opened: case RELAY_OP.fin: case RELAY_OP.rst: if (body.length) throw new RelayViolation("a body where none goes"); break;
    default: throw new RelayViolation(`unknown relay op ${op}`);
  }
  return { op, stream, body };
}
/** CREDIT's amount. */
export const creditOf = (m: RelayMessage): number => new DataView(m.body.buffer, m.body.byteOffset, 4).getUint32(0);

/**
 * One stream's sending side: bytes queued until the peer's credit allows them, sent in RELAY_CHUNK pieces. `pause` /
 * `resume` stop and start reading the connection the bytes come from (paused while anything waits for credit).
 */
export class RelaySender {
  private credit = RELAY_WINDOW;
  private queue: Uint8Array[] = [];
  private paused = false;
  private ending = false;
  private finSent = false;
  constructor(private stream: number, private send: (m: Uint8Array) => void, private pause: () => void, private resume: () => void) {}
  /** Bytes read from the connection; false: more than RELAY_QUEUE_MAX wait for credit (the caller resets the stream). */
  push(bytes: Uint8Array): boolean {
    if (this.ending) return true;
    if (bytes.length) this.queue.push(bytes);
    this.flush();
    return this.waiting <= RELAY_QUEUE_MAX;
  }
  /** The connection's reading side ended: FIN once the bytes before it went. */
  end(): void {
    this.ending = true;
    this.flush();
  }
  /** Whether FIN went. */
  get finished(): boolean { return this.finSent; }
  /** The peer's CREDIT. A grant that would exceed the window is a violation (the peer acknowledges only what came). */
  grant(n: number): void {
    if (n <= 0 || this.credit + n > RELAY_WINDOW) throw new RelayViolation("a CREDIT beyond the window");
    this.credit += n;
    this.flush();
  }
  /** Bytes still waiting for credit. */
  get waiting(): number { let n = 0; for (const q of this.queue) n += q.length; return n; }
  private flush(): void {
    while (this.queue.length && this.credit > 0) {
      const head = this.queue[0]!;
      const take = Math.min(head.length, this.credit, RELAY_CHUNK);
      this.send(relayMessage(RELAY_OP.data, this.stream, head.subarray(0, take)));
      this.credit -= take;
      if (take === head.length) this.queue.shift(); else this.queue[0] = head.subarray(take);
    }
    if (this.ending) {
      if (!this.queue.length && !this.finSent) { this.finSent = true; this.send(relayMessage(RELAY_OP.fin, this.stream)); }
      return;
    }
    const stop = this.queue.length > 0 || this.credit <= 0;
    if (stop && !this.paused) { this.paused = true; this.pause(); }
    else if (!stop && this.paused) { this.paused = false; this.resume(); }
  }
}

/** One stream's receiving side: counts what came against what was granted (more is a violation). */
export class RelayReceiver {
  private open = RELAY_WINDOW;
  /** DATA of `n` bytes came. */
  take(n: number): void {
    if (n > this.open) throw new RelayViolation("DATA beyond the granted window");
    this.open -= n;
  }
  /** `n` bytes were delivered: the CREDIT to send back. */
  delivered(n: number): number {
    this.open += n;
    return n;
  }
}
