// The renderer's address-checking SOCKS5 proxy (Stage 12.4i, D637; design .wt/notes/12.4/design-web-tools.md §4.2 B):
// every connection Obscura makes goes through it (`--proxy socks5h://127.0.0.1:<port>`, ./renderer.ts). One proxy per
// rendering, listening on 127.0.0.1:0 only while that rendering runs; its refusals and bytes are that rendering's.
//
// - Greeting: "no authentication" only. Command: CONNECT only (BIND and UDP ASSOCIATE refused).
// - The target: an IP (ATYP 1 or 4) as it is; a name (ATYP 3, what socks5h sends: the renderer never resolves names
//   itself) normalized through the URL parser (2130706433, 0x7f.1, 127.1 become their IP), then resolved ONCE here and
//   every address checked (src/addresses.ts resolveChecked with `allow`) — the connection goes to that one checked IP, so
//   a name that answers differently a second time (DNS rebinding) cannot move it.
// - `allow(ip, port)` is the same rule as the HTTP path (./limits.ts netAllows on webNet()): public addresses only on the
//   server's own run. `pass(host, port)` (the canary only, an argument, never the environment) lets one exact name:port
//   through to a given address before the rule.
// - A refusal answers 0x02 (not allowed by the ruleset) and closes; every request is in the log (its ATYP too: the
//   canary checks that names arrive as names).
// - Limits: 32 connections at once, 30 s idle per connection, 64 MiB through the proxy per rendering (then every
//   connection is cut and `over` set: the rendering is stopped).
// No address rule is copied here (docs/coding-rules.md §4).
import { createServer, connect, type Server, type Socket } from "node:net";
import { isIP } from "node:net";
import { registerListen } from "../bind.ts";
import { DNS_TIMEOUT_MS, type LookupFn, resolveChecked } from "../addresses.ts";

export type SocksLimits = { connections: number; idleMs: number; bytes: number };
export const SOCKS_LIMITS: Readonly<SocksLimits> = Object.freeze({ connections: 32, idleMs: 30_000, bytes: 64 * 1024 * 1024 });

/** One CONNECT the proxy was asked for: the target as it came (atyp 1 IPv4, 3 a name, 4 IPv6), and what became of it. */
export type SocksEntry = { atyp: 1 | 3 | 4; host: string; port: number; ip?: string; ok: boolean; why?: string };
export type SocksOptions = {
  /** Whether a connection may go to `ip` on `port`. */
  allow: (ip: string, port: number) => boolean;
  /** (the canary) An exact name and port let through to an address before `allow`. */
  pass?: (host: string, port: number) => string | undefined;
  lookup?: LookupFn;
  limits?: Partial<SocksLimits>;
  /** Called once when the byte limit is passed. */
  onOver?: () => void;
};
export type SocksProxy = {
  port: number;
  log: SocksEntry[];
  /** Bytes through the proxy, both ways. */
  bytes(): number;
  /** Whether the byte limit was passed. */
  over(): boolean;
  /** Stops listening and cuts every connection. */
  close(): Promise<void>;
};

const REPLY = { ok: 0x00, fail: 0x01, notAllowed: 0x02, unreachable: 0x04, refused: 0x05, command: 0x07, atyp: 0x08 } as const;

/** A name as the URL parser reads a host (IPv4 spellings to their IP); undefined when it is not a host. */
export function normalHost(name: string): string | undefined {
  try {
    const h = new URL(`http://${name.includes(":") && !name.startsWith("[") ? `[${name}]` : name}/`).hostname;
    return h.replace(/^\[|\]$/g, "") || undefined;
  } catch { return undefined; }
}

