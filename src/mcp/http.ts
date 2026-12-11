/**
 * Remote MCP servers over Streamable HTTP (Stage 3.7e, D139; docs/mcp-design.md §4, docs/mcp.md): the "http" transport
 * kind. The piayn server itself connects (a new egress, reviewed like models.dev in docs/sandbox-security.md §4d/§4e):
 * the SDK's StreamableHTTPClientTransport does the protocol, and every request it makes goes through createMcpFetch
 * (src/mcp/fetch.ts since Stage 9.0i, D440: the target decided again each time, the caps, the deadlines, the redirects).
 * The transport (createHttpTransport) wraps the SDK's: bearer through an AuthProvider (never in requestInit, which the
 * SDK merges into OAuth requests to other origins), reconnection delays clamped to 1-60 s with a budget of 20 per 10
 * minutes per server, a lost session renewed (a new SDK transport and initialize, used only once the server answered;
 * the request that met the 404: a tools/call is never sent again, it answers "did not run, safe to call again", any
 * other is sent once more; the requests still open on the lost session get mcp_session_expired at once; a renewal that
 * failed is tried again by the next request), close() ends the session (DELETE, 5 s) first. Errors carry piayn's codes
 * (McpRefused), never the runtime's message.
 * Nothing here imports src/server.ts or src/agent.ts; the SDK is imported dynamically (the manager loads this module
 * with it on the first start).
 */
import type { JSONRPCMessage, Transport, TransportSendOptions } from "@modelcontextprotocol/client";
import { McpRefused } from "./config.ts";
import { refuse } from "../refusal.ts";
import { createMcpFetch, HTTP_LIMITS, type HttpLimits, type McpFetchOptions } from "./fetch.ts";
import { registerTransport, type TransportContext } from "./manager.ts";
import type { McpNet } from "./types.ts";

/** The text of a tools/call that met a lost session (§4.5): it was not sent again, and it did not run. */
export const LOST_SESSION_TEXT = "the MCP server lost its session before running the call (HTTP 404); it did not run, so calling again is safe";

// ---- the transport

export type HttpTransportOptions = {
  url: string;
  name: string;
  origin: string;
  net: McpNet;
  bearer?: string;
  headers?: Record<string, string>;
  callMaxMs: number;
  log?: (l: string) => void;
} & Pick<McpFetchOptions, "env" | "lookup" | "baseFetch" | "self" | "home" | "limits" | "via">;

/** A piayn code for whatever the SDK or the fetch threw (the runtime's message is dropped). */
export function mcpHttpError(e: unknown): McpRefused {
  if (e instanceof McpRefused) return e;
  const x = e as any;
  const name = String(x?.name ?? "");
  const msg = String(x?.message ?? "");
  const status = Number(x?.data?.status ?? x?.status);
  if (name === "UnauthorizedError" || status === 401) return refuse(McpRefused, "mcp_unauthorized", "the MCP server refused the credentials (HTTP 401)");
  if ((status >= 300 && status < 400) || /^Error POSTing to endpoint: Redirect|Redirect (to|from) /.test(msg)) return refuse(McpRefused, "mcp_redirect", "the MCP server redirected too often or elsewhere");
  if (/Unexpected content type/i.test(msg)) return refuse(McpRefused, "mcp_bad_content_type", "the MCP server answered neither JSON nor an event stream");
  if (name === "ZodError" || name === "SyntaxError") return refuse(McpRefused, "mcp_protocol", "the MCP server sent a message that is not JSON-RPC");
  if (Number.isInteger(status) && status >= 400) return refuse(McpRefused, "mcp_http_error", `HTTP ${status} from the MCP server`, { params: { status } });
  if (name === "AbortError" || name === "TimeoutError") return refuse(McpRefused, "mcp_unreachable", "the request was cancelled");
  return refuse(McpRefused, "mcp_unreachable", "the MCP server could not be reached");
}

const isRequest = (m: any) => typeof m?.method === "string" && m.id !== undefined;
const isInitialize = (m: any) => m?.method === "initialize" && m.id !== undefined;

/**
 * The http transport of one instance: the SDK's StreamableHTTPClientTransport over createMcpFetch, renewed when the
 * server forgets the session, closed with a DELETE of the session.
 */
