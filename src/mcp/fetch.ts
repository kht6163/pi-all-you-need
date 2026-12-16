/**
 * The egress fetch of remote MCP servers (Stage 3.7e, D139; docs/mcp-design.md §4.2-§4.4; moved out of src/mcp/http.ts
 * in Stage 9.0i, D440): the URL and address rules (checkMcpUrl, classifyTarget, the self targets) and createMcpFetch,
 * which every request of the "http" transport (src/mcp/http.ts) and of an SSH host's HTTP server (src/mcp/ssh-http.ts)
 * goes through. It decides the target again each time (the refused targets: a look at most 2 s old, waited for else):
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
 * The classification, the per-request pin, the self-target check and the pinned request's headers / target are
 * src/egress.ts's, shared with the OpenAI-compatible endpoints (Stage 5.5g, D287); the refusals are this file's.
 * Nothing here imports src/server.ts or src/agent.ts.
 */
import { lookup as dnsLookup } from "node:dns/promises";
import { readFileSync } from "node:fs";
import { isIP } from "node:net";
import { join, resolve } from "node:path";
import { classifyHost, egressHeaders, isSelfTarget, isSelfTargetVia, normIp, pinAddress, pinnedTarget, type SelfTargets, tlsName, urlHost, urlPort } from "../egress.ts";
import { maskClip } from "../mask.ts";
import { expand } from "../home.ts";
import { addressClass, DNS_TIMEOUT_MS, isOwnLinkLocal, type LookupFn, refreshOwnAddresses } from "../addresses.ts";
import { checkUrl, McpRefused } from "./config.ts";
import { refuse } from "../refusal.ts";
import { MCP_LIMITS, type McpErrorCode, type McpNet } from "./types.ts";
import { RollingWindow } from "../rate.ts";
import { listenPorts } from "../bind.ts";
import { psAsync, type PsAsyncOpts } from "../platform/proc.ts";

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
// ---- targets

/** checkMcpUrl (§4.2): config's checkUrl, a port in 1..65535 and the bare host (no brackets, no trailing dot). */
export function checkMcpUrl(raw: unknown): { url: URL; host: string; port: number } {
  const url = checkUrl(raw);
  const port = urlPort(url);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw refuse(McpRefused, "mcp_bad_url", "the URL's port is not 1-65535");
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
    why === "dns" ? refuse(McpRefused, "mcp_dns_failed", "the server's name did not resolve")
    : why === "never" ? refuse(McpRefused, "mcp_address_denied", "the server's address is never allowed (link-local, multicast, reserved, mapped, ...)")
    : refuse(McpRefused, "mcp_address_mixed", "the server's name resolves to addresses of different kinds (public, loopback, tailnet, LAN)"));
}

export { isSelfTarget, type SelfTargets } from "../egress.ts";
/**
 * Refused on every port: Tailscale's service addresses, and the cloud metadata addresses that are not link-local
 * (169.254.169.254 is "never" already): AWS IMDS over IPv6 (fc00::/7, "private") and Alibaba Cloud's (100.64/10, "tailnet").
 */
const SERVICE_HOSTS = ["100.100.100.100", "fd7a:115c:a1e0::53", "fd00:ec2::254", "100.100.100.200"];
const CDP_PORTS = [9222, 9223, 9224, 9225, 9226, 9227, 9228, 9229];
const DOCKER_PORTS = [2375, 2376];
/**
 * (Stage 10.5c, D514) The fixed callback ports of pi-ai's sign-in flows (anthropic 53692, openai-chatgpt / codex 1455,
 * radius 1456): a listen of a library in this process, which src/bind.ts's registry does not see (tests/bounds-c2.test.ts
 * reads pi-ai for them). A flow that falls back to a free port (anthropic when 53692 is taken, openrouter) is not
 * covered: it lives only while the owner signs in, and its callback checks the flow's state.
 */
export const OAUTH_CALLBACK_PORTS = [1455, 1456, 53692];

/**
 * This process's listening TCP ports: piayn's own port(s), as src/bind.ts's listen registry has them (Stage 10.5c,
 * D514: every listen in src/ registers there; it was Linux's per-process socket table, which macOS has not).
 */
export function ownListenPorts(): number[] {
  return listenPorts();
}

