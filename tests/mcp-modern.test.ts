// MCP 2026-07-28, the stateless revision (Stage 9.6f, D453; pi-coding-agent 1.8.0's "Protocol versions"): the manager
// (src/mcp/manager.ts) starts every server with the 2025 initialize as before; a server that refuses it the way a
// 2026-07-28 server does (a JSON-RPC -32022 / unknown-method answer on stdio, HTTP 400 on Streamable HTTP) is started
// once more with that revision pinned (server/discover, the per-request _meta, no session), and its tool-list changes
// come on a subscriptions/listen stream, opened again when it ends. A server's `protocol: "2026-07-28"` skips
// initialize; the field is outside the approval hash. The fakes: tests/fixtures/fake-mcp.ts (`--era modern|dual`,
// `--exit-on-initialize`, `--methods FILE`) as a stdio process, and tests/helpers/mcp.ts fakeMcpHttp({era}) in process.
// No network beyond loopback, no real MCP package. Run:
//   bun test tests/mcp-modern.test.ts
import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { approvalSpec, applySecrets, buildServer, isApproved, launchHash, McpRefused, type ValidateCtx } from "../src/mcp/config.ts";
import { refuse } from "../src/refusal.ts";
import { createMcpFetch } from "../src/mcp/fetch.ts";
import { createHttpTransport } from "../src/mcp/http.ts";
import { createMcpManager, initRefused, type ManagerOptions } from "../src/mcp/manager.ts";
import { McpStore } from "../src/mcp/store.ts";
import type { McpServer } from "../src/mcp/types.ts";
import type { SelfTargets } from "../src/egress.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { fakeMcpHttp, fakeMcpLaunch, waitFor, NO_RUNTIMES_SET } from "./helpers/mcp.ts";

setDefaultTimeout(10_000); // (Stage 12.3x) twice its waits' longest cap (5 s): a slow wait fails with its message, not bun's kill of the file's processes

cleanEnv();
const tmp = tmpHome("piayn-mcp-modern-");
const MODERN = "2026-07-28";
const noSelf = (): SelfTargets => ({ ports: new Set(), hosts: new Set() });
const closers: (() => unknown)[] = [];
afterAll(async () => { for (const c of closers.reverse()) await Promise.resolve(c()).catch(() => {}); });
const text = (r: any) => String(r?.content?.[0]?.text ?? "");
const names = (m: any, id: string): string[] => ((m.cachedTools(id)?.tools ?? []) as any[]).map((t) => t.name);
const SERVER_ENV: Record<string, string> = { HOME: join(tmp, "home"), LANG: "C.UTF-8", PATH: "/usr/bin:/bin" };
/** Up to two bun processes per start (the refused one and the 2026-07-28 one), each with the SDK loaded. */
const starts = (n: number) => 5_000 + n * 2_500;

