/**
 * The address checks of the server's own egress (Stage 5.5g, D287): remote MCP servers (src/mcp/http.ts createMcpFetch
 * and classifyTarget, D139, docs/sandbox-security.md §4e) and the OpenAI-compatible endpoints (src/endpoints.ts
 * endpointFetch and classifyEndpoint, D229) use these, one copy; each caller keeps its own refusals (codes ep_* /
 * mcp_*, statuses, messages: the `refuse` callbacks) and its own order of the other checks (origin, scheme, the
 * test-only net limit, when its own addresses are read again, whether a public target is checked against the self
 * targets). The address rules themselves are src/addresses.ts's (addressClass, resolveChecked: the sandbox proxy's until 6.4d).
 * - classifyHost: a saved address's class (at a save): an IP literal as it is, a name resolved once (all addresses,
 *   within the deadline); none "never", all in one class.
 * - pinAddress: every request: the host resolved again (resolveChecked), every address in the saved class, and the one
 *   address to connect to (an IPv4 first); an IP literal must itself be in the class.
 * - isSelfTarget: piayn's own and the service targets (ports on loopback-class addresses, hosts on every port).
 * - egressHeaders / pinnedTarget / tlsName: the request to exactly the checked IP, Host and TLS serverName the name.
 * Imports only node:net and src/addresses.ts (which imports node's only: Stage 6.3l; src/netproxy.ts before, 6.2l).
 */
import { isIP } from "node:net";
import { type AddressClass, addressClass, type LookupFn, resolveChecked } from "./addresses.ts";

/** A class an address may be saved with (never is never saved). */
export type SavedClass = Exclude<AddressClass, "never">;
/** Refused targets: these ports on loopback-class addresses (this box's own included), these hosts on every port. */
export type SelfTargets = { ports: ReadonlySet<number>; hosts: ReadonlySet<string> };

/** A URL's host without IPv6 brackets or a trailing dot (what is resolved and checked). */
export const urlHost = (u: URL) => u.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
/** A URL's port, the scheme's default when it has none. */
export const urlPort = (u: URL) => Number(u.port || (u.protocol === "https:" ? 443 : 80));

/** An address in one spelling: no zone, lower case, IPv6 canonical through URL (:: compression, no leading zeros). */
export function normIp(ip: string): string {
  const s = ip.split("%")[0]!.toLowerCase();
  if (isIP(s) !== 6) return s;
  try { return new URL(`http://[${s}]/`).hostname.replace(/^\[|\]$/g, ""); } catch { return s; }
}
export function isSelfTarget(ip: string, port: number, t: SelfTargets): boolean {
  const n = normIp(ip);
  if (t.hosts.has(n)) return true;
  return addressClass(n) === "loopback" && t.ports.has(port);
}

/** Why classifyHost refused: the name gave no address in time, an address is "never", the addresses' classes differ. */
export type ClassifyRefusal = "dns" | "never" | "mixed";
/**
 * The class of a host (a save): an IP literal is not resolved; a name is resolved once (every address, `timeoutMs`; a
 * late answer is dropped). The caller reads its own addresses again first (they are loopback class).
 */
export async function classifyHost(host: string, lookupFn: LookupFn, timeoutMs: number, refuse: (why: ClassifyRefusal) => Error): Promise<{ net: SavedClass; addresses: string[] }> {
  let addresses: string[];
  if (isIP(host)) addresses = [host];
  else {
    const got = await new Promise<string[] | undefined>((res) => {
      let done = false;
      const t = setTimeout(() => { done = true; res(undefined); }, timeoutMs);
      lookupFn(host, { all: true, verbatim: true }).then(
        (a) => { if (done) return; done = true; clearTimeout(t); res(a.map((x) => x.address)); },
        () => { if (done) return; done = true; clearTimeout(t); res(undefined); },
      );
    });
    if (!got?.length) throw refuse("dns");
    addresses = got;
  }
  const classes = new Set(addresses.map(addressClass));
  if (classes.has("never")) throw refuse("never");
  if (classes.size > 1) throw refuse("mixed");
  return { net: [...classes][0] as SavedClass, addresses };
}

/**
 * Why pinAddress refused: an IP literal that is "never" / of another class than the saved one; a name that resolves to
 * a "never" address / to an address of another class; a name that gave no address (failure, deadline, an invalid name).
 */
export type PinRefusal = "never" | "changed" | "name_never" | "name_changed" | "dns";
/**
 * The address one request connects to: every address of `host` in the saved class `net` (resolved again each time).
 * An IP literal is answered at once, not as a promise: the caller goes on without yielding (createMcpFetch counts the
 * request as in flight right after, so a burst at an IP literal meets its concurrency cap exactly); a refused one throws
 * at once — call it from an async function (both callers are), whose promise then rejects.
 */
export function pinAddress(host: string, net: SavedClass, lookupFn: LookupFn, timeoutMs: number, refuse: (why: PinRefusal) => Error): string | Promise<string> {
  if (isIP(host)) {
    const c = addressClass(host);
    if (c === "never") throw refuse("never");
    if (c !== net) throw refuse("changed");
    return host;
  }
  return pinName(host, net, lookupFn, timeoutMs, refuse);
}
async function pinName(host: string, net: SavedClass, lookupFn: LookupFn, timeoutMs: number, refuse: (why: PinRefusal) => Error): Promise<string> {
  const r = await resolveChecked(host, lookupFn, timeoutMs, (a) => addressClass(a) === net);
  if (!r.ok) {
    if (r.reason.startsWith("denied address ")) {
      if (addressClass(r.reason.slice("denied address ".length)) === "never") throw refuse("name_never");
      throw refuse("name_changed");
    }
    throw refuse("dns");
  }
  return r.ip;
}

/**
 * The request's headers: the caller's without host, cookie, connection, proxy-authorization (and `drop`), then Host the
 * URL's host (the name: the request goes to the checked IP).
 */
export function egressHeaders(init: HeadersInit | undefined, url: URL, drop: readonly string[] = []): Headers {
  const headers = new Headers(init);
  for (const h of ["host", "cookie", "connection", "proxy-authorization", ...drop]) headers.delete(h);
  headers.set("host", url.host);
  return headers;
}
/** The URL the connecting fetch gets: the checked IP (IPv6 in brackets) and port, the request's path and query. */
export const pinnedTarget = (url: URL, ip: string, port: number) => `${url.protocol}//${isIP(ip) === 6 ? `[${ip}]` : ip}:${port}${url.pathname}${url.search}`;
/** TLS serverName the name (the certificate is checked against it); nothing for an IP literal. */
export const tlsName = (host: string): { tls?: { serverName: string } } => (isIP(host) ? {} : { tls: { serverName: host } });