export async function createHttpTransport(o: HttpTransportOptions): Promise<Transport> {
  const sdk = await import("@modelcontextprotocol/client");
  const L: HttpLimits = { ...HTTP_LIMITS, ...o.limits };
  const closer = new AbortController();
  let lastIp = "";
  let t!: HttpTransport;
  const mcpFetch = createMcpFetch({
    origin: o.origin, net: o.net, headers: o.headers, callMaxMs: o.callMaxMs, env: o.env, lookup: o.lookup, baseFetch: o.baseFetch,
    self: o.self, home: o.home, limits: o.limits, closer: closer.signal, ...(o.via ? { via: o.via } : {}),
    onStreamError: (ids, err) => t.abandon(ids, err),
    onConnect: (ip) => { lastIp = ip; },
  });
  // one log line per change of state, at most one a second (§4.7): name, origin, code (+ the address of a public server)
  let lastCode = "ok", lastLogAt = 0;
  const note = (code: string) => {
    if (code === lastCode || Date.now() - lastLogAt < 1000) return;
    lastCode = code;
    lastLogAt = Date.now();
    o.log?.(`mcp http ${o.name} ${o.origin} ${code}${o.net === "public" && lastIp ? ` (${lastIp})` : ""}`);
  };
  const make = () => new sdk.StreamableHTTPClientTransport(new URL(o.url), {
    fetch: mcpFetch as any,
    ...(o.bearer ? { authProvider: { token: async () => o.bearer } } : {}),
    redirectPolicy: "same-origin",
    requestInit: { credentials: "omit" },
    reconnectionOptions: { initialReconnectionDelay: 1000, reconnectionDelayGrowFactor: 2, maxReconnectionDelay: 60_000, maxRetries: 3 },
    reconnectionScheduler: (reconnect, delay) => t.schedule(reconnect, delay),
  });
  t = new HttpTransport(make, L, closer, note);
  return t;
}

type Inner = InstanceType<typeof import("@modelcontextprotocol/client").StreamableHTTPClientTransport>;

class HttpTransport implements Transport {
  onclose?: () => void;
  onerror?: (error: Error) => void;
  onmessage?: Transport["onmessage"];
  readonly hasPerRequestStream = true;
  private inner!: Inner;
  /** Every SDK transport this one wires gets its own number (seq); gen is the committed one's (the one sends go to). */
  private seq = 0;
  private gen = 0;
  /** The transport a renewal is opening (0: none). */
  private candidate = 0;
  private closed = false;
  private initMsg: any;
  private pv?: string;
  private renewing?: Promise<void>;
  /** A renewal failed: the old session is gone, so the next send opens a new one first (lazy, §4.5). */
  private needsRenew = false;
  private renewWait?: { id: string; res: (m: any) => void };
  private reconnects: number[] = [];
  /** The requests still waiting for an answer, each with the transport (gen) it went out on. */
  private pending = new Map<string | number, number>();
  /** Per request: aborts its HTTP request when the client cancels it (the SDK only aborts on 2026-era connections). */
  private aborts = new Map<string | number, AbortController>();

  constructor(private make: () => Inner, private L: HttpLimits, private closer: AbortController, private note: (code: string) => void) {}

  get sessionId(): string | undefined { return this.inner?.sessionId; }
  setProtocolVersion(v: string): void { this.pv = v; this.inner?.setProtocolVersion(v); }
  get protocolVersion(): string | undefined { return this.pv; }

  async start(): Promise<void> {
    const [inner, id] = this.wire(this.make());
    this.inner = inner;
    this.gen = id;
    await inner.start();
  }

  private wire(inner: Inner): [Inner, number] {
    const id = ++this.seq;
    inner.onmessage = (m: any, extra?: any) => {
      if (this.renewWait && m?.id === this.renewWait.id) { this.renewWait.res(m); return; }
      if (m?.id !== undefined && !isRequest(m)) {
        // an answer nobody waits for any more (cancelled, or already answered with an error): dropped, never twice
        if (!this.pending.delete(m.id)) return;
        this.aborts.delete(m.id);
      }
      this.onmessage?.(m, extra);
    };
    inner.onerror = (e: Error) => {
      // a replaced or failed transport's (its requests were answered when it was replaced or failed)
      if (this.closed || (id !== this.gen && id !== this.candidate)) return;
      const err = mcpHttpError(e);
      this.note(err.code);
      if (id !== this.gen) return; // a renewal's new transport: the renewal itself fails with this
      if (err.code === "mcp_session_expired") { void this.renew(id).catch((x) => this.onerror?.(mcpHttpError(x))); return; }
      this.onerror?.(err);
    };
    inner.onclose = () => {};
    return [inner, id];
  }

  /** The SDK's reconnection, clamped to 1-60 s, within the server's budget (20 in 10 minutes): past it the connection closes. */
  schedule(reconnect: () => void, delay: number): (() => void) | void {
    if (this.closed) return;
    const now = Date.now();
    this.reconnects = this.reconnects.filter((x) => x > now - this.L.reconnectWindowMs);
    if (this.reconnects.length >= this.L.reconnectBudget) {
      const err = refuse(McpRefused, "mcp_reconnect_budget", "the MCP server's event stream broke too often: the connection is closed");
      this.note(err.code);
      this.onerror?.(err);
      void this.close();
      return;
    }
    this.reconnects.push(now);
    const h = setTimeout(reconnect, Math.min(Math.max(Number(delay) || 0, this.L.reconnectMinMs), this.L.reconnectMaxMs));
    return () => clearTimeout(h);
  }

