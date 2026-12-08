// MCP test helpers (Stage 3.7a, D143; docs/mcp-design.md §7.2): the fake stdio server's argv, an in-process fake
// Streamable HTTP server, a fake on the SDK's InMemoryTransport, the approve flow over the real routes, and a polling
// wait. Nothing here reaches the network or runs a real MCP package: all three fakes are tests/fixtures/fake-mcp.ts's
// fakeMcpServer (one fixture, argv flags for the stdio one).
import { InMemoryTransport } from "@modelcontextprotocol/client";
import { join } from "node:path";
import type { ApprovalCtx, LaunchSpec } from "../../src/mcp/types.ts";
import { type FakeOptions, type FakeTool, fakeMcpServer, MODERN } from "../fixtures/fake-mcp.ts";
import { ROOT } from "./env.ts";
import { client } from "./http.ts";
import { poll } from "./poll.ts";

export type { FakeTool } from "../fixtures/fake-mcp.ts";

/** The bun every MCP test runs the fixtures with (the bwrap sandbox mounted only /usr until Stage 6.4; AGENTS.md §3). */
export const MCP_TEST_BUN = "/usr/local/bin/bun";
/**
 * (Stage 10.7a, D531) An approval context with no runtime path set (no Settings > MCP runtime, no SSH host runtime): the
 * hash of a test whose store sets none. A test that sets one takes its store's approvalCtx().
 */
export const NO_RUNTIMES_SET: ApprovalCtx = { runtimes: {}, hostRuntime: () => undefined };
/** The fake stdio MCP server (a committed fixture with its executable bit). */
export const FAKE_MCP = join(ROOT, "tests", "fixtures", "fake-mcp.ts");
/** A committed fake tool under tests/fixtures (fake-mcp.ts, and from Stage 3.7d fake-npm, fake-uv, fake-docker). */
export const fakeBin = (name: string) => join(ROOT, "tests", "fixtures", name === "mcp" ? "fake-mcp.ts" : `fake-${name}`);

/** The fake stdio server's argv: `/usr/local/bin/bun <abs>/tests/fixtures/fake-mcp.ts ...flags`. */
export const fakeMcpArgv = (flags: string[] = []): string[] => [MCP_TEST_BUN, FAKE_MCP, ...flags];
/** The same as a command-kind launch (an absolute command, the fixture and flags as args). */
export const fakeMcpLaunch = (flags: string[] = []): LaunchSpec => ({ kind: "command", command: MCP_TEST_BUN, args: [FAKE_MCP, ...flags] });

/** Polls `pred` every 15 ms until it answers a truthy value (returned), or throws after `ms` (tests/helpers/poll.ts poll). */
export const waitFor = <T>(pred: () => T | Promise<T>, ms = 10_000, what = "condition"): Promise<NonNullable<T>> => poll(`waitFor: ${what}`, pred, { ms, every: 15 });

export type FakeHttpOptions = {
  /** How a request is answered: application/json (default) or a text/event-stream with one message event. */
  mode?: "json" | "sse";
  /** The first `times` (default: all) requests to /mcp answer `status` (default 307) to `location` (absolute or a path; any other path is served as the endpoint too). */
  redirect?: { location: string; status?: number; times?: number };
  /** Pads every result but initialize's (result._meta.pad) with this many bytes. */
  bodyBytes?: number;
  /** Waits this long before the response headers. */
  delayMs?: number;
  /** A request without this header value answers 401. */
  requireHeader?: { name: string; value: string };
  /** A session answers 404 (expired) to the POST after this many POSTs past initialize (notifications/initialized is the first). */
  sessionExpire?: number;
  /** SSE answers and the standalone GET stream start with `retry: 0`. */
  retryZero?: boolean;
  /** Bodies gzip-compressed (content-encoding: gzip). */
  gzip?: boolean;
  /** (Stage 3.7m) sse mode: every answer's stream but initialize's starts with this many comment events (": n"). */
  sseEvents?: number;
} & Pick<FakeOptions, "name" | "version" | "instructions" | "listChanged" | "tools" | "era">;

export type FakeHttpRequest = { method: string; path: string; headers: Record<string, string>; body: string; rpc: string[] };

