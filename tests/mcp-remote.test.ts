// Remote MCP over Streamable HTTP (Stage 3.7e, D139; docs/mcp-design.md §4, §7.3): src/mcp/http.ts, src/mcp/fetch.ts. Nothing here
// reaches the network: the servers are in-process loopback fakes (tests/helpers/mcp.ts fakeMcpHttp, small Bun.serve
// ones for answers the fake does not give), public targets are an injected `lookup` and a spy `baseFetch` that answers
// itself, and the server-level tests run with NO_MCP (PIAYN_MCP_NET set to loopback). checkMcpUrl / classifyTarget; the
// pinned connection (checked IP literal, Host and TLS serverName keep the name, redirect manual, proxy false, no
// credentials) and DNS rebinding both ways; refused targets; the TLS fixture (tests/fixtures/mcp-tls, SAN mcp.test);
// env proxies ignored; redirects (same origin followed, other port or host not, 5 hops); caps (JSON, SSE event, POST
// stream, its event count — Stage 3.7m, gzip, error body, request); deadlines; reconnection clamp and budget; a lost session (tools/list sent again
// once, tools/call never), a bad session id, DELETE on close; secret headers and bearer; 401; masked detail for public
// servers only; the 9th concurrent request; and the real factory through /api/mcp/<id>/test. Run:
//   bun test tests/mcp-remote.test.ts
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { Client } from "@modelcontextprotocol/client";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative } from "node:path";
import { applySecrets, buildServer, launchHash, McpRefused, type ValidateCtx } from "../src/mcp/config.ts";
import { refuse } from "../src/refusal.ts";
import { McpStore } from "../src/mcp/store.ts";
import { registerMcpRoutes } from "../src/features/mcp.ts";
import { createMcpManager } from "../src/mcp/manager.ts";
import { createMcpTools, mcpExtensionName } from "../src/mcp/tools.ts";
import {
  checkMcpUrl, classifyTarget, createMcpFetch, devtoolsPorts, HTTP_LIMITS, resetDevtoolsLook, isSelfTarget, ownListenPorts, selfTargets, type McpFetchOptions, type SelfTargets,
} from "../src/mcp/fetch.ts";
import { createHttpTransport, LOST_SESSION_TEXT, type HttpTransportOptions } from "../src/mcp/http.ts";
import { registerSecret } from "../src/mask.ts";
import { refreshOwnAddresses } from "../src/addresses.ts";
import { registerListen } from "../src/bind.ts";
import { cleanEnv, ROOT, TAG, tmpHome } from "./helpers/env.ts";
import { client } from "./helpers/http.ts";
import { maskingOn } from "./helpers/masking.ts";
import { approveForTest, fakeMcpHttp, waitFor, NO_RUNTIMES_SET } from "./helpers/mcp.ts";
import { startServer, type Srv } from "./helpers/server.ts";

setDefaultTimeout(20_000); // (Stage 12.3x) twice its waits' longest cap (10 s): a slow wait fails with its message, not bun's kill of the file's processes

cleanEnv();
const tmp = tmpHome("piayn-mcp-remote-");
const noSelf = (): SelfTargets => ({ ports: new Set(), hosts: new Set() });
const code = (p: Promise<unknown>) => p.then(() => "ok", (e) => (e instanceof McpRefused ? e.code : `${e?.name}: ${e?.message}`));
const lookupOf = (...answers: string[][]) => {
  const calls: string[] = [];
  let i = 0;
  const fn = async (host: string) => { calls.push(host); const a = answers[Math.min(i++, answers.length - 1)]!; return a.map((address) => ({ address, family: address.includes(":") ? 6 : 4 })); };
  return Object.assign(fn as any, { calls });
};
type Seen = { url: string; init: any };
/** A baseFetch that never connects: it records what it was handed and answers `answer` (a JSON-RPC ping result by default). */
const spy = (answer: (s: Seen) => Response = () => Response.json({ jsonrpc: "2.0", id: 1, result: {} })) => {
  const seen: Seen[] = [];
  const fn = async (url: string, init: any) => { const s = { url, init }; seen.push(s); return answer(s); };
  return Object.assign(fn, { seen });
};
const ping = (id: number | string = 1) => JSON.stringify({ jsonrpc: "2.0", id, method: "ping" });
const post = (body = ping()) => ({ method: "POST", body, headers: { "content-type": "application/json", accept: "application/json, text/event-stream" } });
const mcpFetch = (o: Partial<McpFetchOptions> & Pick<McpFetchOptions, "origin" | "net">) => createMcpFetch({ callMaxMs: 60_000, env: {}, self: noSelf, ...o });
const connect = async (url: string, o: Partial<HttpTransportOptions> = {}) => {
  const t = await createHttpTransport({ url, name: "rt", origin: new URL(url).origin, net: "loopback", callMaxMs: 60_000, env: {}, self: noSelf, ...o });
  const c = new Client({ name: "piayn-test", version: "1" }, { capabilities: {} });
  const errors: string[] = [];
  c.onerror = (e) => errors.push(e instanceof McpRefused ? e.code : String(e));
  await c.connect(t);
  return { c, t, errors };
};
/** A small loopback server for answers fakeMcpHttp does not give. */
const raw = (fetch: (req: Request) => Response | Promise<Response>) => {
  const s = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch });
  return { url: `http://127.0.0.1:${s.port}/mcp`, origin: `http://127.0.0.1:${s.port}`, port: s.port, stop: () => s.stop(true) };
};
const enc = new TextEncoder();
/** An SSE body that sends `chunks` (strings) and then stays open (or ends). */
const sse = (chunks: string[], end = false) => new ReadableStream<Uint8Array>({ start(c) { for (const x of chunks) c.enqueue(enc.encode(x)); if (end) c.close(); } });
const initResult = (id: unknown) => ({ jsonrpc: "2.0", id, result: { protocolVersion: "2025-11-25", capabilities: { tools: {} }, serverInfo: { name: "raw", version: "0" } } });

