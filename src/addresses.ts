// The address rules (Stage 6.3l, D348: moved out of src/netproxy.ts, the sandbox's egress proxy, gone since Stage 6.4d,
// D351): which addresses are denied, their classes, and one checked resolution.
// - Denied: loopback, private, CGNAT (incl. Tailscale), link-local, multicast/reserved/broadcast (224.0.0.0+), unspecified,
//   documentation/benchmark ranges, IPv6 ULA/link-local/site-local/multicast, IPv4-mapped/compatible, NAT64 and 6to4
//   with a denied embedded IPv4 (local-use NAT64 64:ff9b:1::/48 and Teredo always), discard-only 100::/64, ORCHIDv2
//   2001:10::/28, documentation 2001:db8::/32 and 3fff::/20, and this box's own addresses (isDeniedAddress).
// - addressClass sorts what isDeniedAddress denies into loopback / tailnet / private / never (public is exactly what
//   the proxy allows); resolveChecked resolves a name once and checks every address (`allow`: default the proxy's).
// Users: the server's own egress (src/egress.ts: remote MCP, src/mcp/fetch.ts; the OpenAI-compatible endpoints,
// src/endpoints.ts) and the MCP settings (src/mcp/config.ts). Imports node's only.
import { lookup } from "node:dns/promises";
import net from "node:net";
import { networkInterfaces } from "node:os";

const V4_DENY: Array<[string, number]> = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15],
  ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3], // 224/4 multicast + 240/4 reserved + 255.255.255.255
];
const v4int = (ip: string) => ip.split(".").reduce((a, o) => a * 256 + Number(o), 0);
const V4_RANGES = V4_DENY.map(([base, bits]) => ({ base: v4int(base), size: 2 ** (32 - bits) }));

function v4Denied(ip: string): boolean {
  const n = v4int(ip);
  return V4_RANGES.some((r) => n >= r.base && n < r.base + r.size);
}

/** 8 hextets of an IPv6 address (handles "::" and a trailing dotted IPv4). */
export function v6Words(ip: string): number[] | undefined {
  let s = ip.split("%")[0].toLowerCase();
  const m = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (m) {
    const n = v4int(m[1]);
    s = s.slice(0, -m[1].length) + `${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`;
  }
  const [head, tail] = s.includes("::") ? s.split("::") : [s, undefined];
  const h = head ? head.split(":") : [];
  const t = tail !== undefined ? (tail ? tail.split(":") : []) : [];
  const fill = tail !== undefined ? 8 - h.length - t.length : 0;
  const words = [...h, ...Array(Math.max(fill, 0)).fill("0"), ...t].map((x) => parseInt(x, 16));
  return words.length === 8 && words.every((w) => Number.isInteger(w) && w >= 0 && w <= 0xffff) ? words : undefined;
}
const v4FromWords = (hi: number, lo: number) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;

/**
 * (Stage 10.6g, D523) A link-local address (fe80::/10, 169.254/16): it names a machine on one link only, so the same
 * address on another interface is another machine (macOS gives lo0 fe80::1%lo0; a LAN router is often fe80::1 too).
 * Never one of this box's own: the zone is not part of the own set's key, and with it there fe80::1 was "loopback".
 */
function isLinkLocal(ip: string): boolean {
  const fam = net.isIP(ip);
  if (fam === 4) return ip.startsWith("169.254.");
  const w = fam === 6 ? v6Words(ip) : undefined;
  return !!w && (w[0] & 0xffc0) === 0xfe80;
}

let ownAddresses = new Set<string>();
let ownLinkLocal = new Set<string>();
/**
 * This box's own interface addresses (public and private, link-local ones left out: isLinkLocal), detected locally at
 * startup. `ifaces`: os.networkInterfaces()'s answer (tests give another machine's). Its link-local ones are kept apart
 * (isOwnLinkLocal, Stage 10.6m): never own (no class of their own), only where "a service of this box" is asked.
 */
