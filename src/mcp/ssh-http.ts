/**
 * The "ssh-http" transport kind (Stage 7.6e, D398, D399; Stage 7.6i, D405; the wave 7.6 design §5): an HTTP MCP server
 * that only one SSH host reaches (its own localhost, its LAN, its tailnet), a server of that host (McpServer.remote).
 * The protocol, the caps, the deadlines, the session and the redirects are the "http" kind's (src/mcp/http.ts, src/mcp/fetch.ts, D139):
 * only where a connection goes changes (createMcpFetch's `via`).
 * - The class is the host's view (D399): the URL's name resolved by the host's helper once per instance start (S's
 *   mcpHost resolve), every address in the class the server was saved and approved with (pinVia: an IPv4 first, the
 *   address kept for the instance); this box's own non-loopback addresses on piayn's, the providers', DevTools' and
 *   docker's ports and the service hosts are refused (isSelfTargetVia); the host's loopback is allowed — unless the host
 *   shares this box's network (its interface addresses, which the helper's reach answers, hold one of this box's own
 *   non-loopback ones): then its loopback is this box's and the local self targets hold (isSelfTarget).
 * - At the start the helper connects to the target once (reach): one that does not answer fails the start
 *   (mcp_unreachable) before anything is forwarded.
 * - The way there (D398): the master's `-O forward` to that IP (SshTransport.forward: a unix socket here). An sshd that
 *   refuses forwardings resets every connection at once, as a closed port would (measured, 7.6e): the instance's first
 *   request that fails that way, with the target reachable (reach) and an empty connection to the forward reset at once
 *   too (a working forward keeps it open: the target waits for a request), means the host refuses forwardings — then
 *   (Stage 7.6i, D405) the helper's relay (src/ssh/relay-client.ts: one helper channel for every connection of the
 *   instance) takes over, that request sent again (it was initialize, and nothing reached the server), and the host is
 *   remembered as one that refuses (its next instances start on the relay; a relay that fails as well unmarks it). Once
 *   a request went through, a failure is never taken for a refusal.
 * - The master or the relay that ends (a drop, the idle stop, the switch): a request that found no socket goes once more
 *   on a new one (nothing was sent); one the way ended under is mcp_ssh_closed (never sent twice: a call may have run); a
 *   host that is not ready is mcp_ssh_unavailable {reason} (a request without a person never asks for a login).
 * Nothing here runs ssh itself: the deps (src/features/mcp.ts's glue) are the transport's forward and the helper's
 * resolve, reach and relay.
 */
import type { Transport } from "@modelcontextprotocol/client";
import { isIP } from "node:net";
import { createConnection } from "node:net";
import { isOwnAddress, rangeClass, refreshOwnAddresses } from "../addresses.ts";
import { classifyVia, isSelfTarget, isSelfTargetVia, pinVia, type SelfTargets } from "../egress.ts";
import { McpRefused, refuse } from "./config.ts";
import type { McpNet } from "./types.ts";
import { checkMcpUrl, selfTargets, type McpVia } from "./fetch.ts";
import { createHttpTransport, type HttpTransportOptions } from "./http.ts";
import { registerTransport, type TransportContext } from "./manager.ts";

export type { SshHttpDeps, SshHttpFeature, SshWay } from "./ssh-http-deps.ts";
import type { SshHttpDeps, SshWay } from "./ssh-http-deps.ts";

/** The longest a start waits for the host's answer to a name (the helper's own is 5 s). */
const RESOLVE_MS = 8000;

/** An SSH-side error as the MCP code a call or a start shows (McpRefused as it is). */
export function sshRefusal(e: unknown, what: "forward" | "relay" | "helper" = "helper"): McpRefused {
  if (e instanceof McpRefused) return e;
  const code = typeof (e as any)?.code === "string" ? String((e as any).code) : "";
  if (code === "ssh_busy") return refuse("mcp_ssh_busy", "the SSH host's connections are all in use");
  if (code.startsWith("ssh_") || code === "no_such_host") return refuse("mcp_ssh_unavailable", "the SSH host cannot be used now", { reason: code });
  if (what === "relay") return refuse("mcp_relay_failed", "the relay through the SSH host failed", { reason: /^[a-z_]{1,40}$/.test(code) ? code : "failed" });
  if (what === "forward") return refuse("mcp_ssh_closed", "the SSH connection closed; the next use connects again");
  return refuse("mcp_ssh_unavailable", "the SSH host cannot be used now", { reason: "helper_failed" });
}