describe("targets", () => {
  test("checkMcpUrl: http(s) only, no userinfo or fragment, a port in range, the bare host", () => {
    expect(checkMcpUrl("https://Mcp.Example.com./mcp?k=1")).toMatchObject({ host: "mcp.example.com", port: 443 });
    expect(checkMcpUrl("http://[::1]:8080/x").host).toBe("::1");
    expect(checkMcpUrl("https://bücher.example/mcp").host).toBe("xn--bcher-kva.example");
    for (const [u, c] of [["ftp://a.example/", "mcp_url_scheme"], ["https://u:p@a.example/", "mcp_url_userinfo"], ["https://a.example/#x", "mcp_bad_url"], ["https://a.example:0/", "mcp_bad_url"], ["https://a b/", "mcp_bad_url"]] as const) {
      expect([u, (() => { try { checkMcpUrl(u); return "ok"; } catch (e: any) { return e.code; } })()]).toEqual([u, c]);
    }
  });

  test("classifyTarget: one class for every address, never refused, mixed refused; a new class changes the approval hash", async () => {
    expect(await classifyTarget("http://127.0.0.1:9/mcp")).toEqual({ net: "loopback", addresses: ["127.0.0.1"] });
    expect((await classifyTarget("http://[fd7a:115c:a1e0::1]/")).net).toBe("tailnet");
    expect((await classifyTarget("https://a.example/", lookupOf(["8.8.8.8", "2606:4700::1111"]))).net).toBe("public");
    expect((await classifyTarget("http://lan.example/", lookupOf(["192.168.1.2", "10.0.0.3"]))).net).toBe("private");
    expect(await code(classifyTarget("http://a.example/", lookupOf(["8.8.8.8", "127.0.0.1"])))).toBe("mcp_address_mixed");
    expect(await code(classifyTarget("http://a.example/", lookupOf(["169.254.169.254"])))).toBe("mcp_address_denied");
    expect(await code(classifyTarget("http://[::ffff:127.0.0.1]/"))).toBe("mcp_address_denied");
    expect(await code(classifyTarget("http://a.example/", lookupOf([])))).toBe("mcp_dns_failed");
    expect(await code(classifyTarget("http://a.example/", (() => new Promise(() => {})) as any, 30))).toBe("mcp_dns_failed");
    // net is in the approval spec: a Test that fixes another class needs the approval again
    const ctx = { doc: { version: 1, servers: [], projects: {}, runtimes: {} }, secrets: { version: 1, servers: {} }, projects: new Map(), home: tmp, env: {}, now: 1 } as any;
    const { server } = buildServer({ name: "cls", scope: "global", transport: "http", http: { url: "http://127.0.0.1:9/mcp" } }, ctx);
    expect(launchHash({ ...server, http: { ...server.http!, net: "private" } }, NO_RUNTIMES_SET)).not.toBe(launchHash(server, NO_RUNTIMES_SET));
  });

  test("(3.7j) the routes classify the URL at a create, an edit of it and an import: a name on the LAN is private (approval), a refusal is 400", async () => {
    // the routes in this process (registerMcpRoutes with an injected lookup: no name is resolved for real)
    const root = join(tmp, "routes-classify"), data = join(root, "data");
    mkdirSync(data, { recursive: true });
    let handler!: (c: any) => Promise<Response>;
    const answers: Record<string, string[]> = { "lan.example": ["192.168.1.20"], "ts.example": ["100.101.102.103"], "pub.example": ["8.8.8.8"], "mixed.example": ["8.8.8.8", "10.0.0.1"], "meta.example": ["169.254.169.254"] };
    const asked: string[] = [];
    const lookup = (async (host: string) => { asked.push(host); return (answers[host] ?? []).map((address) => ({ address, family: 4 })); }) as any;
    const m = createMcpManager({ paths: { root, data, run: join(data, "run"), logs: join(root, "logs") }, log: () => {}, env: {} });
    registerMcpRoutes({
      route: (_p, _o, h) => { handler = h; }, json: (status, body) => Response.json(body, { status }), log: () => {},
      paths: { root, data, run: join(data, "run"), logs: join(root, "logs") },
      extensions: { isEnabled: () => true, onChange: () => {} } as any,
      projects: { get: () => undefined, list: () => [{ id: "pclassify01", path: join(root, "proj"), name: "Cls" }], knownIds: () => ["pclassify01"], onRemoved: () => {}, unreadable: false } as any,
      auth: "off", manager: m, lookup, env: {},
    });
    const call = async (method: string, path: string, body?: unknown) => {
      const res = await handler({ req: new Request(`http://piayn${path}`, { method }), url: new URL(`http://piayn${path}`), smallJson: async () => ({ body }) });
      return { status: res.status, j: await res.json() as any };
    };
    const make = (name: string, url: string) => call("POST", "/api/mcp", { name, scope: "global", transport: "http", http: { url } });
    try {
      expect(m.projectIds()).toEqual(["pclassify01"]); // (3.7j) the attach's in-memory list, with ids (the agent syncs them)
      const lan = await make("lan", "http://lan.example:8080/mcp");
      expect([lan.status, lan.j.server.http, lan.j.server.approval.state]).toEqual([201, { origin: "http://lan.example:8080", net: "private", cleartext: true, auth: "none" }, "needed"]);
      expect([(await make("pub", "https://pub.example/mcp")).j.server.http.net, (await make("lit", "http://10.0.0.5/mcp")).j.server.http.net]).toEqual(["public", "private"]);
      expect((await make("pubhttp", "http://pub.example/mcp")).j).toMatchObject({ code: "mcp_url_scheme" }); // public still needs https
      for (const [n, u, c] of [["mx", "http://mixed.example/", "mcp_address_mixed"], ["md", "http://meta.example/", "mcp_address_denied"], ["nx", "http://nx.example/", "mcp_dns_failed"]] as const) {
        const r = await make(n, u);
        expect([n, r.status, r.j.code]).toEqual([n, 400, c]);
      }
      // an edit of the URL: classified again (a new class needs the approval again); an edit without one: no lookup
      const before = asked.length;
      let r = await call("POST", `/api/mcp/${lan.j.server.id}`, { instructions: true });
      expect([r.status, asked.length]).toEqual([200, before]);
      r = await call("POST", `/api/mcp/${lan.j.server.id}`, { http: { url: "http://ts.example:8080/mcp" } });
      expect([r.status, r.j.server.http.net]).toEqual([200, "tailnet"]);
      expect((await call("POST", `/api/mcp/${lan.j.server.id}`, { http: { url: "http://mixed.example:8080/mcp" } })).j.code).toBe("mcp_address_mixed");
      // import: each http candidate is classified as a create is
      r = await call("POST", "/api/mcp/import", { text: JSON.stringify({ mcpServers: { lan2: { type: "http", url: "http://lan.example/mcp" }, bad: { type: "http", url: "http://meta.example/mcp" } } }), scope: "global", apply: true, pick: ["lan2", "bad"] });
      expect([r.j.created.map((x: any) => [x.name, x.http.net]), r.j.skipped]).toEqual([[["lan2", "private"]], [{ name: "bad", code: "mcp_address_denied" }]]);
    } finally { await m.close(); }
  });

  test("the request goes to the checked IP: Host and serverName keep the name, manual redirects, no proxy, no credentials; rebinding refused both ways", async () => {
    const lk = lookupOf(["93.184.216.34"], ["127.0.0.1"]);
    const s = spy();
    const f = mcpFetch({ origin: "https://mcp.example", net: "public", lookup: lk, baseFetch: s });
    expect((await f("https://mcp.example/mcp?x=1", post())).status).toBe(200);
    const { url, init } = s.seen[0]!;
    expect([url, init.headers.get("host"), init.tls, init.redirect, init.proxy, init.credentials, init.headers.get("user-agent")])
      .toEqual(["https://93.184.216.34:443/mcp?x=1", "mcp.example", { serverName: "mcp.example" }, "manual", false, "omit", "piayn-mcp"]);
    // the name now answers 127.0.0.1: refused before any connection; the spy never saw a loopback address
    expect(await code(f("https://mcp.example/mcp", post()))).toBe("mcp_address_class_changed");
    expect([s.seen.length, s.seen.some((x) => x.url.includes("127.0.0.1")), lk.calls]).toEqual([1, false, ["mcp.example", "mcp.example"]]);
    // the other way: a loopback server whose name now resolves to a public address
    const back = mcpFetch({ origin: "http://dev.example:8000", net: "loopback", lookup: lookupOf(["8.8.8.8"]), baseFetch: s });
    expect(await code(back("http://dev.example:8000/mcp", post()))).toBe("mcp_address_class_changed");
    const never = mcpFetch({ origin: "https://x.example", net: "public", lookup: lookupOf(["169.254.169.254"]), baseFetch: s });
    expect(await code(never("https://x.example/", post()))).toBe("mcp_address_denied");
    // an IP literal is not resolved and gets no serverName
    const lit = lookupOf(["1.1.1.1"]);
    const ipf = mcpFetch({ origin: "https://8.8.8.8", net: "public", lookup: lit, baseFetch: s });
    expect((await ipf("https://8.8.8.8/mcp", post())).status).toBe(200);
    expect([lit.calls, s.seen.at(-1)!.url, s.seen.at(-1)!.init.tls]).toEqual([[], "https://8.8.8.8:443/mcp", undefined]);
    expect(await code(ipf("https://8.8.4.4/mcp", post()))).toBe("mcp_cross_origin");
    expect(s.seen.length).toBe(2);
  });

  test("PIAYN_MCP_NET set to loopback (NO_MCP) refuses every other class before any lookup or connection", async () => {
    const lk = lookupOf(["8.8.8.8"]);
    const s = spy();
    const pubF = createMcpFetch({ origin: "https://mcp.example", net: "public", callMaxMs: 1000, env: { PIAYN_MCP_NET: "loopback" }, lookup: lk, baseFetch: s, self: noSelf });
    expect(await code(pubF("https://mcp.example/mcp", post()))).toBe("mcp_address_denied");
    const lan = createMcpFetch({ origin: "http://192.168.1.9", net: "private", callMaxMs: 1000, env: { PIAYN_MCP_NET: "loopback" }, lookup: lk, baseFetch: s, self: noSelf });
    expect(await code(lan("http://192.168.1.9/mcp", post()))).toBe("mcp_address_denied");
    const loop = createMcpFetch({ origin: "http://127.0.0.1:9", net: "loopback", callMaxMs: 1000, env: { PIAYN_MCP_NET: "loopback" }, lookup: lk, baseFetch: s, self: noSelf });
    expect((await loop("http://127.0.0.1:9/mcp", post())).status).toBe(200);
    expect([lk.calls, s.seen.map((x) => x.url)]).toEqual([[], ["http://127.0.0.1:9/mcp"]]);
  });

  test("refused targets: piayn's own ports, providers, DevTools, docker, Tailscale's service addresses", async () => {
    const own = refreshOwnAddresses().find((a) => !a.includes(":") && !a.startsWith("127.")) ?? "127.0.0.2";
    // (piayn's own port: 18788 here, a port of this test's — Stage 6.3e: no test names the production server's)
    const t: SelfTargets = { ports: new Set([18788, 8317, 9222, 2375]), hosts: new Set(["100.100.100.100", "fd7a:115c:a1e0::53"]) };
    for (const [ip, port, want] of [["127.0.0.1", 18788, true], [own, 8317, true], ["::1", 9222, true], ["127.0.0.1", 2375, true], ["127.0.0.1", 18789, false],
      ["100.100.100.100", 443, true], ["fd7a:115c:a1e0:0::53", 80, true], ["100.90.1.1", 18788, false], ["192.168.1.5", 18788, false]] as const) {
      expect([ip, port, isSelfTarget(ip, port, t)]).toEqual([ip, port, want]);
    }
    // the default set: this process's listening ports, the providers' ports (not a public IP literal's), 9222-9229, a
    // running --remote-debugging-port, 2375/2376
    const home = join(tmp, "self");
    mkdirSync(join(home, "data"), { recursive: true });
    writeFileSync(join(home, "data", "provider.json"), JSON.stringify({ v: 1, baseUrl: "http://127.0.0.1:18317" }));
    writeFileSync(join(home, "models.json"), JSON.stringify({ providers: { a: { baseUrl: "http://localhost:14000/v1" }, b: { baseUrl: "https://8.8.8.8:14443/v1" }, c: { baseUrl: "http://models.example:14080/v1" }, d: { baseUrl: "http://app.localhost:14002" }, f: { baseUrl: "http://[::1]:14004" } } }));
    const listening = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("") });
    const forget = registerListen(listening.port); // (Stage 10.5c: src/bind.ts's registry, as the server's own listen)
    // a stand-in with the flag in its argv: bash waiting in its builtin read (no child process to leave behind)
    const devtools = Bun.spawn(["/bin/bash", "-c", "read", "x", `--remote-debugging-port=${(Number(TAG.slice(-4)) % 1000) + 41000}`], { stdin: "pipe", stdout: "ignore", stderr: "ignore" });
    try {
      await waitFor(async () => (await devtoolsPorts()).includes((Number(TAG.slice(-4)) % 1000) + 41000), 5000, "the devtools stand-in");
      resetDevtoolsLook(); // (Stage 10.5l: a look within 2 s stands for now — one from before the stand-in started)
      expect(ownListenPorts()).toContain(listening.port);
      const st = await selfTargets({ root: home, data: join(home, "data"), env: {} });
      for (const p of [listening.port, 18317, 14000, 14002, 14004, 9222, 9229, 2375, 2376, (Number(TAG.slice(-4)) % 1000) + 41000]) expect([p, st.ports.has(p)]).toEqual([p, true]);
      // only providers on this box: a public IP literal or a name (not localhost) adds no port
      for (const p of [14443, 14080]) expect([p, st.ports.has(p)]).toEqual([p, false]);
      // cloud metadata addresses that are not link-local: refused on every port
      for (const h of ["fd00:ec2::254", "100.100.100.200", "100.100.100.100"]) expect([h, isSelfTarget(h, 80, st)]).toEqual([h, true]);
      // PIAYN_MODELS_JSON with ~/ is the file home.ts reads (expanded)
      const other = join(home, "other-models.json");
      writeFileSync(other, JSON.stringify({ providers: { e: { baseUrl: "http://127.0.0.1:14003/v1" } } }));
      expect((await selfTargets({ root: home, data: join(home, "data"), env: { PIAYN_MODELS_JSON: `~/${relative(homedir(), other)}` } })).ports.has(14003)).toBe(true);
      // so a fetch made with a home refuses this very process's port (piayn's own, in the server)
      const f = createMcpFetch({ origin: `http://127.0.0.1:${listening.port}`, net: "loopback", callMaxMs: 1000, env: {}, home: { root: home, data: join(home, "data") } });
      expect(await code(f(`http://127.0.0.1:${listening.port}/mcp`, post()))).toBe("mcp_self_target");
    } finally { devtools.kill(); listening.stop(true); forget(); }
  });
  // (Stage 10.6m, SR6 S1) D523 took link-local addresses out of the own set (their class is "never"). A provider base URL
  // written with one of this box's (a Mac's en0 169.254.x, fe80::...) still names a service of this box, which also
  // listens at the LAN address: its port stays refused there. Another machine's link-local address adds no port.
  test("a provider at one of this box's link-local addresses: its port is refused at this box's LAN address; another machine's link-local adds none", async () => {
    const at = (address: string, family: "IPv4" | "IPv6", scopeid?: number) => ({ address, family, netmask: "", mac: "00:00:00:00:00:00", internal: false, cidr: null, ...(scopeid !== undefined ? { scopeid } : {}) });
    const mac = { lo0: [at("127.0.0.1", "IPv4"), at("::1", "IPv6", 0), at("fe80::1", "IPv6", 1)], en0: [at("192.168.1.5", "IPv4"), at("169.254.7.7", "IPv4"), at("fe80::aa:bb", "IPv6", 4)] };
    const home = join(tmp, "self-ll");
    mkdirSync(join(home, "data"), { recursive: true });
    writeFileSync(join(home, "data", "provider.json"), JSON.stringify({ v: 1, baseUrl: "http://169.254.7.7:18317" }));
    writeFileSync(join(home, "models.json"), JSON.stringify({ providers: { a: { baseUrl: "http://[fe80::aa:bb]:18318/v1" }, b: { baseUrl: "http://169.254.9.9:18319/v1" }, c: { baseUrl: "http://[fe80::cc]:18320/v1" } } }));
    try {
      refreshOwnAddresses(mac as any);
      const st = await selfTargets({ root: home, data: join(home, "data"), env: {} });
      expect([18317, 18318, 18319, 18320].map((p) => [p, st.ports.has(p)])).toEqual([[18317, true], [18318, true], [18319, false], [18320, false]]);
      expect([isSelfTarget("192.168.1.5", 18317, st), isSelfTarget("192.168.1.5", 18318, st), isSelfTarget("192.168.1.5", 18319, st)]).toEqual([true, true, false]);
    } finally { refreshOwnAddresses(); }
  });
});

