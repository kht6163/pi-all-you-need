/**
 * Remote MCP servers over Streamable HTTP (Stage 3.7e, D139; docs/mcp-design.md §4, docs/mcp.md): the "http" transport
 * kind. The piayn server itself connects (a new egress, reviewed like models.dev in docs/sandbox-security.md §4d/§4e):
 * the SDK's StreamableHTTPClientTransport does the protocol, and every request it makes goes through createMcpFetch,
 * which decides the target again each time (no cache):
 * - the URL's origin must be the server's (the SDK's own http -> https upgrade of the same host is the one exception);
 *   GET, POST and DELETE only; a request body of at most 8 MiB; at most 8 requests at once (the standalone GET stream
 *   aside) and 600 a minute per server (more: mcp_busy, no waiting);
 * - the host is resolved once (5 s) and every address must be in the class the server was saved and approved with
 *   (public, loopback, tailnet, private; a mismatch both ways is mcp_address_class_changed, a never-class address
 *   mcp_address_denied); piayn's own ports, CLIProxyAPI's and the other local providers', DevTools, docker's TCP and
 *   Tailscale's service addresses are refused (selfTargets, mcp_self_target);
 * - the request goes to exactly that checked IP (Host header and TLS serverName keep the name; no DNS rebinding
 *   between the check and the connection), redirect "manual", proxy false (Bun follows HTTP(S)_PROXY even for IP
 *   literals otherwise), no credentials; the secret headers only go to the server's origin; no TLS opt-out;
 * - redirects: same-origin ones that keep the method go back to the SDK (redirectPolicy "same-origin" calls this fetch
 *   again for the next hop, at most 5); any other is mcp_redirect;
 * - the answer: response headers within 30 s (a tools/call: the protocol timeout, this fetch only a callMaxMin
 *   backstop), set-cookie dropped, the session id checked (visible ASCII, 256 characters), the body counted after Bun
 *   decompressed it (a gzip bomb is caught too): a JSON message 10 MiB within 60 s, an SSE event 10 MiB, a POST's
 *   event stream 32 MiB and 10 000 events in all (mcp_stream_flood, Stage 3.7m) and 5 minutes without a byte — with
 *   the GETs that resume it (last-event-id: one of its events' ids, or an id never seen; their breach answers the
 *   POST's requests), the standalone GET stream (and its resumptions) 16 MiB and 1200 events a minute
 *   (mcp_stream_flood); an error answer is cut at 64 KiB and
 *   shown (masked, 300 characters) for public servers only;
 * - 401 is mcp_unauthorized (no further request: a static bearer, no OAuth in stage 1), a 404 of a request in a session
 *   mcp_session_expired.
 * The transport (createHttpTransport) wraps the SDK's: bearer through an AuthProvider (never in requestInit, which the
 * SDK merges into OAuth requests to other origins), reconnection delays clamped to 1-60 s with a budget of 20 per 10
 * minutes per server, a lost session renewed (a new SDK transport and initialize, used only once the server answered;
 * the request that met the 404: a tools/call is never sent again, it answers "did not run, safe to call again", any
 * other is sent once more; the requests still open on the lost session get mcp_session_expired at once; a renewal that
 * failed is tried again by the next request), close() ends the session (DELETE, 5 s) first. Errors carry piayn's codes
 * (McpRefused), never the runtime's message.
 * The classification, the per-request pin, the self-target check and the pinned request's headers / target are
 * src/egress.ts's, shared with the OpenAI-compatible endpoints (Stage 5.5g, D287); the refusals are this file's.
 * Nothing here imports src/server.ts or src/agent.ts; the SDK is imported dynamically (the manager loads this module
 * with it on the first start).
 */
import type { JSONRPCMessage, Transport, TransportSendOptions } from "@modelcontextprotocol/client";
import { lookup as dnsLookup } from "node:dns/promises";
import { readdirSync, readFileSync, readlinkSync } from "node:fs";
import { isIP } from "node:net";
import { join, resolve } from "node:path";
import { classifyHost, egressHeaders, isSelfTarget, isSelfTargetVia, normIp, pinAddress, pinnedTarget, type SelfTargets, tlsName, urlHost, urlPort } from "../egress.ts";
import { maskClip } from "../mask.ts";
import { expand } from "../home.ts";
import { addressClass, DNS_TIMEOUT_MS, type LookupFn, refreshOwnAddresses } from "../addresses.ts";
import { checkUrl, McpRefused, refuse } from "./config.ts";
import { registerTransport, type TransportContext } from "./manager.ts";
import { MCP_LIMITS, type McpErrorCode, type McpNet } from "./types.ts";
import { RollingWindow } from "../rate.ts";