/** A store and a manager in this process (small graces, quick listen reopenings). */
function rig(name: string, o: Partial<ManagerOptions> = {}) {
  const root = join(tmp, name), data = join(root, "data");
  mkdirSync(data, { recursive: true });
  const store = new McpStore({ data, log: () => {} });
  store.load();
  const lines: string[] = [];
  const m = createMcpManager({ paths: { root, data, run: join(data, "run"), logs: join(root, "logs") }, log: (l) => lines.push(l), env: SERVER_ENV, grace: { stdinMs: 150, termMs: 150 }, idleMs: 0, listenRetryMs: [50, 100, 200], ...o });
  m.attach({ store, enabled: () => true, projects: { get: () => undefined, list: () => [] } });
  closers.push(() => m.close());
  const ctx = (): ValidateCtx => ({ doc: store.doc(), secrets: store.secretsDoc(), projects: new Map(), home: root, env: { PATH: "" }, now: Date.now() });
  /** Creates, enables and approves a server (the approval as the routes record it: the current hash). */
  const add = (body: Record<string, any>): McpServer => {
    const { server, patch } = buildServer({ scope: "global", transport: "stdio", ...body }, ctx());
    store.create(server, applySecrets(server, patch, ctx(), undefined));
    store.replace({ ...store.get(server.id)!, enabled: true });
    store.setApproval(server.id, launchHash(store.get(server.id)!, NO_RUNTIMES_SET));
    return store.get(server.id)!;
  };
  /** An edit as the routes make it (the approval kept). */
  const edit = (id: string, body: Record<string, any>) => {
    const { server, patch } = buildServer(body, ctx(), store.get(id)!);
    store.replace(server, applySecrets(server, patch, ctx(), store.secretValues(id), store.get(id)!));
    return store.get(id)!;
  };
  /** The "http" kind: piayn's transport to `url` (loopback, no self targets). */
  const httpTo = (url: string) => m.registerTransport("http", async (x) => createHttpTransport({ url, name: x.server.name, origin: new URL(url).origin, net: "loopback", callMaxMs: 60_000, env: {}, self: noSelf }));
  return { root, store, m, lines, add, edit, ctx, httpTo };
}
const stdio = (name: string, flags: string[], rest: Record<string, any> = {}) => ({ name, stdio: { launch: fakeMcpLaunch(flags) }, ...rest });
/** A --methods file (outside the rigs' homes: an argument that reaches piayn's own files is refused). */
const methods = (name: string) => { mkdirSync(join(tmp, "methods"), { recursive: true }); return join(tmp, "methods", name); };
const methodsOf = (file: string): string[] => (existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean) : []);
const protocolOf = (m: any, id: string) => m.instancesOf(id)[0]?.serverInfo?.protocol;

describe("the refusal that means 2026-07-28 (initRefused)", () => {
  test("-32022 / -32601 / -32600 / -32602, a 2026+ version named, HTTP 400: yes; -32603, a crash, a timeout, another HTTP status: no", () => {
    const rpc = (code: number, message = "x", data?: unknown) => Object.assign(new Error(message), { code, data });
    const http = (status: number) => refuse(McpRefused, "mcp_http_error", `HTTP ${status}`, { params: { status } });
    expect([rpc(-32022), rpc(-32601), rpc(-32600), rpc(-32602), rpc(-32000, "speaks 2026-07-28 only"), rpc(-32000, "no", { supported: ["2026-07-28"] }), http(400)].map(initRefused))
      .toEqual([true, true, true, true, true, true, true]);
    expect([rpc(-32603, "fake-mcp: initialize refused"), rpc(-32000, "speaks 2025-06-18 only"), http(500), http(404), refuse(McpRefused, "mcp_exited", "x"), refuse(McpRefused, "mcp_start_timeout", "x"), new Error("closed")].map(initRefused))
      .toEqual([false, false, false, false, false, false, false]);
  });
});