describe("connections", () => {
  test("TLS (tests/fixtures/mcp-tls, SAN mcp.test): serverName verified against the certificate; a wrong name or an untrusted one is mcp_tls", async () => {
    const dir = join(ROOT, "tests", "fixtures", "mcp-tls");
    const cert = readFileSync(join(dir, "cert.pem"), "utf8");
    const srv = Bun.serve({ hostname: "127.0.0.1", port: 0, tls: { cert, key: readFileSync(join(dir, "key.pem"), "utf8") }, fetch: async (req) => Response.json({ jsonrpc: "2.0", id: 1, result: { host: req.headers.get("host") } }) });
    // trust the fixture (production has no CA option): the wrapper adds it to what createMcpFetch hands over
    const trusting = (url: string, init: any) => fetch(url, { ...init, tls: { ...init.tls, ca: cert } });
    try {
      const ok = mcpFetch({ origin: `https://mcp.test:${srv.port}`, net: "loopback", lookup: lookupOf(["127.0.0.1"]), baseFetch: trusting });
      const r = await ok(`https://mcp.test:${srv.port}/mcp`, post());
      expect([r.status, (await r.json()).result.host]).toEqual([200, `mcp.test:${srv.port}`]);
      const wrong = mcpFetch({ origin: `https://other.test:${srv.port}`, net: "loopback", lookup: lookupOf(["127.0.0.1"]), baseFetch: trusting });
      expect(await code(wrong(`https://other.test:${srv.port}/mcp`, post()))).toBe("mcp_tls");
      const untrusted = mcpFetch({ origin: `https://mcp.test:${srv.port}`, net: "loopback", lookup: lookupOf(["127.0.0.1"]) });
      expect(await code(untrusted(`https://mcp.test:${srv.port}/mcp`, post()))).toBe("mcp_tls");
    } finally { srv.stop(true); }
  });

  test("HTTP(S)_PROXY in the server's environment is ignored (proxy: false)", async () => {
    const f = fakeMcpHttp();
    const saved = { a: process.env.HTTP_PROXY, b: process.env.HTTPS_PROXY, c: process.env.http_proxy };
    process.env.HTTP_PROXY = process.env.HTTPS_PROXY = process.env.http_proxy = "http://127.0.0.1:9";
    try {
      const r = await mcpFetch({ origin: f.origin, net: "loopback" })(f.url, post());
      expect([r.status, (await r.json()).result]).toEqual([200, {}]);
    } finally {
      for (const [k, v] of [["HTTP_PROXY", saved.a], ["HTTPS_PROXY", saved.b], ["http_proxy", saved.c]] as const) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
      f.stop();
    }
  });

  test("redirects: same origin followed (the SDK calls the fetch again), another port or host not, 5 hops at most", async () => {
    const same = fakeMcpHttp({ redirect: { location: "/mcp2", times: 1 } });
    const a = await connect(same.url);
    expect((await a.c.listTools()).tools.map((t) => t.name)).toContain("echo");
    expect(same.requests.slice(0, 2).map((r) => r.path)).toEqual(["/mcp", "/mcp2"]);
    await a.c.close();
    same.stop();
    const other = fakeMcpHttp();
    for (const location of [`${other.origin}/mcp`, `http://localhost:${other.port}/mcp`]) {
      const f = fakeMcpHttp({ redirect: { location } });
      const c = new Client({ name: "t", version: "1" }, { capabilities: {} });
      const t = await createHttpTransport({ url: f.url, name: "rd", origin: f.origin, net: "loopback", callMaxMs: 60_000, env: {}, self: noSelf });
      expect([location, await code(c.connect(t))]).toEqual([location, "mcp_redirect"]);
      expect(f.requests.length).toBe(1);
      f.stop();
    }
    expect(other.requests).toEqual([]);
    other.stop();
    const loop = fakeMcpHttp({ redirect: { location: "/mcp" } });
    const t = await createHttpTransport({ url: loop.url, name: "rd", origin: loop.origin, net: "loopback", callMaxMs: 60_000, env: {}, self: noSelf });
    expect(await code(new Client({ name: "t", version: "1" }, { capabilities: {} }).connect(t))).toBe("mcp_redirect");
    expect(loop.requests.length).toBe(6); // the request and 5 followed hops
    loop.stop();
    // a POST answered 302/303 (the method would change) is not followed
    const s = spy(() => new Response(null, { status: 303, headers: { location: "/elsewhere" } }));
    expect(await code(mcpFetch({ origin: "http://127.0.0.1:9", net: "loopback", baseFetch: s })("http://127.0.0.1:9/mcp", post()))).toBe("mcp_redirect");
  });

  test("the SDK's same-host http -> https upgrade is the one other origin; anything else is refused before a connection", async () => {
    const s = spy();
    const f = mcpFetch({ origin: "http://localhost", net: "loopback", lookup: lookupOf(["127.0.0.1"]), baseFetch: s, headers: { "x-key": `k-${TAG}` } });
    expect((await f("https://localhost/mcp", post())).status).toBe(200);
    expect([s.seen[0]!.url, s.seen[0]!.init.headers.get("x-key")]).toEqual(["https://127.0.0.1:443/mcp", `k-${TAG}`]);
    for (const u of ["https://localhost:8443/mcp", "http://127.0.0.1/mcp", "http://u:p@localhost/mcp", "http://example.com/mcp"]) expect([u, await code(f(u, post()))]).toEqual([u, "mcp_cross_origin"]);
    expect(await code(f("http://localhost/mcp", { method: "PUT", body: ping() }))).toBe("mcp_protocol");
    expect(s.seen.length).toBe(1);
  });
});