/**
 * The host's answer for a name: its addresses; none (the helper's dns_failed, a name it does not take: invalid) is an
 * empty answer (mcp_dns_failed below); the host's own refusal (it cannot be reached now) its code (sshRefusal).
 */
const hostAnswer = (p: Promise<readonly string[]>): Promise<string[]> =>
  p.then((a) => [...a], (e) => { const c = (e as any)?.code; if (c === "dns_failed" || c === "invalid") return []; throw sshRefusal(e); });

/** A connection that found no socket (nothing was sent). */
const noSocket = (e: unknown) => /^(ENOENT|ECONNREFUSED|FailedToOpenSocket)$/.test(String((e as any)?.code ?? ""));
/** How long a probe of the forward waits for the reset a refusing sshd gives an empty connection. */
export const PROBE_MS = 3000;
/**
 * Whether an empty connection to a forward's socket is closed within `ms` (an sshd that refuses forwardings resets it at
 * once; a working forward keeps it open: the target waits for a request).
 */
export function closesAtOnce(sock: string, ms = PROBE_MS): Promise<boolean> {
  return new Promise((resolve) => {
    let done = false;
    const s = createConnection(sock);
    const end = (v: boolean) => { if (done) return; done = true; clearTimeout(t); s.destroy(); resolve(v); };
    const t = setTimeout(() => end(false), ms);
    s.on("error", () => end(true));
    s.on("close", () => end(true));
    s.on("data", () => end(false)); // (a target that speaks first: the forward works)
  });
}

/** The route of one instance (createMcpFetch's via): the forward, or the relay once the host refused forwardings. */
export class SshRoute implements McpVia {
  private way?: SshWay;
  private opening?: Promise<SshWay>;
  private mode: "forward" | "relay";
  private worked = false;
  private ended = false;
  /** this instance found the host refusing forwardings (its first request went again on the relay) */
  private switched = false;
  readonly shared: boolean;
  private log: (l: string) => void;
  private probeMs: number;
  constructor(readonly ip: string, readonly port: number, private d: SshHttpDeps, o: { log?: (l: string) => void; shared?: boolean; probeMs?: number } = {}) {
    this.mode = d.refusesForwards() ? "relay" : "forward";
    this.log = o.log ?? (() => {});
    this.shared = !!o.shared;
    this.probeMs = o.probeMs ?? PROBE_MS;
  }
  get via(): "forward" | "relay" { return this.mode; }

  route(): { ip: string; sock: string } | Promise<{ ip: string; sock: string }> {
    if (this.ended) throw refuse("mcp_unreachable", "the connection to the MCP server is closed");
    // (its way open: at once, no promise)
    if (this.way && !this.way.closed) return { ip: this.ip, sock: this.way.sock };
    return this.open();
  }
  private async open(): Promise<{ ip: string; sock: string }> {
    // (one opening at a time: the SDK's first requests come together)
    this.opening ??= (async () => (this.mode === "forward" ? this.d.forward(this.ip, this.port) : this.d.relay(this.ip, this.port)))()
      .catch((e) => { throw sshRefusal(e, this.mode); }).finally(() => { this.opening = undefined; });
    const w = await this.opening;
    if (this.ended) { await w.close().catch(() => {}); throw refuse("mcp_unreachable", "the connection to the MCP server is closed"); }
    if (w !== this.way) { const old = this.way; this.way = w; if (old && !old.closed) void old.close().catch(() => {}); }
    return { ip: this.ip, sock: w.sock };
  }

  ok(): void {
    if (!this.worked) this.d.settled?.();
    this.worked = true;
  }

