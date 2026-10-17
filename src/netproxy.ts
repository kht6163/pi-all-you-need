// Egress proxy for the sandbox. Listens ONLY on a unix socket (bind-mounted into the sandbox; never a host TCP port).
// - CONNECT host:443 (TLS tunnels) and plain-HTTP absolute-form requests to port 80. Everything else is refused.
// - The target hostname is resolved ONCE here; every resolved address is checked; we connect to exactly that checked IP
//   (no second lookup, so no DNS rebinding between check and connect).
// - Plain HTTP is forced to one request per connection (Connection: close), so a redirect the client follows is a new
//   connection that is checked again. The proxy never follows redirects itself.
// - Denied: loopback, private, CGNAT (incl. Tailscale), link-local, multicast/reserved/broadcast (224.0.0.0+), unspecified,
//   documentation/benchmark ranges, IPv6 ULA/link-local/site-local/multicast, IPv4-mapped/compatible, NAT64 and 6to4
//   with a denied embedded IPv4 (local-use NAT64 64:ff9b:1::/48 and Teredo always), and this box's own addresses.
import { lookup } from "node:dns/promises";
import { chmodSync, rmSync } from "node:fs";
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

let ownAddresses = new Set<string>();
/** This box's own interface addresses (public and private), detected locally at startup. */
export function refreshOwnAddresses(): string[] {
  const out = new Set<string>();
  for (const list of Object.values(networkInterfaces())) for (const a of list ?? []) out.add(a.address.split("%")[0].toLowerCase());
  ownAddresses = out;
  return [...out];
}
refreshOwnAddresses();