describe("caps and deadlines", () => {
  test("a JSON answer over the message cap (also gzip, counted after decompression) is mcp_too_large; a request over its cap is refused", async () => {
    for (const gzip of [false, true]) {
      const f = fakeMcpHttp({ bodyBytes: 50_000, gzip });
      const { c } = await connect(f.url, { limits: { messageBytes: 20_000 } });
      expect([gzip, await code(c.listTools())]).toEqual([gzip, "mcp_too_large"]);
      await c.close();
      f.stop();
    }
    const f = fakeMcpHttp();
    const { c } = await connect(f.url, { limits: { requestBytes: 2000 } });
    expect(await code(c.callTool({ name: "echo", arguments: { text: "x".repeat(5000) } }))).toBe("mcp_request_too_large");
    expect(f.requests.some((r) => r.rpc.includes("tools/call"))).toBe(false);
    await c.close();
    f.stop();
  });

  test("event streams: an event over the cap, a POST stream over its total, the GET stream's flood, a POST stream left idle", async () => {
    const big = "x".repeat(3000);
    const r = raw((req) => {
      const kind = new URL(req.url).searchParams.get("k");
      const head = { "content-type": "text/event-stream" };
      if (kind === "event") return new Response(sse([`event: message\ndata: ${big}\n\n`]), { headers: head });
      if (kind === "total") return new Response(sse(Array.from({ length: 10 }, () => `event: message\ndata: ${"y".repeat(500)}\n\n`)), { headers: head });
      if (kind === "flood") return new Response(sse(Array.from({ length: 20 }, () => "event: message\ndata: {}\n\n")), { headers: head });
      return new Response(sse([": open\n\n"]), { headers: head }); // idle: a comment (Bun.serve sends the headers with the first bytes), then nothing
    });
    const broken: [unknown[], string][] = [];
    const f = mcpFetch({ origin: r.origin, net: "loopback", limits: { messageBytes: 1000, postStreamBytes: 3000, getEventsPerMin: 5, sseIdleMs: 100 }, onStreamError: (ids, e) => broken.push([ids, e.code]) });
    try {
      const read = async (u: string, init: any) => code((await f(u, init)).text());
      expect(await read(`${r.url}?k=event`, post(ping(7)))).toBe("mcp_event_too_large");
      expect(await read(`${r.url}?k=total`, post(ping(8)))).toBe("mcp_too_large");
      expect(await read(`${r.url}?k=flood`, { method: "GET", headers: { accept: "text/event-stream" } })).toBe("mcp_stream_flood");
      expect(await read(`${r.url}?k=idle`, post(ping(9)))).toBe("mcp_timeout");
      expect(broken).toEqual([[[7], "mcp_event_too_large"], [[8], "mcp_too_large"], [[], "mcp_stream_flood"], [[9], "mcp_timeout"]]);
      expect(f.inFlight()).toBe(0);
    } finally { r.stop(); }
  });

  test("(Stage 11.4e, AU3 #6) a POST stream its caller cancels: its idle timer goes with it (no mcp_timeout after)", async () => {
    const r = raw(() => new Response(sse([": open\n\n"]), { headers: { "content-type": "text/event-stream" } }));
    const broken: string[] = [];
    const f = mcpFetch({ origin: r.origin, net: "loopback", limits: { sseIdleMs: 100 }, onStreamError: (_ids, e) => broken.push(e.code) });
    try {
      const ac = new AbortController();
      const res = await f(r.url, { ...post(ping(10)), signal: ac.signal });
      const reading = res.text().catch(() => "");
      ac.abort();
      await reading;
      await Bun.sleep(300); // (three idle times: nothing may come)
      expect([broken, f.inFlight()]).toEqual([[], 0]);
    } finally { r.stop(); }
  });

  test("(3.7m) a POST's event stream over its event count fails that request (mcp_stream_flood); within it, and the byte caps, it works", async () => {
    const over = fakeMcpHttp({ mode: "sse", sseEvents: 60 });
    const a = await connect(over.url, { limits: { postStreamEvents: 50 } });
    const e = await a.c.listTools().then(() => undefined, (x) => x);
    expect(String(e?.message)).toContain("mcp_stream_flood");
    await a.c.close();
    over.stop();
    const under = fakeMcpHttp({ mode: "sse", sseEvents: 40 });
    const b = await connect(under.url, { limits: { postStreamEvents: 50 } });
    expect((await b.c.listTools()).tools.map((t) => t.name)).toContain("echo");
    // (the default lets a long call's progress through: 5000 events and the answer)
    await b.c.close();
    under.stop();
    expect(HTTP_LIMITS.postStreamEvents).toBe(10_000);
    const many = fakeMcpHttp({ mode: "sse", sseEvents: 5000 });
    const d = await connect(many.url);
    expect(await code(d.c.callTool({ name: "echo", arguments: { text: "after 5000" } }))).toBe("ok");
    await d.c.close();
    many.stop();
  });

  test("(3.7m) a POST's stream resumed by a GET with last-event-id keeps its caps and its request; the standalone stream's resumption does not", async () => {
    // events with ids: a POST's stream closes before its answer, the SDK continues it with GET last-event-id (the
    // answer comes there); the standalone GET closes too and is resumed with its own last id
    const note = (id: string) => `id: ${id}\nevent: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", method: "notifications/message", params: { level: "info", data: id } })}\n\n`;
    const run = async (postEvents: number, contEvents: number, standaloneResumed = 0) => {
      let pending: unknown;
      const resumed: string[] = [];
      const h = { "mcp-session-id": "s1", "content-type": "text/event-stream" };
      const r = raw(async (req) => {
        if (req.method === "DELETE") return new Response(null, { status: 200 });
        if (req.method === "GET") {
          const last = req.headers.get("last-event-id");
          if (last) resumed.push(last);
          if (last?.startsWith("p")) {
            const body = Array.from({ length: contEvents }, (_, i) => note(`c${i}`)).join("") + `event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: pending, result: { tools: [] } })}\n\n`;
            return new Response(sse([body], true), { headers: h });
          }
          if (!standaloneResumed) return new Response(null, { status: 405 });
          if (!last) return new Response(sse([note("s0"), note("s1")], true), { headers: h });
          return new Response(sse([Array.from({ length: standaloneResumed }, (_, i) => note(`t${i}`)).join("")]), { headers: h });
        }
        const m = await req.json() as any;
        if (m.method === "initialize") return Response.json(initResult(m.id), { headers: { "mcp-session-id": "s1" } });
        if (m.id === undefined) return new Response(null, { status: 202, headers: { "mcp-session-id": "s1" } });
        pending = m.id;
        return new Response(sse([Array.from({ length: postEvents }, (_, i) => note(`p${i}`)).join("")], true), { headers: h });
      });
      const a = await connect(r.url, { limits: { postStreamEvents: 50, reconnectMinMs: 10 } });
      return { ...a, resumed, stop: r.stop };
    };
    // 40 on the POST + 20 on its resumption: over 50 in all, the waiting request ends with the code at once
    const over = await run(40, 20);
    expect(String((await over.c.listTools().then(() => undefined, (x) => x))?.message)).toContain("mcp_stream_flood");
    expect(over.resumed).toEqual(["p39"]);
    await over.c.close();
    over.stop();
    // 20 + 20 and the answer: within
    const within = await run(20, 20);
    expect((await within.c.listTools()).tools).toEqual([]);
    await within.c.close();
    within.stop();
    // the standalone stream resumed with its last id is the standalone stream still (60 events: its per-minute window)
    const st = await run(1, 0, 60);
    await waitFor(() => st.resumed.includes("s1"));
    await Bun.sleep(100);
    expect(st.errors.filter((e) => e.includes("mcp_stream_flood"))).toEqual([]);
    await st.c.close();
    st.stop();
  });

  test("a request whose stream broke is answered with an error at once (the client does not wait for its timeout)", async () => {
    const f = fakeMcpHttp({ mode: "sse", bodyBytes: 5000 });
    const { c } = await connect(f.url, { limits: { messageBytes: 2000 } });
    const e = await c.listTools().then(() => undefined, (x) => x);
    expect(String(e?.message)).toContain("mcp_event_too_large");
    await c.close();
    f.stop();
  });

  test("headers deadline (mcp_timeout); a long standalone GET stream outlives it", async () => {
    const slow = fakeMcpHttp({ delayMs: 400 });
    const t = await createHttpTransport({ url: slow.url, name: "slow", origin: slow.origin, net: "loopback", callMaxMs: 60_000, env: {}, self: noSelf, limits: { headerMs: 100 } });
    expect(await code(new Client({ name: "t", version: "1" }, { capabilities: {} }).connect(t))).toBe("mcp_timeout");
    slow.stop();
    const f = fakeMcpHttp({ mode: "sse", retryZero: true }); // retryZero: the stream's first bytes come at once (Bun.serve sends the headers with them)
    const { c, errors } = await connect(f.url, { limits: { headerMs: 100 } });
    await waitFor(() => f.requests.some((r) => r.method === "GET"), 5000, "the GET stream");
    await Bun.sleep(400);
    expect([errors, f.requests.filter((r) => r.method === "GET").length]).toEqual([[], 1]);
    expect((await c.callTool({ name: "echo", arguments: { text: "still" } })).content).toEqual([{ type: "text", text: "still" }]);
    await c.close();
    f.stop();
  });

  test("an error answer: cut at 64 KiB, masked detail of 300 characters for a public server, none for the others", async () => {
    maskingOn();
    const secret = `remote-secret-${TAG}-abcdefgh`;
    registerSecret(secret, "test");
    let pulled = 0;
    const s = spy(() => new Response(new ReadableStream<Uint8Array>({
      pull(c) { const chunk = enc.encode(`${secret} Authorization: Bearer abcdefghijklmnopqrstuvwxyz012345 `.padEnd(16_384, "z")); pulled += chunk.length; c.enqueue(chunk); },
    }), { status: 500 }));
    const pubF = mcpFetch({ origin: "https://8.8.8.8", net: "public", baseFetch: s });
    const e = await pubF("https://8.8.8.8/mcp", post()).then(() => undefined, (x) => x as McpRefused);
    expect([e?.code, e?.params]).toEqual(["mcp_http_error", { status: 500 }]);
    expect(e!.message).toStartWith("HTTP 500 from the MCP server: ");
    expect(e!.message.length).toBeLessThanOrEqual(31 + 300);
    expect(e!.message).not.toContain(secret);
    expect(e!.message).not.toContain("abcdefghijklmnopqrstuvwxyz012345");
    expect(pulled).toBeLessThan(64 * 1024 + 4 * 16_384);
    const r = raw(() => new Response(`${secret} private body`, { status: 503 }));
    try {
      const le = await mcpFetch({ origin: r.origin, net: "loopback" })(r.url, post()).then(() => undefined, (x) => x as McpRefused);
      expect([le?.code, le?.message, le?.params]).toEqual(["mcp_http_error", "HTTP 503 from the MCP server", { status: 503 }]);
    } finally { r.stop(); }
  });

  test("the 9th request at once and the 601st in a minute are mcp_busy (no waiting)", async () => {
    const f = fakeMcpHttp({ delayMs: 200 });
    const mf = mcpFetch({ origin: f.origin, net: "loopback" });
    const eight = Array.from({ length: 8 }, (_, i) => mf(f.url, post(ping(i))).then((r) => r.text()));
    expect(await code(mf(f.url, post(ping(9))))).toBe("mcp_busy");
    // (Stage 12.6b, D650) which limit, with its number (src/mcp/tools.ts names the call to make again from `busy`)
    const ninth = await mf(f.url, post(ping(10))).then(() => undefined, (e: any) => e);
    expect([ninth?.message, ninth?.busy]).toEqual(["too many requests to this MCP server at once (at most 8)", { at: "once", limit: 8 }]);
    expect((await Promise.all(eight)).length).toBe(8);
    expect(mf.inFlight()).toBe(0);
    f.stop();
    const quick = fakeMcpHttp();
    let blocked = true;
    const few = mcpFetch({ origin: quick.origin, net: "loopback", limits: { perMinute: 3 }, self: () => ({ ports: new Set(blocked ? [quick.port] : []), hosts: new Set() }) });
    // a request refused before it is sent (another origin, PUT, a self target) does not use up the minute
    expect(await code(few("http://127.0.0.1:1/mcp", post()))).toBe("mcp_cross_origin");
    expect(await code(few(quick.url, { ...post(), method: "PUT" }))).toBe("mcp_protocol");
    for (let i = 0; i < 4; i++) expect(await code(few(quick.url, post()))).toBe("mcp_self_target");
    blocked = false;
    for (let i = 0; i < 3; i++) await (await few(quick.url, post(ping(i)))).text();
    const minute = await few(quick.url, post(ping(4))).then(() => undefined, (e: any) => e);
    expect([minute?.code, minute?.message, minute?.busy]).toEqual(["mcp_busy", "too many requests to this MCP server this minute (at most 3)", { at: "minute", limit: 3 }]);
    quick.stop();
  });

  test("a tools/call longer than a moment is not cut; one the client gives up on (its timeout) ends its HTTP request", async () => {
    const f = fakeMcpHttp();
    const { c, t } = await connect(f.url, { limits: { concurrent: 1 } });
    const first = c.callTool({ name: "sleep", arguments: { ms: 150 } });
    // (Stage 12.6b, D650) a call past the limit reaches the client as the refusal itself, `busy` and all (src/mcp/tools.ts reads it)
    const second = await c.callTool({ name: "sleep", arguments: { ms: 1 } }).then(() => undefined, (e: any) => e);
    expect([second?.code, second?.busy]).toEqual(["mcp_busy", { at: "once", limit: 1 }]);
    expect((await first).isError).toBeFalsy(); // only callMaxMin's backstop
    expect(await code(c.callTool({ name: "sleep", arguments: { ms: 5000 } }, { timeout: 100 }))).toContain("Request timed out");
    await waitFor(() => f.requests.some((r) => r.rpc.includes("notifications/cancelled")), 2000, "the cancellation");
    // the one slot comes back as soon as the cancellation's own POST is done (without the abort: 5 s of mcp_busy)
    await waitFor(async () => (await code(c.listTools())) === "ok", 2000, "a free slot");
    // and the transport forgot it (nothing kept per cancelled request)
    expect([(t as any).pending.size, (t as any).aborts.size]).toEqual([0, 0]);
    await c.close();
    f.stop();
  });

  test("reconnection: the server's retry: 0 is clamped to the minimum delay; past the budget the connection closes", async () => {
    let gets: number[] = [];
    const r = raw(async (req) => {
      if (req.method === "GET") { gets.push(Date.now()); return new Response(sse(["retry: 0\n\n"], true), { headers: { "content-type": "text/event-stream" } }); }
      if (req.method === "DELETE") return new Response(null, { status: 200 });
      const m = await req.json() as any;
      if (m.method === "initialize") return Response.json(initResult(m.id), { headers: { "mcp-session-id": `s-${TAG}` } });
      if (m.id === undefined) return new Response(null, { status: 202 });
      return Response.json({ jsonrpc: "2.0", id: m.id, result: { tools: [] } });
    });
    try {
      const { c, t, errors } = await connect(r.url, { limits: { reconnectMinMs: 60, reconnectBudget: 3 } });
      let closed = false;
      const prev = t.onclose;
      t.onclose = () => { closed = true; prev?.(); };
      await waitFor(() => closed, 10_000, "the closed connection");
      expect(gets.length).toBe(4); // the stream and 3 reconnections
      for (let i = 1; i < gets.length; i++) expect(gets[i]! - gets[i - 1]!).toBeGreaterThanOrEqual(50); // never the server's 0 ms
      expect(errors).toContain("mcp_reconnect_budget");
      expect(await code(c.listTools())).not.toBe("ok");
    } finally { r.stop(); }
  });

  test("(3.7j) through the manager: past the budget the instance is error (mcp_reconnect_budget), not ready; the next use connects again", async () => {
    let flood = true;
    const r = raw(async (req) => {
      if (req.method === "GET") return flood ? new Response(sse(["retry: 0\n\n"], true), { headers: { "content-type": "text/event-stream" } }) : new Response(null, { status: 405 });
      if (req.method === "DELETE") return new Response(null, { status: 200 });
      const m = await req.json() as any;
      if (m.method === "initialize") return Response.json(initResult(m.id), { headers: { "mcp-session-id": `s-${TAG}` } });
      if (m.id === undefined) return new Response(null, { status: 202 });
      return Response.json({ jsonrpc: "2.0", id: m.id, result: { tools: [] } });
    });
    const root = join(tmp, "mgr-budget"), data = join(root, "data");
    mkdirSync(data, { recursive: true });
    const m = createMcpManager({ paths: { root, data, run: join(data, "run"), logs: join(root, "logs") }, log: () => {}, idleMs: 0, env: {} });
    // the routes in this process (they attach the manager): `event: mcp` as the streams get it (Stage 3.7m: closed too)
    const events: any[] = [];
    const store = registerMcpRoutes({
      route: () => {}, json: (status, body) => Response.json(body, { status }), log: () => {},
      paths: { root, data, run: join(data, "run"), logs: join(root, "logs") },
      extensions: { isEnabled: () => true, onChange: () => {} } as any,
      projects: { get: () => undefined, list: () => [], knownIds: () => [], onRemoved: () => {}, unreadable: false } as any,
      auth: "off", manager: m, env: {}, notify: (d: string, ev?: string) => { if (ev === "mcp") events.push(JSON.parse(d)); },
    });
    m.registerTransport("http", async (x) => createHttpTransport({ url: r.url, name: x.server.name, origin: r.origin, net: "loopback", callMaxMs: 60_000, env: {}, self: noSelf, limits: { reconnectMinMs: 60, reconnectBudget: 3 } }));
    try {
      const ctx: ValidateCtx = { doc: store.doc(), secrets: store.secretsDoc(), projects: new Map(), home: root, env: {}, now: Date.now() };
      const { server, patch } = buildServer({ name: "budget", scope: "global", transport: "http", http: { url: r.url } }, ctx);
      store.create(server, applySecrets(server, patch, ctx, undefined));
      store.replace({ ...store.get(server.id)!, enabled: true });
      store.setApproval(server.id, launchHash(store.get(server.id)!, NO_RUNTIMES_SET));
      const c = await m.acquire(server.id, { origin: "person" });
      await waitFor(() => m.instancesOf(server.id)[0]?.state !== "ready", 10_000, "the closed connection");
      expect(m.instancesOf(server.id).map((i) => [i.state, i.error?.code, i.closed])).toEqual([["error", "mcp_reconnect_budget", true]]);
      expect(m.status().map((i) => [i.state, i.error?.code])).toEqual([["error", "mcp_reconnect_budget"]]); // event: mcp's source
      await waitFor(() => events.at(-1)?.instances?.[0]?.state === "error", 5000, "the event of the closed row");
      expect(events.at(-1).instances).toEqual([{ id: server.id, project: null, state: "error", tools: 0, error: "mcp_reconnect_budget", closed: true }]);
      expect(await code(c.callTool({ name: "x", arguments: {} }))).toBe("mcp_reconnect_budget");
      flood = false;
      const c2 = await m.acquire(server.id, { origin: "person" });
      expect([await code(c2.listTools()), m.instancesOf(server.id).map((i) => [i.state, i.error])]).toEqual(["ok", [["ready", null]]]);
      await waitFor(() => events.at(-1)?.instances?.[0]?.state === "ready", 5000, "the event of the ready row");
      expect(Object.hasOwn(events.at(-1).instances[0], "closed")).toBe(false);
    } finally { await m.close(); r.stop(); }
  });

  test("(3.7j) the connection's errors through the manager: a flood of one code is one change, a working call clears it, a closed row does not make the prompt call the server unavailable", async () => {
    const root = join(tmp, "mgr-errors"), data = join(root, "data"), proj = join(root, "proj"), PID = "perrors0001";
    mkdirSync(data, { recursive: true });
    mkdirSync(proj, { recursive: true });
    const N = 5000;
    let flood = false;
    // a POST stream of N events that are not JSON-RPC (the SDK reports each to onerror: mcp_protocol), then the answer
    const r = raw(async (req) => {
      if (req.method === "GET") return new Response(null, { status: 405 });
      if (req.method === "DELETE") return new Response(null, { status: 200 });
      const msg = await req.json() as any;
      if (msg.method === "initialize") return Response.json(initResult(msg.id), { headers: { "mcp-session-id": `e-${TAG}` } });
      if (msg.id === undefined) return new Response(null, { status: 202 });
      if (msg.method === "tools/list") return Response.json({ jsonrpc: "2.0", id: msg.id, result: { tools: [{ name: "echo", inputSchema: { type: "object" } }] } });
      const done = `data: ${JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { content: [] } })}\n\n`;
      return new Response(sse([flood ? "data: 1\n\n".repeat(N) + done : done], true), { headers: { "content-type": "text/event-stream" } });
    });
    const store = new McpStore({ data, log: () => {} });
    store.load();
    const m = createMcpManager({ paths: { root, data, run: join(data, "run"), logs: join(root, "logs") }, log: () => {}, idleMs: 0, env: {} });
    m.attach({ store, enabled: () => true, projects: { get: (id) => (id === PID ? { id, path: proj } : undefined), list: () => [{ id: PID, path: proj, name: "E" }] } });
    let transport: any;
    m.registerTransport("http", async (x) => (transport = await createHttpTransport({ url: r.url, name: x.server.name, origin: r.origin, net: "loopback", callMaxMs: 60_000, env: {}, self: noSelf })));
    const seen: (string | null)[] = [];
    m.onChange(() => { seen.push(m.status()[0]?.error?.code ?? null); });
    const tools = createMcpTools({ source: m, registry: { install() {}, uninstall() {} }, log: () => {}, syncMs: 5 });
    try {
      const ctx: ValidateCtx = { doc: store.doc(), secrets: store.secretsDoc(), projects: new Map([[PID, proj]]), home: root, env: {}, now: Date.now() };
      const { server, patch } = buildServer({ name: "errs", scope: "global", transport: "http", http: { url: r.url } }, ctx);
      store.create(server, applySecrets(server, patch, ctx, undefined));
      store.replace({ ...store.get(server.id)!, enabled: true });
      store.setApproval(server.id, launchHash(store.get(server.id)!, NO_RUNTIMES_SET));
      const c = await m.acquire(server.id, { origin: "person" });
      await waitFor(() => !!m.cachedTools(server.id), 5000, "the tool list");
      flood = true;
      const before = seen.length;
      expect(await code(c.callTool({ name: "echo", arguments: {} }))).toBe("ok");
      const during = seen.slice(before);
      // (before 3.7j's fix: N + 1 changes, each a full event: mcp to every stream)
      expect(during.length).toBeLessThanOrEqual(3);
      expect(during).toContain("mcp_protocol");
      expect(m.instancesOf(server.id).map((i) => [i.state, i.error])).toEqual([["ready", null]]); // the call worked: no error left
      // the prompt: ready, then the connection closes under it (the next use reconnects): still not "unavailable"
      tools.sync(PID);
      const sel = [mcpExtensionName(PID)];
      const ready = tools.promptSection(PID, { only: false, selected: sel });
      expect(ready).toContain("errs");
      // (3.7k) the connection's error keeps its code's params (GET's card says "HTTP 502"), also on the closed row
      transport.onerror?.(refuse(McpRefused, "mcp_http_error", "HTTP 502 from the MCP server", { params: { status: 502 } }));
      expect(m.instancesOf(server.id).map((i) => [i.state, i.error?.code, i.error?.params])).toEqual([["ready", "mcp_http_error", { status: 502 }]]);
      await transport.close();
      await waitFor(() => m.instancesOf(server.id)[0]?.state === "error", 5000, "the closed row");
      expect(m.instancesOf(server.id).map((i) => [i.state, i.closed, i.error?.code, i.error?.params])).toEqual([["error", true, "mcp_http_error", { status: 502 }]]);
      expect(tools.promptSection(PID, { only: false, selected: sel })).toBe(ready);
      flood = false;
      expect(await code((await m.acquire(server.id, { origin: "person" })).callTool({ name: "echo", arguments: {} }))).toBe("ok");
    } finally { await m.close(); r.stop(); }
  });
});