  async failed(e: unknown): Promise<"retry" | McpRefused> {
    if (this.ended) return refuse("mcp_unreachable", "the connection to the MCP server is closed");
    const way = this.way;
    // no socket to connect to (its master or relay ended): nothing was sent; a new way, once
    if (noSocket(e)) {
      if (way && !way.closed) await way.close().catch(() => {});
      if (this.way === way) this.way = undefined;
      return "retry";
    }
    // the way ended under the request (the master dropped): the server may have had it (a call is never sent twice);
    // the next request opens a new way
    if (way?.closed) {
      if (this.way === way) this.way = undefined;
      return refuse("mcp_ssh_closed", "the SSH connection closed; the next use connects again");
    }
    if (this.mode === "forward" && !this.worked && way) {
      // reset before any answer, on the instance's first requests (initialize): the host refuses forwardings, or the
      // target reset it. Refused: the helper reaches the target, and an empty connection to the forward is reset at once
      // (a working forward keeps it open: the target waits for a request)
      const r = await this.d.reach(this.ip, this.port).catch(() => undefined);
      if (r?.reached && !way.closed && (await closesAtOnce(way.sock, this.probeMs))) {
        this.d.noteRefusesForwards(true);
        this.mode = "relay";
        this.switched = true;
        this.log("the SSH host refuses forwardings: the helper relays this server's connections");
        await way.close().catch(() => {});
        if (this.way === way) this.way = undefined;
        return "retry";
      }
      return refuse("mcp_unreachable", "the MCP server could not be reached from the SSH host");
    }
    // (the relay this instance switched to failed as well: it was not the forwardings; the host is not marked)
    if (this.switched && !this.worked) this.d.noteRefusesForwards(false);
    return refuse("mcp_unreachable", "the MCP server could not be reached");
  }

  async close(): Promise<void> {
    this.ended = true;
    const w = this.way;
    this.way = undefined;
    await w?.close().catch(() => {});
  }
}

/**
 * (Stage 7.6e, D399) The class of an http server's URL as its SSH host sees it (a save, an edit, an import): an IP
 * literal as it is, a name by the host's answer (classifyVia: one class, none never). The host's refusal (it cannot be
 * reached now) as its code; the class's as theirs.
 */
export async function classifyViaHost(url: string, resolve: (name: string) => Promise<readonly string[]>): Promise<McpNet> {
  const { host } = checkMcpUrl(url);
  const answer = isIP(host) ? [] : await hostAnswer(Promise.resolve().then(() => resolve(host)));
  return (await classifyVia(host, async () => answer, RESOLVE_MS, (why) =>
    why === "dns" ? refuse("mcp_dns_failed", "the server's name did not resolve on the SSH host")
    : why === "never" ? refuse("mcp_address_denied", "the server's address is never allowed (link-local, multicast, reserved, mapped, ...)")
    : refuse("mcp_address_mixed", "the server's name resolves to addresses of different kinds on the SSH host (public, loopback, tailnet, LAN)"))).net;
}

/** The host shares this box's network: one of its interface addresses is one of this box's own that is not loopback. */
const sharesNetwork = (addresses: readonly string[]) => {
  try { refreshOwnAddresses(); } catch {}
  return addresses.some((a) => isIP(a) && !a.includes("%") && isOwnAddress(a) && rangeClass(a) !== "loopback");
};

/**
 * One instance's transport through `d` (the factory's ctx: the server as saved, its secrets, the paths). Checks the
 * target as the module comment says, then the http kind's transport over the route; its close() ends the route too.
 */