/**
 * An in-process fake Streamable HTTP MCP server on 127.0.0.1 (Bun.serve, port 0) at `url` (= <origin>/mcp).
 * POST: a request -> 200 (JSON or SSE), a notification or response -> 202; initialize opens a session (mcp-session-id),
 * later requests without it 400, with an unknown or expired one 404. GET: the standalone SSE stream in sse mode
 * (notifications such as list_changed go there), 405 in json mode. DELETE ends the session. `requests` records every
 * request (headers lowercased, the JSON-RPC methods it carried).
 */
export function fakeMcpHttp(o: FakeHttpOptions = {}) {
  if (o.redirect) { // a redirect stays on this machine: a wrong follow under test must not reach the network (another port is fine)
    const to = new URL(o.redirect.location, "http://127.0.0.1/");
    if (!["127.0.0.1", "localhost", "[::1]"].includes(to.hostname) || to.username || to.password) throw new Error(`fakeMcpHttp: redirect off loopback: ${o.redirect.location}`);
  }
  const requests: FakeHttpRequest[] = [];
  const sessions = new Map<string, number>();
  const streams = new Set<ReadableStreamDefaultController<Uint8Array>>();
  const enc = new TextEncoder();
  const event = (m: unknown) => enc.encode(`event: message\ndata: ${JSON.stringify(m)}\n\n`);
  const fake = fakeMcpServer({ ...o, stderr: () => {}, notify: (m) => { for (const s of streams) try { s.enqueue(event(m)); } catch {} } });
  /** (Stage 9.6f) The open subscriptions/listen POST streams (closed by stop). */
  const listenStreams = new Set<ReadableStreamDefaultController<Uint8Array>>();
  let redirected = 0, opened = false;
  const body = (bytes: Uint8Array | string, headers: Record<string, string>, status = 200) => {
    const raw = typeof bytes === "string" ? enc.encode(bytes) : bytes;
    return new Response(o.gzip ? Bun.gzipSync(raw) : raw, { status, headers: { ...headers, ...(o.gzip ? { "content-encoding": "gzip" } : {}) } });
  };
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const u = new URL(req.url);
      const text = req.method === "POST" ? await req.text() : "";
      let msgs: any[] = [];
      try { const j = text ? JSON.parse(text) : []; msgs = Array.isArray(j) ? j : [j]; } catch {}
      requests.push({ method: req.method, path: u.pathname + u.search, headers: Object.fromEntries(req.headers), body: text, rpc: msgs.map((m) => m?.method).filter(Boolean) });
      if (o.redirect && u.pathname === "/mcp" && redirected < (o.redirect.times ?? Infinity)) {
        redirected++;
        return new Response(null, { status: o.redirect.status ?? 307, headers: { location: o.redirect.location } });
      }
      if (o.requireHeader && req.headers.get(o.requireHeader.name) !== o.requireHeader.value) return new Response("unauthorized", { status: 401 });
      if (o.delayMs) await Bun.sleep(o.delayMs);
      const sid = req.headers.get("mcp-session-id");
      const init = msgs.some((m) => m?.method === "initialize");
      // (Stage 9.6f) the stateless revision: no session; a request without its MCP-Protocol-Version header is refused
      // with 400 by a modern-only server (an initialize included: a 2025 client's first request)
      const modern = req.headers.get("mcp-protocol-version") === MODERN;
      if (o.era === "modern" && !modern) {
        if (req.method !== "POST") return new Response(null, { status: 405 });
        const id = msgs.find((m) => m?.id !== undefined)?.id ?? null;
        return new Response(JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32022, message: `speaks ${MODERN} only`, data: { supported: [MODERN] } } }), { status: 400, headers: { "content-type": "application/json" } });
      }
      if (modern && req.method === "POST" && msgs.length === 1 && msgs[0]?.method === "subscriptions/listen") {
        const m = msgs[0];
        let ctl!: ReadableStreamDefaultController<Uint8Array>;
        const stream = new ReadableStream<Uint8Array>({
          start(c) { ctl = c; listenStreams.add(c); },
          cancel() { listenStreams.delete(ctl); void fake.handle({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: m.id } }); },
        });
        const sink = { send: (x: unknown) => { try { ctl.enqueue(event(x)); } catch {} }, end: () => { listenStreams.delete(ctl); try { ctl.close(); } catch {} } };
        const r = await fake.handle(m, sink);
        if (r) { sink.send(r); sink.end(); }
        return new Response(stream, { headers: { "content-type": "text/event-stream", "cache-control": "no-cache" } });
      }
      if (!init && opened && !modern) {
        if (!sid) return new Response("missing session", { status: 400 });
        const used = sessions.get(sid);
        if (used === undefined) return new Response("no such session", { status: 404 });
        if (req.method === "POST") {
          if (o.sessionExpire !== undefined && used >= o.sessionExpire) { sessions.delete(sid); return new Response("session expired", { status: 404 }); }
          sessions.set(sid, used + 1);
        }
      }
      if (req.method === "DELETE") { if (sid) sessions.delete(sid); return new Response(null, { status: 200 }); }
      if (req.method === "GET") {
        if (o.mode !== "sse") return new Response(null, { status: 405 });
        let me: ReadableStreamDefaultController<Uint8Array>;
        const stream = new ReadableStream<Uint8Array>({
          start(c) { me = c; streams.add(c); if (o.retryZero) c.enqueue(enc.encode("retry: 0\n\n")); },
          cancel() { streams.delete(me); },
        });
        return new Response(stream, { headers: { "content-type": "text/event-stream", "cache-control": "no-cache" } });
      }
      if (req.method !== "POST") return new Response(null, { status: 405 });
      const headers: Record<string, string> = {};
      if (init) { const id = crypto.randomUUID(); sessions.set(id, 0); opened = true; headers["mcp-session-id"] = id; }
      const answers: any[] = [];
      for (const m of msgs) {
        const r: any = await fake.handle(m);
        if (r && o.bodyBytes && r.result && m.method !== "initialize") r.result = { ...r.result, _meta: { pad: "x".repeat(o.bodyBytes) } }; // a copy: a canned tool result is the caller's object
        if (r) answers.push(r);
      }
      if (!answers.length) return new Response(null, { status: 202, headers });
      const one = msgs.length === 1 ? answers[0] : answers;
      if (o.mode === "sse") {
        const pad = !init && o.sseEvents ? Array.from({ length: o.sseEvents }, (_, i) => `: ${i}\n\n`).join("") : "";
        const parts = (o.retryZero ? "retry: 0\n\n" : "") + pad + answers.map((a) => `event: message\ndata: ${JSON.stringify(a)}\n\n`).join("");
        return body(parts, { ...headers, "content-type": "text/event-stream", "cache-control": "no-cache" });
      }
      return body(JSON.stringify(one), { ...headers, "content-type": "application/json" });
    },
  });
  const origin = `http://127.0.0.1:${server.port}`;
  return {
    url: `${origin}/mcp`, origin, port: server.port, requests, seen: fake.seen, listens: fake.listens,
    stop: () => { for (const s of [...streams, ...listenStreams]) try { s.close(); } catch {} server.stop(true); },
  };
}