/** Starts a proxy on 127.0.0.1:0. */
export async function startSocks(o: SocksOptions): Promise<SocksProxy> {
  const lim = { ...SOCKS_LIMITS, ...o.limits };
  const log: SocksEntry[] = [];
  const open = new Set<Socket>();
  let bytes = 0, over = false;
  const count = (n: number) => {
    bytes += n;
    if (!over && bytes > lim.bytes) {
      over = true;
      for (const s of open) s.destroy();
      o.onOver?.();
    }
  };
  const server: Server = createServer((client) => {
    if (over) { client.destroy(); return; }
    open.add(client);
    client.on("close", () => open.delete(client));
    client.on("error", () => {});
    client.setTimeout(lim.idleMs, () => client.destroy());
    handle(client).catch(() => client.destroy());
  });
  async function handle(client: Socket): Promise<void> {
    // a reader over the client's bytes until the request is whole
    let pending = Buffer.alloc(0);
    let wake: (() => void) | undefined;
    const onData = (c: Buffer) => { count(c.length); pending = Buffer.concat([pending, c]); wake?.(); };
    client.on("data", onData);
    let ended = false;
    client.once("close", () => { ended = true; wake?.(); });
    const need = async (n: number): Promise<Buffer> => {
      while (pending.length < n) {
        if (ended || pending.length > 1024) throw new Error("short");
        await new Promise<void>((r) => { wake = r; });
        wake = undefined;
      }
      const out = pending.subarray(0, n);
      pending = pending.subarray(n);
      return out;
    };
    const reply = (code: number) => { client.end(Buffer.from([5, code, 0, 1, 0, 0, 0, 0, 0, 0])); };
    // greeting: VER 5, NMETHODS, METHODS
    const [ver, nm] = await need(2);
    if (ver !== 5) { client.destroy(); return; }
    const methods = await need(nm!);
    if (!methods.includes(0)) { client.end(Buffer.from([5, 0xff])); return; }
    client.write(Buffer.from([5, 0]));
    // request: VER CMD RSV ATYP ADDR PORT
    const [v2, cmd, , atyp] = await need(4);
    if (v2 !== 5) { client.destroy(); return; }
    let host: string;
    if (atyp === 1) host = [...(await need(4))].join(".");
    else if (atyp === 4) { const b = await need(16); host = Array.from({ length: 8 }, (_, i) => b.readUInt16BE(i * 2).toString(16)).join(":"); }
    else if (atyp === 3) { const [len] = await need(1); host = (await need(len!)).toString("latin1"); }
    else { reply(REPLY.atyp); return; }
    const port = (await need(2)).readUInt16BE(0);
    const entry: SocksEntry = { atyp: atyp as 1 | 3 | 4, host, port, ok: false };
    log.push(entry);
    if (cmd !== 1) { entry.why = cmd === 2 ? "BIND refused" : cmd === 3 ? "UDP ASSOCIATE refused" : "unknown command"; reply(REPLY.command); return; }
    const deny = (why: string, code: number = REPLY.notAllowed) => { entry.why = why; reply(code); };
    let ip: string | undefined = o.pass?.(host, port);
    if (!ip) {
      const name = normalHost(host);
      if (!name || port < 1) return deny("invalid target");
      if (isIP(name)) {
        if (!o.allow(name, port)) return deny(`denied address ${name}`);
        ip = name;
      } else {
        const r = await resolveChecked(name, o.lookup, DNS_TIMEOUT_MS, (a) => o.allow(a, port));
        if (!r.ok) return deny(r.reason);
        ip = r.ip;
      }
    }
    entry.ip = ip;
    if (over || client.destroyed) return;
    const up = connect({ host: ip, port });
    open.add(up);
    up.on("close", () => { open.delete(up); client.destroy(); });
    up.setTimeout(lim.idleMs, () => up.destroy());
    up.once("error", () => { if (!entry.ok) deny("connection failed", REPLY.refused); up.destroy(); });
    up.once("connect", () => {
      if (over) { up.destroy(); return; }
      entry.ok = true;
      client.off("data", onData);
      client.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]));
      if (pending.length) up.write(pending);
      client.on("data", (c: Buffer) => { count(c.length); if (!over) up.write(c); });
      up.on("data", (c: Buffer) => { count(c.length); if (!over) client.write(c); });
      client.on("close", () => up.destroy());
      client.on("end", () => up.end());
      up.on("end", () => client.end());
    });
  }

  await new Promise<void>((res, rej) => { server.once("error", rej); server.listen(0, "127.0.0.1", () => res()); });
  const port = (server.address() as { port: number }).port;
  const forget = registerListen(port); // (a port of this process: never an egress target)
  server.maxConnections = lim.connections; // (more at once: node closes the newcomer)
  return {
    port, log,
    bytes: () => bytes,
    over: () => over,
    close: () => new Promise<void>((res) => {
      forget();
      for (const s of open) s.destroy();
      server.close(() => res());
    }),
  };
}