export async function createSshHttpTransport(ctx: TransportContext, d: SshHttpDeps, o: { self?: () => SelfTargets | Promise<SelfTargets>; env?: Record<string, string | undefined>; probeMs?: number } & Pick<HttpTransportOptions, "baseFetch" | "limits"> = {}): Promise<Transport & { route: SshRoute }> {
  const s = ctx.server, h = s.http;
  if (s.transport !== "http" || !h || !s.remote) throw refuse("mcp_transport_missing", "not an http server of an SSH host");
  const url = ctx.secrets.url;
  let sameOrigin = false;
  try { sameOrigin = !!url && new URL(url).origin === h.origin && ctx.secrets.origin === h.origin; } catch {}
  if (!url || !sameOrigin) throw refuse("mcp_needs_value", "the server's URL is not set", { names: ["url"] });
  const env = o.env ?? process.env;
  // (the tests' limit, before the host is asked anything; createMcpFetch holds it for every request too)
  const only = env.PIAYN_MCP_NET;
  if (only !== undefined && only !== "" && !(only === "loopback" && h.net === "loopback")) throw refuse("mcp_address_denied", "this server connects to loopback MCP servers only (PIAYN_MCP_NET)");
  if (h.net === "public" && !url.startsWith("https:")) throw refuse("mcp_url_scheme", "a public MCP server needs https://");
  const { host, port } = checkMcpUrl(url);
  // the host's answer for the name (its refusal as it is: the host, not the name, failed)
  const answer = isIP(host) ? [] : await hostAnswer(d.resolve(host));
  const ip = await pinVia(host, h.net, async () => answer, RESOLVE_MS, (why) =>
    why === "never" ? refuse("mcp_address_denied", "the address is never allowed")
    : why === "changed" ? refuse("mcp_address_class_changed", `the address is not ${h.net} any more: approve the server again`)
    : why === "name_never" ? refuse("mcp_address_denied", "the name resolves to an address that is never allowed")
    : why === "name_changed" ? refuse("mcp_address_class_changed", `the name no longer resolves to ${h.net} addresses only: approve the server again`)
    : refuse("mcp_dns_failed", "the server's name did not resolve on the SSH host"));
  const self = o.self ?? (() => selfTargets({ root: ctx.paths.root, data: ctx.paths.data, env }));
  const st = await self(); // (Stage 10.5l: selfTargets reads ps without blocking)
  const selfRefusal = () => refuse("mcp_self_target", "piayn never connects to itself, its model providers, DevTools, docker or Tailscale's service address");
  if (isSelfTargetVia(ip, port, st)) throw selfRefusal();
  const reached = await d.reach(ip, port).catch((e) => { throw sshRefusal(e); });
  const shared = sharesNetwork(reached.addresses);
  if (shared && isSelfTarget(ip, port, st)) throw selfRefusal();
  if (!reached.reached) throw refuse("mcp_unreachable", "the MCP server could not be reached from the SSH host");
  const route = new SshRoute(ip, port, d, { log: ctx.log, shared, ...(o.probeMs !== undefined ? { probeMs: o.probeMs } : {}) });
  const headers: Record<string, string> = {};
  for (const { name } of h.headers) { const v = ctx.secrets.headers?.[name]; if (typeof v === "string") headers[name] = v; }
  const t = await createHttpTransport({
    url, name: s.name, origin: h.origin, net: h.net,
    bearer: h.auth === "bearer" ? ctx.secrets.bearer : undefined, headers,
    callMaxMs: s.limits.callMaxMin * 60_000,
    log: ctx.log, home: { root: ctx.paths.root, data: ctx.paths.data }, via: route,
    ...(o.self ? { self: o.self } : {}), ...(o.env ? { env: o.env } : {}), ...(o.baseFetch ? { baseFetch: o.baseFetch } : {}), ...(o.limits ? { limits: o.limits } : {}),
  });
  const close = t.close.bind(t);
  return Object.assign(t, {
    route,
    close: async () => { try { await close(); } finally { await route.close(); } },
  });
}

/** The "ssh-http" kind (src/mcp/transports.ts loads this module): the instance's host side from the manager (ctx.ssh). */
export async function sshHttpTransportFactory(ctx: TransportContext): Promise<Transport> {
  const d = ctx.ssh?.http?.();
  if (!d) throw refuse("mcp_ssh_unavailable", "SSH is turned off (Settings > Extensions)", { reason: "ssh_off" });
  return createSshHttpTransport(ctx, d);
}

registerTransport("ssh-http", sshHttpTransportFactory);
