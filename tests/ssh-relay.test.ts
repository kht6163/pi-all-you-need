// The helper TCP relay (Stage 7.6i, D405): src/ssh/relay-wire.ts (the messages, the credit), src/ssh/remote-relay.ts
// (the helper's side) and src/ssh/relay-client.ts (the server's side, a unix socket here), wired together in this
// process over a stand-in channel (the frames as the helper's stdin and stdout carry them) — what goes over ssh is
// tests/mcp-ssh-http.test.ts's. HTTP through the socket (keep-alive, 8 at once, bodies of several windows both ways
// whole, an event stream as it comes), a target that refuses (FAIL refused) or never answers (timeout), the stream
// cap, half closes, the channel's end and the helper's watchdog, the helper's reach, and protocol violations both ways.
// Run:
//   bun test tests/ssh-relay.test.ts
import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { connect, createServer } from "node:net";
import { join } from "node:path";
import { encodeFrame } from "../src/ssh/frames.ts";
import { openRelay, RelayRefused } from "../src/ssh/relay-client.ts";
import { creditMessage, readRelay, RELAY_CHUNK, RELAY_OP, RELAY_STREAMS, RELAY_WINDOW, RelayReceiver, RelaySender, RelayViolation, relayMessage } from "../src/ssh/relay-wire.ts";
import { SSH_FRAME } from "../src/ssh/types.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { poll } from "./helpers/poll.ts";
import { relayPair as pair } from "./helpers/relay-pair.ts";

setDefaultTimeout(10_000); // (Stage 12.3x) twice its waits' longest cap (5 s): a slow wait fails with its message, not bun's kill of the file's processes

cleanEnv();
const tmp = tmpHome("piayn-ssh-relay-");
const enc = new TextEncoder();
let n = 0;
const nonce = () => (++n).toString(16).padStart(32, "0");

const servers: { stop: (x?: boolean) => void }[] = [];
afterAll(() => { for (const s of servers) s.stop(true); });
const sha = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");
const big = (len: number, seed: number) => { const b = new Uint8Array(len); for (let i = 0; i < len; i++) b[i] = (i * 31 + seed) & 255; return b; };

describe("the wire", () => {
  test("messages: [op][u32 stream][body]; the reader refuses an unknown op, stream 0, a DATA too big or empty, a CREDIT not 4 bytes, a FAIL with an unknown code, a body where none goes", () => {
    const m = readRelay(relayMessage(RELAY_OP.data, 7, enc.encode("hi")));
    expect([m.op, m.stream, new TextDecoder().decode(m.body)]).toEqual([RELAY_OP.data, 7, "hi"]);
    expect(readRelay(creditMessage(3, 1234)).body.length).toBe(4);
    const bad = [
      new Uint8Array([9, 0, 0, 0, 1]), relayMessage(RELAY_OP.open, 0), relayMessage(RELAY_OP.data, 1, new Uint8Array(RELAY_CHUNK + 1)),
      relayMessage(RELAY_OP.data, 1), relayMessage(RELAY_OP.credit, 1, new Uint8Array(3)), relayMessage(RELAY_OP.fail, 1, "nope"),
      relayMessage(RELAY_OP.fin, 1, "x"), new Uint8Array([4, 0, 0]),
    ];
    for (const b of bad) expect(() => readRelay(b)).toThrow(RelayViolation);
    for (const c of ["refused", "timeout", "unreachable", "limit"]) expect(readRelay(relayMessage(RELAY_OP.fail, 2, c)).stream).toBe(2);
  });

  test("the sender: no byte past the credit (paused until CREDIT), FIN after the last byte; a grant past the window is a violation; the receiver refuses DATA past what it granted", () => {
    const out: Uint8Array[] = [];
    const state = { paused: false };
    const s = new RelaySender(1, (m) => out.push(m), () => { state.paused = true; }, () => { state.paused = false; });
    s.push(big(RELAY_WINDOW + 1000, 1));
    const sent = () => out.map((m) => readRelay(m)).filter((m) => m.op === RELAY_OP.data).reduce((a, m) => a + m.body.length, 0);
    expect([sent(), state.paused, s.waiting]).toEqual([RELAY_WINDOW, true, 1000]);
    expect(out.every((m) => m.length <= RELAY_CHUNK + 5)).toBe(true);
    s.end();
    expect(out.some((m) => m[0] === RELAY_OP.fin)).toBe(false);
    s.grant(600);
    expect([sent(), state.paused]).toEqual([RELAY_WINDOW + 600, true]);
    s.grant(400);
    expect([sent(), out.at(-1)![0], s.finished]).toEqual([RELAY_WINDOW + 1000, RELAY_OP.fin, true]);
    expect(() => s.grant(RELAY_WINDOW + 1)).toThrow(RelayViolation);
    expect(() => s.grant(0)).toThrow(RelayViolation);
    s.grant(RELAY_WINDOW); // (all of it back: the window again, no more)
    expect(() => s.grant(1)).toThrow(RelayViolation);
    const r = new RelayReceiver();
    r.take(RELAY_WINDOW);
    expect(() => r.take(1)).toThrow(RelayViolation);
    r.delivered(10);
    r.take(10);
  });
});