  /** Requests whose answer stream broke on a cap or deadline: they get a JSON-RPC error now instead of waiting. */
  abandon(ids: (string | number)[], err: McpRefused): void {
    this.note(err.code);
    if (!ids.length) this.onerror?.(err);
    for (const id of ids) this.answerError(id, err);
  }

  private answerError(id: string | number, err: McpRefused): void {
    this.aborts.delete(id);
    if (!this.pending.delete(id)) return;
    this.onmessage?.({ jsonrpc: "2.0", id, error: { code: -32000, message: `${err.message} (${err.code})` } } as any);
  }

  /** The requests still open on transport `gen` (its session is gone): an error now, not a wait until their timeout. */
  private abandonGen(gen: number, err: McpRefused): void {
    for (const [id, g] of [...this.pending]) if (g === gen) this.answerError(id, err);
  }

  async send(m: JSONRPCMessage, opts?: TransportSendOptions): Promise<void> {
    if (this.closed) throw refuse(McpRefused, "mcp_unreachable", "the connection to the MCP server is closed");
    if (this.renewing) await this.renewing.catch(() => {});
    const msg = m as any;
    if (isInitialize(msg)) this.initMsg = structuredClone(msg);
    // a cancelled request (the protocol timeout, an abort) ends its HTTP request too: on a 2025-era connection the SDK
    // only posts notifications/cancelled, and the open POST would keep one of the server's 8 slots until it answered
    if (msg.method === "notifications/cancelled") { const rid = msg.params?.requestId; this.aborts.get(rid)?.abort(); this.aborts.delete(rid); this.pending.delete(rid); }
    if (this.needsRenew && this.initMsg && !isInitialize(msg)) {
      // the last renewal failed: a notification or an answer belonged to the lost session; a request opens a new one
      if (!isRequest(msg)) return;
      try { await this.renew(this.gen); } catch (e) { const err = mcpHttpError(e); this.note(err.code); throw err; }
      if (this.closed) throw refuse(McpRefused, "mcp_unreachable", "the connection to the MCP server is closed");
    }
    if (isRequest(msg)) {
      const id = msg.id;
      this.pending.set(id, this.gen);
      const a = new AbortController();
      this.aborts.set(id, a);
      const signal = opts?.requestSignal ? AbortSignal.any([opts.requestSignal, a.signal]) : a.signal;
      // the client gave up on it (a 2026-era cancel, an abort): nothing will answer it, forget it
      signal.addEventListener("abort", () => { if (this.aborts.get(id) === a) { this.aborts.delete(id); this.pending.delete(id); } }, { once: true });
      opts = { ...opts, requestSignal: signal };
    }
    const gen = this.gen;
    try {
      await this.inner.send(m, opts);
      this.note("ok");
      return;
    } catch (e) {
      const err = mcpHttpError(e);
      // answered already (its session was replaced, or the client cancelled it): only the throw is left
      if (isRequest(msg) && !this.pending.has(msg.id)) throw err;
      if (err.code !== "mcp_session_expired" || !this.initMsg || isInitialize(msg)) { this.fail(msg, err); throw err; }
    }
    // the session is gone (§4.5): a new one; a tools/call is never sent again, anything else once more. Out of the old
    // session's books first, so the renewal does not answer it too.
    if (isRequest(msg)) this.pending.delete(msg.id);
    try { await this.renew(gen); } catch (e) { const err = mcpHttpError(e); this.fail(msg, err); throw err; }
    if (msg.method === "tools/call" && isRequest(msg)) {
      this.aborts.delete(msg.id);
      this.onmessage?.({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: LOST_SESSION_TEXT }], isError: true } } as any);
      return;
    }
    if (msg.method === undefined) return; // a response of ours to the old session: nobody waits for it
    if (this.closed) { const err = refuse(McpRefused, "mcp_unreachable", "the connection to the MCP server is closed"); this.fail(msg, err); throw err; }
    if (isRequest(msg)) {
      if (!this.aborts.has(msg.id)) throw refuse(McpRefused, "mcp_unreachable", "the request was cancelled"); // cancelled meanwhile
      this.pending.set(msg.id, this.gen);
    }
    try {
      await this.inner.send(m, opts);
      this.note("ok");
    } catch (e) {
      const err = mcpHttpError(e);
      if (isRequest(msg) && !this.pending.has(msg.id)) throw err;
      this.fail(msg, err);
      throw err;
    }
  }

  private fail(msg: any, err: McpRefused): void {
    if (isRequest(msg)) { this.pending.delete(msg.id); this.aborts.delete(msg.id); }
    this.note(err.code);
  }

  /**
   * A new SDK transport and session (initialize again with the client's own initialize, then initialized). The new
   * transport replaces the old one only once the server answered; the requests still open on the old session then get
   * mcp_session_expired at once (their session is gone; the one that met the 404 is sent again by send). When the
   * renewal fails, the old transport is closed too and the next request tries again (needsRenew).
   */
  private renew(from: number): Promise<void> {
    if (this.renewing) return this.renewing;
    if (from !== this.gen) return Promise.resolve(); // renewed already after that transport
    this.renewing = (async () => {
      if (!this.initMsg) throw refuse(McpRefused, "mcp_session_expired", "the MCP server no longer knows this session");
      const [next, id] = this.wire(this.make());
      this.candidate = id;
      let ok = false;
      try {
        await next.start();
        const rid = `piayn-renew-${id}`;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const answered = new Promise<any>((res, rej) => {
          this.renewWait = { id: rid, res };
          timer = setTimeout(() => rej(refuse(McpRefused, "mcp_session_expired", "the MCP server did not open a new session in time")), this.L.renewMs);
        });
        void answered.catch(() => {}); // a send that fails after the timer: no unhandled rejection (still awaited below)
        try {
          await next.send({ ...this.initMsg, id: rid } as any);
          const r = await answered;
          if (!r?.result) throw refuse(McpRefused, "mcp_session_expired", "the MCP server refused a new session");
        } finally {
          clearTimeout(timer);
          this.renewWait = undefined;
        }
        if (this.pv) next.setProtocolVersion(this.pv);
        await next.send({ jsonrpc: "2.0", method: "notifications/initialized" } as any);
        if (this.closed) throw refuse(McpRefused, "mcp_unreachable", "the connection to the MCP server is closed");
        ok = true;
      } finally {
        this.candidate = 0;
        if (!ok) void next.close().catch(() => {});
      }
      const old = this.inner, oldGen = this.gen;
      this.inner = next;
      this.gen = id;
      this.needsRenew = false;
      this.abandonGen(oldGen, refuse(McpRefused, "mcp_session_expired", "the MCP server lost its session while this request was open"));
      void old.close().catch(() => {});
    })().catch((e) => {
      const err = mcpHttpError(e);
      if (!this.closed) {
        // the old session is gone and no new one opened: its open requests get this error, the next request retries
        this.needsRenew = true;
        this.abandonGen(this.gen, err);
        void this.inner.close().catch(() => {});
      }
      throw err;
    }).finally(() => { this.renewing = undefined; });
    return this.renewing;
  }

  /** Ends the session (DELETE, at most 5 s, errors ignored), then the connection and every request still running. */
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    const inner = this.inner;
    if (inner) {
      if (!this.needsRenew) await Promise.race([inner.terminateSession().catch(() => {}), Bun.sleep(this.L.terminateMs)]);
      await inner.close().catch(() => {});
    }
    this.closer.abort(refuse(McpRefused, "mcp_unreachable", "the connection to the MCP server is closed"));
    this.onclose?.();
  }
}

