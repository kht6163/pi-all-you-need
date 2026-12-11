// The server's bind and address rules (Stage 5.7s8, review R8 S9: moved from src/server.ts, which exports these names
// again): where it may listen (bindRefusal: loopback and Tailscale literals, or PIAYN_ALLOW_HOST's one IP with a login),
// the spellings of an address (IPv6 hextets, a wildcard, the canonical form, a peer's class), a Host header's form, and
// a port checked before the agent opens.
import { isIP } from "node:net";
import type { AuthMode } from "./serve-settings.ts"; // (Stage 10.6ad: bin/piayn.ts checks the address with this file alone)

/** "http://host:port" with IPv6 literals bracketed. */
export const originFor = (scheme: string, host: string, port: number) => `${scheme}://${host.includes(":") ? `[${host}]` : host}:${port}`;

/** The 8 hextets of an IPv6 address (zone id dropped, embedded dotted IPv4 converted), or undefined if not IPv6. */
export function ipv6Hextets(host: string): number[] | undefined {
  let h = host.trim().replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  if (isIP(h) !== 6) return undefined;
  const v4 = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h);
  if (v4) {
    const [a, b, c, d] = v4.slice(1).map(Number);
    h = h.slice(0, -v4[0].length) + `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head, tail] = h.includes("::") ? h.split("::") : [h, undefined];
  const hs = (x: string) => (x ? x.split(":").map((p) => parseInt(p, 16)) : []);
  const a = hs(head), b = tail === undefined ? [] : hs(tail);
  const out = tail === undefined ? a : [...a, ...new Array(8 - a.length - b.length).fill(0), ...b];
  return out.length === 8 && out.every((n) => Number.isInteger(n) && n >= 0 && n <= 0xffff) ? out : undefined;
}

/** Canonical spelling for comparing bind addresses (IPv6 fully expanded, lowercase; anything else trimmed). */
export function canonicalHost(host: string): string {
  const v6 = ipv6Hextets(host);
  return v6 ? v6.map((n) => n.toString(16)).join(":") : host.trim().toLowerCase();
}

/**
 * True for addresses that bind every interface: "", "*", "0", "0.0.0", "0x0", 0.0.0.0, and every IPv6 spelling of the
 * unspecified address or of 0.0.0.0 mapped/compatible/translated (::, [::], ::0, 0:0:…:0, ::ffff:0.0.0.0, ::ffff:0:0,
 * 0:0:0:0:0:ffff:0:0, ::0.0.0.0, ::ffff:0:0:0, with or without a zone id).
 */
export function isWildcardHost(host: string): boolean {
  const h = host.trim().replace(/^\[|\]$/g, "");
  if (h === "" || h.includes("*")) return true;
  // inet_aton spellings of 0.0.0.0 that getaddrinfo accepts: "0", "0.0.0", "00", "0x0", "0.0x0.0.0"
  if (/^(0x0*|0+)(\.(0x0*|0+)){0,3}$/i.test(h)) return true;
  if (isIP(h) === 4) return h.split(".").every((o) => Number(o) === 0);
  const v6 = ipv6Hextets(h);
  if (v6) {
    // all zero, except possibly one 0xffff marker (IPv4-mapped at index 5, IPv4-translated at index 4)
    const nonZero = v6.map((n, i) => [n, i]).filter(([n]) => n !== 0);
    return nonZero.length === 0 || (nonZero.length === 1 && nonZero[0][0] === 0xffff && (nonZero[0][1] === 4 || nonZero[0][1] === 5));
  }
  return /^[0:.]+$/.test(h.replace(/%.*$/, "")) && h.includes(":"); // anything else made only of zeros and colons
}

/** The 4 octets of an IPv4 literal, or of an IPv4-mapped IPv6 address (::ffff:a.b.c.d / ::ffff:x:y) when allowMapped. */
function ipv4Octets(host: string, allowMapped: boolean): number[] | undefined {
  const h = host.trim().replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  if (isIP(h) === 4) return h.split(".").map(Number);
  const v6 = ipv6Hextets(h);
  if (allowMapped && v6 && v6.slice(0, 5).every((n) => n === 0) && v6[5] === 0xffff) return [v6[6] >> 8, v6[6] & 255, v6[7] >> 8, v6[7] & 255];
  return undefined;
}
/**
 * "loopback" (127.0.0.0/8, ::1), "tailscale" (100.64.0.0/10, fd7a:115c:a1e0::/48) or undefined for any other address
 * or a non-literal. IPv4-mapped IPv6 spellings count as their IPv4 address only when allowMapped (peer addresses).
 */
export function addrClass(host: string, allowMapped = true): "loopback" | "tailscale" | undefined {
  const v4 = ipv4Octets(host, allowMapped);
  if (v4) return v4[0] === 127 ? "loopback" : v4[0] === 100 && (v4[1] & 0xc0) === 64 ? "tailscale" : undefined;
  const v6 = ipv6Hextets(host);
  if (!v6) return undefined;
  if (v6.slice(0, 7).every((n) => n === 0) && v6[7] === 1) return "loopback";
  if (v6[0] === 0xfd7a && v6[1] === 0x115c && v6[2] === 0xa1e0) return "tailscale";
  return undefined;
}
/** A short description of why an address is not loopback/Tailscale (for the refusal message). */
function addrKind(host: string): string {
  const v4 = ipv4Octets(host, false);
  if (v4) {
    const [a, b] = v4;
    if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return "a private LAN address";
    if (a === 169 && b === 254) return "a link-local address";
    if (a === 100 && (b & 0xc0) === 64) return "a Tailscale address";
    return "a public or non-local address";
  }
  const v6 = ipv6Hextets(host);
  if (v6) {
    if (v6.slice(0, 5).every((n) => n === 0) && v6[5] === 0xffff) return "an IPv4-mapped IPv6 address (use the plain IPv4 address)";
    if ((v6[0] & 0xfe00) === 0xfc00) return "a unique-local (private) IPv6 address outside Tailscale's fd7a:115c:a1e0::/48";
    if ((v6[0] & 0xffc0) === 0xfe80) return "a link-local IPv6 address";
    return "a public or non-local IPv6 address";
  }
  return "not an IP literal";
}
/**
 * Bind policy. --auth off: only loopback (127.0.0.0/8, ::1, "localhost") or Tailscale (100.64.0.0/10,
 * fd7a:115c:a1e0::/48) literals; every hostname other than "localhost" is refused (no DNS lookup: a name could resolve
 * differently later). --auth token: the same loopback / Tailscale literals (any Tailscale address, not one fixed IP),
 * or the one IP named by PIAYN_ALLOW_HOST. Wildcards are refused in both modes. Returns the refusal message, or undefined if allowed.
 */
export function bindRefusal(host: string, mode: AuthMode, extra = (process.env.PIAYN_ALLOW_HOST ?? "").trim()): string | undefined {
  if (isWildcardHost(host)) return `refusing to bind ${host || "(empty)"}: that binds all interfaces (never 0.0.0.0)`;
  // 1.9a R3: whitespace or an IPv6 zone ("%eth0") would otherwise reach URL building at startup and crash there.
  if (/\s/.test(host)) return `refusing to bind ${JSON.stringify(host)}: the address contains whitespace`;
  if (host.includes("%")) return `refusing to bind ${host}: IPv6 zone ids (%iface) are not accepted; bind a loopback or Tailscale address (or a specific IP with --auth token)`;
  if (extra && isWildcardHost(extra)) return `PIAYN_ALLOW_HOST=${extra} is a wildcard address; name one specific IP`;
  if (mode === "off") {
    const h = host.trim().replace(/^\[|\]$/g, "");
    if (h.toLowerCase() === "localhost" || addrClass(h, false)) return undefined;
    const why = isIP(h.replace(/%.*$/, "")) ? addrKind(h) : "a hostname (only IP literals and \"localhost\" are accepted with auth off; names are not resolved)";
    return `refusing to bind ${host} without login (auth off): ${why}. Auth off only binds loopback (127.0.0.0/8, ::1, localhost) or Tailscale (100.64.0.0/10, fd7a:115c:a1e0::/48) addresses; to serve any other address use --auth token (PIAYN_AUTH=token) with a login token`;
  }
  const h = host.trim().replace(/^\[|\]$/g, "");
  if (h.toLowerCase() !== "localhost" && !addrClass(h, false) && (!extra || canonicalHost(host) !== canonicalHost(extra))) {
    return `refusing to bind ${host}: use a loopback (127.0.0.1, ::1, localhost) or Tailscale (100.64.0.0/10, fd7a:115c:a1e0::/48) address (never 0.0.0.0); another specific IP needs PIAYN_ALLOW_HOST=<that IP>`;
  }
  return undefined;
}
/** Normalized "host[:port]" of a Host header value or allowlist entry (lowercase; default port 80 dropped), or undefined. */
export function normHostPort(v: string, defaultPort?: number): string | undefined {
  const t = v.trim();
  if (!t || /[\/@?#\s*]/.test(t)) return undefined;
  try {
    const u = new URL(`http://${t}`);
    if (u.username || u.password || u.pathname !== "/") return undefined;
    if (!u.port && defaultPort !== undefined && !/:\d+$/.test(t)) u.port = String(defaultPort);
    return u.host;
  } catch { return undefined; }
}