/** The --remote-debugging-port values in ps' argument lines ("--remote-debugging-port=9333" or "... 9333"). */
export function devtoolsPortsIn(args: string): number[] {
  const out: number[] = [];
  for (const m of args.matchAll(/--remote-debugging-port(?:=|\s+)(\d{1,5})(?!\d)/g)) { const p = Number(m[1]); if (p > 0 && p < 65536) out.push(p); }
  return out;
}
/**
 * The --remote-debugging-port of every running process (`ps -A -ww -o args=`, the platform layer's ps on Linux and
 * macOS alike, Stage 10.5c; it was Linux's per-process command lines): running DevTools. ps unusable: none (9222-9229 stay
 * refused). (Stage 10.5l) Read without blocking: a synchronous ps stopped the event loop 20-50 ms on every MCP and
 * endpoint request.
 */
export async function devtoolsPorts(o: PsAsyncOpts = {}): Promise<number[]> {
  const r = await psAsync(["-A", "-ww", "-o", "args="], o, 64 * MiB);
  return "out" in r ? devtoolsPortsIn(r.out) : [];
}
/** How long a look at the DevTools ports stands for now (ms). */
export const DEVTOOLS_FRESH_MS = 2000;
let devtools: { at: number; ports: number[] } | undefined;
let devtoolsLook: Promise<number[]> | undefined;
/**
 * (Stage 10.5l) The DevTools ports for a refusal: a look younger than DEVTOOLS_FRESH_MS, else a new one awaited (one
 * under way is shared) — never an older answer, never none while the first look runs (fail closed: the check waits).
 * A look ps could not give keeps the ports seen before (a refusal does not drop because ps failed once).
 */
export function devtoolsPortsNow(o: PsAsyncOpts & { now?: number } = {}): number[] | Promise<number[]> {
  const now = o.now ?? Date.now();
  if (devtools && now - devtools.at < DEVTOOLS_FRESH_MS) return devtools.ports;
  return (devtoolsLook ??= (async () => {
    const at = Date.now();
    try {
      const r = await psAsync(["-A", "-ww", "-o", "args="], o, 64 * MiB);
      const ports = "out" in r ? devtoolsPortsIn(r.out) : (devtools?.ports ?? []);
      devtools = { at, ports };
      return ports;
    } finally { devtoolsLook = undefined; }
  })());
}
/** Tests: forget the DevTools look. */
export function resetDevtoolsLook(): void { devtools = undefined; devtoolsLook = undefined; }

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
 * localhost, *.localhost or a loopback-class IP literal, which includes this box's own addresses; Stage 10.6m, SR6 S1:
 * also a link-local address of this box's, which D523 left out of the own set — its class is "never", but the provider
 * behind it listens on this box and is reached at its LAN address too), DevTools 9222-9229
 * and running --remote-debugging-port, docker 2375/2376 — and hosts refused on every port (SERVICE_HOSTS).
 */
export async function selfTargets(o: { root: string; data: string; env?: Record<string, string | undefined> }): Promise<SelfTargets> {
  const own = (await serviceTargets()).ports;
  const ports = new Set<number>(own);
  for (const b of providerBases({ ...o, env: o.env ?? process.env })) {
    try {
      const u = new URL(b);
      const h = urlHost(u).toLowerCase();
      // this box: by name, by class (loopback and the own set), or one of its link-local addresses (not by class)
      if (!(h === "localhost" || h.endsWith(".localhost") || (isIP(h.split("%")[0]) !== 0 && (addressClass(h) === "loopback" || isOwnLinkLocal(h))))) continue;
      ports.add(urlPort(u));
    } catch {}
  }
  // (Stage 7.6e) own: this box's own services, refused on an SSH host's loopback too (src/egress.ts isSelfTargetVia)
  return { ports, hosts: new Set(SERVICE_HOSTS.map(normIp)), own };
}
/**
 * selfTargets without the provider ports: piayn's listening ports, DevTools, docker, and the service hosts. The
 * OpenAI-compatible endpoints refuse these (Stage 4.7q, src/endpoints.ts: a local model server is a provider port).
 * (Stage 10.5l) The DevTools ports are devtoolsPortsNow's: waited for when no look is fresh.
 */
export async function serviceTargets(): Promise<SelfTargets> {
  const dt = devtoolsPortsNow();
  const devtoolsSeen = dt instanceof Promise ? await dt : dt;
  return { ports: new Set<number>([...ownListenPorts(), ...OAUTH_CALLBACK_PORTS, ...CDP_PORTS, ...devtoolsSeen, ...DOCKER_PORTS]), hosts: new Set(SERVICE_HOSTS.map(normIp)) };
}
let ownAt = 0;
/** This box's own addresses (src/addresses.ts's set, loopback class) read again at most every 2 s. */
const refreshOwn = () => { if (Date.now() - ownAt > 2000) { ownAt = Date.now(); try { refreshOwnAddresses(); } catch {} } };