export function refreshOwnAddresses(ifaces: ReturnType<typeof networkInterfaces> = networkInterfaces()): string[] {
  const out = new Set<string>(), linkLocal = new Set<string>();
  for (const list of Object.values(ifaces)) for (const a of list ?? []) {
    const ip = a.address.split("%")[0].toLowerCase();
    (isLinkLocal(ip) ? linkLocal : out).add(ip);
  }
  ownAddresses = out;
  ownLinkLocal = linkLocal;
  return [...out];
}
/**
 * (Stage 10.6m, SR6 S1) Whether `ip` is a link-local address one of this box's interfaces has (zone left out, as the
 * own set keys it). Not an own address (D523: its class stays "never", nothing connects to it): only for a provider
 * base URL written with one, whose port is then a service of this box (src/mcp/fetch.ts selfTargets). The zone is not
 * part of the key, so another machine's fe80::1 on another link reads as this box's lo0 fe80::1: a port refused more,
 * never one let through.
 */
export function isOwnLinkLocal(ip: string): boolean {
  return net.isIP(ip.split("%")[0]) !== 0 && ownLinkLocal.has(ip.split("%")[0].toLowerCase());
}
refreshOwnAddresses();

export function isDeniedAddress(ip: string): boolean {
  if (net.isIP(ip) === 0) return true;
  if (ownAddresses.has(ip.split("%")[0].toLowerCase())) return true;
  return deniedByRange(ip);
}
/** isDeniedAddress without this box's own addresses: the ranges alone. */
function deniedByRange(ip: string): boolean {
  const fam = net.isIP(ip);
  if (fam === 0) return true;
  if (fam === 4) return v4Denied(ip);
  const w = v6Words(ip);
  if (!w) return true;
  const zeros = (from: number, to: number) => w.slice(from, to).every((x) => x === 0);
  if (zeros(0, 8)) return true; // ::
  if (zeros(0, 7) && w[7] === 1) return true; // ::1
  if (zeros(0, 5) && w[5] === 0xffff) return true; // IPv4-mapped: never needed through a proxy; deny outright
  if (zeros(0, 6)) return true; // IPv4-compatible ::a.b.c.d (deprecated)
  if (w[0] === 0x64 && w[1] === 0xff9b && w[2] === 1) return true; // 64:ff9b:1::/48 local-use NAT64
  if (w[0] === 0x64 && w[1] === 0xff9b && zeros(2, 6)) return v4Denied(v4FromWords(w[6], w[7])); // NAT64 /96
  if (w[0] === 0x2002) return v4Denied(v4FromWords(w[1], w[2])); // 6to4
  if (w[0] === 0x2001 && w[1] === 0) return true; // Teredo
  if (w[0] === 0x2001 && w[1] === 0xdb8) return true; // documentation
  if (w[0] === 0x100 && zeros(1, 4)) return true; // 100::/64 discard-only
  if (w[0] === 0x2001 && (w[1] & 0xfff0) === 0x10) return true; // 2001:10::/28 ORCHID(v2), 2001:20::/28 lies outside
  if ((w[0] & 0xffff) === 0x3fff && (w[1] & 0xf000) === 0) return true; // 3fff::/20 documentation
  if ((w[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA (incl. Tailscale fd7a:...)
  if ((w[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((w[0] & 0xffc0) === 0xfec0) return true; // fec0::/10 site-local
  if ((w[0] & 0xff00) === 0xff00) return true; // multicast
  return false;
}

/** Whether `ip` is one of this box's own interface addresses (refreshOwnAddresses). */
export function isOwnAddress(ip: string): boolean {
  return ownAddresses.has(ip.split("%")[0].toLowerCase());
}

export type AddressClass = "public" | "loopback" | "tailnet" | "private" | "never";
/**
 * The class of an address for remote MCP servers (Stage 3.7e, docs/mcp-design.md §4.2). Public is exactly what
 * isDeniedAddress allows (`addressClass(ip) === "public"` <=> `!isDeniedAddress(ip)`, tests/unit-addresses.test.ts); the
 * denied rest is loopback (127/8, ::1 and this box's own addresses but link-local ones, its tailnet IP too), tailnet (100.64/10,
 * fd7a:115c:a1e0::/48), private (10/8, 172.16/12, 192.168/16, the rest of fc00::/7) or never (unspecified, link-local
 * with 169.254.169.254, multicast and reserved, documentation and benchmark ranges, IPv4-mapped and -compatible, NAT64
 * and 6to4 with a non-public IPv4 inside, Teredo, ORCHID, site-local, discard-only, and anything that is not an IP).
 */
export function addressClass(ip: string): AddressClass {
  if (net.isIP(ip) !== 0 && isOwnAddress(ip)) return "loopback";
  return rangeClass(ip);
}
/**
 * (Stage 7.6e, D399) The class by the ranges alone: what an SSH host sees an address as (an MCP server reached through
 * it, src/egress.ts classifyVia / pinVia). This box's own addresses are not loopback there: its LAN address is private,
 * its tailnet address tailnet, a public one public; 127/8 and ::1 are the host's own loopback.
 */
export function rangeClass(ip: string): AddressClass {
  if (!deniedByRange(ip)) return "public";
  const fam = net.isIP(ip);
  if (fam === 0) return "never";
  if (fam === 4) {
    const n = v4int(ip);
    const inside = (base: string, bits: number) => n >= v4int(base) && n < v4int(base) + 2 ** (32 - bits);
    if (inside("127.0.0.0", 8)) return "loopback";
    if (inside("100.64.0.0", 10)) return "tailnet";
    if (inside("10.0.0.0", 8) || inside("172.16.0.0", 12) || inside("192.168.0.0", 16)) return "private";
    return "never";
  }
  const w = v6Words(ip);
  if (!w) return "never";
  if (w.slice(0, 7).every((x) => x === 0) && w[7] === 1) return "loopback"; // ::1
  if (w[0] === 0xfd7a && w[1] === 0x115c && w[2] === 0xa1e0) return "tailnet"; // fd7a:115c:a1e0::/48
  if ((w[0] & 0xfe00) === 0xfc00) return "private"; // the rest of fc00::/7
  return "never";
}

export const DNS_TIMEOUT_MS = 5_000;

export type Resolved = { ok: true; ip: string; family: number } | { ok: false; reason: string };
/**
 * Resolve once and check every address; return the single IP to connect to. `allow` decides each address (default: what
 * the sandbox proxy allowed until 6.4d; remote MCP passes "the class the server was saved with", Stage 3.7e).
 */
export type LookupFn = (host: string, opts: { all: true; verbatim: true }) => Promise<Array<{ address: string; family: number }>>;
export async function resolveChecked(host: string, lookupFn: LookupFn = lookup as any, timeoutMs = DNS_TIMEOUT_MS, allow: (ip: string) => boolean = (ip) => !isDeniedAddress(ip)): Promise<Resolved> {
  const bare = host.replace(/^\[|\]$/g, "");
  let addrs: Array<{ address: string; family: number }>;
  if (net.isIP(bare)) addrs = [{ address: bare, family: net.isIP(bare) }];
  else {
    if (!/^[A-Za-z0-9.-]{1,253}$/.test(bare)) return { ok: false, reason: "invalid host" };
    // getaddrinfo cannot be cancelled; on timeout the late answer (or error) is discarded: it never settles this call
    // and never becomes an unhandled rejection.
    const r = await new Promise<{ addrs?: Array<{ address: string; family: number }>; reason?: string }>((resolve) => {
      let done = false;
      const timer = setTimeout(() => { done = true; resolve({ reason: "dns timeout" }); }, timeoutMs);
      lookupFn(bare, { all: true, verbatim: true }).then(
        (a) => { if (done) return; done = true; clearTimeout(timer); resolve({ addrs: a }); },
        () => { if (done) return; done = true; clearTimeout(timer); resolve({ reason: "dns failure" }); },
      );
    });
    if (!r.addrs) return { ok: false, reason: r.reason ?? "dns failure" };
    addrs = r.addrs;
  }
  if (addrs.length === 0) return { ok: false, reason: "no address" };
  const bad = addrs.find((a) => !allow(a.address));
  if (bad) return { ok: false, reason: `denied address ${bad.address}` };
  const pick = addrs.find((a) => a.family === 4) ?? addrs[0];
  return { ok: true, ip: pick.address, family: pick.family };
}