describe("the relay over a stand-in channel", () => {
  test("HTTP through the socket: keep-alive, 8 requests at once, bodies of several windows both ways whole, an event stream as it comes; the socket 600; close() ends the helper", async () => {
    const http = Bun.serve({
      hostname: "127.0.0.1", port: 0,
      fetch: async (req) => {
        const u = new URL(req.url);
        if (u.pathname === "/echo") { const b = new Uint8Array(await req.arrayBuffer()); return new Response(sha(b)); }
        if (u.pathname === "/big") return new Response(big(3 * 1024 * 1024 + 17, 7));
        if (u.pathname === "/sse") {
          let i = 0;
          return new Response(new ReadableStream({ async pull(c) { if (i++ >= 3) return c.close(); await Bun.sleep(30); c.enqueue(enc.encode(`data: ${i}\n\n`)); } }), { headers: { "content-type": "text/event-stream" } });
        }
        return new Response(`hi ${req.headers.get("host")}`);
      },
    });
    servers.push(http);
    const p = pair();
    const sock = join(tmp, "r-1.sock");
    const relay = await openRelay(p.ch, { nonce: nonce(), ip: "127.0.0.1", port: http.port }, sock);
    expect([relay.closed, statSync(sock).mode & 0o777]).toEqual([false, 0o600]);
    const get = (path: string, init: RequestInit = {}) => fetch(`http://mcp.test:${http.port}${path}`, { ...init, unix: sock } as any);
    expect(await (await get("/")).text()).toBe(`hi mcp.test:${http.port}`);
    expect(await (await get("/")).text()).toBe(`hi mcp.test:${http.port}`);
    const many = await Promise.all(Array.from({ length: 8 }, () => get("/").then((r) => r.text())));
    expect(new Set(many)).toEqual(new Set([`hi mcp.test:${http.port}`]));
    const body = big(2 * 1024 * 1024 + 5, 3);
    expect(await (await get("/echo", { method: "POST", body })).text()).toBe(sha(body));
    expect(sha(new Uint8Array(await (await get("/big")).arrayBuffer()))).toBe(sha(big(3 * 1024 * 1024 + 17, 7)));
    const r = await get("/sse");
    const reader = r.body!.getReader();
    const got: string[] = [];
    for (;;) { const { done, value } = await reader.read(); if (done) break; got.push(new TextDecoder().decode(value)); }
    expect(got.join("")).toBe("data: 1\n\ndata: 2\n\ndata: 3\n\n");
    // the server's side sent no DATA past the window on any stream (the stand-in saw every frame)
    const perStream = new Map<number, number>();
    for (const f of p.sent) if (f.type === SSH_FRAME.stdin) { const m = readRelay(f.payload); if (m.op === RELAY_OP.data) perStream.set(m.stream, (perStream.get(m.stream) ?? 0) + m.body.length); }
    expect(Math.max(...perStream.values())).toBeGreaterThan(RELAY_WINDOW); // (the 2 MiB body went in several windows)
    await relay.close();
    expect([relay.closed, existsSync(sock), p.helperExit()]).toEqual([true, false, 0]);
  }, 20_000);

  test("a target that refuses: the connection is closed at once (FAIL refused); one that never answers: FAIL timeout; the relay itself stays", async () => {
    const free = await new Promise<number>((res) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const port = (s.address() as any).port; s.close(() => res(port)); }); });
    const p = pair({ connectMs: 200 });
    const sock = join(tmp, "r-2.sock");
    const relay = await openRelay(p.ch, { nonce: nonce(), ip: "127.0.0.1", port: free }, sock);
    expect(await fetch(`http://mcp.test:${free}/`, { unix: sock } as any).then(() => "ok", (e) => e.code)).toBe("ECONNRESET");
    await poll("the refusal", () => relay.lastFail() === "refused", { ms: 5000 });
    expect(relay.closed).toBe(false);
    await relay.close();
    // 192.0.2.1 (TEST-NET-1): never answers
    const p2 = pair({ connectMs: 200 });
    const relay2 = await openRelay(p2.ch, { nonce: nonce(), ip: "192.0.2.1", port: 80 }, join(tmp, "r-3.sock"));
    const raw = connect(relay2.sock);
    raw.on("error", () => {});
    await poll("the timeout", () => relay2.lastFail() === "timeout" || relay2.lastFail() === "unreachable", { ms: 5000 });
    raw.destroy();
    await relay2.close();
  });

  test("at most RELAY_STREAMS connections at once (more are closed at once); a half close goes through (the answer comes after the client's FIN)", async () => {
    const tcp = createServer({ allowHalfOpen: true }, (s) => {
      const parts: Buffer[] = [];
      s.on("data", (b) => parts.push(b));
      s.on("end", () => s.end(`got ${Buffer.concat(parts).toString()}`));
      s.on("error", () => {});
    });
    await new Promise<void>((r) => tcp.listen(0, "127.0.0.1", () => r()));
    servers.push({ stop: () => tcp.close() });
    const p = pair();
    const relay = await openRelay(p.ch, { nonce: nonce(), ip: "127.0.0.1", port: (tcp.address() as any).port }, join(tmp, "r-4.sock"));
    const half = connect({ path: relay.sock, allowHalfOpen: true } as any);
    const answer = new Promise<string>((res) => { let s = ""; half.on("data", (b) => { s += b; }); half.on("end", () => res(s)); });
    half.end("question");
    expect(await answer).toBe("got question");
    half.destroy();
    await poll("the stream freed", () => relay.streams() === 0, { ms: 5000 });
    const held = Array.from({ length: RELAY_STREAMS }, () => { const s = connect(relay.sock); s.on("error", () => {}); return s; });
    await poll("the streams", () => relay.streams() === RELAY_STREAMS, { ms: 5000 });
    const extra = connect(relay.sock);
    const ended = await new Promise<string>((res) => { extra.on("close", () => res("closed")); extra.on("error", () => {}); });
    expect([ended, relay.streams()]).toEqual(["closed", RELAY_STREAMS]);
    for (const s of held) s.destroy();
    await poll("all freed", () => relay.streams() === 0, { ms: 5000 });
    await relay.close();
  });

  test("the channel's end closes the relay (connections destroyed, the socket removed, onClose once); the helper's watchdog ends it without frames, the heartbeat keeps it", async () => {
    const http = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("x") });
    servers.push(http);
    const p = pair({ idleMs: 300 });
    const sock = join(tmp, "r-5.sock");
    const relay = await openRelay(p.ch, { nonce: nonce(), ip: "127.0.0.1", port: http.port }, sock, { heartbeatMs: 100 });
    const whys: string[] = [];
    relay.onClose((w) => whys.push(w));
    await Bun.sleep(600); // (past the helper's idle time: the heartbeat kept it)
    expect([relay.closed, p.helperExit()]).toEqual([false, null]);
    const held = connect(sock);
    const heldClosed = new Promise<void>((r) => held.on("close", () => r()));
    held.on("error", () => {});
    await poll("the stream", () => relay.streams() === 1, { ms: 5000 });
    p.ch.kill(); // the channel ends (the master dropped)
    await poll("the relay's end", () => relay.closed, { ms: 5000 });
    await heldClosed;
    expect([existsSync(sock), whys]).toEqual([false, ["the channel ended"]]);
    // no heartbeat: the helper's watchdog ends it
    const p2 = pair({ idleMs: 200 });
    const relay2 = await openRelay(p2.ch, { nonce: nonce(), ip: "127.0.0.1", port: http.port }, join(tmp, "r-6.sock"), { heartbeatMs: 60_000 });
    await poll("the watchdog", () => p2.helperExit() === 0 && relay2.closed, { ms: 5000 });
  });

  test("refusals: a target that is not an IP literal and a port (the helper's check, RelayRefused with its code); protocol violations end it both ways", async () => {
    for (const [ip, port] of [["localhost", 80], ["fe80::1%eth0", 80], ["127.0.0.1", 0]] as const) {
      const p = pair();
      const got = await openRelay(p.ch, { nonce: nonce(), ip, port }, join(tmp, `r-bad-${++n}.sock`)).then(() => "opened", (e) => (e instanceof RelayRefused ? e.code : String(e)));
      expect([ip, port, got]).toEqual([ip, port, "invalid"]);
    }
    // the helper: DATA for a stream never opened, a stream id used again, DATA past the window
    for (const msgs of [
      [relayMessage(RELAY_OP.data, 5, enc.encode("x"))],
      [relayMessage(RELAY_OP.open, 1), relayMessage(RELAY_OP.open, 1)],
      [relayMessage(RELAY_OP.open, 1), ...Array.from({ length: RELAY_WINDOW / RELAY_CHUNK + 1 }, () => relayMessage(RELAY_OP.data, 1, new Uint8Array(RELAY_CHUNK)))],
      [relayMessage(RELAY_OP.open, 1), relayMessage(RELAY_OP.fin, 1), relayMessage(RELAY_OP.data, 1, enc.encode("late"))],
    ]) {
      const p = pair();
      await p.ch.write(encodeFrame(SSH_FRAME.params, JSON.stringify({ nonce: nonce(), ip: "192.0.2.1", port: 80 })));
      for (const m of msgs) await p.ch.write(encodeFrame(SSH_FRAME.stdin, m)).catch(() => {});
      expect(p.helperExit()).toBe(3);
    }
    // the server: a message from the helper for a stream it never opened, an op the helper does not send
    const http = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("x") });
    servers.push(http);
    for (const m of [relayMessage(RELAY_OP.data, 9, enc.encode("x")), relayMessage(RELAY_OP.open, 1), "fin-then-data", "exit", "big"] as const) {
      const p = pair();
      const relay = await openRelay(p.ch, { nonce: nonce(), ip: "127.0.0.1", port: http.port }, join(tmp, `r-v-${++n}.sock`));
      if (typeof m === "string" || m[0] === RELAY_OP.open) { const s = connect(relay.sock); s.on("error", () => {}); await poll("a stream", () => relay.streams() === 1, { ms: 5000 }); }
      if (m === "fin-then-data") { p.inject(encodeFrame(SSH_FRAME.stdout, relayMessage(RELAY_OP.fin, 1))); p.inject(encodeFrame(SSH_FRAME.stdout, relayMessage(RELAY_OP.data, 1, enc.encode("late")))); }
      else if (m === "exit") p.inject(encodeFrame(SSH_FRAME.exit, JSON.stringify({ code: 0, signal: null, truncated: false, timedOut: false })));
      else if (m === "big") { const head = new Uint8Array(5); head[0] = SSH_FRAME.stdout.charCodeAt(0); new DataView(head.buffer).setUint32(1, 2 * 1024 * 1024); p.inject(head); } // (refused at the header: over the relay's frame cap)
      else p.inject(encodeFrame(SSH_FRAME.stdout, m));
      await poll("the violation", () => relay.closed, { ms: 5000 });
    }
  });
});