/**
 * Host allowlist (every request; DNS-rebinding guard) and Origin allowlist (state-changing requests, and any request that
 * carries an Origin): the bound host:port; with a loopback bind also localhost / 127.0.0.1 / [::1] on that port; the
 * --allowed-host / PIAYN_ALLOWED_HOSTS names (`extraHosts`, normHostPort's); the hosts of PIAYN_ALLOWED_ORIGINS. Throws
 * for an entry of `allowedOrigins` that is not an origin (bin/piayn.ts asks first: exit 2). (Stage 11.9l, D595: out of
 * src/server.ts, so the starting server's answer (src/early-listen.ts) checks the Host as the server does.)
 */
export function hostRules(o: { host: string; port: number; extraHosts: string[]; allowedOrigins: string[] }): { hosts: Set<string>; origins: Set<string> } {
  const bindHosts = [o.host.replace(/^\[|\]$/g, "")];
  if (o.host.toLowerCase() === "localhost" || addrClass(o.host, false) === "loopback") bindHosts.push("localhost", "127.0.0.1", "::1");
  const hosts = new Set<string>([...bindHosts.map((h) => new URL(originFor("http", h, o.port)).host), ...o.extraHosts]);
  const origins = new Set<string>();
  for (const h of hosts) for (const scheme of ["http", "https"]) origins.add(new URL(`${scheme}://${h}`).origin);
  for (const x of o.allowedOrigins) { try { const u = new URL(x); origins.add(u.origin); hosts.add(u.host); } catch { throw new Error(`PIAYN_ALLOWED_ORIGINS entry "${x}" is not an origin`); } }
  return { hosts, origins };
}