const KiB = 1024, MiB = 1024 * KiB;
/** §1.4 / §4.3's caps (tests pass smaller ones). */
export const HTTP_LIMITS = {
  messageBytes: MCP_LIMITS.httpMessageBytes,
  postStreamBytes: 32 * MiB,
  /** (Stage 3.7m) Events of one POST's stream (a call's progress and its answer; more is a flood: mcp_stream_flood). */
  postStreamEvents: 10_000,
  getStreamBytesPerMin: 16 * MiB,
  getEventsPerMin: 1200,
  errorBodyBytes: 64 * KiB,
  requestBytes: 8 * MiB,
  headerMs: 30_000,
  bodyMs: 60_000,
  sseIdleMs: 5 * 60_000,
  concurrent: 8,
  perMinute: 600,
  reconnectMinMs: 1000,
  reconnectMaxMs: 60_000,
  reconnectBudget: 20,
  reconnectWindowMs: 10 * 60_000,
  dnsMs: DNS_TIMEOUT_MS,
  terminateMs: 5000,
  renewMs: 30_000,
  detailChars: 300,
  sessionIdChars: 256,
};
export type HttpLimits = { [K in keyof typeof HTTP_LIMITS]: number };

/** The text of a tools/call that met a lost session (§4.5): it was not sent again, and it did not run. */
export const LOST_SESSION_TEXT = "the MCP server lost its session before running the call (HTTP 404); it did not run, so calling again is safe";

// ---- targets

/** checkMcpUrl (§4.2): config's checkUrl, a port in 1..65535 and the bare host (no brackets, no trailing dot). */
export function checkMcpUrl(raw: unknown): { url: URL; host: string; port: number } {
  const url = checkUrl(raw);
  const port = urlPort(url);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw refuse("mcp_bad_url", "the URL's port is not 1-65535");
  return { url, host: urlHost(url), port };
}

/**
 * The class of a URL's host (§4.2, for a save or a Test): every resolved address must be in one class (else
 * mcp_address_mixed), none in "never" (else mcp_address_denied). An IP literal is not resolved. The routes call it at a
 * create, an edit of the URL and an import (Stage 3.7j, src/features/mcp.ts classify -> ValidateCtx.net).
 */
export async function classifyTarget(raw: string, lookupFn: LookupFn = dnsLookup as unknown as LookupFn, timeoutMs = DNS_TIMEOUT_MS): Promise<{ net: McpNet; addresses: string[] }> {
  const { host } = checkMcpUrl(raw);
  refreshOwn(); // this box's own addresses (loopback) as they are now
  return classifyHost(host, lookupFn, timeoutMs, (why) =>
    why === "dns" ? refuse("mcp_dns_failed", "the server's name did not resolve")
    : why === "never" ? refuse("mcp_address_denied", "the server's address is never allowed (link-local, multicast, reserved, mapped, ...)")
    : refuse("mcp_address_mixed", "the server's name resolves to addresses of different kinds (public, loopback, tailnet, LAN)"));
}

export { isSelfTarget, type SelfTargets } from "../egress.ts";
/**
 * Refused on every port: Tailscale's service addresses, and the cloud metadata addresses that are not link-local
 * (169.254.169.254 is "never" already): AWS IMDS over IPv6 (fc00::/7, "private") and Alibaba Cloud's (100.64/10, "tailnet").
 */
const SERVICE_HOSTS = ["100.100.100.100", "fd7a:115c:a1e0::53", "fd00:ec2::254", "100.100.100.200"];
const CDP_PORTS = [9222, 9223, 9224, 9225, 9226, 9227, 9228, 9229];
const DOCKER_PORTS = [2375, 2376];

/** This process's listening TCP ports (/proc/self/fd sockets in /proc/net/tcp{,6} state LISTEN): piayn's own port(s). */
export function ownListenPorts(): number[] {
  const inodes = new Set<string>();
  try {
    for (const fd of readdirSync("/proc/self/fd")) {
      try { const m = /^socket:\[(\d+)\]$/.exec(readlinkSync(`/proc/self/fd/${fd}`)); if (m) inodes.add(m[1]!); } catch {}
    }
  } catch { return []; }
  const ports: number[] = [];
  for (const f of ["/proc/net/tcp", "/proc/net/tcp6"]) {
    let text = "";
    try { text = readFileSync(f, "latin1"); } catch { continue; }
    for (const line of text.split("\n").slice(1)) {
      const p = line.trim().split(/\s+/);
      if (p.length < 10 || p[3] !== "0A" || !inodes.has(p[9]!)) continue;
      const port = parseInt(p[1]!.split(":")[1] ?? "", 16);
      if (port > 0) ports.push(port);
    }
  }
  return ports;
}

/** The --remote-debugging-port of every process this user can read (/proc/<pid>/cmdline): running DevTools. */
export function devtoolsPorts(): number[] {
  const out: number[] = [];
  let pids: string[] = [];
  try { pids = readdirSync("/proc").filter((p) => /^\d+$/.test(p)); } catch { return out; }
  for (const pid of pids) {
    let c = "";
    try { c = readFileSync(`/proc/${pid}/cmdline`, "latin1"); } catch { continue; }
    if (!c.includes("remote-debugging-port")) continue;
    for (const m of c.matchAll(/--remote-debugging-port[=\0](\d{1,5})/g)) out.push(Number(m[1]));
  }
  return out;
}