/**
 * selfTargets for one home, computed at most every 2 s (DEVTOOLS_FRESH_MS: ps' table for DevTools takes ~20 ms): the
 * value itself while fresh (a burst of IP-literal requests meets the concurrency cap exactly), else a promise of a new
 * one (Stage 10.5l: one under way is shared; nothing is decided before it — the check waits).
 */
function cachedSelfTargets(o: { root: string; data: string }): () => SelfTargets | Promise<SelfTargets> {
  let at = 0, t: SelfTargets | undefined, look: Promise<SelfTargets> | undefined;
  return () => {
    if (t && Date.now() - at <= DEVTOOLS_FRESH_MS) return t;
    return (look ??= (async () => {
      const started = Date.now();
      try { const v = await selfTargets(o); t = v; at = Math.min(started, devtools?.at ?? started); return v; } finally { look = undefined; }
    })());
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
  /** The refused targets (tests inject; default: selfTargets of `home`); a promise is waited for (Stage 10.5l). */
  self?: () => SelfTargets | Promise<SelfTargets>;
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
  /**
   * (Stage 12.6b, D650) mcp_busy, by which limit: at once (L.concurrent) or this minute (L.perMinute). `busy` (an
   * extra field) lets src/mcp/tools.ts name the call to make again.
   */
  const busy = (atOnce: boolean) => atOnce
    ? refuse(McpRefused, "mcp_busy", `too many requests to this MCP server at once (at most ${L.concurrent})`, { extra: { busy: { at: "once", limit: L.concurrent } } })
    : refuse(McpRefused, "mcp_busy", `too many requests to this MCP server this minute (at most ${L.perMinute})`, { extra: { busy: { at: "minute", limit: L.perMinute } } });
  /** Masked and cut detail of a public server's text (§4.7); nothing for the others (no read channel, §4.2). */
  const detail = (text: string) => (pub && text ? `: ${maskClip(text, L.detailChars, { tidy: (t) => t.replace(/\s+/g, " ") })}` : "");

  const mcpFetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    // 1. the server's origin (the SDK's same-host http -> https upgrade on default ports is the one other; not through
    //    an SSH host, Stage 7.6e: another port is another forward)
    const upgraded = !o.via && url.origin !== base.origin && base.protocol === "http:" && url.protocol === "https:" && url.hostname === base.hostname && !base.port && !url.port;
    if ((url.origin !== base.origin && !upgraded) || url.username || url.password) throw refuse(McpRefused, "mcp_cross_origin", "a request to another origin than the MCP server's");
    // 2. method and body
    const method = (init.method ?? "GET").toUpperCase();
    if (method !== "GET" && method !== "POST" && method !== "DELETE") throw refuse(McpRefused, "mcp_protocol", `piayn does not send ${method.slice(0, 16)} to MCP servers`);
    let body: string | undefined, isCall = false, isInit = false, isListen = false;
    let ids: (string | number)[] = [];
    if (init.body !== undefined && init.body !== null) {
      if (typeof init.body !== "string") throw refuse(McpRefused, "mcp_protocol", "a request body that is not JSON text");
      if (Buffer.byteLength(init.body) > L.requestBytes) throw refuse(McpRefused, "mcp_request_too_large", `a request over ${Math.round(L.requestBytes / MiB)} MiB`);
      body = init.body;
      try {
        const j = JSON.parse(body);
        const msgs: any[] = Array.isArray(j) ? j : [j];
        isCall = msgs.some((m) => m?.method === "tools/call");
        isInit = msgs.some((m) => m?.method === "initialize");
        // (Stage 9.6f, D453) a 2026-07-28 subscriptions/listen: its answer is the long-lived stream of change notifications
        // (the standalone GET's job before): the GET's caps, not a request's
        isListen = msgs.length === 1 && msgs[0]?.method === "subscriptions/listen";
        ids = msgs.filter((m) => typeof m?.method === "string" && (typeof m.id === "string" || typeof m.id === "number")).map((m) => m.id);
      } catch {}
    }
    // 3. per-server rate (the standalone GET stream is not counted at once); a GET with last-event-id that continues a
    //    POST's stream (or names an id never seen) is that request's stream, under its caps (Stage 3.7m)
    const isGet = method === "GET";
    const resumeId = isGet ? new Headers(init.headers as Bun.HeadersInit | undefined).get("last-event-id") : null;
    let chain: Chain | undefined;
    if (!isGet) chain = { ids, events: 0, bytes: 0, keys: [] };
    else if (resumeId !== null) chain = postChains.get(resumeId) ?? (standaloneIds.has(resumeId) ? undefined : { ids: [], events: 0, bytes: 0, keys: [] });
    const standalone = !chain;
    const now = Date.now();
    const full = recent.full(now);
    const counted = !standalone && !isListen;
    if ((counted && active >= L.concurrent) || full) throw busy(counted && active >= L.concurrent);
    // 4. the target: the test-only limit, the scheme, the address class of every resolved address, the refused targets
    //    (this box's own addresses, which are loopback, read again at most every 2 s: an interface that came up later)
    refreshOwn();
    const only = env.PIAYN_MCP_NET;
    if (only !== undefined && only !== "" && !(only === "loopback" && o.net === "loopback")) throw refuse(McpRefused, "mcp_address_denied", "this server connects to loopback MCP servers only (PIAYN_MCP_NET)");
    if (pub && url.protocol !== "https:") throw refuse(McpRefused, "mcp_url_scheme", "a public MCP server needs https://");
    const host = urlHost(url);
    const port = urlPort(url);
    // (Stage 7.6e) through an SSH host: the route's IP (pinned by the host at the instance's start) and its socket
    let ip: string, sock: string | undefined;
    if (o.via) { const r = o.via.route(); ({ ip, sock } = r instanceof Promise ? await r : r); }
    else {
      const pinned = pinAddress(host, o.net, lookupFn, L.dnsMs, (why) =>
        why === "never" ? refuse(McpRefused, "mcp_address_denied", "the address is never allowed")
        : why === "changed" ? refuse(McpRefused, "mcp_address_class_changed", `the address is not ${o.net} any more: approve the server again`)
        : why === "name_never" ? refuse(McpRefused, "mcp_address_denied", "the name resolves to an address that is never allowed")
        : why === "name_changed" ? refuse(McpRefused, "mcp_address_class_changed", `the name no longer resolves to ${o.net} addresses only: approve the server again`)
        : refuse(McpRefused, "mcp_dns_failed", "the server's name did not resolve"));
      ip = typeof pinned === "string" ? pinned : await pinned;
    }
    // (Stage 10.5l) the refused targets: fresh ones at once, else waited for (a ps without blocking) — and then the
    // caps once more (other requests may have gone out meanwhile)
    let refused: SelfTargets | undefined;
    if (o.via || !pub) {
      const got = self();
      refused = got instanceof Promise ? await got : got;
      if (got instanceof Promise && ((counted && active >= L.concurrent) || recent.full(Date.now()))) throw busy(counted && active >= L.concurrent);
    }
    const selfVia = () => isSelfTargetVia(ip, port, refused!) || (!!o.via!.shared && isSelfTarget(ip, port, refused!));
    if (o.via ? selfVia() : !pub && isSelfTarget(ip, port, refused!)) throw refuse(McpRefused, "mcp_self_target", "piayn never connects to itself, its model providers, DevTools, docker or Tailscale's service address");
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
    const headers = egressHeaders(init.headers as Bun.HeadersInit | undefined, url);
    if (url.hostname === base.hostname) for (const [k, v] of Object.entries(o.headers ?? {})) headers.set(k, v);
    headers.set("user-agent", "piayn-mcp");
    const target = pinnedTarget(url, ip, port);
    const timers: ReturnType<typeof setTimeout>[] = [];
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      if (counted) active--;
      for (const t of timers) clearTimeout(t);
      for (const u of unsubs) u();
    };
    if (counted) active++;
    recent.add(Date.now()); // counted once it is sent (a request refused above never reached the server)
    signal.addEventListener("abort", release, { once: true });
    // 6. deadlines: the response headers within 30 s; a tools/call only the backstop over the whole call (the protocol
    //    timeout, callSec with progress, ends it first)
    const headerTimer = isCall ? undefined : setTimeout(() => ctl.abort(refuse(McpRefused, "mcp_timeout", "the MCP server sent no response headers in time")), L.headerMs);
    if (headerTimer) timers.push(headerTimer);
    if (isCall) timers.push(setTimeout(() => ctl.abort(refuse(McpRefused, "mcp_timeout", "the MCP call ran past its longest allowed time")), o.callMaxMs));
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
          try { next = await o.via.failed(e); } catch (x) { next = x instanceof McpRefused ? x : refuse(McpRefused, "mcp_unreachable", "the MCP server could not be reached"); }
          if (next === "retry" && attempt === 0 && !ctl.signal.aborted) {
            try { const r = o.via.route(); ({ ip, sock } = r instanceof Promise ? await r : r); } catch (x) { release(); throw x; }
            if (selfVia()) { release(); throw refuse(McpRefused, "mcp_self_target", "piayn never connects to itself, its model providers, DevTools, docker or Tailscale's service address"); }
            continue;
          }
          release();
          if (next !== "retry") throw next;
          throw refuse(McpRefused, "mcp_unreachable", "the MCP server could not be reached");
        }
        release();
        if (ctl.signal.aborted) throw ctl.signal.reason ?? e; // piayn's deadline (McpRefused), or the caller's abort (the SDK knows it)
        throw refuse(McpRefused, tls ? "mcp_tls" : "mcp_unreachable", tls ? "the MCP server's TLS certificate did not verify" : "the MCP server could not be reached");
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
        throw refuse(McpRefused, "mcp_redirect", `the MCP server redirected elsewhere (HTTP ${st}); piayn follows same-origin redirects only${detail(shown)}`);
      }
      return new Response(null, { status: st, headers: { location: to.href } });
    }
    if (st === 401) { drop(); release(); throw refuse(McpRefused, "mcp_unauthorized", "the MCP server refused the credentials (HTTP 401)"); }
    if (st === 404 && headers.has("mcp-session-id") && !isInit) { drop(); release(); throw refuse(McpRefused, "mcp_session_expired", "the MCP server no longer knows this session (HTTP 404)"); }
    if ((st === 405 && method !== "POST") || st === 202 || st === 204 || st === 205 || st === 304) {
      drop();
      release();
      return new Response(null, { status: st, headers: copyHeaders(res.headers) });
    }
    if (st < 200 || st >= 300) {
      let text = "";
      if (pub && res.body) {
        timers.push(setTimeout(() => ctl.abort(refuse(McpRefused, "mcp_timeout", "the error answer took too long")), L.bodyMs));
        text = await readCapped(res.body, L.errorBodyBytes).catch(() => "");
      } else drop();
      release();
      throw refuse(McpRefused, "mcp_http_error", `HTTP ${st} from the MCP server${detail(text)}`, { params: { status: st } });
    }
    const sid = res.headers.get("mcp-session-id");
    if (sid !== null && !new RegExp(`^[\\x21-\\x7e]{1,${L.sessionIdChars}}$`).test(sid)) { drop(); release(); throw refuse(McpRefused, "mcp_bad_session_id", "the MCP server sent an unusable session id"); }
    const ct = mediaType(res.headers.get("content-type"));
    const kind = ct === "text/event-stream" ? "sse" : ct === "application/json" ? "json" : null;
    if (isGet ? kind !== "sse" : !kind && ids.length) { drop(); release(); throw refuse(McpRefused, "mcp_bad_content_type", "the MCP server answered neither JSON nor an event stream"); }
    if (!kind || !res.body) { drop(); release(); return new Response(null, { status: st, headers: copyHeaders(res.headers) }); }
    // 8. the body, counted after decompression
    // a JSON answer's breach reaches the SDK's send (it rejects the request); an event stream's the SDK only reports
    // (onerror): its requests are answered with an error now, the standalone stream's breach is reported
    const fail = (err: McpRefused) => {
      if (kind === "sse") { try { o.onStreamError?.(chain ? chain.ids : [], err); } catch {} }
      ctl.abort(err);
    };
    const limited = res.body.pipeThrough(limiter({ kind, chain, long: isListen, L, fail, done: release, timers, signal, onId: (id) => remember(id, chain) }));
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
function limiter(o: { kind: "json" | "sse"; chain?: Chain; long?: boolean; L: HttpLimits; fail: (e: McpRefused) => void; done: () => void; timers: ReturnType<typeof setTimeout>[]; signal: AbortSignal; onId: (id: string) => void }): TransformStream<Uint8Array, Uint8Array> {
  const { L, chain } = o;
  // the standalone GET stream, and (Stage 9.6f) a listen POST's: no idle limit, bytes and events a minute (a breach of a
  // listen's answers its request)
  const standalone = !chain || !!o.long;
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
    const err = refuse(McpRefused, code, msg);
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
      // (the request ended another way — a cancel, a stop: no flush comes) its idle timer goes with it
      o.signal.addEventListener("abort", () => { over = true; if (idle) clearTimeout(idle); }, { once: true });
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
      } else chain!.bytes += chunk.length;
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
            if (!standalone && event > 0 && ++chain!.events > L.postStreamEvents) return breach("mcp_stream_flood", "the MCP server's event stream sent too many events");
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
      if (!standalone && chain!.bytes > L.postStreamBytes) return breach("mcp_too_large", "an event stream over its total size");
      if (standalone && (windowBytes > L.getStreamBytesPerMin || windowEvents > L.getEventsPerMin)) return breach("mcp_stream_flood", "the MCP server's event stream sent too much");
      c.enqueue(chunk);
    },
    flush() {
      if (idle) clearTimeout(idle);
      o.done();
    },
  });
}