describe("sessions and credentials", () => {
  test("a lost session: renewed; tools/list sent again once; tools/call never (it did not run: safe to call again)", async () => {
    const f = fakeMcpHttp({ sessionExpire: 2 });
    const { c } = await connect(f.url);
    expect((await c.listTools()).tools.length).toBeGreaterThan(0);
    const r: any = await c.callTool({ name: "echo", arguments: { text: "once" } });
    expect(r).toEqual({ content: [{ type: "text", text: LOST_SESSION_TEXT }], isError: true });
    expect(f.requests.filter((x) => x.rpc.includes("tools/call")).length).toBe(1);
    expect(f.requests.filter((x) => x.rpc.includes("initialize")).length).toBe(2);
    expect((await c.callTool({ name: "echo", arguments: { text: "again" } })).content).toEqual([{ type: "text", text: "again" }]);
    await c.close();
    f.stop();
    const g = fakeMcpHttp({ sessionExpire: 2 });
    const b = await connect(g.url);
    await b.c.listTools(); // #2 after initialize
    expect((await b.c.listTools()).tools.length).toBeGreaterThan(0); // #3: 404 -> renewed -> sent once more
    expect(g.requests.filter((x) => x.rpc.includes("tools/list")).length).toBe(3);
    await b.c.close();
    g.stop();
    // the new session forgets at once too: a second 404 is an error
    const h = fakeMcpHttp({ sessionExpire: 1 });
    const d = await connect(h.url);
    expect(await code(d.c.listTools())).toBe("mcp_session_expired");
    expect(h.requests.filter((x) => x.rpc.includes("tools/list")).length).toBe(2);
    await d.c.close();
    h.stop();
  });

  /** A server that can forget its sessions (`live`), refuse new ones (`failInit`) and keep a tools/call's stream open. */
  const forgetful = () => {
    const st = { live: new Set<string>(), failInit: false, inits: 0, rpc: [] as string[] };
    const r = raw(async (req) => {
      if (req.method === "GET") return new Response(null, { status: 405 });
      if (req.method === "DELETE") return new Response(null, { status: 200 });
      const m = await req.json() as any;
      const sid = req.headers.get("mcp-session-id");
      st.rpc.push(m.method ?? "answer");
      if (m.method === "initialize") {
        st.inits++;
        if (st.failInit) return new Response("down", { status: 500 });
        const id = `s${st.inits}-${TAG}`;
        st.live.add(id);
        return Response.json(initResult(m.id), { headers: { "mcp-session-id": id } });
      }
      if (!sid) return new Response("missing session", { status: 400 });
      if (!st.live.has(sid)) return new Response("gone", { status: 404 });
      if (m.id === undefined) return new Response(null, { status: 202 });
      if (m.method === "tools/call") return new Response(sse([": open\n\n"]), { headers: { "content-type": "text/event-stream" } });
      return Response.json({ jsonrpc: "2.0", id: m.id, result: { tools: [] } });
    });
    return Object.assign(r, { st });
  };

  test("a renewal that fails: that request gets the server's error, the next one opens a new session (no stuck state)", async () => {
    const r = forgetful();
    try {
      const { c, t } = await connect(r.url);
      let closed = false;
      const prev = t.onclose;
      t.onclose = () => { closed = true; prev?.(); };
      r.st.live.clear();
      r.st.failInit = true;
      expect(await code(c.listTools())).toBe("mcp_http_error"); // the renewal's HTTP 500, not a cancel or a 400
      r.st.failInit = false;
      expect(await code(c.listTools())).toBe("ok");
      expect(r.st.inits).toBe(3);
      expect(await code(c.listTools())).toBe("ok");
      expect(r.st.inits).toBe(3);
      expect(closed).toBe(false);
      await c.close();
    } finally { r.stop(); }
  });

  test("a renewal answers the requests still open on the lost session at once (mcp_session_expired), not at their timeout", async () => {
    const r = forgetful();
    try {
      const { c } = await connect(r.url);
      const t0 = Date.now();
      const slow = c.callTool({ name: "slow", arguments: {} }, { timeout: 20_000 }).then(() => "answered", (e) => String(e?.message));
      await waitFor(() => r.st.rpc.includes("tools/call"), 2000, "the open tools/call");
      r.st.live.clear();
      expect(await code(c.listTools())).toBe("ok"); // 404 -> renewed -> sent once more
      expect(await slow).toContain("mcp_session_expired");
      expect(Date.now() - t0).toBeLessThan(5000);
      expect(r.st.rpc.filter((x) => x === "tools/call").length).toBe(1); // never sent again
      await c.close();
    } finally { r.stop(); }
  });

  test("close ends the session (DELETE); a session id that is not visible ASCII of 256 characters is refused", async () => {
    const f = fakeMcpHttp();
    const { c } = await connect(f.url);
    const sid = f.requests.find((x) => x.method === "POST" && x.rpc.includes("notifications/initialized"))!.headers["mcp-session-id"];
    await c.close();
    expect(f.requests.at(-1)).toMatchObject({ method: "DELETE", headers: { "mcp-session-id": sid } });
    f.stop();
    for (const bad of ["with space", "x".repeat(257), "tab\there"]) {
      const r = raw(async (req) => { const m = await req.json() as any; return Response.json(initResult(m.id), { headers: { "mcp-session-id": bad } }); });
      const t = await createHttpTransport({ url: r.url, name: "sid", origin: r.origin, net: "loopback", callMaxMs: 60_000, env: {}, self: noSelf });
      expect([bad.slice(0, 12), await code(new Client({ name: "t", version: "1" }, { capabilities: {} }).connect(t))]).toEqual([bad.slice(0, 12), "mcp_bad_session_id"]);
      r.stop();
    }
  });

  test("the bearer and secret headers go to the server's origin; 401 is mcp_unauthorized with no further request", async () => {
    const bearer = `bearer-${TAG}-0123456789`;
    const f = fakeMcpHttp({ requireHeader: { name: "authorization", value: `Bearer ${bearer}` } });
    const t = await createHttpTransport({ url: f.url, name: "auth", origin: f.origin, net: "loopback", callMaxMs: 60_000, env: {}, self: noSelf });
    expect(await code(new Client({ name: "t", version: "1" }, { capabilities: {} }).connect(t))).toBe("mcp_unauthorized");
    expect(f.requests.length).toBe(1);
    const a = await connect(f.url, { bearer });
    await a.c.listTools();
    expect(f.requests.slice(1).every((r) => r.headers.authorization === `Bearer ${bearer}`)).toBe(true);
    await a.c.close();
    f.stop();
    const key = `key-${TAG}-abcdefghij`;
    const g = fakeMcpHttp({ requireHeader: { name: "x-api-key", value: key } });
    const b = await connect(g.url, { headers: { "x-api-key": key } });
    expect((await b.c.listTools()).tools.length).toBeGreaterThan(0);
    await b.c.close();
    g.stop();
    // a direct call to another origin: refused, nothing sent (so no header either)
    const s = spy();
    const mf = mcpFetch({ origin: g.origin, net: "loopback", baseFetch: s, headers: { "x-api-key": key } });
    expect(await code(mf("http://127.0.0.1:1/mcp", post()))).toBe("mcp_cross_origin");
    expect(s.seen).toEqual([]);
  });
});

