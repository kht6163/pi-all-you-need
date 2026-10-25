// The SSH remote helper's wire format (Stage 3.9d, D163; the wiki's SSH remote projects design §6.3), shared by the
// helper (bundled into it, so plain JavaScript: no Bun API, no Buffer) and the server's helper client:
// - the sync line `piayn-sync <nonce>\n` every helper (and the probe) writes first: whatever a login shell's startup
//   files or a motd print before it is dropped, at most SSH_LIMITS.syncBytes of it (S8, I20);
// - binary frames [u8 type][u32 BE length][payload] of the run / browse / env / reap / hash modes, a payload of at most
//   SSH_LIMITS.frameBytes. Both ends refuse a frame type the direction does not use and a length over the cap BEFORE
//   buffering the payload, so a hostile peer can never make the other side hold more than one capped frame.
import { SSH_FRAME, SSH_LIMITS, SSH_SYNC_PREFIX, type SshFrameType } from "./types.ts";

/** A nonce: hex, fresh per channel (the server's are 32 characters; the helper takes 16-64). */
export const NONCE = /^[0-9a-f]{16,64}$/;
/** The frame types the server sends, and the ones the helper answers with. */
export const TO_HELPER: ReadonlySet<string> = new Set([SSH_FRAME.params, SSH_FRAME.stdin, SSH_FRAME.stdinEnd, SSH_FRAME.heartbeat, SSH_FRAME.kill]);
export const FROM_HELPER: ReadonlySet<string> = new Set([SSH_FRAME.ready, SSH_FRAME.stdout, SSH_FRAME.stderr, SSH_FRAME.skipped, SSH_FRAME.exit]);
const HEADER = 5;

export type Frame = { type: SshFrameType; payload: Uint8Array };

/** A protocol violation: the channel is killed (the run's result is ssh_helper_failed). */
export class FrameError extends Error {
  constructor(readonly code: "bad_type" | "too_large" | "bad_json" | "no_sync" | "unexpected", message: string) { super(message); }
}

const enc = new TextEncoder();
const utf8 = (s: string) => enc.encode(s);

/** One frame; a string payload is UTF-8. Throws on a type that is not one character or a payload over `max`. */
export function encodeFrame(type: SshFrameType, payload: Uint8Array | string = new Uint8Array(0), max: number = SSH_LIMITS.frameBytes): Uint8Array {
  const body = typeof payload === "string" ? utf8(payload) : payload;
  if (type.length !== 1 || type.charCodeAt(0) > 0x7f) throw new FrameError("bad_type", `bad frame type ${JSON.stringify(type)}`);
  if (body.length > max) throw new FrameError("too_large", `frame of ${body.length} bytes over the ${max} cap`);
  const out = new Uint8Array(HEADER + body.length);
  out[0] = type.charCodeAt(0);
  new DataView(out.buffer).setUint32(1, body.length);
  out.set(body, HEADER);
  return out;
}
/** A frame whose payload is JSON. */
export const jsonFrame = (type: SshFrameType, value: unknown, max?: number) => encodeFrame(type, JSON.stringify(value), max);
/** A JSON payload (FrameError bad_json when it is not JSON). */
export function frameJson(f: Frame): any {
  try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(f.payload)); } catch { throw new FrameError("bad_json", `frame ${f.type}: not JSON`); }
}

/**
 * Splits a byte stream into frames. `allowed`: the types this direction may carry; anything else (or a length over
 * `max`) throws FrameError at the header, before the payload is buffered.
 */
export class FrameDecoder {
  private parts: Uint8Array[] = [];
  private size = 0;
  constructor(private allowed: ReadonlySet<string>, private max: number = SSH_LIMITS.frameBytes) {}
  /** Bytes held for an incomplete frame (at most one header plus one capped payload). */
  get buffered() { return this.size; }
  push(chunk: Uint8Array): Frame[] {
    if (chunk.length) { this.parts.push(chunk); this.size += chunk.length; }
    const out: Frame[] = [];
    for (;;) {
      if (this.size < HEADER) return out;
      const head = this.peek(HEADER);
      const type = String.fromCharCode(head[0]!);
      const len = new DataView(head.buffer, head.byteOffset, HEADER).getUint32(1);
      if (!this.allowed.has(type)) throw new FrameError("bad_type", `unexpected frame type 0x${head[0]!.toString(16)}`);
      if (len > this.max) throw new FrameError("too_large", `frame ${type} of ${len} bytes over the ${this.max} cap`);
      if (this.size < HEADER + len) return out;
      const all = this.take(HEADER + len);
      out.push({ type: type as SshFrameType, payload: all.subarray(HEADER) });
    }
  }
  private peek(n: number): Uint8Array {
    if (this.parts[0]!.length >= n) return this.parts[0]!.subarray(0, n);
    const out = new Uint8Array(n);
    let o = 0;
    for (const p of this.parts) { const k = Math.min(p.length, n - o); out.set(p.subarray(0, k), o); o += k; if (o === n) break; }
    return out;
  }
  private take(n: number): Uint8Array {
    const first = this.parts[0]!;
    let out: Uint8Array;
    if (first.length >= n) {
      out = first.subarray(0, n);
      if (first.length === n) this.parts.shift(); else this.parts[0] = first.subarray(n);
    } else {
      out = new Uint8Array(n);
      let o = 0;
      while (o < n) {
        const p = this.parts[0]!;
        const k = Math.min(p.length, n - o);
        out.set(p.subarray(0, k), o);
        o += k;
        if (k === p.length) this.parts.shift(); else this.parts[0] = p.subarray(k);
      }
    }
    this.size -= n;
    return out;
  }
}

/** The line a helper writes first. */
export const syncLine = (nonce: string) => `${SSH_SYNC_PREFIX}${nonce}\n`;

/**
 * Drops what comes before the sync line: push() returns undefined while the line has not been seen, then the bytes
 * after it (and every later chunk as it is). More than `max` bytes before it throws FrameError no_sync. The line must
 * start a line (the first byte, or after a newline), so junk that merely ends with the prefix does not count.
 */
export class SyncStripper {
  private line: Uint8Array;
  private held = new Uint8Array(0);
  private done = false;
  constructor(nonce: string, private max: number = SSH_LIMITS.syncBytes) { this.line = utf8(syncLine(nonce)); }
  get synced() { return this.done; }
  push(chunk: Uint8Array): Uint8Array | undefined {
    if (this.done) return chunk;
    const all = new Uint8Array(this.held.length + chunk.length);
    all.set(this.held);
    all.set(chunk, this.held.length);
    const at = findLine(all, this.line);
    if (at >= 0) {
      if (at > this.max) throw new FrameError("no_sync", `more than ${this.max} bytes before the sync line`);
      this.done = true;
      this.held = new Uint8Array(0);
      return all.subarray(at + this.line.length);
    }
    if (all.length > this.max + this.line.length) throw new FrameError("no_sync", `no sync line in the first ${this.max} bytes`);
    this.held = all;
    return undefined;
  }
}
function findLine(hay: Uint8Array, needle: Uint8Array): number {
  outer: for (let i = 0; i + needle.length <= hay.length; i++) {
    if (i > 0 && hay[i - 1] !== 0x0a) continue;
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}
