// An HTTP MCP server only an SSH host reaches (Stage 7.6e, D398, D399; Stage 7.6i, D405): src/mcp/fetch.ts's `via` route
// (the connection through a unix socket here, the host's checks), src/mcp/ssh-http.ts (the "ssh-http" kind: the host's
// resolve, the class and self target through it, the helper's reach, the master's forward, and the helper's relay when
// the host's sshd refuses forwardings) and its glue (src/mcp/ssh-http-deps.ts, the routes' save classified by the host,
// the manager's host side). Nothing here reaches the network: the MCP servers are loopback fakes, the host is the fake
// ssh (tests/fixtures/fake-ssh: its "remote" is this machine, which runs the real helper bundle) or the private sshd
// (skipped without one). Run:
//   bun test tests/mcp-ssh-http.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/client";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { refreshOwnAddresses } from "../src/addresses.ts";
import { registerMcpRoutes } from "../src/features/mcp.ts";
import { McpRefused } from "../src/mcp/config.ts";
import { createMcpFetch, type McpFetchOptions, type McpVia, type SelfTargets } from "../src/mcp/fetch.ts";
import { createHttpTransport } from "../src/mcp/http.ts";
import { createMcpManager } from "../src/mcp/manager.ts";
import { createSshHttpTransport, SshRoute, type SshHttpDeps } from "../src/mcp/ssh-http.ts";
import { sshHttpDeps } from "../src/mcp/ssh-http-deps.ts";
import { SshError } from "../src/ssh/errors.ts";
import { SshHosts } from "../src/ssh/hosts.ts";
import { openRelay } from "../src/ssh/relay-client.ts";
import { checkHostTarget, reachTarget } from "../src/ssh/remote-reach.ts";
import { createSshRemote, type SshRemote } from "../src/ssh/remote.ts";
import { createSshTransport, type SshTransport } from "../src/ssh/transport.ts";
import { SSH_PATHS } from "../src/ssh/types.ts";
import { cleanEnv, ROOT, tmpHome } from "./helpers/env.ts";
import { fakeMcpHttp } from "./helpers/mcp.ts";
import { poll } from "./helpers/poll.ts";
import { relayPair } from "./helpers/relay-pair.ts";
import { fakeSsh, sshEnv, type FakeSsh } from "./helpers/ssh.ts";
import { privateSshd, sshdAvailable, type PrivateSshd } from "./helpers/sshd.ts";

cleanEnv();
const tmp = tmpHome("piayn-msh-");
const noSelf = (): SelfTargets => ({ ports: new Set(), hosts: new Set() });
const code = (p: Promise<unknown>) => p.then(() => "ok", (e) => (e instanceof McpRefused ? e.code : `${e?.name}: ${e?.message}`));
const ping = (id: number | string = 1) => JSON.stringify({ jsonrpc: "2.0", id, method: "ping" });
const post = (body = ping()) => ({ method: "POST", body, headers: { "content-type": "application/json", accept: "application/json, text/event-stream" } });
const stops: (() => void)[] = [];
afterAll(() => { for (const s of stops) s(); });
let n = 0;

/** A TCP port of another process that joins every connection to `to` here (its stdin's end ends it). */
async function otherProcessPort(to: number): Promise<number> {
  const js = `const net=require("node:net");const s=net.createServer((c)=>{const u=net.connect(${to},"127.0.0.1");c.pipe(u);u.pipe(c);c.on("error",()=>u.destroy());u.on("error",()=>c.destroy());});s.listen(0,"127.0.0.1",()=>console.log(s.address().port));process.stdin.on("end",()=>process.exit(0));process.stdin.resume();`;
  const p = Bun.spawn([process.execPath, "-e", js], { stdin: "pipe", stdout: "pipe", stderr: "ignore", env: { PATH: "/usr/bin:/bin" } });
  stops.push(() => p.kill("SIGKILL"));
  const reader = (p.stdout as ReadableStream<Uint8Array>).getReader();
  let text = "";
  while (!text.includes("\n")) { const { value, done } = await reader.read(); if (done) break; text += new TextDecoder().decode(value); }
  return Number(text.trim());
}

/** A JSON-RPC answerer on a unix socket (what a forward or a relay socket reaches). */
function onSocket(answer: (req: Request) => Response | Promise<Response> = () => Response.json({ jsonrpc: "2.0", id: 1, result: {} })) {
  const sock = join(tmp, `s-${++n}.sock`);
  const seen: { url: string; host: string | null }[] = [];
  const s = Bun.serve({ unix: sock, fetch: (req) => { seen.push({ url: req.url, host: req.headers.get("host") }); return answer(req); } });
  stops.push(() => s.stop(true));
  return { sock, seen };
}
/** A route that always answers `r` and records the calls. */
function via(r: () => Promise<{ ip: string; sock: string }>, failed: McpVia["failed"] = async () => "retry") {
  const calls: string[] = [];
  const v: McpVia = {
    route: async () => { calls.push("route"); return r(); },
    failed: async (e) => { calls.push(`failed ${(e as any)?.code ?? ""}`); return failed(e); },
    ok: () => { calls.push("ok"); },
  };
  return { v, calls };
}
const mcpFetch = (o: Partial<McpFetchOptions> & Pick<McpFetchOptions, "origin" | "net">) => createMcpFetch({ callMaxMs: 60_000, env: {}, self: noSelf, ...o });