/** Every provider base URL piayn knows (data/provider.json, models.json): the URL strings only, nothing else is read. */
function providerBases(o: { root: string; data: string; env: Record<string, string | undefined> }): string[] {
  const out: string[] = [];
  const read = (f: string) => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return undefined; } };
  const prov = read(join(o.data, "provider.json"));
  if (typeof prov?.baseUrl === "string") out.push(prov.baseUrl);
  // the OpenAI-compatible endpoints of Settings > Providers (Stage 4.7q, src/endpoints.ts)
  const eps = read(join(o.data, "endpoints.json"));
  for (const e of Array.isArray(eps?.endpoints) ? eps.endpoints : []) if (typeof e?.baseUrl === "string") out.push(e.baseUrl);
  const models = read(o.env.PIAYN_MODELS_JSON ? resolve(expand(o.env.PIAYN_MODELS_JSON)) : join(o.root, "models.json"));
  const providers = models && typeof models === "object" ? models.providers : undefined;
  if (providers && typeof providers === "object") {
    for (const p of Object.values(providers as Record<string, any>)) if (typeof p?.baseUrl === "string") out.push(p.baseUrl);
  }
  return out;
}

/**
 * The targets a remote MCP server may never be (§4.2 selfTargets): ports refused on loopback and this box's own
 * addresses — piayn's listening ports, the port of every provider base URL on this box (CLIProxyAPI and models.json:
 * localhost, *.localhost or a loopback-class IP literal, which includes this box's own addresses), DevTools 9222-9229
 * and running --remote-debugging-port, docker 2375/2376 — and hosts refused on every port (SERVICE_HOSTS).
 */
export function selfTargets(o: { root: string; data: string; env?: Record<string, string | undefined> }): SelfTargets {
  const own = serviceTargets().ports;
  const ports = new Set<number>(own);
  for (const b of providerBases({ ...o, env: o.env ?? process.env })) {
    try {
      const u = new URL(b);
      const h = urlHost(u).toLowerCase();
      if (!(h === "localhost" || h.endsWith(".localhost") || (isIP(h) && addressClass(h) === "loopback"))) continue;
      ports.add(urlPort(u));
    } catch {}
  }
  // (Stage 7.6e) own: this box's own services, refused on an SSH host's loopback too (src/egress.ts isSelfTargetVia)
  return { ports, hosts: new Set(SERVICE_HOSTS.map(normIp)), own };
}
/**
 * selfTargets without the provider ports: piayn's listening ports, DevTools, docker, and the service hosts. The
 * OpenAI-compatible endpoints refuse these (Stage 4.7q, src/endpoints.ts: a local model server is a provider port).
 */
export function serviceTargets(): SelfTargets {
  return { ports: new Set<number>([...ownListenPorts(), ...CDP_PORTS, ...devtoolsPorts(), ...DOCKER_PORTS]), hosts: new Set(SERVICE_HOSTS.map(normIp)) };
}
let ownAt = 0;
/** This box's own addresses (src/addresses.ts's set, loopback class) read again at most every 2 s. */
const refreshOwn = () => { if (Date.now() - ownAt > 2000) { ownAt = Date.now(); try { refreshOwnAddresses(); } catch {} } };

/** selfTargets for one home, computed at most every 2 s (the /proc scans take ~20 ms). */
function cachedSelfTargets(o: { root: string; data: string }): () => SelfTargets {
  let at = 0, t: SelfTargets | undefined;
  return () => {
    if (!t || Date.now() - at > 2000) { t = selfTargets(o); at = Date.now(); }
    return t;
  };
}

// ---- the fetch

export type McpFetchOptions = {
  /** The server's origin (http.origin) and its fixed address class (http.net). */
  origin: string;
  net: McpNet;
  /** Secret header values (the server's origin only). */
  headers?: Record<string, string>;
  /** A tools/call's backstop (callMaxMin): the protocol timeout ends it first. */
  callMaxMs: number;
  /** PIAYN_MCP_NET ("loopback": tests connect to loopback servers only); process.env by default. */
  env?: Record<string, string | undefined>;
  lookup?: LookupFn;
  /** The fetch that connects (tests: a spy or one that trusts the TLS fixture). */
  baseFetch?: (url: string, init: any) => Promise<Response>;
  /** The refused targets (tests inject; default: selfTargets of `home`). */
  self?: () => SelfTargets;
  home?: { root: string; data: string };
  limits?: Partial<HttpLimits>;
  /** Aborts every request (the transport's close). */
  closer?: AbortSignal;
  /** A response stream failed on a cap or a deadline: the requests it carried (none: the standalone GET) will not be answered. */
  onStreamError?: (ids: (string | number)[], err: McpRefused) => void;
  /** The address of the last connection (the log line for public servers). */
  onConnect?: (ip: string) => void;
  /**
   * (Stage 7.6e, D398) A server reached through an SSH host (src/mcp/ssh-http.ts): every request asks `route` for the
   * checked IP (the host's view, fixed for the instance) and the unix socket here that reaches it (the master's forward
   * or the helper's relay) instead of resolving and pinning here; isSelfTargetVia instead of isSelfTarget (for a public
   * address too); no http -> https upgrade (another port is another forward). A request that failed to connect asks
   * `failed`: "retry" (nothing reached the server: once more on a new route) or the refusal; an answer calls `ok`.
   */
  via?: McpVia;
};
/**
 * (Stage 7.6e) A route through an SSH host (createMcpFetch's `via`). route() answers at once while its way is open (no
 * promise: a burst meets the concurrency cap exactly, as an IP literal's pin). `shared`: the host shares this box's
 * network (its loopback is this box's: the local self targets hold too).
 */