describe("stdio", () => {
  test("a 2026-07-28-only server: refused initialize, started again with server/discover; its tools list and call; a change arrives on the listen stream, which opens again when it ends", async () => {
    const t = rig("stdio-modern");
    const file = methods("modern");
    const s = t.add(stdio("modern", ["--era", "modern", "--list-changed", "--methods", file, "--name", "fake-new"]));
    const c = await t.m.acquire(s.id, { origin: "person" });
    expect(text(await c.callTool({ name: "echo", arguments: { text: "hi" } }))).toBe("hi");
    expect([protocolOf(t.m, s.id), t.m.instancesOf(s.id)[0]?.serverInfo?.name]).toEqual([MODERN, "fake-new"]);
    await waitFor(() => names(t.m, s.id).includes("echo"), 5000, "the tools listed");
    expect(names(t.m, s.id).includes("added")).toBe(false);
    // the first process got initialize only; the second never got one
    await waitFor(() => methodsOf(file).includes("subscriptions/listen"), 5000, "the listen stream");
    const ms = methodsOf(file);
    expect([ms[0], ms.filter((x) => x === "initialize").length, ms[1]]).toEqual(["initialize", 1, "server/discover"]);
    expect(t.lines.some((l) => l.includes(`initialize refused (-32022); trying MCP ${MODERN}`))).toBe(true);
    // a change: only on the listen stream (the server sends no unsolicited list_changed on this revision)
    await c.callTool({ name: "change_tools", arguments: {} });
    await waitFor(() => names(t.m, s.id).includes("added"), 5000, "the changed list");
    // the server ends the stream: it opens again and the tools are listed again
    const lists = methodsOf(file).filter((x) => x === "tools/list").length;
    await c.callTool({ name: "end_listens", arguments: {} });
    await waitFor(() => methodsOf(file).filter((x) => x === "subscriptions/listen").length === 2, 5000, "the listen opened again");
    await waitFor(() => methodsOf(file).filter((x) => x === "tools/list").length > lists, 5000, "the tools listed again");
    expect(t.m.instancesOf(s.id).map((i) => [i.state, i.error])).toEqual([["ready", null]]);
  }, starts(2));

  test("a 2026-07-28-only server that exits after refusing initialize (an rmcp server) starts again and works; its first exit is no crash", async () => {
    const t = rig("stdio-exit");
    const s = t.add(stdio("rmcp", ["--era", "modern", "--exit-on-initialize"]));
    const c = await t.m.acquire(s.id, { origin: "person" });
    expect(text(await c.callTool({ name: "echo", arguments: { text: "again" } }))).toBe("again");
    await Bun.sleep(100); // (a late exit of the first process would mark the instance crashed)
    expect([protocolOf(t.m, s.id), t.m.instancesOf(s.id).map((i) => [i.state, i.error])]).toEqual([MODERN, [["ready", null]]]);
    expect(text(await c.callTool({ name: "echo", arguments: { text: "still" } }))).toBe("still");
    await waitFor(() => t.m.cachedTools(s.id), 5000, "the tools listed");
  }, starts(2));

  test("protocol \"2026-07-28\": no initialize at all (a dual server); without it the dual server is spoken to as before (initialize, no server/discover)", async () => {
    const t = rig("stdio-forced");
    const forcedFile = methods("forced"), autoFile = methods("auto");
    const forced = t.add(stdio("forced", ["--era", "dual", "--methods", forcedFile], { protocol: MODERN }));
    const auto = t.add(stdio("auto", ["--era", "dual", "--methods", autoFile]));
    const [cf, ca] = await Promise.all([t.m.acquire(forced.id, { origin: "person" }), t.m.acquire(auto.id, { origin: "person" })]);
    expect([text(await cf.callTool({ name: "echo", arguments: { text: "f" } })), text(await ca.callTool({ name: "echo", arguments: { text: "a" } }))]).toEqual(["f", "a"]);
    expect([protocolOf(t.m, forced.id), methodsOf(forcedFile).includes("initialize"), methodsOf(forcedFile)[0]]).toEqual([MODERN, false, "server/discover"]);
    await waitFor(() => t.m.cachedTools(forced.id) && t.m.cachedTools(auto.id), 5000, "the tools listed");
    const am = methodsOf(autoFile);
    expect([protocolOf(t.m, auto.id) < MODERN, am[0], am.includes("server/discover"), am.includes("subscriptions/listen")]).toEqual([true, "initialize", false, false]);
  }, starts(2));

  test("a 2025 server is untouched: initialize once, nothing of 2026-07-28; one that fails initialize (-32603) is not started twice", async () => {
    const t = rig("stdio-legacy");
    const file = methods("legacy"), failFile = methods("fail");
    const s = t.add(stdio("legacy", ["--list-changed", "--methods", file]));
    const c = await t.m.acquire(s.id, { origin: "person" });
    await c.callTool({ name: "change_tools", arguments: {} });
    await waitFor(() => names(t.m, s.id).includes("added"), 5000, "the unsolicited list_changed");
    const ms = methodsOf(file);
    expect([ms[0], ms.filter((x) => x === "initialize").length, ms.some((x) => x === "server/discover" || x === "subscriptions/listen")]).toEqual(["initialize", 1, false]);
    const bad = t.add(stdio("failing", ["--fail-init", "--methods", failFile]));
    const err = await t.m.acquire(bad.id, { origin: "person" }).then(() => null, (e) => e);
    expect([err instanceof McpRefused, methodsOf(failFile)]).toEqual([true, ["initialize"]]);
    expect(t.lines.some((l) => l.includes("trying MCP"))).toBe(false);
  }, starts(2));
});