describe("the helper's reach (src/ssh/remote-reach.ts, in this process)", () => {
  test("an open port: reached, with this host's addresses; a closed one: refused; one that never answers: timeout; the target's check", async () => {
    const http = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("x") });
    stops.push(() => http.stop(true));
    const ok = await reachTarget({ ip: "127.0.0.1", port: http.port });
    expect([ok.reached, ok.addresses.includes("127.0.0.1"), ok.addresses.every((a) => !a.includes("%"))]).toEqual([true, true, true]);
    const free = await new Promise<number>((res) => { const s = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() }); const p = s.port; s.stop(true); res(p); });
    expect(await reachTarget({ ip: "127.0.0.1", port: free })).toMatchObject({ reached: false, code: "refused" });
    expect(await reachTarget({ ip: "192.0.2.1", port: 80 }, 100)).toMatchObject({ reached: false });
    for (const p of [{ ip: "localhost", port: 80 }, { ip: "fe80::1%eth0", port: 80 }, { ip: "127.0.0.1", port: 0 }, { ip: "127.0.0.1", port: 1.5 }, null]) expect(checkHostTarget(p).ok).toBe(false);
    expect(checkHostTarget({ ip: "::1", port: 65535 })).toEqual({ ok: true, value: { ip: "::1", port: 65535 } });
  });
});