export type McpVia = {
  route(): { ip: string; sock: string } | Promise<{ ip: string; sock: string }>;
  failed(err: unknown): Promise<"retry" | McpRefused>;
  ok(): void;
  readonly shared?: boolean;
};
export type McpFetch = ((input: string | URL | Request, init?: RequestInit) => Promise<Response>) & { inFlight: () => number };

const TLS_CODE = /TLS|CERT|SSL|SELF_SIGNED|UNABLE_TO_(GET|VERIFY)|DEPTH_ZERO|HANDSHAKE/i;
const mediaType = (ct: string | null) => (ct ?? "").split(";")[0]!.trim().toLowerCase();

/** The fetch the SDK's transport gets (§4.3): every request decides its target again. */
export function createMcpFetch(o: McpFetchOptions): McpFetch {
  const L: HttpLimits = { ...HTTP_LIMITS, ...o.limits };
  const env = o.env ?? process.env;
  const base = new URL(o.origin);
  const pub = o.net === "public";
  const lookupFn = o.lookup ?? (dnsLookup as unknown as LookupFn);
  const baseFetch = o.baseFetch ?? ((u: string, i: any) => fetch(u, i));
  const self = o.self ?? (o.home ? cachedSelfTargets(o.home) : () => ({ ports: new Set<number>(), hosts: new Set(SERVICE_HOSTS.map(normIp)) }));
  let active = 0;
  const recent = new RollingWindow(L.perMinute, 60_000);
  // (Stage 3.7m) resumption: the SDK continues a POST's stream that closed before its answer with a GET carrying the
  // last event id it saw (last-event-id), and the standalone stream the same way. The id tells them apart: a GET that
  // continues a POST's stream keeps that POST's caps, counts and request ids; an id never seen is a continuation too
  // (fresh counts: the stricter side). Ids seen on POST streams are looked up first (a standalone stream that repeats
  // one cannot turn a continuation into a standalone stream).
  const postChains = new Map<string, Chain>();
  const standaloneIds = new Set<string>();
  const remember = (id: string, chain: Chain | undefined) => {
    if (chain) {
      postChains.delete(id);
      postChains.set(id, chain);
      chain.keys.push(id);
      if (chain.keys.length > CHAIN_KEYS) { const k = chain.keys.shift()!; if (postChains.get(k) === chain) postChains.delete(k); }
      while (postChains.size > CHAIN_MAX) postChains.delete(postChains.keys().next().value!);
    } else {
      standaloneIds.delete(id);
      standaloneIds.add(id);
      while (standaloneIds.size > CHAIN_MAX) standaloneIds.delete(standaloneIds.values().next().value!);
    }
  };
  /** Masked and cut detail of a public server's text (§4.7); nothing for the others (no read channel, §4.2). */
  const detail = (text: string) => (pub && text ? `: ${maskClip(text, L.detailChars, { tidy: (t) => t.replace(/\s+/g, " ") })}` : "");

  const mcpFetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    // 1. the server's origin (the SDK's same-host http -> https upgrade on default ports is the one other; not through
    //    an SSH host, Stage 7.6e: another port is another forward)
    const upgraded = !o.via && url.origin !== base.origin && base.protocol === "http:" && url.protocol === "https:" && url.hostname === base.hostname && !base.port && !url.port;
    if ((url.origin !== base.origin && !upgraded) || url.username || url.password) throw refuse("mcp_cross_origin", "a request to another origin than the MCP server's");
    // 2. method and body
    const method = (init.method ?? "GET").toUpperCase();
    if (method !== "GET" && method !== "POST" && method !== "DELETE") throw refuse("mcp_protocol", `piayn does not send ${method.slice(0, 16)} to MCP servers`);
    let body: string | undefined, isCall = false, isInit = false;
    let ids: (string | number)[] = [];
    if (init.body !== undefined && init.body !== null) {
      if (typeof init.body !== "string") throw refuse("mcp_protocol", "a request body that is not JSON text");
      if (Buffer.byteLength(init.body) > L.requestBytes) throw refuse("mcp_request_too_large", `a request over ${Math.round(L.requestBytes / MiB)} MiB`);
      body = init.body;
      try {
        const j = JSON.parse(body);
        const msgs: any[] = Array.isArray(j) ? j : [j];
        isCall = msgs.some((m) => m?.method === "tools/call");
        isInit = msgs.some((m) => m?.method === "initialize");
        ids = msgs.filter((m) => typeof m?.method === "string" && (typeof m.id === "string" || typeof m.id === "number")).map((m) => m.id);
      } catch {}
    }
    // 3. per-server rate (the standalone GET stream is not counted at once); a GET with last-event-id that continues a
    //    POST's stream (or names an id never seen) is that request's stream, under its caps (Stage 3.7m)
    const isGet = method === "GET";
    const resumeId = isGet ? new Headers(init.headers as HeadersInit | undefined).get("last-event-id") : null;
    let chain: Chain | undefined;
    if (!isGet) chain = { ids, events: 0, bytes: 0, keys: [] };
    else if (resumeId !== null) chain = postChains.get(resumeId) ?? (standaloneIds.has(resumeId) ? undefined : { ids: [], events: 0, bytes: 0, keys: [] });
    const standalone = !chain;
    const now = Date.now();
    const full = recent.full(now);
    if ((!standalone && active >= L.concurrent) || full) throw refuse("mcp_busy", "too many requests to this MCP server at once or this minute");
    // 4. the target: the test-only limit, the scheme, the address class of every resolved address, the refused targets
    //    (this box's own addresses, which are loopback, read again at most every 2 s: an interface that came up later)
    refreshOwn();
    const only = env.PIAYN_MCP_NET;
    if (only !== undefined && only !== "" && !(only === "loopback" && o.net === "loopback")) throw refuse("mcp_address_denied", "this server connects to loopback MCP servers only (PIAYN_MCP_NET)");
    if (pub && url.protocol !== "https:") throw refuse("mcp_url_scheme", "a public MCP server needs https://");
    const host = urlHost(url);
    const port = urlPort(url);
    // (Stage 7.6e) through an SSH host: the route's IP (pinned by the host at the instance's start) and its socket
    let ip: string, sock: string | undefined;
    if (o.via) { const r = o.via.route(); ({ ip, sock } = r instanceof Promise ? await r : r); }
    else {
      const pinned = pinAddress(host, o.net, lookupFn, L.dnsMs, (why) =>
        why === "never" ? refuse("mcp_address_denied", "the address is never allowed")
        : why === "changed" ? refuse("mcp_address_class_changed", `the address is not ${o.net} any more: approve the server again`)
        : why === "name_never" ? refuse("mcp_address_denied", "the name resolves to an address that is never allowed")
        : why === "name_changed" ? refuse("mcp_address_class_changed", `the name no longer resolves to ${o.net} addresses only: approve the server again`)
        : refuse("mcp_dns_failed", "the server's name did not resolve"));
      ip = typeof pinned === "string" ? pinned : await pinned;
    }
    const selfVia = () => { const st = self(); return isSelfTargetVia(ip, port, st) || (!!o.via!.shared && isSelfTarget(ip, port, st)); };
    if (o.via ? selfVia() : !pub && isSelfTarget(ip, port, self())) throw refuse("mcp_self_target", "piayn never connects to itself, its model providers, DevTools, docker or Tailscale's service address");
    o.onConnect?.(ip);
    // 5. the request, to the checked IP
    // one controller: the caller's signal and the transport's closer abort it (with their reasons), so do piayn's
    // deadlines and caps; the listeners go when the request ends (no signal kept per request by the long-lived ones)
    const ctl = new AbortController();
    const signal = ctl.signal;
    const unsubs = [init.signal, o.closer].filter((x): x is AbortSignal => !!x).map((s) => {
      const f = () => ctl.abort(s.reason);
      if (s.aborted) f(); else s.addEventListener("abort", f, { once: true });
      return () => s.removeEventListener("abort", f);
    });
    const headers = egressHeaders(init.headers as HeadersInit | undefined, url);
    if (url.hostname === base.hostname) for (const [k, v] of Object.entries(o.headers ?? {})) headers.set(k, v);
    headers.set("user-agent", "piayn-mcp");
    const target = pinnedTarget(url, ip, port);
    const timers: ReturnType<typeof setTimeout>[] = [];
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      if (!standalone) active--;
      for (const t of timers) clearTimeout(t);
      for (const u of unsubs) u();
    };
    if (!standalone) active++;
    recent.add(Date.now()); // counted once it is sent (a request refused above never reached the server)
    signal.addEventListener("abort", release, { once: true });
    // 6. deadlines: the response headers within 30 s; a tools/call only the backstop over the whole call (the protocol
    //    timeout, callSec with progress, ends it first)
    const headerTimer = isCall ? undefined : setTimeout(() => ctl.abort(refuse("mcp_timeout", "the MCP server sent no response headers in time")), L.headerMs);
    if (headerTimer) timers.push(headerTimer);
    if (isCall) timers.push(setTimeout(() => ctl.abort(refuse("mcp_timeout", "the MCP call ran past its longest allowed time")), o.callMaxMs));
    let res: Response;
    for (let attempt = 0; ; attempt++) {
      try {
        res = await baseFetch(sock === undefined ? target : pinnedTarget(url, ip, port), {
          method, headers, body, redirect: "manual", proxy: false, credentials: "omit", signal,
          ...tlsName(host), ...(sock === undefined ? {} : { unix: sock }),
        });
        o.via?.ok();
        break;
      } catch (e: any) {
        const tls = TLS_CODE.test(String(e?.code ?? ""));
        if (o.via && !ctl.signal.aborted && !tls) {
          // (Stage 7.6e) the socket or the way through the host failed: the route says whether nothing reached the
          // server (once more, on a new route) or why not
          let next: "retry" | McpRefused;
          try { next = await o.via.failed(e); } catch (x) { next = x instanceof McpRefused ? x : refuse("mcp_unreachable", "the MCP server could not be reached"); }
          if (next === "retry" && attempt === 0 && !ctl.signal.aborted) {
            try { const r = o.via.route(); ({ ip, sock } = r instanceof Promise ? await r : r); } catch (x) { release(); throw x; }
            if (selfVia()) { release(); throw refuse("mcp_self_target", "piayn never connects to itself, its model providers, DevTools, docker or Tailscale's service address"); }
            continue;
          }
          release();
          if (next !== "retry") throw next;
          throw refuse("mcp_unreachable", "the MCP server could not be reached");
        }
        release();
        if (ctl.signal.aborted) throw ctl.signal.reason ?? e; // piayn's deadline (McpRefused), or the caller's abort (the SDK knows it)
        throw refuse(tls ? "mcp_tls" : "mcp_unreachable", tls ? "the MCP server's TLS certificate did not verify" : "the MCP server could not be reached");
      }
    }
    if (headerTimer) clearTimeout(headerTimer);
    const st = res.status;
    const drop = () => { try { void res.body?.cancel().catch(() => {}); } catch {} };
    // 7. redirects (§4.4): same origin and the same method -> back to the SDK, which calls this fetch for the next hop
    if (st >= 300 && st < 400 && st !== 304) {
      drop();
      release();
      let to: URL | undefined;
      try { const loc = res.headers.get("location"); to = loc ? new URL(loc, url) : undefined; } catch {}
      const keeps = method === "GET" || st === 307 || st === 308;
      const within = !!to && (to.origin === url.origin || (!o.via && url.protocol === "http:" && to.protocol === "https:" && to.hostname === url.hostname && !url.port && !to.port));
      if (!to || !keeps || !within || to.username || to.password) {
        const shown = to ? `${to.origin}${to.pathname}` : "";
        throw refuse("mcp_redirect", `the MCP server redirected elsewhere (HTTP ${st}); piayn follows same-origin redirects only${detail(shown)}`);
      }
      return new Response(null, { status: st, headers: { location: to.href } });
    }
    if (st === 401) { drop(); release(); throw refuse("mcp_unauthorized", "the MCP server refused the credentials (HTTP 401)"); }
    if (st === 404 && headers.has("mcp-session-id") && !isInit) { drop(); release(); throw refuse("mcp_session_expired", "the MCP server no longer knows this session (HTTP 404)"); }
    if ((st === 405 && method !== "POST") || st === 202 || st === 204 || st === 205 || st === 304) {
      drop();
      release();
      return new Response(null, { status: st, headers: copyHeaders(res.headers) });
    }
    if (st < 200 || st >= 300) {
      let text = "";
      if (pub && res.body) {
        timers.push(setTimeout(() => ctl.abort(refuse("mcp_timeout", "the error answer took too long")), L.bodyMs));
        text = await readCapped(res.body, L.errorBodyBytes).catch(() => "");
      } else drop();
      release();
      throw refuse("mcp_http_error", `HTTP ${st} from the MCP server${detail(text)}`, { status: st });
    }
    const sid = res.headers.get("mcp-session-id");
    if (sid !== null && !new RegExp(`^[\\x21-\\x7e]{1,${L.sessionIdChars}}$`).test(sid)) { drop(); release(); throw refuse("mcp_bad_session_id", "the MCP server sent an unusable session id"); }
    const ct = mediaType(res.headers.get("content-type"));
    const kind = ct === "text/event-stream" ? "sse" : ct === "application/json" ? "json" : null;
    if (isGet ? kind !== "sse" : !kind && ids.length) { drop(); release(); throw refuse("mcp_bad_content_type", "the MCP server answered neither JSON nor an event stream"); }
    if (!kind || !res.body) { drop(); release(); return new Response(null, { status: st, headers: copyHeaders(res.headers) }); }
    // 8. the body, counted after decompression
    // a JSON answer's breach reaches the SDK's send (it rejects the request); an event stream's the SDK only reports
    // (onerror): its requests are answered with an error now, the standalone stream's breach is reported
    const fail = (err: McpRefused) => {
      if (kind === "sse") { try { o.onStreamError?.(chain ? chain.ids : [], err); } catch {} }
      ctl.abort(err);
    };
    const limited = res.body.pipeThrough(limiter({ kind, chain, L, fail, done: release, timers, onId: (id) => remember(id, chain) }));
    return new Response(limited, { status: st, statusText: res.statusText, headers: copyHeaders(res.headers) });
  }) as McpFetch;
  mcpFetch.inFlight = () => active;
  return mcpFetch;
}