describe("through the server (/api/mcp, NO_MCP)", () => {
  let srv: Srv;
  const home = join(tmp, "home");
  // (Stage 10.6ap) the hook's limit is the server start's own (startServer waits 30 s, then says why with the server's
  // output): bun's 5 s cut it once on macOS CI (run 48042887493, "killed 1 dangling process", nothing said) where a
  // start takes 0.3-0.7 s (48047933813, 48047932794); both times logged
  beforeAll(async () => {
    const t0 = Date.now();
    srv = await startServer({ home, seedProject: true });
    const t1 = Date.now();
    const c = client(srv.base);
    expect((await c.post("/api/extensions", { id: "mcp", on: true })).status).toBe(200);
    console.log(`mcp-remote: the server started in ${t1 - t0} ms, the mcp switch on in ${Date.now() - t1} ms`);
  }, 40_000);
  afterAll(async () => { await srv?.stop(); });
  const make = async (name: string, url: string) => {
    const c = client(srv.base);
    const r = await c.post("/api/mcp", { name, scope: "global", transport: "http", http: { url } });
    if (r.status !== 201) throw new Error(`create: ${r.status} ${JSON.stringify(r.j)}`);
    await c.post(`/api/mcp/${r.j.server.id}/enable`, { on: true });
    return r.j.server;
  };

  test("a loopback server (approved): Test lists its tools through the real http kind; stop ends the session", async () => {
    const f = fakeMcpHttp({ name: "remote-fake" });
    const c = client(srv.base);
    try {
      const s = await make("loop", f.url);
      expect((await c.post(`/api/mcp/${s.id}/test`, {})).j.code).toBe("mcp_needs_approval");
      await approveForTest(srv.base, s.id);
      const t = await c.post(`/api/mcp/${s.id}/test`, {});
      expect([t.status, t.j.ok, t.j.serverInfo?.name, t.j.tools.map((x: any) => x.name)]).toEqual([200, true, "remote-fake", expect.arrayContaining(["mcp__loop__echo"])]); // the exposed names (3.7f)
      expect(t.j.serverInfo.protocol).toMatch(/^\d{4}-\d{2}-\d{2}$/); // (Stage 3.7r: the negotiated version, no longer "")
      expect(f.requests[0]!.headers["user-agent"]).toBe("piayn-mcp");
      await c.post(`/api/mcp/${s.id}/stop`, {});
      await waitFor(() => f.requests.some((r) => r.method === "DELETE"), 5000, "the DELETE");
      expect((await c.call(`/api/mcp/${s.id}`, { method: "DELETE", headers: { origin: srv.base, "content-type": "application/json" } })).status).toBe(200);
    } finally { f.stop(); }
  });

  test("a public server is refused by NO_MCP before any connection; piayn's own port is never a target", async () => {
    const c = client(srv.base);
    const pub = await make("pub", "https://8.8.8.8/mcp");
    expect(pub.approval.state).toBe("not_needed");
    // (Stage 3.7u) turning it on (make) started its auto-list: refused the same way, on its row, before any connection
    const row = async () => (await c.get("/api/mcp")).j.servers.find((x: any) => x.id === pub.id).instances[0];
    await waitFor(async () => (await row())?.error?.code === "mcp_address_denied", 5000, "the auto-list's refusal");
    expect((await row()).state).toBe("error");
    const r = await c.post(`/api/mcp/${pub.id}/test`, {});
    expect([r.status, r.j.code]).toEqual([409, "mcp_address_denied"]);
    const self = await make("self", `${srv.base}/mcp`);
    await approveForTest(srv.base, self.id);
    expect((await c.post(`/api/mcp/${self.id}/test`, {})).j.code).toBe("mcp_self_target");
    const v = (await c.get("/api/mcp")).j.servers.find((x: any) => x.id === self.id);
    expect(v.instances[0].error.code).toBe("mcp_self_target");
  });
});