describe("createMcpFetch's via route (Stage 7.6e)", () => {
  test("the request goes to the route's socket: Host the URL's, no resolve here; ok() after an answer; the test-only limit still holds", async () => {
    const s = onSocket();
    const { v, calls } = via(async () => ({ ip: "127.0.0.1", sock: s.sock }));
    let looked = 0;
    const f = mcpFetch({ origin: "http://mcp.lan:8080", net: "loopback", via: v, lookup: (async () => { looked++; return []; }) as any });
    const r = await f("http://mcp.lan:8080/mcp", post());
    expect([r.status, (await r.json()).result, looked, calls, s.seen.map((x) => x.host)]).toEqual([200, {}, 0, ["route", "ok"], ["mcp.lan:8080"]]);
    // the test-only limit (loopback servers only): a server saved with another class (the host's view) is refused before the route
    const pub = via(async () => ({ ip: "8.8.8.8", sock: s.sock }));
    expect(await code(mcpFetch({ origin: "https://mcp.example", net: "public", via: pub.v, env: { PIAYN_MCP_NET: "loopback" } })("https://mcp.example/mcp", post()))).toBe("mcp_address_denied");
    expect(pub.calls).toEqual([]);
  });

  test("the self targets through the host: this box's own non-loopback address on a refused port (a public server too); the host's loopback on that port is allowed", async () => {
    const s = onSocket();
    const own = refreshOwnAddresses().find((a) => !a.includes(":") && !a.startsWith("127."));
    const self = (): SelfTargets => ({ ports: new Set([4321]), hosts: new Set(["100.100.100.100"]) });
    const okRoute = via(async () => ({ ip: "127.0.0.1", sock: s.sock }));
    expect((await mcpFetch({ origin: "http://127.0.0.1:4321", net: "loopback", via: okRoute.v, self })("http://127.0.0.1:4321/mcp", post())).status).toBe(200);
    if (own) {
      const back = via(async () => ({ ip: own, sock: s.sock }));
      expect(await code(mcpFetch({ origin: `http://mcp.lan:4321`, net: "private", via: back.v, self })("http://mcp.lan:4321/mcp", post()))).toBe("mcp_self_target");
      const pubBack = via(async () => ({ ip: own, sock: s.sock }));
      expect(await code(mcpFetch({ origin: `https://mcp.example:4321`, net: "public", via: pubBack.v, self })("https://mcp.example:4321/mcp", post()))).toBe("mcp_self_target");
    }
    const svc = via(async () => ({ ip: "100.100.100.100", sock: s.sock }));
    expect(await code(mcpFetch({ origin: "http://mcp.ts:53", net: "tailnet", via: svc.v, self })("http://mcp.ts:53/mcp", post()))).toBe("mcp_self_target");
    // a host that shares this box's network (the route says so): its loopback is this box's, the local self targets hold
    const shared = via(async () => ({ ip: "127.0.0.1", sock: s.sock }));
    const sv: McpVia = { ...shared.v, shared: true };
    expect(await code(mcpFetch({ origin: "http://127.0.0.1:4321", net: "loopback", via: sv, self })("http://127.0.0.1:4321/mcp", post()))).toBe("mcp_self_target");
    expect((await mcpFetch({ origin: "http://127.0.0.1:4322", net: "loopback", via: sv, self })("http://127.0.0.1:4322/mcp", post())).status).toBe(200);
  });

  test("a socket that fails: failed() decides — retry once on a new route, or its refusal; never a second retry; an abort is not a route failure", async () => {
    const s = onSocket();
    let first = true;
    const r1 = via(async () => { if (first) { first = false; return { ip: "127.0.0.1", sock: join(tmp, "nothing-here.sock") }; } return { ip: "127.0.0.1", sock: s.sock }; });
    const res = await mcpFetch({ origin: "http://mcp.lan", net: "loopback", via: r1.v })("http://mcp.lan/mcp", post());
    expect([res.status, r1.calls.map((c) => c.split(" ")[0])]).toEqual([200, ["route", "failed", "route", "ok"]]);
    const dead = via(async () => ({ ip: "127.0.0.1", sock: join(tmp, "nothing-here.sock") }));
    expect(await code(mcpFetch({ origin: "http://mcp.lan", net: "loopback", via: dead.v })("http://mcp.lan/mcp", post()))).toBe("mcp_unreachable");
    expect(dead.calls.map((c) => c.split(" ")[0])).toEqual(["route", "failed", "route", "failed"]);
    const refusing = via(async () => ({ ip: "127.0.0.1", sock: join(tmp, "nothing-here.sock") }), async () => new McpRefused("refused", "mcp_relay_failed" as any, 409, { reason: "relay_closed" }));
    expect(await code(mcpFetch({ origin: "http://mcp.lan", net: "loopback", via: refusing.v })("http://mcp.lan/mcp", post()))).toBe("mcp_relay_failed");
    // a route that refuses (the host unavailable): that refusal, nothing fetched
    const down = via(async () => { throw new McpRefused("down", "mcp_ssh_unavailable" as any, 409); });
    expect(await code(mcpFetch({ origin: "http://mcp.lan", net: "loopback", via: down.v })("http://mcp.lan/mcp", post()))).toBe("mcp_ssh_unavailable");
    // the caller's abort while connecting: not a route failure
    const slow = onSocket(async () => { await Bun.sleep(2000); return Response.json({}); });
    const ab = via(async () => ({ ip: "127.0.0.1", sock: slow.sock }));
    const ctl = new AbortController();
    setTimeout(() => ctl.abort(), 50);
    await code(mcpFetch({ origin: "http://mcp.lan", net: "loopback", via: ab.v })("http://mcp.lan/mcp", { ...post(), signal: ctl.signal }));
    expect(ab.calls.some((c) => c.startsWith("failed"))).toBe(false);
  });

  test("redirects through the host: the same origin only (no http -> https upgrade: another port is another forward)", async () => {
    const s = onSocket((req) => (new URL(req.url).pathname === "/mcp" ? new Response(null, { status: 307, headers: { location: "https://mcp.lan/mcp" } }) : Response.json({})));
    const r = via(async () => ({ ip: "127.0.0.1", sock: s.sock }));
    expect(await code(mcpFetch({ origin: "http://mcp.lan", net: "loopback", via: r.v })("http://mcp.lan/mcp", post()))).toBe("mcp_redirect");
    const same = onSocket((req) => (new URL(req.url).pathname === "/mcp" ? new Response(null, { status: 307, headers: { location: "/mcp2" } }) : Response.json({})));
    const r2 = via(async () => ({ ip: "127.0.0.1", sock: same.sock }));
    const got = await mcpFetch({ origin: "http://mcp.lan", net: "loopback", via: r2.v })("http://mcp.lan/mcp", post());
    expect([got.status, got.headers.get("location")]).toEqual([307, "http://mcp.lan/mcp2"]);
  });

  test("TLS over the socket: checked against the URL's name (the fixture's SAN mcp.test)", async () => {
    const dir = join(ROOT, "tests", "fixtures", "mcp-tls");
    const cert = readFileSync(join(dir, "cert.pem"), "utf8");
    const sock = join(tmp, `tls-${++n}.sock`);
    const srv = Bun.serve({ unix: sock, tls: { cert, key: readFileSync(join(dir, "key.pem"), "utf8") }, fetch: (req) => Response.json({ jsonrpc: "2.0", id: 1, result: { host: req.headers.get("host") } }) });
    stops.push(() => srv.stop(true));
    const trusting = (url: string, init: any) => fetch(url, { ...init, tls: { ...init.tls, ca: cert } });
    const ok = via(async () => ({ ip: "127.0.0.1", sock }));
    const r = await mcpFetch({ origin: "https://mcp.test:8443", net: "loopback", via: ok.v, baseFetch: trusting })("https://mcp.test:8443/mcp", post());
    expect((await r.json()).result.host).toBe("mcp.test:8443");
    const wrong = via(async () => ({ ip: "127.0.0.1", sock }));
    expect(await code(mcpFetch({ origin: "https://other.test:8443", net: "loopback", via: wrong.v, baseFetch: trusting })("https://other.test:8443/mcp", post()))).toBe("mcp_tls");
    expect(wrong.calls.some((c) => c.startsWith("failed"))).toBe(false);
  });

  test("the SDK over a via route: initialize, tools/list and a call to the fake MCP server", async () => {
    const f = fakeMcpHttp();
    stops.push(() => f.stop());
    // the route's socket joins the fake's TCP port (a forward's job)
    const sock = join(tmp, `join-${++n}.sock`);
    const { createServer, connect } = await import("node:net");
    const port = Number(new URL(f.origin).port);
    const j = createServer((c) => { const u = connect({ host: "127.0.0.1", port }); c.pipe(u); u.pipe(c); c.on("error", () => u.destroy()); u.on("error", () => c.destroy()); });
    await new Promise<void>((r) => j.listen(sock, () => r()));
    stops.push(() => j.close());
    const r = via(async () => ({ ip: "127.0.0.1", sock }));
    const t = await createHttpTransport({ url: f.url.replace("127.0.0.1", "mcp.lan"), name: "via", origin: f.origin.replace("127.0.0.1", "mcp.lan"), net: "loopback", callMaxMs: 60_000, env: {}, self: noSelf, via: r.v });
    const c = new Client({ name: "piayn-test", version: "1" }, { capabilities: {} });
    await c.connect(t);
    expect((await c.listTools()).tools.map((x) => x.name)).toContain("echo");
    await c.close();
  });
});