describe("Streamable HTTP", () => {
  test("a 2026-07-28-only server: initialize answered 400, then server/discover with the version header and no session; tools list and call; a change on the listen stream, which opens again when it ends", async () => {
    const f = fakeMcpHttp({ era: "modern", listChanged: true, name: "http-new" });
    closers.push(() => f.stop());
    const t = rig("http-modern");
    t.httpTo(f.url);
    const s = t.add({ name: "remote", transport: "http", http: { url: f.url } });
    const c = await t.m.acquire(s.id, { origin: "person" });
    expect(text(await c.callTool({ name: "echo", arguments: { text: "over http" } }))).toBe("over http");
    expect([protocolOf(t.m, s.id), t.m.instancesOf(s.id)[0]?.serverInfo?.name]).toEqual([MODERN, "http-new"]);
    await waitFor(() => f.listens() === 1, 5000, "the listen stream");
    const posts = f.requests.filter((r) => r.method === "POST");
    expect(posts[0]?.rpc).toEqual(["initialize"]);
    expect(posts.slice(1).every((r) => r.headers["mcp-protocol-version"] === MODERN && !r.headers["mcp-session-id"])).toBe(true);
    expect([f.seen[0], f.seen.includes("initialize"), f.requests.some((r) => r.method === "GET")]).toEqual(["server/discover", false, false]); // (the 400 came before the fake)
    await waitFor(() => names(t.m, s.id).includes("echo"), 5000, "the tools listed");
    await c.callTool({ name: "change_tools", arguments: {} });
    await waitFor(() => names(t.m, s.id).includes("added"), 5000, "the changed list");
    const lists = f.seen.filter((x) => x === "tools/list").length;
    await c.callTool({ name: "end_listens", arguments: {} });
    await waitFor(() => f.seen.filter((x) => x === "subscriptions/listen").length === 2 && f.listens() === 1, 5000, "the listen opened again");
    await waitFor(() => f.seen.filter((x) => x === "tools/list").length > lists, 5000, "the tools listed again");
    expect(t.m.instancesOf(s.id).map((i) => [i.state, i.error])).toEqual([["ready", null]]);
  }, starts(1));

  test("protocol \"2026-07-28\" with a dual server: no initialize; a 2025 server and a dual one without it: initialize and a session, no server/discover", async () => {
    const dual = fakeMcpHttp({ era: "dual" }), dual2 = fakeMcpHttp({ era: "dual" }), old = fakeMcpHttp({ listChanged: true });
    closers.push(() => { dual.stop(); dual2.stop(); old.stop(); });
    const by = new Map<string, string>();
    const t = rig("http-forced");
    t.m.registerTransport("http", async (x) => { const url = by.get(x.server.id)!; return createHttpTransport({ url, name: x.server.name, origin: new URL(url).origin, net: "loopback", callMaxMs: 60_000, env: {}, self: noSelf }); });
    const forced = t.add({ name: "forced", transport: "http", http: { url: dual.url }, protocol: MODERN });
    const auto = t.add({ name: "auto", transport: "http", http: { url: dual2.url } });
    const legacy = t.add({ name: "legacy", transport: "http", http: { url: old.url } });
    by.set(forced.id, dual.url).set(auto.id, dual2.url).set(legacy.id, old.url);
    for (const s of [forced, auto, legacy]) expect(text(await (await t.m.acquire(s.id, { origin: "person" })).callTool({ name: "echo", arguments: { text: s.name } }))).toBe(s.name);
    await waitFor(() => [forced, auto, legacy].every((x) => t.m.cachedTools(x.id)), 5000, "the tools listed");
    expect([protocolOf(t.m, forced.id), dual.seen.includes("initialize"), dual.seen[0]]).toEqual([MODERN, false, "server/discover"]);
    for (const [s, f] of [[auto, dual2], [legacy, old]] as const) {
      expect([protocolOf(t.m, s.id) < MODERN, f.seen[0], f.seen.includes("server/discover"), f.requests.some((r) => !!r.headers["mcp-session-id"])]).toEqual([true, "initialize", false, true]);
    }
  }, starts(1));
});