/**
 * One request's event stream across its resumptions (Stage 3.7m): the request ids it answers, its events and bytes so
 * far (the POST caps hold for them all), and the ids it is known by (the last few, CHAIN_KEYS).
 */
type Chain = { ids: (string | number)[]; events: number; bytes: number; keys: string[] };
const CHAIN_KEYS = 4, CHAIN_MAX = 64, ID_BYTES = 1024;

/** The answer's headers without set-cookie and the framing Bun already undid. */
function copyHeaders(h: Headers): Headers {
  const out = new Headers();
  h.forEach((v, k) => { if (!["set-cookie", "content-encoding", "content-length", "transfer-encoding", "connection"].includes(k)) out.append(k, v); });
  return out;
}

async function readCapped(body: ReadableStream<Uint8Array>, max: number): Promise<string> {
  const r = body.getReader();
  const parts: Uint8Array[] = [];
  let n = 0;
  try {
    while (n < max) {
      const { done, value } = await r.read();
      if (done) break;
      parts.push(value.subarray(0, max - n));
      n += value.length;
    }
  } finally { void r.cancel().catch(() => {}); }
  return new TextDecoder().decode(Buffer.concat(parts));
}

/**
 * The body's caps (§4.3 step 8): a JSON message's size and 60 s deadline; an SSE event's size; a POST stream's total
 * (with its resumptions: the chain's counts), event count and idle time; the standalone GET stream's bytes and events a
 * minute. A breach errors the stream with piayn's code and aborts the connection. An SSE event's id (an `id:` line of
 * an event with data, as the SDK records it) goes to onId.
 */