// ---- the ssh-http kind over the fake ssh (the forward is the transport's; the helper's resolve, reach and relay are
// stand-ins here: src/ssh/remote-relay.ts in this process, the fake's "remote" being this machine)

type Rig = { f: FakeSsh; t: SshTransport; hostId: string; deps: (o?: Partial<SshHttpDeps>) => SshHttpDeps & { counts: Record<string, number> }; logs: string[] };
const rigs: SshTransport[] = [];
afterAll(async () => { for (const t of rigs) await t.close().catch(() => {}); });
async function rig(fail = ""): Promise<Rig> {
  const f = fakeSsh(tmp, { config: "Host devbox\n  HostName 192.0.2.40\n", fail });
  const home = join(tmp, `home-${++n}`);
  const hosts = new SshHosts({ file: join(home, SSH_PATHS.hosts) });
  hosts.load();
  const logs: string[] = [];
  const t = createSshTransport({ home, hosts, enabled: () => true, log: (l) => logs.push(l), env: sshEnv(f), readyMs: 10_000 });
  rigs.push(t);
  const r = await t.resolve({ dest: "devbox" });
  const hostId = (await hosts.add({ dest: "devbox" }, { approved: r.hash, addedBy: "test" })).id;
  let refuses = false;
  const deps = (o: Partial<SshHttpDeps> = {}) => {
    const counts: Record<string, number> = { resolve: 0, reach: 0, forward: 0, relay: 0 };
    const d: SshHttpDeps = {
      resolve: async (name) => { counts.resolve!++; return name === "mcp.lan" ? ["127.0.0.1"] : []; },
      reach: async (ip, port) => { counts.reach!++; return reachTarget({ ip, port }, 2000); },
      forward: async (ip, port) => { counts.forward!++; return t.forward(hostId, ip, port); },
      relay: async (ip, port) => { counts.relay!++; const p = relayPair(); return openRelay(p.ch, { nonce: (++n).toString(16).padStart(32, "0"), ip, port }, join(home, `relay-${n}.sock`)); },
      refusesForwards: () => refuses,
      noteRefusesForwards: (on) => { refuses = on; },
      ...o,
    };
    return Object.assign(d, { counts });
  };
  return { f, t, hostId, deps, logs };
}
const serverOf = (hostId: string, origin: string, net = "loopback") => ({
  id: `m${(++n).toString().padStart(10, "0")}`, name: "lan", scope: "host", remote: { hostId, dest: "devbox" }, transport: "http", enabled: true,
  http: { origin, net, headers: [], auth: "none" }, install: { seq: 0 }, limits: { startSec: 30, callSec: 60, callMaxMin: 10, idleMin: 10, outputKiB: 256 },
  tools: { exposure: "auto", disabled: [], readOnly: [] }, unattended: false, instructions: false, maskPatterns: true, createdAt: 0, updatedAt: 0, rev: 1,
}) as any;
const ctxOf = (server: any, url: string, logs: string[] = []) => ({
  server, project: null, secrets: { url, origin: server.http.origin }, paths: { root: tmp, data: join(tmp, "data"), run: join(tmp, "run"), logs: join(tmp, "logs") }, log: (l: string) => logs.push(l),
}) as any;
async function connectVia(ctx: any, d: SshHttpDeps, o: { self?: () => SelfTargets } = {}) {
  const t = await createSshHttpTransport(ctx, d, { env: { PIAYN_MCP_NET: "loopback" }, self: o.self ?? noSelf, probeMs: 300 });
  const c = new Client({ name: "piayn-test", version: "1" }, { capabilities: {} });
  await c.connect(t);
  return { t, c };
}

