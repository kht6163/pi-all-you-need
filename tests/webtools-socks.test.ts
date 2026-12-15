// The renderer's SOCKS5 proxy (Stage 12.4i, D637; design §4.2 B, §7.3): unit tests with an injected lookup and a
// loopback echo server — no renderer, no internet. DNS rebinding (a name resolved once, the checked IP the only one
// connected; a second answer that moved is refused), one denied address refuses the name, IPv4 spellings, ATYP 1/3/4,
// BIND / UDP ASSOCIATE / authentication refused, the byte and idle limits, the log.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { connect, createServer, type Server, type Socket } from "node:net";
import { isDeniedAddress } from "../src/addresses.ts";
import { normalHost, startSocks, type SocksProxy } from "../src/webtools/socks.ts";

let server: Server;
const echo = { port: 0 };
beforeAll(async () => {
  server = createServer((s) => { s.on("error", () => {}); s.pipe(s); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  echo.port = (server.address() as { port: number }).port;
});
afterAll(() => { server.close(); });

type Ask = { atyp: 1 | 3 | 4; host: string; port: number; cmd?: number; methods?: number[] };
/** A SOCKS5 client: the method reply's second byte, the request's reply code, and the socket (open on success). */
async function ask(proxy: number, a: Ask): Promise<{ method: number; rep?: number; sock: Socket }> {
  const sock = connect({ host: "127.0.0.1", port: proxy });
  let buf = Buffer.alloc(0), wake: (() => void) | undefined, closed = false;
  sock.on("data", (c: Buffer) => { buf = Buffer.concat([buf, c]); wake?.(); });
  sock.on("close", () => { closed = true; wake?.(); });
  sock.on("error", () => {});
  const need = async (n: number) => {
    while (buf.length < n && !closed) await new Promise<void>((r) => { wake = r; });
    const out = buf.subarray(0, n); buf = buf.subarray(n); return out;
  };
  const methods = a.methods ?? [0];
  sock.write(Buffer.from([5, methods.length, ...methods]));
  const m = await need(2);
  if (m[1] !== 0) return { method: m[1] ?? -1, sock };
  let addr: number[];
  if (a.atyp === 1) addr = a.host.split(".").map(Number);
  else if (a.atyp === 3) addr = [a.host.length, ...Buffer.from(a.host, "latin1")];
  else { const w = a.host === "::1" ? [0, 0, 0, 0, 0, 0, 0, 1] : [0, 0, 0, 0, 0, 0xffff, 0x7f00, 1]; addr = w.flatMap((x) => [x >> 8, x & 255]); }
  sock.write(Buffer.from([5, a.cmd ?? 1, 0, a.atyp, ...addr, a.port >> 8, a.port & 255]));
  const r = await need(10);
  const out = { method: 0, sock, ...(r.length >= 2 ? { rep: r[1] } : {}) };
  // (what is left after the reply: the echo's bytes come next)
  (sock as any).rest = () => buf;
  (sock as any).need = need;
  return out;
}
const echoed = async (sock: Socket, text: string) => {
  sock.write(text);
  return (await (sock as any).need(text.length)).toString();
};

describe("the SOCKS5 proxy", () => {
  test("a name is resolved once, the checked IP is the one connected; a second answer that moved (rebinding) is refused", async () => {
    let n = 0;
    const answers = [[{ address: "127.0.0.1", family: 4 }], [{ address: "10.1.2.3", family: 4 }]];
    const proxy = await startSocks({ allow: (ip, port) => ip === "127.0.0.1" && port === echo.port, lookup: async () => answers[Math.min(n++, 1)]! });
    try {
      const a = await ask(proxy.port, { atyp: 3, host: "rebind.test", port: echo.port });
      expect(a.rep).toBe(0);
      expect(await echoed(a.sock, "hello")).toBe("hello");
      a.sock.destroy();
      const b = await ask(proxy.port, { atyp: 3, host: "rebind.test", port: echo.port });
      expect(b.rep).toBe(2);
      b.sock.destroy();
      expect(n).toBe(2); // once per CONNECT
      expect(proxy.log.map((e) => [e.atyp, e.host, e.ip, e.ok])).toEqual([[3, "rebind.test", "127.0.0.1", true], [3, "rebind.test", undefined, false]]);
      expect(proxy.log[1]!.why).toBe("denied address 10.1.2.3");
    } finally { await proxy.close(); }
  });

  test("one denied address among a name's refuses it; IPv4 spellings are their IP; ATYP 1 and 4", async () => {
    const pub = (ip: string) => !isDeniedAddress(ip);
    const proxy = await startSocks({ allow: pub, lookup: async () => [{ address: "93.184.216.34", family: 4 }, { address: "192.168.0.9", family: 4 }] });
    try {
      for (const [atyp, host] of [[3, "mixed.test"], [3, "2130706433"], [3, "0x7f.1"], [3, "127.1"], [3, "localhost"], [1, "127.0.0.1"], [4, "::1"], [4, "::ffff:127.0.0.1"]] as const) {
        const r = await ask(proxy.port, { atyp, host, port: echo.port });
        expect([host, r.rep]).toEqual([host, 2]);
        r.sock.destroy();
      }
      expect(proxy.log.map((e) => e.why)).toEqual([
        "denied address 192.168.0.9", "denied address 127.0.0.1", "denied address 127.0.0.1", "denied address 127.0.0.1",
        "denied address 192.168.0.9", "denied address 127.0.0.1", "denied address ::1", "denied address ::ffff:7f00:1",
      ]);
      expect(proxy.log.every((e) => !e.ok)).toBe(true);
      expect(normalHost("0x7f.0.0.1")).toBe("127.0.0.1");
    } finally { await proxy.close(); }
  });

  test("BIND, UDP ASSOCIATE and authentication are refused", async () => {
    const proxy = await startSocks({ allow: () => true });
    try {
      for (const cmd of [2, 3]) {
        const r = await ask(proxy.port, { atyp: 1, host: "127.0.0.1", port: echo.port, cmd });
        expect(r.rep).toBe(7);
        r.sock.destroy();
      }
      const auth = await ask(proxy.port, { atyp: 1, host: "127.0.0.1", port: echo.port, methods: [2] });
      expect(auth.method).toBe(0xff);
      auth.sock.destroy();
      expect(proxy.log.map((e) => e.why)).toEqual(["BIND refused", "UDP ASSOCIATE refused"]);
    } finally { await proxy.close(); }
  });

  test("the byte limit cuts every connection and says so; an idle connection is closed", async () => {
    let over = 0;
    const proxy: SocksProxy = await startSocks({ allow: () => true, limits: { bytes: 4096, idleMs: 300 }, onOver: () => over++ });
    try {
      const a = await ask(proxy.port, { atyp: 1, host: "127.0.0.1", port: echo.port });
      expect(a.rep).toBe(0);
      const closed = new Promise<void>((r) => a.sock.on("close", () => r()));
      a.sock.write(Buffer.alloc(8192, 120));
      await closed;
      expect([proxy.over(), over]).toEqual([true, 1]);
      expect(proxy.bytes()).toBeGreaterThan(4096);
    } finally { await proxy.close(); }
    const idle = await startSocks({ allow: () => true, limits: { idleMs: 200 } });
    try {
      const b = await ask(idle.port, { atyp: 1, host: "127.0.0.1", port: echo.port });
      const t0 = Date.now();
      await new Promise<void>((r) => b.sock.on("close", () => r()));
      expect(Date.now() - t0).toBeLessThan(5000);
    } finally { await idle.close(); }
  });
});