/** The port is taken (EADDRINUSE): `piayn serve` exits 4 with this message. */
export class PortInUse extends Error {}
/**
 * A clear error for a failed listen: PortInUse for EADDRINUSE, else the code and Bun's message. (Stage 11.9n) Bun.serve's
 * failure carries no errno on macOS and Windows: every cause is "EADDRINUSE", errno 0, "Is port N in use?" (Bun 1.4.3;
 * oven-sh/bun#30363) — on Linux a port in use is so too. Such an error is checked by binding host:port once with
 * Bun.listen, which names the real errno, and letting go at once; if that bind works the cause is unknown: not PortInUse.
 */
export function listenError(e: any, host: string, port: number, probe = true): Error {
  if (probe && e?.code === "EADDRINUSE" && !e.errno && port) {
    try { Bun.listen({ hostname: host, port, socket: { data() {} } }).stop(true); } catch (p) { return listenError(p, host, port, false); }
    return listenError({ message: e.message }, host, port, false);
  }
  if (e?.code === "EADDRINUSE") return new PortInUse(`port ${port} on ${host} is already in use (is piayn already running? pick another with --port)`);
  return new Error(`could not listen on ${host}:${port}: ${[e?.code, e?.message ?? String(e)].filter(Boolean).join(" ")}`);
}
// ---- the listen registry (Stage 10.5c, D514; plan A §1.2, inventory B9)
// The TCP ports this process listens on, as the code that listens says so: what a remote MCP server or an
// OpenAI-compatible endpoint may never be (src/mcp/fetch.ts ownListenPorts -> selfTargets, mcp_self_target /
// ep_self_target). It replaced reading Linux's per-process socket table (macOS has none, so piayn's own
// port was not refused there). Every TCP listen in src/ registers here (tests/bounds-c2.test.ts reads src/ for them):
// the server's own port by src/early-listen.ts openEarly right after its Bun.serve (Stage 11.9l; checkPort's probe
// before); others with registerListen right after their listen. A listen inside a library of this process is not seen (none today).
const listening = new Map<number, number>();
/** Records a port this process listens on; the function returned forgets it again (call it when the socket closes). */
export function registerListen(port: number): () => void {
  if (!(Number.isInteger(port) && port > 0 && port < 65536)) return () => {};
  listening.set(port, (listening.get(port) ?? 0) + 1);
  let done = false;
  return () => {
    if (done) return;
    done = true;
    const n = (listening.get(port) ?? 1) - 1;
    if (n > 0) listening.set(port, n); else listening.delete(port);
  };
}
/** The ports this process listens on (registerListen's). */
export const listenPorts = (): number[] => [...listening.keys()];