describe("the ssh-http kind (Stage 7.6e; the relay: 7.6i)", () => {
  test("a server on the host's loopback: the host resolves the name, the helper reaches it once, the master forwards to the checked IP; tools work; close() cancels the forward", async () => {
    const r = await rig();
    const m = fakeMcpHttp();
    stops.push(() => m.stop());
    const port = Number(new URL(m.origin).port);
    const d = r.deps();
    const { t, c } = await connectVia(ctxOf(serverOf(r.hostId, `http://mcp.lan:${port}`), `http://mcp.lan:${port}/mcp`), d);
    expect((await c.listTools()).tools.map((x) => x.name)).toContain("echo");
    expect([d.counts, t.route.via]).toEqual([{ resolve: 1, reach: 1, forward: 1, relay: 0 }, "forward"]);
    expect(m.requests.every((q) => q.headers?.host === undefined || q.headers.host === `mcp.lan:${port}`)).toBe(true);
    const fw = r.f.calls().filter((x) => x.mode === "control" && x.op === "forward").map((x) => x.forward!.split(":").slice(1).join(":"));
    expect(fw).toEqual([`127.0.0.1:${port}`]);
    await c.close();
    expect(r.f.calls().filter((x) => x.mode === "control" && x.op === "cancel").length).toBe(1);
  });

  test("(Stage 7.6i) a host that refuses forwardings: the first request is reset, the helper reaches the target, so the relay takes over (that request sent again); the host is remembered: the next instance starts on the relay", async () => {
    const r = await rig("noforward");
    const m = fakeMcpHttp();
    stops.push(() => m.stop());
    const port = Number(new URL(m.origin).port);
    const d = r.deps();
    const logs: string[] = [];
    const { t, c } = await connectVia(ctxOf(serverOf(r.hostId, `http://mcp.lan:${port}`), `http://mcp.lan:${port}/mcp`, logs), d);
    expect((await c.listTools()).tools.map((x) => x.name)).toContain("echo");
    expect([t.route.via, d.counts.forward, d.counts.relay, d.counts.reach, d.refusesForwards()]).toEqual(["relay", 1, 1, 2, true]);
    expect(logs).toContain("the SSH host refuses forwardings: the helper relays this server's connections");
    await c.close();
    const d2 = r.deps({ refusesForwards: () => true });
    const again = await connectVia(ctxOf(serverOf(r.hostId, `http://mcp.lan:${port}`), `http://mcp.lan:${port}/mcp`), d2);
    expect((await again.c.listTools()).tools.length).toBeGreaterThan(0);
    expect([d2.counts.forward, d2.counts.relay]).toEqual([0, 1]);
    await again.c.close();
  });

  test("refusals at the start: the target not answering on the host (unreachable, nothing forwarded), the host's answer of another class or never, a name with no answer, the host unavailable, a self target through the host, the test-only limit", async () => {
    const r = await rig();
    const startCode = (url: string, d: SshHttpDeps, net = "loopback", o: { self?: () => SelfTargets; env?: Record<string, string> } = {}) =>
      code(createSshHttpTransport(ctxOf(serverOf(r.hostId, new URL(url).origin, net), url), d, { env: o.env ?? { PIAYN_MCP_NET: "loopback" }, self: o.self ?? noSelf }));
    const closed = await new Promise<number>((res) => { const s = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() }); const p = s.port; s.stop(true); res(p); });
    const d = r.deps();
    expect(await startCode(`http://mcp.lan:${closed}/mcp`, d)).toBe("mcp_unreachable");
    expect(d.counts.forward).toBe(0);
    expect(await startCode("http://mcp.lan:80/mcp", r.deps({ resolve: async () => ["127.0.0.1", "10.0.0.1"] }))).toBe("mcp_address_class_changed");
    expect(await startCode("http://mcp.lan:80/mcp", r.deps({ resolve: async () => ["169.254.169.254"] }))).toBe("mcp_address_denied");
    expect(await startCode("http://nowhere.lan:80/mcp", r.deps())).toBe("mcp_dns_failed");
    // (the helper's own "no answer": dns_failed, as src/ssh/remote-mcp.ts answers it)
    expect(await startCode("http://mcp.lan:80/mcp", r.deps({ resolve: async () => { throw Object.assign(new Error("no answer"), { code: "dns_failed" }); } }))).toBe("mcp_dns_failed");
    expect(await startCode("http://10.0.0.1:80/mcp", r.deps())).toBe("mcp_address_class_changed");
    const down = r.deps({ resolve: async () => { throw new SshError("ssh_unreachable", "down"); } });
    const e = await createSshHttpTransport(ctxOf(serverOf(r.hostId, "http://mcp.lan"), "http://mcp.lan/mcp"), down, { env: { PIAYN_MCP_NET: "loopback" }, self: noSelf }).then(() => undefined, (x) => x);
    expect([e?.code, e?.params]).toEqual(["mcp_ssh_unavailable", { reason: "ssh_unreachable" }]);
    expect(await startCode("http://mcp.lan:80/mcp", r.deps({ resolve: async () => { throw new SshError("ssh_busy", "busy"); } }))).toBe("mcp_ssh_busy");
    expect(await startCode("https://mcp.example/mcp", r.deps(), "public")).toBe("mcp_address_denied");
    // this box's own LAN address on a refused port: never, whatever the host says
    const own = refreshOwnAddresses().find((a) => !a.includes(":") && !a.startsWith("127."));
    const self = (): SelfTargets => ({ ports: new Set([4321]), hosts: new Set() });
    if (own) expect(await startCode(`http://${own}:4321/mcp`, r.deps(), "private", { env: {}, self })).toBe("mcp_self_target");
    // a host that shares this box's network (its addresses hold this box's own): its loopback is this box's
    if (own) {
      const shared = r.deps({ reach: async () => ({ reached: true, addresses: ["127.0.0.1", own] }) });
      expect(await startCode("http://mcp.lan:4321/mcp", shared, "loopback", { self })).toBe("mcp_self_target");
      const apart = r.deps({ reach: async () => ({ reached: true, addresses: ["127.0.0.1", "10.99.0.7"] }), forward: async () => { throw new Error("stop here"); } });
      expect(await startCode("http://mcp.lan:4321/mcp", apart, "loopback", { self })).toBe("ok");
    }
  });

  test("through the routes and the manager: a host's http server is classified by the host at its save (an edit too), approved, and started on the ssh-http kind with the host's side (the ssh feature's forward, the host's helper)", async () => {
    const r = await rig();
    const m = fakeMcpHttp();
    stops.push(() => m.stop());
    // (the manager runs in this process, and this process's listening ports are piayn's own to the self targets, the
    // host's loopback included: the fake is reached through a TCP joiner in another process, as a server on the host would be)
    const port = await otherProcessPort(Number(new URL(m.origin).port));
    const root = join(tmp, `routes-${++n}`), data = join(root, "data");
    mkdirSync(data, { recursive: true });
    const paths = { root, data, run: join(data, "run"), logs: join(root, "logs") };
    const logs: string[] = [];
    const mgr = createMcpManager({ paths, log: (l) => logs.push(l), env: {}, idleMs: 60_000 });
    stops.push(() => void mgr.close());
    const sw: Record<string, boolean> = { mcp: true, ssh: true };
    const answers: Record<string, string[]> = { "mcp.lan": ["127.0.0.1"], "mixed.lan": ["127.0.0.1", "10.0.0.1"], "meta.lan": ["169.254.169.254"] };
    let down = false;
    const helper = {
      resolve: async (name: string) => { if (down) throw new SshError("ssh_unreachable", "down"); return answers[name] ?? []; },
      reach: async (ip: string, p: number) => ({ ...(await reachTarget({ ip, port: p }, 2000)), addresses: ["127.0.0.1"] }), // (another machine's)
      relay: async () => { throw new Error("no relay in this test"); },
    };
    let handler!: (c: any) => Promise<Response>;
    registerMcpRoutes({
      route: (_p, _o, h) => { handler = h; }, json: (status, body) => Response.json(body, { status }), log: (l) => logs.push(l), paths,
      extensions: { isEnabled: (id: string) => !!sw[id], onChange: () => {} } as any,
      projects: { get: () => undefined, list: () => [], listAll: () => [], knownIds: () => [], onRemoved: () => {}, unreadable: false } as any,
      auth: "off", manager: mgr, env: {},
      ssh: () => ({
        hosts: { list: () => [{ id: r.hostId, name: "devbox", dest: "devbox", platform: { os: "darwin" } }], get: (id: string) => (id === r.hostId ? { id, name: "devbox", dest: "devbox", platform: { os: "darwin" } } : undefined), knownIds: () => [r.hostId], unreadable: false },
        transport: { state: (id: string) => r.t.state(id), forward: r.t.forward, socketFor: r.t.socketFor },
        onHostRemoved: () => {},
        remote: { mcpHost: () => helper },
      }) as any,
    });
    const call = async (method: string, path: string, body?: unknown) => {
      const url = new URL(`http://piayn${path}`);
      const res = await handler({ req: new Request(url, { method }), url, smallJson: async () => ({ body }) });
      return { status: res.status, j: (await res.json()) as any };
    };
    const make = (url: string) => call("POST", "/api/mcp", { name: `lan${++n}`, scope: "host", hostId: r.hostId, transport: "http", http: { url } });
    // the class is the host's view: its loopback for mcp.lan (this computer's lookup would find nothing)
    const c = await make(`http://mcp.lan:${port}/mcp`);
    expect([c.status, c.j.server.http.net, c.j.server.approval.state]).toEqual([201, "loopback", "needed"]);
    for (const [url, st, code] of [["http://mixed.lan/mcp", 400, "mcp_address_mixed"], ["http://meta.lan/mcp", 400, "mcp_address_denied"], ["http://nothing.lan/mcp", 400, "mcp_dns_failed"]] as const) {
      const x = await make(url);
      expect([url, x.status, x.j.code]).toEqual([url, st, code]);
    }
    down = true;
    const d = await make("http://mcp.lan/mcp");
    expect([d.status, d.j.code, d.j.params]).toEqual([409, "mcp_ssh_unavailable", { reason: "ssh_unreachable" }]);
    down = false;
    sw.ssh = false;
    expect((await make("http://mcp.lan/mcp")).j.params).toEqual({ reason: "ssh_off" });
    sw.ssh = true;
    // an edit of the URL is classified by the host again
    const id = c.j.server.id;
    const e = await call("POST", `/api/mcp/${id}`, { rev: c.j.server.rev, http: { url: "http://mixed.lan/mcp" } });
    expect([e.status, e.j.code]).toEqual([400, "mcp_address_mixed"]);
    // approved and enabled: [test] starts it on the ssh-http kind through the fake ssh's master
    const g = await call("GET", `/api/mcp/${id}/approve`);
    expect((await call("POST", `/api/mcp/${id}/approve`, { hash: g.j.hash })).status).toBe(200);
    expect((await call("POST", `/api/mcp/${id}/enable`, { on: true })).status).toBe(200);
    const t = await call("POST", `/api/mcp/${id}/test`, {});
    expect([t.status, t.j.ok, (t.j.tools ?? []).some((x: any) => /__echo$/.test(x.name))]).toEqual([200, true, true]);
    expect(r.f.calls().filter((x) => x.mode === "control" && x.op === "forward").map((x) => x.forward!.split(":").slice(1).join(":"))).toContain(`127.0.0.1:${port}`);
    await mgr.close();
  });

  test("a request the way ended under (the master dropped mid-call) is not sent again: mcp_ssh_closed; the next request opens a new way", async () => {
    const { createServer } = await import("node:net");
    let hits = 0, made = 0;
    const ways: { sock: string; closed: boolean; close: () => Promise<void> }[] = [];
    const open = async () => {
      const sock = join(tmp, `mid-${++n}.sock`);
      const way = { sock, closed: false, close: async () => { way.closed = true; } };
      // the server reads the request, then the way ends under it (the connection reset)
      const srv = createServer((c) => { c.once("data", () => { hits++; way.closed = true; c.destroy(); }); });
      await new Promise<void>((r) => srv.listen(sock, () => r()));
      stops.push(() => srv.close());
      made++;
      ways.push(way);
      return way;
    };
    const d: SshHttpDeps = {
      resolve: async () => [], reach: async () => ({ reached: true, addresses: [] }), forward: open, relay: open,
      refusesForwards: () => false, noteRefusesForwards: () => {},
    };
    const route = new SshRoute("127.0.0.1", 80, d);
    route.ok(); // (initialize went through)
    const f = mcpFetch({ origin: "http://mcp.lan", net: "loopback", via: route });
    const call = post(JSON.stringify({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "x", arguments: {} } }));
    expect(await code(f("http://mcp.lan/mcp", call))).toBe("mcp_ssh_closed");
    expect([hits, made]).toEqual([1, 1]);
    expect(await code(f("http://mcp.lan/mcp", call))).toBe("mcp_ssh_closed");
    expect([hits, made]).toEqual([2, 2]); // (a new way for the next request; each sent once)
    await route.close();
    expect(ways.every((w) => w.closed)).toBe(true);
  });

  test("a forward that works but whose target reset the first request (an empty connection stays open): no relay, mcp_unreachable; a relay that fails too after a switch clears the host's mark", async () => {
    const r = await rig();
    // a target that accepts and resets on the first bytes (a crash on the request), but leaves an empty connection open
    const { createServer } = await import("node:net");
    const tcp = createServer((c) => { c.on("error", () => {}); c.once("data", () => c.destroy()); });
    await new Promise<void>((res) => tcp.listen(0, "127.0.0.1", () => res()));
    stops.push(() => tcp.close());
    const port = (tcp.address() as any).port;
    const d = r.deps();
    expect(await code(connectVia(ctxOf(serverOf(r.hostId, `http://mcp.lan:${port}`), `http://mcp.lan:${port}/mcp`), d))).toBe("mcp_unreachable");
    expect([d.counts.relay, d.refusesForwards()]).toEqual([0, false]);
    // the same target on a host that refuses forwardings: the switch happens, the relay fails as well: unmarked again
    const no = await rig("noforward");
    const d2 = no.deps();
    expect(await code(connectVia(ctxOf(serverOf(no.hostId, `http://mcp.lan:${port}`), `http://mcp.lan:${port}/mcp`), d2))).toBe("mcp_unreachable");
    expect([d2.counts.relay, d2.refusesForwards()]).toEqual([1, false]);
  });

  test("the master drops under an instance: the next request finds no socket and goes once more on a new forward (the host back: it works; still in its backoff: mcp_ssh_unavailable)", async () => {
    const r = await rig();
    const m = fakeMcpHttp();
    stops.push(() => m.stop());
    const port = Number(new URL(m.origin).port);
    const { t, c } = await connectVia(ctxOf(serverOf(r.hostId, `http://mcp.lan:${port}`), `http://mcp.lan:${port}/mcp`), r.deps());
    expect((await c.listTools()).tools.length).toBeGreaterThan(0);
    process.kill(r.f.calls().find((x) => x.mode === "master")!.pid, "SIGUSR1");
    await poll("the drop", () => r.t.state(r.hostId)!.state === "failed", { ms: 5000 });
    expect(await code(c.listTools())).toBe("mcp_ssh_unavailable");
    await r.t.connect(r.hostId);
    expect((await c.listTools()).tools.length).toBeGreaterThan(0);
    expect(t.route.via).toBe("forward");
    await c.close();
  });
});