describe("the listen stream in the egress fetch (src/mcp/fetch.ts)", () => {
  test("a subscriptions/listen POST is a long-lived stream: no idle cut, not one of the requests at once (the standalone GET's caps)", async () => {
    const f = fakeMcpHttp({ era: "modern", listChanged: true });
    closers.push(() => f.stop());
    const broken: string[] = [];
    const ac = new AbortController();
    const fetchMcp = createMcpFetch({ origin: f.origin, net: "loopback", callMaxMs: 60_000, env: {}, self: noSelf, limits: { sseIdleMs: 100, concurrent: 1 }, onStreamError: (_ids, e) => broken.push(e.code) });
    const post = (body: unknown, signal?: AbortSignal) => fetchMcp(f.url, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": MODERN }, body: JSON.stringify(body), ...(signal ? { signal } : {}) });
    const meta = { _meta: { "io.modelcontextprotocol/protocolVersion": MODERN } };
    const listen = await post({ jsonrpc: "2.0", id: "listen:1", method: "subscriptions/listen", params: { ...meta, notifications: { toolsListChanged: true } } }, ac.signal);
    const reader = listen.body!.getReader();
    const first = new TextDecoder().decode((await reader.read()).value);
    expect(first).toContain("notifications/subscriptions/acknowledged");
    // another request while the listen is open (concurrent 1), and past the idle limit nothing broke
    const r = await post({ jsonrpc: "2.0", id: 2, method: "tools/list", params: meta });
    expect(r.status).toBe(200);
    await r.text();
    await Bun.sleep(300);
    expect([broken, f.listens()]).toEqual([[], 1]);
    ac.abort();
    await reader.cancel().catch(() => {});
    await waitFor(() => f.listens() === 0, 5000, "the listen ended");
  });
});

describe("the setting and the approval hash", () => {
  test("protocol is outside the hash: a server approved before keeps its approval with it set, auto clears it, another value is refused; a running instance turns stale", async () => {
    const t = rig("hash");
    const s = t.add(stdio("hashed", []));
    const before = launchHash(s, NO_RUNTIMES_SET);
    expect(["protocol" in s, "protocol" in approvalSpec(s, NO_RUNTIMES_SET)]).toEqual([false, false]);
    const forced = t.edit(s.id, { protocol: MODERN });
    expect([forced.protocol, launchHash(forced, NO_RUNTIMES_SET) === before, isApproved(forced, NO_RUNTIMES_SET), "protocol" in approvalSpec(forced, NO_RUNTIMES_SET)]).toEqual([MODERN, true, true, false]);
    const back = t.edit(s.id, { protocol: "auto" });
    expect([back.protocol, launchHash(back, NO_RUNTIMES_SET) === before, isApproved(back, NO_RUNTIMES_SET)]).toEqual([undefined, true, true]);
    expect(t.edit(s.id, { protocol: null }).protocol).toBeUndefined();
    let refused: any;
    try { t.edit(s.id, { protocol: "2025-06-18" }); } catch (e) { refused = e; }
    expect([refused?.code, refused?.params?.field]).toEqual(["bad_mcp", "protocol"]);
    // an unrelated edit keeps the setting
    t.edit(s.id, { protocol: MODERN });
    expect(t.edit(s.id, { maskPatterns: false }).protocol).toBe(MODERN);
    // a running instance started with "auto" is stale once the setting changes (the next idle use starts it again)
    t.edit(s.id, { protocol: "auto" });
    await t.m.acquire(s.id, { origin: "person" });
    await waitFor(() => t.m.cachedTools(s.id), 5000, "the tools listed"); // (its tools.json is written before the teardown)
    expect(t.m.instancesOf(s.id)[0]?.stale).toBe(false);
    t.edit(s.id, { protocol: MODERN });
    expect(t.m.instancesOf(s.id)[0]?.stale).toBe(true);
  }, starts(1));
});
