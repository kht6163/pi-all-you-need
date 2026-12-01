// Egress proxy for the sandbox. Listens ONLY on a unix socket (bind-mounted into the sandbox; never a host TCP port).
// - CONNECT host:443 (TLS tunnels) and plain-HTTP absolute-form requests to port 80. CONNECT host:80 only in proxy mode
//   (IP checks are the criterion there); in allowlist mode it is refused, because the Host header inside an opaque
//   tunnel could name a different site on the same CDN IP and bypass the hostname allowlist. Everything else is refused.
// - The target hostname is resolved ONCE here; every resolved address is checked; we connect to exactly that checked IP
//   (no second lookup, so no DNS rebinding between check and connect).
// - Plain HTTP is forced to one request per connection (Connection: close), so a redirect the client follows is a new
//   connection that is checked again. The proxy never follows redirects itself.
// - Denied: loopback, private, CGNAT (incl. Tailscale), link-local, multicast/reserved/broadcast (224.0.0.0+), unspecified,
//   documentation/benchmark ranges, IPv6 ULA/link-local/site-local/multicast, IPv4-mapped/compatible, NAT64 and 6to4
//   with a denied embedded IPv4 (local-use NAT64 64:ff9b:1::/48 and Teredo always), discard-only 100::/64, ORCHIDv2
//   2001:10::/28, documentation 2001:db8::/32 and 3fff::/20, and this box's own addresses.
// - Optional domain allowlist (allowlist mode): the hostname must match first; the IP rules above still apply; no
//   CONNECT :80 (plain http:// goes through the forward path, where Host is forced to the checked hostname).
// - Robustness: 5 s DNS timeout, 10 s absolute deadline for the request head (16 KB cumulative), upstream destroyed as
//   soon as the client goes away, generic deny messages (details, incl. resolved IPs, only in the log).
// - Plain HTTP: Host is rewritten to the target, Transfer-Encoding is refused (no chunked bodies, so TE/CL smuggling is
//   impossible), bare LF line endings are refused, exactly Content-Length body bytes are forwarded and nothing after.
// Remote MCP (Stage 3.7e, src/mcp/http.ts) shares the address rules: addressClass sorts what isDeniedAddress denies into
// loopback / tailnet / private / never (public is exactly what the proxy allows), and resolveChecked takes an `allow`.
// The address rules are src/addresses.ts's (Stage 6.3l: they stay when this proxy goes, D348); exported again here.
import { chmodSync, existsSync, readFileSync, rmSync, statSync } from "node:fs";
import net from "node:net";
import { resolveChecked } from "./addresses.ts";
import { maskClip } from "./mask.ts";
export { addressClass, DNS_TIMEOUT_MS, isDeniedAddress, isOwnAddress, refreshOwnAddresses, resolveChecked, v6Words } from "./addresses.ts"; // the address rules (Stage 6.3l)
export type { AddressClass, LookupFn, Resolved } from "./addresses.ts";

export const HEAD_DEADLINE_MS = 10_000;
export const MAX_HEAD_BYTES = 16 * 1024;

export type ProxyLog = (line: string) => void;

/**
 * Allowlist file: one entry per line; blank lines and "#" comments ignored. "example.com" matches exactly that host;
 * "*.example.com" matches any subdomain (a.example.com, a.b.example.com) but not example.com itself. Matching is
 * case-insensitive and a trailing dot ("example.com.") is ignored on both sides; IP literals cannot be allowlisted by
 * pattern (list them exactly, and the IP rules still apply). Lines that are not a host or "*.suffix" are skipped and
 * reported through `warn`. The file is re-read when it changes, so edits take effect without a restart.
 */