// ---- with the helper on the host: the fake ssh's "remote" (this machine) runs the real helper bundle, as
// src/ssh/remote.ts installs it; the private sshd's when there (its forwardings refused: the relay over a real ssh)

/** A transport and the remote side over `target` (the fake ssh or a private sshd), the host added and connected. */
async function withHelper(target: FakeSsh | PrivateSshd, dest: string) {
  const home = join(tmp, `helper-home-${++n}`);
  mkdirSync(join(home, "spill"), { recursive: true, mode: 0o700 });
  const hosts = new SshHosts({ file: join(home, SSH_PATHS.hosts) });
  hosts.load();
  const logs: string[] = [];
  const t = createSshTransport({ home, hosts, enabled: () => true, log: (l) => logs.push(l), env: sshEnv(target) });
  rigs.push(t);
  const remote: SshRemote = createSshRemote({ transport: t, hosts, projects: { get: () => undefined, listAll: () => [] }, enabled: () => true, log: (l) => logs.push(l), spillDir: join(home, "spill"), env: sshEnv(target) });
  stops.push(() => remote.stop());
  const r = await t.resolve({ dest });
  const hostId = (await hosts.add({ dest }, { approved: r.hash, addedBy: "test" })).id;
  expect((await t.connect(hostId)).state).toBe("ready");
  return { t, remote, hostId, logs };
}