function limiter(o: { kind: "json" | "sse"; chain?: Chain; L: HttpLimits; fail: (e: McpRefused) => void; done: () => void; timers: ReturnType<typeof setTimeout>[]; onId: (id: string) => void }): TransformStream<Uint8Array, Uint8Array> {
  const { L, chain } = o;
  const standalone = !chain;
  let total = 0, event = 0, prev = -1, blank = 0;
  // the line being read: its first bytes (an `id:` / `data` field is told by them), the event's id and whether it had data
  const line: number[] = [];
  let lineLong = false, evId: string | undefined, evData = false;
  const endLine = () => {
    if (line.length) {
      const colon = line.indexOf(58);
      const field = String.fromCharCode(...(colon < 0 ? line : line.slice(0, colon)));
      if (field === "data") evData = true;
      else if (field === "id" && colon === 2) {
        // too long to keep: never matched again (a GET that names it is a fresh continuation)
        const v = lineLong ? undefined : new TextDecoder().decode(Uint8Array.from(line.slice(line[3] === 32 ? 4 : 3)));
        evId = v === undefined || v.includes("\0") ? undefined : v;
      }
    }
    line.length = 0;
    lineLong = false;
  };
  const endEvent = () => {
    if (evData && evId) { try { o.onId(evId); } catch {} }
    evId = undefined;
    evData = false;
  };
  let windowAt = Date.now(), windowBytes = 0, windowEvents = 0;
  let ctl: TransformStreamDefaultController<Uint8Array> | undefined;
  let idle: ReturnType<typeof setTimeout> | undefined;
  let over = false;
  const breach = (code: McpErrorCode, msg: string) => {
    if (over) return;
    over = true;
    const err = refuse(code, msg);
    if (idle) clearTimeout(idle);
    try { ctl?.error(err); } catch {}
    o.fail(err);
    o.done();
  };
  const armIdle = () => {
    if (o.kind !== "sse" || standalone) return;
    if (idle) clearTimeout(idle);
    idle = setTimeout(() => breach("mcp_timeout", "the MCP server's event stream sent nothing for too long"), L.sseIdleMs);
  };
  return new TransformStream<Uint8Array, Uint8Array>({
    start(c) {
      ctl = c;
      if (o.kind === "json") o.timers.push(setTimeout(() => breach("mcp_timeout", "the MCP server's answer took too long"), L.bodyMs));
      armIdle();
    },
    transform(chunk, c) {
      if (over) return;
      total += chunk.length;
      if (o.kind === "json") {
        if (total > L.messageBytes) return breach("mcp_too_large", `an answer over ${Math.round(L.messageBytes / MiB)} MiB`);
        c.enqueue(chunk);
        return;
      }
      armIdle();
      if (standalone) {
        const now = Date.now();
        if (now - windowAt >= 60_000) { windowAt = now; windowBytes = 0; windowEvents = 0; }
        windowBytes += chunk.length;
      } else chain.bytes += chunk.length;
      // events end at a blank line (LF LF, CR LF CR LF, CR CR)
      for (let i = 0; i < chunk.length; i++) {
        const b = chunk[i]!;
        if (b === 10 && prev === 13) { prev = b; continue; } // the LF of a CR LF
        if (b === 10 || b === 13) {
          endLine();
          blank++;
          if (blank >= 2) {
            blank = 0;
            endEvent();
            // (Stage 3.7m) a POST stream's events (and its resumptions'): those that held anything (a run of blank
            // lines is no event)
            if (!standalone && event > 0 && ++chain.events > L.postStreamEvents) return breach("mcp_stream_flood", "the MCP server's event stream sent too many events");
            event = 0;
            if (standalone) windowEvents++;
          }
        } else {
          blank = 0;
          event++;
          if (line.length < ID_BYTES + 4) line.push(b); else lineLong = true;
        }
        prev = b;
        if (event > L.messageBytes) return breach("mcp_event_too_large", `an event over ${Math.round(L.messageBytes / MiB)} MiB`);
      }
      if (!standalone && chain.bytes > L.postStreamBytes) return breach("mcp_too_large", "an event stream over its total size");
      if (standalone && (windowBytes > L.getStreamBytesPerMin || windowEvents > L.getEventsPerMin)) return breach("mcp_stream_flood", "the MCP server's event stream sent too much");
      c.enqueue(chunk);
    },
    flush() {
      if (idle) clearTimeout(idle);
      o.done();
    },
  });
}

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
  if (name === "UnauthorizedError" || status === 401) return refuse("mcp_unauthorized", "the MCP server refused the credentials (HTTP 401)");
  if ((status >= 300 && status < 400) || /^Error POSTing to endpoint: Redirect|Redirect (to|from) /.test(msg)) return refuse("mcp_redirect", "the MCP server redirected too often or elsewhere");
  if (/Unexpected content type/i.test(msg)) return refuse("mcp_bad_content_type", "the MCP server answered neither JSON nor an event stream");
  if (name === "ZodError" || name === "SyntaxError") return refuse("mcp_protocol", "the MCP server sent a message that is not JSON-RPC");
  if (Number.isInteger(status) && status >= 400) return refuse("mcp_http_error", `HTTP ${status} from the MCP server`, { status });
  if (name === "AbortError" || name === "TimeoutError") return refuse("mcp_unreachable", "the request was cancelled");
  return refuse("mcp_unreachable", "the MCP server could not be reached");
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
      const err = refuse("mcp_reconnect_budget", "the MCP server's event stream broke too often: the connection is closed");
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
    if (this.closed) throw refuse("mcp_unreachable", "the connection to the MCP server is closed");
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
      if (this.closed) throw refuse("mcp_unreachable", "the connection to the MCP server is closed");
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
    if (this.closed) { const err = refuse("mcp_unreachable", "the connection to the MCP server is closed"); this.fail(msg, err); throw err; }
    if (isRequest(msg)) {
      if (!this.aborts.has(msg.id)) throw refuse("mcp_unreachable", "the request was cancelled"); // cancelled meanwhile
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
      if (!this.initMsg) throw refuse("mcp_session_expired", "the MCP server no longer knows this session");
      const [next, id] = this.wire(this.make());
      this.candidate = id;
      let ok = false;
      try {
        await next.start();
        const rid = `piayn-renew-${id}`;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const answered = new Promise<any>((res, rej) => {
          this.renewWait = { id: rid, res };
          timer = setTimeout(() => rej(refuse("mcp_session_expired", "the MCP server did not open a new session in time")), this.L.renewMs);
        });
        void answered.catch(() => {}); // a send that fails after the timer: no unhandled rejection (still awaited below)
        try {
          await next.send({ ...this.initMsg, id: rid } as any);
          const r = await answered;
          if (!r?.result) throw refuse("mcp_session_expired", "the MCP server refused a new session");
        } finally {
          clearTimeout(timer);
          this.renewWait = undefined;
        }
        if (this.pv) next.setProtocolVersion(this.pv);
        await next.send({ jsonrpc: "2.0", method: "notifications/initialized" } as any);
        if (this.closed) throw refuse("mcp_unreachable", "the connection to the MCP server is closed");
        ok = true;
      } finally {
        this.candidate = 0;
        if (!ok) void next.close().catch(() => {});
      }
      const old = this.inner, oldGen = this.gen;
      this.inner = next;
      this.gen = id;
      this.needsRenew = false;
      this.abandonGen(oldGen, refuse("mcp_session_expired", "the MCP server lost its session while this request was open"));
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
    this.closer.abort(refuse("mcp_unreachable", "the connection to the MCP server is closed"));
    this.onclose?.();
  }
}

/** The "http" kind (src/mcp/transports.ts loads this module): a saved server's URL, bearer and headers from its secrets. */
export async function httpTransportFactory(ctx: TransportContext): Promise<Transport> {
  const h = ctx.server.http;
  if (ctx.server.transport !== "http" || !h) throw refuse("mcp_transport_missing", "not an http server");
  const url = ctx.secrets.url;
  let sameOrigin = false;
  try { sameOrigin = !!url && new URL(url).origin === h.origin && ctx.secrets.origin === h.origin; } catch {}
  if (!url || !sameOrigin) throw refuse("mcp_needs_value", "the server's URL is not set", { names: ["url"] });
  const headers: Record<string, string> = {};
  for (const { name } of h.headers) { const v = ctx.secrets.headers?.[name]; if (typeof v === "string") headers[name] = v; }
  return createHttpTransport({
    url, name: ctx.server.name, origin: h.origin, net: h.net,
    bearer: h.auth === "bearer" ? ctx.secrets.bearer : undefined, headers,
    callMaxMs: ctx.server.limits.callMaxMin * 60_000,
    log: ctx.log, home: { root: ctx.paths.root, data: ctx.paths.data },
  });
}

registerTransport("http", httpTransportFactory);