/**
 * A fake on the SDK's InMemoryTransport: `transport` is the client side (give it to `new Client(...).connect`), the
 * other side answers like tests/fixtures/fake-mcp.ts with `tools` after the built-in ones. `calls` records every
 * tools/call's params.
 */
export async function linkedFake(tools: FakeTool[] = [], o: Omit<FakeOptions, "tools" | "notify"> = {}) {
  const [transport, server] = InMemoryTransport.createLinkedPair();
  const calls: { name: string; arguments?: unknown }[] = [];
  const fake = fakeMcpServer({ stderr: () => {}, ...o, tools, notify: (m) => void server.send(m as any) });
  server.onmessage = (m: any) => {
    if (m?.method === "tools/call") calls.push(m.params);
    void fake.handle(m).then((r) => r && server.send(r as any));
  };
  await server.start();
  return { transport, calls, close: () => server.close() };
}

/**
 * Approves server `id` the way the confirm dialog does (Stage 3.7b routes, docs/mcp-design.md §2.6.3): GET
 * /api/mcp/<id>/approve, then POST {hash} with the hash it gave. Never writes mcp.json directly (that would be a change
 * the server did not write: configChanged). `extra` headers go on both (the token in --auth token). Returns the hash.
 */
export async function approveForTest(base: string, id: string, extra: Record<string, string> = {}): Promise<string> {
  const c = client(base, extra);
  const g = await c.get(`/api/mcp/${id}/approve`);
  if (g.status !== 200 || typeof g.j.hash !== "string") throw new Error(`approveForTest: GET approve answered ${g.status} ${JSON.stringify(g.j)}`);
  const p = await c.post(`/api/mcp/${id}/approve`, { hash: g.j.hash }, { origin: base, "content-type": "application/json", ...extra });
  if (p.status !== 200) throw new Error(`approveForTest: POST approve answered ${p.status} ${JSON.stringify(p.j)}`);
  return g.j.hash;
}