export function createAllowlist(file: string, warn: (line: string) => void = () => {}) {
  let stamp = "";
  let exact = new Set<string>();
  let suffixes: string[] = [];
  const load = () => {
    let st = "";
    try { const s = statSync(file); st = `${s.ino}:${s.mtimeMs}:${s.size}`; } catch {}
    if (st === stamp) return;
    stamp = st;
    exact = new Set();
    suffixes = [];
    if (!existsSync(file)) return;
    const lines = readFileSync(file, "utf8").split("\n");
    lines.forEach((raw, i) => {
      const line = raw.replace(/#.*/, "").trim().toLowerCase().replace(/\.$/, "");
      if (!line) return;
      const host = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/;
      if (line.startsWith("*.") && host.test(line.slice(2))) suffixes.push(line.slice(1)); // ".example.com"
      else if (host.test(line) || net.isIP(line.replace(/^\[|\]$/g, ""))) exact.add(line.replace(/^\[|\]$/g, ""));
      else warn(`allowlist ${file}:${i + 1}: ignoring unparseable entry ${JSON.stringify(maskClip(raw.trim(), 80))}`);
    });
  };
  return {
    allows(host: string): boolean {
      load();
      const h = host.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
      return exact.has(h) || suffixes.some((s) => h.endsWith(s) && h.length > s.length);
    },
    size() { load(); return exact.size + suffixes.length; },
  };
}

/**
 * headDeadlineMs: another head deadline than HEAD_DEADLINE_MS, for an in-process caller only (Stage 5.4e: the test's
 * own proxy); the server never passes it, and no environment variable reaches it.
 */
export type ProxyOptions = { maxConnections?: number; allowHost?: (host: string) => boolean; onDeny?: (target: string, reason: string) => void; headDeadlineMs?: number };

export function startProxy(socketPath: string, log: ProxyLog, opts: ProxyOptions = {}) {
  rmSync(socketPath, { force: true });
  const server = net.createServer({ allowHalfOpen: false }, (client) => handle(client).catch(() => client.destroy()));
  server.maxConnections = opts.maxConnections ?? 64;
  async function handle(client: net.Socket) {
    client.setTimeout(30_000, () => client.destroy());
    client.on("error", () => client.destroy());
    const head = await readHead(client, opts.headDeadlineMs ?? HEAD_DEADLINE_MS);
    if (!head) {
      if (!client.destroyed) client.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
      return;
    }
    const { headText } = head;
    // Bytes that arrive while we resolve/connect are kept (the socket keeps reading, so a disconnect is noticed).
    const early: Buffer[] = [head.rest];
    const onEarly = (chunk: Buffer) => { early.push(chunk); };
    client.on("data", onEarly);
    const takeEarly = () => { client.off("data", onEarly); return Buffer.concat(early); };
    const deny = (code: number, why: string, what: string) => {
      log(`proxy deny ${what}: ${why}`);
      // Summary for server.log: target and reason category only (no resolved addresses).
      try { opts.onDeny?.(maskClip(what, 300), why.replace(/\s+(?=[0-9a-f:.]*[.:])[0-9a-f:.]+$/i, "")); } catch {}
      const msg = code === 403 ? "destination not allowed" : "bad request";
      if (!client.destroyed) client.end(`HTTP/1.1 ${code} ${code === 403 ? "Forbidden" : "Bad Request"}\r\nContent-Type: text/plain\r\nConnection: close\r\n\r\npiayn proxy: ${msg}\n`);
    };
    // Every line must end in CRLF: a bare LF (or CR) is how parsers get confused into seeing different requests.
    if (/\n|\r(?!\n)/.test(headText.replace(/\r\n/g, ""))) return deny(400, "bare LF/CR in request head", "request");
    const lines = headText.split("\r\n");
    const [method, target, version, extra] = (lines[0] ?? "").split(" ");
    if (extra !== undefined || !method || !target || !/^HTTP\/1\.[01]$/.test(version ?? "")) return deny(400, "malformed request line", String(method));
    const headers = lines.slice(1);
    if (headers.some((l) => !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+:/.test(l))) return deny(400, "malformed header line", target);
    const has = (name: string) => headers.some((l) => l.toLowerCase().startsWith(`${name}:`));
    const allowedHost = (host: string) => !opts.allowHost || opts.allowHost(host);
    // Connect to the checked IP; abort if the client disappeared meanwhile, and tie both sockets' lifetimes together.
    const connectChecked = async (host: string, port: number, what: string) => {
      if (!allowedHost(host)) { deny(403, "host not in allowlist", what); return undefined; }
      const r = await resolveChecked(host);
      if (client.destroyed) return undefined;
      if (!r.ok) { deny(403, r.reason, what); return undefined; }
      const up = net.connect({ host: r.ip, port, family: r.family });
      up.setTimeout(30_000, () => up.destroy());
      up.on("error", () => { if (!client.destroyed) client.end("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n"); });
      client.on("close", () => up.destroy());
      up.on("close", () => client.destroy());
      return { up, ip: r.ip };
    };
    if (method === "CONNECT") {
      const m = /^(\[[0-9a-fA-F:.]+\]|[^:\s]+):(\d+)$/.exec(target);
      if (!m) return deny(400, "bad CONNECT target", target);
      if (m[2] === "80" && opts.allowHost) return deny(403, "CONNECT :80 refused in allowlist mode (use plain http forwarding)", target);
      if (m[2] !== "443" && m[2] !== "80") return deny(403, "CONNECT only to ports 443 and 80", target);
      const c = await connectChecked(m[1], Number(m[2]), target);
      if (!c) return;
      c.up.once("connect", () => {
        log(`proxy allow CONNECT ${target} -> ${c.ip}`);
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        const pre = takeEarly();
        if (pre.length) c.up.write(pre);
        client.setTimeout(0); c.up.setTimeout(0);
        client.pipe(c.up); c.up.pipe(client);
      });
      return;
    }
    // Plain HTTP, absolute-form only, port 80 only.
    let url: URL;
    try { url = new URL(target); } catch { return deny(400, "absolute http:// URL required", target); }
    if (url.protocol !== "http:") return deny(400, "only http:// via plain proxying (use CONNECT for https)", url.origin);
    if ((url.port || "80") !== "80") return deny(403, "plain HTTP only to port 80", url.host);
    if (has("transfer-encoding") && has("content-length")) return deny(400, "both Transfer-Encoding and Content-Length", url.host);
    if (has("transfer-encoding")) return deny(400, "Transfer-Encoding request bodies are not supported", url.host);
    const lengths = headers.filter((l) => l.toLowerCase().startsWith("content-length:")).map((l) => l.slice(15).trim());
    if (lengths.length > 1 || (lengths[0] !== undefined && !/^\d{1,12}$/.test(lengths[0]))) return deny(400, "bad Content-Length", url.host);
    const bodyLen = lengths[0] === undefined ? 0 : Number(lengths[0]);
    const c = await connectChecked(url.hostname, 80, url.host);
    if (!c) return;
    c.up.once("connect", () => {
      log(`proxy allow ${method} http://${url.host}${url.pathname} -> ${c.ip}`);
      c.up.write(upstreamHead(method, url, version!, headers), "latin1"); // the head was decoded as latin1: same bytes back
      // Forward exactly the declared body, never anything after it (no pipelined second request).
      let remaining = bodyLen;
      const forward = (chunk: Buffer) => {
        if (remaining <= 0) return;
        const part = chunk.subarray(0, remaining);
        remaining -= part.length;
        c.up.write(part);
      };
      forward(takeEarly());
      client.on("data", forward);
      c.up.pipe(client);
    });
  }
  return new Promise<net.Server>((resolve, reject) => {
    server.once("error", reject);
    server.listen(socketPath, () => { chmodSync(socketPath, 0o600); resolve(server); });
  });
}

/**
 * The head sent upstream for a plain-HTTP request: origin-form target, Host always naming the checked target (no
 * virtual-host confusion), hop-by-hop and proxy headers dropped, one request per connection.
 */
export function upstreamHead(method: string, url: URL, version: string, headers: string[]): string {
  // Headers the client lists in Connection are hop-by-hop too (RFC 9110 7.6.1) and are dropped. Content-Length is never
  // dropped: the proxy forwards exactly that many body bytes, so upstream must see the same framing.
  const listed = new Set(headers.filter((l) => /^connection\s*:/i.test(l))
    .flatMap((l) => l.slice(l.indexOf(":") + 1).split(",")).map((t) => t.trim().toLowerCase())
    .filter((t) => /^[!#$%&'*+.^_`|~0-9a-z-]+$/.test(t) && t !== "content-length"));
  const name = (l: string) => l.slice(0, Math.max(0, l.indexOf(":"))).trim().toLowerCase();
  const fwd = headers.filter((l) => !/^(host|proxy-[a-z-]+|connection|keep-alive|te|upgrade|transfer-encoding)\s*:/i.test(l) && !listed.has(name(l)));
  return `${method} ${url.pathname}${url.search} ${version}\r\nHost: ${url.host}\r\n${fwd.map((l) => `${l}\r\n`).join("")}Connection: close\r\n\r\n`;
}

/** Reads the request head: at most MAX_HEAD_BYTES in total, within `deadlineMs` (HEAD_DEADLINE_MS) of the connection (absolute). */
function readHead(sock: net.Socket, deadlineMs: number): Promise<{ headText: string; rest: Buffer } | undefined> {
  return new Promise((resolve) => {
    let buf = Buffer.alloc(0);
    const timer = setTimeout(() => { cleanup(); sock.destroy(); resolve(undefined); }, deadlineMs);
    const onData = (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk]);
      const i = buf.indexOf("\r\n\r\n");
      if (i >= 0 && i + 4 <= MAX_HEAD_BYTES) { cleanup(); resolve({ headText: buf.subarray(0, i).toString("latin1"), rest: buf.subarray(i + 4) }); }
      else if (buf.length > MAX_HEAD_BYTES) { cleanup(); resolve(undefined); }
    };
    const onEnd = () => { cleanup(); resolve(undefined); };
    const cleanup = () => { clearTimeout(timer); sock.off("data", onData); sock.off("end", onEnd); sock.off("error", onEnd); sock.off("close", onEnd); };
    sock.on("data", onData); sock.on("end", onEnd); sock.on("error", onEnd); sock.on("close", onEnd);
  });
}
