// (Stage 7.6i) A stand-in channel whose other end is the helper's relay (src/ssh/remote-relay.ts relayMode) in this
// process: the frames as the helper's stdin and stdout would carry them, the helper's boot (params, a motd line, the sync
// line, the target's check). For the relay's own tests (tests/ssh-relay.test.ts) and the ssh-http kind's
// (tests/mcp-ssh-http.test.ts) without a helper bundle on a host.
import { encodeFrame, FrameDecoder, frameJson, syncLine, TO_HELPER } from "../../src/ssh/frames.ts";
import { checkHostTarget } from "../../src/ssh/remote-reach.ts";
import { relayMode } from "../../src/ssh/remote-relay.ts";
import { SSH_FRAME, type SshChannel } from "../../src/ssh/types.ts";

export type RelayPair = {
  ch: SshChannel;
  /** the helper's exit code (null: still running) */
  helperExit: () => number | null;
  /** every frame the server's side sent */
  sent: { type: string; payload: Uint8Array }[];
  /** bytes as if the helper wrote them on its stdout */
  inject: (b: Uint8Array) => void;
};

export function relayPair(o: { idleMs?: number; connectMs?: number } = {}): RelayPair {
  const enc = new TextEncoder();
  const dec = new FrameDecoder(TO_HELPER);
  let out!: ReadableStreamDefaultController<Uint8Array>;
  const stdout = new ReadableStream<Uint8Array>({ start(c) { out = c; } });
  let sub: ((t: string, p: Uint8Array) => void) | undefined, onEnd: (() => void) | undefined;
  const early: { type: string; payload: Uint8Array }[] = [];
  let code: number | null = null, done!: (v: { code: number | null; signal: string | null }) => void;
  const exited = new Promise<{ code: number | null; signal: string | null }>((r) => { done = r; });
  const sent: RelayPair["sent"] = [];
  const exit = (c: number) => { if (code !== null) return; code = c; try { out.close(); } catch {} done({ code: c, signal: null }); };
  const io = {
    send: (type: any, payload: Uint8Array | string) => { if (code === null) out.enqueue(encodeFrame(type, payload)); return true; },
    frames: (f: (t: string, p: Uint8Array) => void, end: () => void) => { sub = f; onEnd = end; for (const x of early.splice(0)) f(x.type, x.payload); },
  };
  let booted = false;
  const ch: SshChannel = {
    stdout, stderr: new ReadableStream({ start(c) { c.close(); } }),
    write: async (bytes) => {
      if (code !== null) throw new Error("closed");
      for (const f of dec.push(bytes)) {
        sent.push(f);
        if (!booted) {
          booted = true;
          const p = frameJson(f);
          out.enqueue(enc.encode(`motd junk\n${syncLine(p.nonce)}`));
          const v = checkHostTarget(p);
          if (!v.ok) { io.send(SSH_FRAME.ready, JSON.stringify({ ok: false, error: { code: "invalid", message: v.message } })); exit(0); return; }
          relayMode(v.value, io, { exit, ...o });
          continue;
        }
        if (sub) sub(f.type, f.payload); else early.push(f);
      }
    },
    end: () => { if (onEnd) onEnd(); else exit(0); },
    kill: () => exit(137),
    exited,
  };
  return { ch, helperExit: () => code, sent, inject: (b) => out.enqueue(b) };
}