/**
 * A saved http server's target (the http and ssh-http kinds): its URL from its secrets, only of the saved origin, the
 * bearer and the headers.
 */
export function httpTarget(ctx: TransportContext): HttpTransportOptions {
  const s = ctx.server, h = s.http!;
  const url = ctx.secrets.url;
  let sameOrigin = false;
  try { sameOrigin = !!url && new URL(url).origin === h.origin && ctx.secrets.origin === h.origin; } catch {}
  if (!url || !sameOrigin) throw refuse(McpRefused, "mcp_needs_value", "the server's URL is not set", { params: { names: ["url"] } });
  const headers: Record<string, string> = {};
  for (const { name } of h.headers) { const v = ctx.secrets.headers?.[name]; if (typeof v === "string") headers[name] = v; }
  return {
    url, name: s.name, origin: h.origin, net: h.net, bearer: h.auth === "bearer" ? ctx.secrets.bearer : undefined, headers,
    callMaxMs: s.limits.callMaxMin * 60_000, log: ctx.log, home: { root: ctx.paths.root, data: ctx.paths.data },
  };
}

/** The "http" kind (src/mcp/transports.ts loads this module): a saved server's URL, bearer and headers from its secrets. */
export async function httpTransportFactory(ctx: TransportContext): Promise<Transport> {
  if (ctx.server.transport !== "http" || !ctx.server.http) throw refuse(McpRefused, "mcp_transport_missing", "not an http server");
  return createHttpTransport(httpTarget(ctx));
}

registerTransport("http", httpTransportFactory);