describe("with the helper on the host (the fake ssh)", () => {
  test("the helper's reach and resolve; the kind over the forward; a host that refuses forwardings: the helper's relay (one long channel of the session piayn-mcp), the target checked again by the helper", async () => {
    const f = fakeSsh(tmp, { config: "Host helperbox\n  HostName 192.0.2.41\n" });
    mkdirSync(f.remoteHome("192.0.2.41"), { recursive: true });
    const h = await withHelper(f, "helperbox");
    const m = fakeMcpHttp();
    stops.push(() => m.stop());
    const port = Number(new URL(m.origin).port);
    const mh = h.remote.mcpHost(h.hostId, { interactive: true });
    const reached = await mh.reach("127.0.0.1", port);
    expect([reached.reached, reached.addresses.includes("127.0.0.1")]).toEqual([true, true]);
    expect(await mh.reach("127.0.0.1", 9).then((x) => [x.reached, x.code])).toEqual([false, "refused"]);
    expect(await mh.reach("localhost", port).then(() => "ok", (e) => e.code)).toBe("invalid"); // (the helper's own check)
    expect((await mh.resolve("localhost")).includes("127.0.0.1")).toBe(true);
    // the kind over the forward (localhost: the host's own answer, loopback)
    const url = `http://localhost:${port}/mcp`;
    const feature = { transport: h.t, remote: h.remote } as any;
    const a = await createSshHttpTransport(ctxOf(serverOf(h.hostId, `http://localhost:${port}`), url), sshHttpDeps(feature, h.hostId, true), { env: { PIAYN_MCP_NET: "loopback" }, self: noSelf, probeMs: 500 });
    const c1 = new Client({ name: "piayn-test", version: "1" }, { capabilities: {} });
    await c1.connect(a);
    expect([(await c1.listTools()).tools.length > 0, a.route.via]).toEqual([true, "forward"]);
    await c1.close();
    // forwardings refused: the relay
    f.fail("noforward");
    const kindLogs: string[] = [];
    const b = await createSshHttpTransport(ctxOf(serverOf(h.hostId, `http://localhost:${port}`), url, kindLogs), sshHttpDeps(feature, h.hostId, true), { env: { PIAYN_MCP_NET: "loopback" }, self: noSelf, probeMs: 500 });
    const c2 = new Client({ name: "piayn-test", version: "1" }, { capabilities: {} });
    await c2.connect(b);
    const echo = await c2.callTool({ name: "echo", arguments: { text: "through the relay" } });
    expect([b.route.via, JSON.stringify(echo).includes("through the relay")]).toEqual(["relay", true]);
    // (the helper's mcp mode on channels: the reaches and the relay)
    expect(f.calls().filter((x) => x.mode === "channel" && /\smcp(\s|'|$)/.test(x.command ?? "")).length).toBeGreaterThan(1);
    expect(kindLogs).toContain("the SSH host refuses forwardings: the helper relays this server's connections");
    await c2.close();
    f.fail("");
  }, 60_000);
});

(sshdAvailable ? describe : describe.skip)("with the helper on a private sshd that refuses forwardings (AllowTcpForwarding no)", () => {
  let d: PrivateSshd | undefined;
  afterAll(async () => { await d?.stop(); });
  test("the start reaches the target, the first request is reset, the empty probe is reset too: the relay over the real ssh carries the session", async () => {
    d = await privateSshd(tmp, { extra: ["AllowTcpForwarding no"] });
    const h = await withHelper(d, d.alias);
    const m = fakeMcpHttp();
    stops.push(() => m.stop());
    const port = Number(new URL(m.origin).port);
    const url = `http://127.0.0.1:${port}/mcp`;
    const t = await createSshHttpTransport(ctxOf(serverOf(h.hostId, `http://127.0.0.1:${port}`), url), sshHttpDeps({ transport: h.t, remote: h.remote } as any, h.hostId, true), { env: { PIAYN_MCP_NET: "loopback" }, self: noSelf, probeMs: 1500 });
    const c = new Client({ name: "piayn-test", version: "1" }, { capabilities: {} });
    await c.connect(t);
    const echo = await c.callTool({ name: "echo", arguments: { text: "over sshd" } });
    expect([t.route.via, JSON.stringify(echo).includes("over sshd")]).toEqual(["relay", true]);
    await c.close();
    await h.t.disconnect(h.hostId);
  }, 60_000);
});
