// The LSP client side of one language server (Stage 3.9p, D176; the wiki's LSP design page §2): JSON-RPC 2.0 with
// "Content-Length" frames over the server's stdin / stdout (src/lsp/manager.ts gives the pipe: a process in the
// project's folder, or one on an SSH host through the remote helper's run mode). Requests time out; requests the
// server sends get the answers a minimal client gives (src/lsp/manager.ts serverRequest); notifications go to onNotify.
// A frame over MAX_MESSAGE, a header without Content-Length or a body that is not JSON closes the pipe (the server is
// then restarted by its manager): a confused server never makes this process hold an unbounded buffer.

import { maskClip } from "../mask.ts";
import { Refusal, refuse } from "../refusal.ts";

/** The largest message read from a server (a workspace's symbols or a big file's diagnostics stay well under it). */
export const MAX_MESSAGE = 64 * 1024 * 1024;
/** A request with no answer after this long is failed (the caller's own timeout may be shorter). */
export const REQUEST_TIMEOUT_MS = 30_000;

export type LspPipe = {
  write(bytes: Uint8Array): void;
  /** Ends the server's stdin (the exit notification was sent). */
  end(): void;
};
export class LspError extends Refusal {
  static override status = 502;
}

type Pending = { resolve: (v: any) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> };

export class LspClient {
  private seq = 0;
  private pending = new Map<number, Pending>();
  /** what came and is not a whole message yet, and its size; `need`: the size a message's header says it takes */
  private parts: Uint8Array[] = [];
  private size = 0;
  private need = 0;
  private closedWith: LspError | undefined;
  constructor(
    private pipe: LspPipe,
    private o: {
      onNotify: (method: string, params: any) => void;
      /** A request from the server: its result (a throw answers an error). */
      onRequest: (method: string, params: any) => unknown;
      /**
       * The pipe is unusable: a bad frame (the caller kills the server), or (`write`, Stage 6.6i) a write the server's
       * stdin refused (EPIPE: it stopped reading, which a server that has just exited does before its exit is seen).
       */
      onBroken: (why: string, write: boolean) => void;
    },
  ) {}

  get closed(): boolean { return this.closedWith !== undefined; }

  /** Bytes the server wrote to its stdout. */
  data(chunk: Uint8Array): void {
    if (this.closedWith) return;
    // (Stage 11.4r, AU3 #13) the chunks of a message's body are joined once, when it is all here, and the messages of
    // one buffer read where they are (each chunk copied the whole buffer, and each message the rest of it: a 20 MB
    // answer in 64 KiB chunks copied about 3 GB)
    this.parts.push(chunk);
    this.size += chunk.length;
    if (this.size < this.need) return;
    const buf = this.parts.length === 1 ? chunk : Buffer.concat(this.parts, this.size);
    this.parts = []; this.size = 0; this.need = 0;
    let at = 0;
    for (;;) {
      const rest = buf.subarray(at);
      const head = indexOfHeaderEnd(rest);
      if (head < 0) {
        if (rest.length > 8192) return this.broken("a header over 8 KiB");
        break;
      }
      const header = new TextDecoder().decode(rest.subarray(0, head));
      const m = /(?:^|\r\n)content-length:\s*(\d+)/i.exec(header);
      if (!m) return this.broken("a frame without Content-Length");
      const len = Number(m[1]);
      if (len > MAX_MESSAGE) return this.broken(`a message of ${len} bytes`);
      if (rest.length < head + 4 + len) { this.need = head + 4 + len; break; }
      const body = rest.subarray(head + 4, head + 4 + len);
      at += head + 4 + len;
      let msg: any;
      try { msg = JSON.parse(new TextDecoder().decode(body)); } catch { return this.broken("a body that is not JSON"); }
      this.dispatch(msg);
      if (this.closedWith) return;
    }
    if (at < buf.length) { this.parts = [at ? buf.slice(at) : buf]; this.size = buf.length - at; }
  }

  /** The server is gone: every waiting request fails with `why`. */
  close(why: string): void {
    if (this.closedWith) return;
    this.closedWith = refuse(LspError, "server_gone", why);
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(this.closedWith); }
    this.pending.clear();
  }

  request<T = any>(method: string, params: unknown, timeoutMs = REQUEST_TIMEOUT_MS, signal?: AbortSignal): Promise<T> {
    if (this.closedWith) return Promise.reject(this.closedWith);
    const id = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      const done = () => { this.pending.delete(id); signal?.removeEventListener("abort", onAbort); };
      const timer = setTimeout(() => {
        done();
        this.notify("$/cancelRequest", { id });
        reject(refuse(LspError, "timeout", `${method}: no answer within ${Math.round(timeoutMs / 1000)} s`));
      }, timeoutMs);
      const onAbort = () => { clearTimeout(timer); done(); this.notify("$/cancelRequest", { id }); reject(refuse(LspError, "aborted", "aborted")); };
      signal?.addEventListener("abort", onAbort);
      this.pending.set(id, { resolve: (v) => { done(); resolve(v); }, reject: (e) => { done(); reject(e); }, timer });
      this.send({ jsonrpc: "2.0", id, method, params });
    });
  }
  notify(method: string, params: unknown): void {
    if (this.closedWith) return;
    this.send({ jsonrpc: "2.0", method, params });
  }

  private send(msg: unknown): void {
    const body = new TextEncoder().encode(JSON.stringify(msg));
    const head = new TextEncoder().encode(`Content-Length: ${body.length}\r\n\r\n`);
    try { this.pipe.write(concat(head, body)); } catch (e) { this.broken(`write failed: ${String((e as any)?.message ?? e)}`, true); }
  }
  private broken(why: string, write = false): void {
    this.close(why);
    this.o.onBroken(why, write);
  }
  private dispatch(msg: any): void {
    if (!msg || typeof msg !== "object") return;
    if (typeof msg.method === "string" && msg.id !== undefined && msg.id !== null) {
      // a request from the server
      let result: unknown;
      try { result = this.o.onRequest(msg.method, msg.params); }
      catch (e) { this.send({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: String((e as any)?.message ?? e) } }); return; }
      this.send({ jsonrpc: "2.0", id: msg.id, result: result ?? null });
      return;
    }
    if (typeof msg.method === "string") { try { this.o.onNotify(msg.method, msg.params); } catch { /* a listener's failure is not the pipe's */ } return; }
    const p = typeof msg.id === "number" ? this.pending.get(msg.id) : undefined;
    if (!p) return;
    clearTimeout(p.timer);
    // (Stage 5.9p) the server's message masked whole (exec) before its cut: the lsp tool gives it to the model as it is
    if (msg.error) p.reject(refuse(LspError, "server_error", maskClip(String(msg.error?.message ?? "error"), 2000, { exec: true })));
    else p.resolve(msg.result);
  }
}

function indexOfHeaderEnd(b: Uint8Array): number {
  for (let i = 0; i + 3 < b.length; i++) if (b[i] === 13 && b[i + 1] === 10 && b[i + 2] === 13 && b[i + 3] === 10) return i;
  return -1;
}
function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0); out.set(b, a.length);
  return out;
}