export function isDeniedAddress(ip: string): boolean {
  const fam = net.isIP(ip);
  if (fam === 0) return true;
  if (ownAddresses.has(ip.split("%")[0].toLowerCase())) return true;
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
  if ((w[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA (incl. Tailscale fd7a:...)
  if ((w[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((w[0] & 0xffc0) === 0xfec0) return true; // fec0::/10 site-local
  if ((w[0] & 0xff00) === 0xff00) return true; // multicast
  return false;
}

export type Resolved = { ok: true; ip: string; family: number } | { ok: false; reason: string };
/** Resolve once and check every address; return the single IP to connect to. */
export async function resolveChecked(host: string): Promise<Resolved> {
  const bare = host.replace(/^\[|\]$/g, "");
  let addrs: Array<{ address: string; family: number }>;
  if (net.isIP(bare)) addrs = [{ address: bare, family: net.isIP(bare) }];
  else {
    if (!/^[A-Za-z0-9.-]{1,253}$/.test(bare)) return { ok: false, reason: "invalid host" };
    try { addrs = await lookup(bare, { all: true, verbatim: true }); } catch { return { ok: false, reason: "dns failure" }; }
  }
  if (addrs.length === 0) return { ok: false, reason: "no address" };
  const bad = addrs.find((a) => isDeniedAddress(a.address));
  if (bad) return { ok: false, reason: `denied address ${bad.address}` };
  const pick = addrs.find((a) => a.family === 4) ?? addrs[0];
  return { ok: true, ip: pick.address, family: pick.family };
}

export type ProxyLog = (line: string) => void;

export function startProxy(socketPath: string, log: ProxyLog, opts: { maxConnections?: number } = {}) {
  rmSync(socketPath, { force: true });
  const server = net.createServer({ allowHalfOpen: false }, (client) => handle(client).catch(() => client.destroy()));
  server.maxConnections = opts.maxConnections ?? 64;
  async function handle(client: net.Socket) {
    client.setTimeout(30_000, () => client.destroy());
    const head = await readHead(client);
    if (!head) return client.destroy();
    const { headText, rest } = head;
    const lines = headText.split("\r\n");
    const [method, target, version] = (lines[0] ?? "").split(" ");
    const deny = (code: number, why: string, what: string) => {
      log(`proxy deny ${what}: ${why}`);
      client.end(`HTTP/1.1 ${code} ${code === 403 ? "Forbidden" : "Bad Request"}\r\nContent-Type: text/plain\r\nConnection: close\r\n\r\npiayn proxy: ${why}\n`);
    };
    if (!version?.startsWith("HTTP/1.")) return deny(400, "not HTTP/1.x", String(method));
    if (method === "CONNECT") {
      const m = /^(\[[0-9a-fA-F:.]+\]|[^:\s]+):(\d+)$/.exec(target ?? "");
      if (!m) return deny(400, "bad CONNECT target", String(target));
      if (m[2] !== "443") return deny(403, "CONNECT only to port 443", String(target));
      const r = await resolveChecked(m[1]);
      if (!r.ok) return deny(403, r.reason, String(target));
      const up = net.connect({ host: r.ip, port: 443, family: r.family });
      up.setTimeout(30_000, () => up.destroy());
      up.once("connect", () => {
        log(`proxy allow CONNECT ${target} -> ${r.ip}`);
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (rest.length) up.write(rest);
        client.setTimeout(0); up.setTimeout(0);
        client.pipe(up); up.pipe(client);
      });
      up.on("error", () => { if (!client.destroyed) client.end("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n"); });
      client.on("error", () => up.destroy());
      client.on("close", () => up.destroy());
      up.on("close", () => client.destroy());
      return;
    }
    // Plain HTTP, absolute-form only, port 80 only.
    let url: URL;
    try { url = new URL(target ?? ""); } catch { return deny(400, "absolute http:// URL required", String(target)); }
    if (url.protocol !== "http:") return deny(400, "only http:// via plain proxying (use CONNECT for https)", url.origin);
    if ((url.port || "80") !== "80") return deny(403, "plain HTTP only to port 80", url.host);
    const r = await resolveChecked(url.hostname);
    if (!r.ok) return deny(403, r.reason, url.host);
    const headers = lines.slice(1).filter((l) => l && !/^(proxy-[a-z-]+|connection|keep-alive)\s*:/i.test(l));
    if (!headers.some((l) => /^host\s*:/i.test(l))) headers.unshift(`Host: ${url.host}`);
    const up = net.connect({ host: r.ip, port: 80, family: r.family });
    up.setTimeout(30_000, () => up.destroy());
    up.once("connect", () => {
      log(`proxy allow ${method} http://${url.host}${url.pathname} -> ${r.ip}`);
      up.write(`${method} ${url.pathname}${url.search} ${version}\r\n${headers.join("\r\n")}\r\nConnection: close\r\n\r\n`);
      if (rest.length) up.write(rest);
      client.pipe(up); up.pipe(client);
    });
    up.on("error", () => { if (!client.destroyed) client.end("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n"); });
    client.on("error", () => up.destroy());
    client.on("close", () => up.destroy());
    up.on("close", () => client.destroy());
  }
  return new Promise<net.Server>((resolve, reject) => {
    server.once("error", reject);
    server.listen(socketPath, () => { chmodSync(socketPath, 0o600); resolve(server); });
  });
}

function readHead(sock: net.Socket): Promise<{ headText: string; rest: Buffer } | undefined> {
  return new Promise((resolve) => {
    let buf = Buffer.alloc(0);
    const onData = (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk]);
      const i = buf.indexOf("\r\n\r\n");
      if (i >= 0) { cleanup(); resolve({ headText: buf.subarray(0, i).toString("latin1"), rest: buf.subarray(i + 4) }); }
      else if (buf.length > 16384) { cleanup(); resolve(undefined); }
    };
    const onEnd = () => { cleanup(); resolve(undefined); };
    const cleanup = () => { sock.off("data", onData); sock.off("end", onEnd); sock.off("error", onEnd); };
    sock.on("data", onData); sock.on("end", onEnd); sock.on("error", onEnd);
  });
}
