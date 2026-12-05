// MCP auto-list (Stage 3.7u, user decision 2026-10-23; docs/mcp.md §9): a server turned on, approved, or whose install
// ended starts once to list its tools (manager.autoList) and the idle stop takes it down, so sessions get its tools with
// no [Test]. The routes run in this process (registerMcpRoutes with a fake route table, `event: mcp` through notify);
// the manager's own transport kinds are in-memory fakes (the SDK's InMemoryTransport around tests/fixtures/fake-mcp.ts's
// fakeMcpServer, and a loopback fakeMcpHttp through the real http client for the public remote server). Nothing reaches
// the network and no host process runs. What it pins: never before the approval (nor switch off, nor needs_install, nor
// broken / backing off); one start per trigger, shared with a Test or a second trigger under way; a failure is the
// server's "error" row until a list works, a person acts or its config changes, with no retry; a public remote server
// (no approval) lists when turned on; a project twin's tools replace the global server's once listed (shadowing and the
// agent's tool list, createMcpTools), and a twin that cannot list leaves no tool of that name. Stage 3.7z (user decision
// 2026-10-23): the switch turned on (off before) lists each server that is on, runnable and never listed, one at a time,
// and a global server turned on in a project where it was off lists as enable does. Run:
//   bun test tests/mcp-autolist.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { InMemoryTransport } from "@modelcontextprotocol/client";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { registerMcpRoutes } from "../src/features/mcp.ts";
import type { SelfTargets } from "../src/mcp/fetch.ts";
import { createHttpTransport } from "../src/mcp/http.ts";
import { createMcpManager } from "../src/mcp/manager.ts";
import { createMcpTools, mcpExtensionName } from "../src/mcp/tools.ts";
import { fakeMcpServer, type FakeTool } from "./fixtures/fake-mcp.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { FAKE_MCP, fakeMcpHttp, MCP_TEST_BUN, waitFor } from "./helpers/mcp.ts";

cleanEnv();
const tmp = tmpHome("piayn-mcp-autolist-");
const PID = "pautolist01";
const noSelf = (): SelfTargets => ({ ports: new Set(), hosts: new Set() });
const closers: (() => Promise<unknown> | unknown)[] = [];
afterAll(async () => { for (const c of closers.reverse()) await Promise.resolve(c()).catch(() => {}); });

/**
 * How a fake stdio server behaves: lists its tools, fails initialize, answers tools/list with a JSON-RPC error, or holds
 * its initialize until the rig's release() (no wall-clock window: a stop lands while it starts whatever the load).
 */
type Mode = "ok" | "failInit" | "failList" | "slow";

/** The routes and a manager in this process, the stdio kind an in-memory fake per server name; every start is counted. */
function rig(name: string, o: { idleMs?: number; backoffBaseMs?: number } = {}) {
  const root = join(tmp, name), data = join(root, "data"), proj = join(root, "proj");
  mkdirSync(data, { recursive: true });
  mkdirSync(proj, { recursive: true });
  const paths = { root, data, run: join(data, "run"), logs: join(root, "logs") };
  const logs: string[] = [], events: any[] = [];
  const sw = { on: true };
  // (Stage 3.7z) the settings' set(): the value, then every listener with the view (a repeat fires too, as set() does)
  const swFns: ((v: { id: string; on: boolean }) => void)[] = [];
  const setSwitch = (on: boolean) => { sw.on = on; for (const f of swFns) f({ id: "mcp", on }); };
  const m = createMcpManager({ paths, log: (l) => logs.push(l), env: {}, idleMs: o.idleMs ?? 150, backoffBaseMs: o.backoffBaseMs ?? 400 });
  closers.push(() => m.close());
  let handler!: (c: any) => Promise<Response>;
  const project = { id: PID, path: proj, name: "Auto" };
  const store = registerMcpRoutes({
    route: (_p, _o, h) => { handler = h; }, json: (status, body) => Response.json(body, { status }), log: (l) => logs.push(l), paths,
    extensions: { isEnabled: () => sw.on, onChange: (fn: (v: { id: string; on: boolean }) => void) => { swFns.push(fn); } } as any,
    projects: { get: (id: string) => (id === PID ? project : undefined), list: () => [project], knownIds: () => [PID], onRemoved: () => {}, unreadable: false } as any,
    auth: "off", manager: m, env: {}, notify: (d: string, ev?: string) => { if (ev === "mcp") events.push(JSON.parse(d)); },
    lookup: (async () => [{ address: "8.8.8.8", family: 4 }]) as any,
  });
  const starts: string[] = [];
  const mode = new Map<string, Mode>();
  const tools = new Map<string, FakeTool[]>();
  let release!: () => void;
  const held = new Promise<void>((res) => { release = res; });
  closers.push(() => release());
  // the stdio kind: a fakeMcpServer over the SDK's in-memory pair (no process); per server id (a twin shares the name)
  m.registerTransport("stdio", async (x) => {
    const id = x.server.id, how = mode.get(id) ?? "ok";
    starts.push(id);
    const [client, server] = InMemoryTransport.createLinkedPair();
    const fake = fakeMcpServer({ name: x.server.name, stderr: () => {}, failInit: how === "failInit", tools: tools.get(id) ?? [] });
    server.onmessage = (msg: any) => {
      // (a client closed meanwhile — a stop during a slow start — leaves nobody to answer: dropped)
      if (how === "failList" && msg?.method === "tools/list") { server.send({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "Method not found" } } as any).catch(() => {}); return; }
      const wait = how === "slow" && msg?.method === "initialize" ? held : Promise.resolve();
      void wait.then(() => fake.handle(msg)).then((r) => r && server.send(r as any)).catch(() => {});
    };
    await server.start();
    closers.push(() => server.close());
    return client;
  });
  const call = async (method: string, path: string, body?: unknown) => {
    const url = new URL(`http://piayn${path}`);
    const res = await handler({ req: new Request(url, { method }), url, smallJson: async () => ({ body }) });
    return { status: res.status, j: (await res.json()) as any };
  };
  const create = async (sname: string, o2: { project?: boolean; http?: string; npm?: boolean } = {}) => {
    const body = o2.http
      ? { name: sname, scope: "global", transport: "http", http: { url: o2.http } }
      : o2.npm ? { name: sname, scope: "global", transport: "stdio", stdio: { launch: { kind: "npm", package: "@piayn-test/fake-mcp", version: "0.0.1", args: [] } } }
      : { name: sname, scope: o2.project ? "project" : "global", ...(o2.project ? { projectId: PID } : {}), transport: "stdio", stdio: { launch: { kind: "command", command: MCP_TEST_BUN, args: [FAKE_MCP] } } };
    const r = await call("POST", "/api/mcp", body);
    if (r.status !== 201) throw new Error(`create: ${r.status} ${JSON.stringify(r.j)}`);
    return r.j.server.id as string;
  };
  const approve = async (id: string) => {
    const g = await call("GET", `/api/mcp/${id}/approve`);
    return call("POST", `/api/mcp/${id}/approve`, { hash: g.j.hash });
  };
  const enable = (id: string, on = true) => call("POST", `/api/mcp/${id}/enable`, { on });
  const view = async (id: string) => (await call("GET", `/api/mcp?project=${PID}`)).j.servers.find((s: any) => s.id === id);
  const listedLines = (id: string) => logs.filter((l) => l.startsWith(`mcp ${id}: started to list its tools`));
  /** Waits for the instance to go (the idle stop, or the stop after a failed list). */
  const gone = (id: string) => waitFor(() => !m.status().some((i) => i.id === id && ["ready", "starting", "stopping"].includes(i.state)), 5000, `${id} stopped`);
  const inProject = (id: string, on: boolean) => call("POST", `/api/mcp/${id}/project`, { projectId: PID, on });
  return { m, store, sw, setSwitch, inProject, logs, events, starts, mode, tools, release, call, create, approve, enable, view, listedLines, gone };
}

describe("auto-list (Stage 3.7u)", () => {
  test("on before the approval: nothing; approved: one start lists the tools and the idle stop ends it; off and on again lists again; the switch off: nothing", async () => {
    const r = rig("basic");
    const id = await r.create("alpha");
    expect((await r.enable(id)).j.server.status.config).toBe("needs_approval");
    expect([r.starts, r.listedLines(id), r.m.status()]).toEqual([[], [], []]); // (autoList's checks are synchronous: settled)
    expect((await r.approve(id)).status).toBe(200);
    await waitFor(() => r.m.cachedTools(id), 5000, "the tools listed");
    expect([r.starts, r.listedLines(id)]).toEqual([[id], [`mcp ${id}: started to list its tools (approved)`]]);
    await waitFor(() => r.logs.includes(`mcp ${id}: tools listed (8)`), 5000, "the listed line");
    // event: mcp followed it: starting, then ready with the tools
    expect(r.events.some((e) => e.instances.some((i: any) => i.id === id && i.state === "starting"))).toBe(true);
    await waitFor(() => r.events.some((e) => e.instances.some((i: any) => i.id === id && i.state === "ready" && i.tools === 8)), 5000, "the ready event");
    await r.gone(id);
    expect(r.logs).toContain(`mcp ${id}: stopped (idle)`);
    const v = await r.view(id);
    expect([v.status.config, typeof v.tools.at, v.tools.list.length, v.instances]).toEqual(["ok", "number", 8, []]);
    // off, then on: one more start (the list again), the idle stop again
    await r.enable(id, false);
    await r.enable(id, true);
    await waitFor(() => r.starts.length === 2, 5000, "the second start");
    expect(r.listedLines(id).at(-1)).toBe(`mcp ${id}: started to list its tools (turned on)`);
    await r.gone(id);
    // a trigger under way, a second one and a Test share one start
    const before = r.starts.length;
    const both = await Promise.all([r.m.autoList(id, "x"), r.m.autoList(id, "y"), r.m.test(id)]);
    expect([r.starts.length - before, both[2].ok, r.listedLines(id).length]).toEqual([1, true, 3]);
    await r.gone(id);
    // the switch off: turning it on lists nothing
    r.sw.on = false;
    await r.enable(id, false);
    await r.enable(id, true);
    await r.m.autoList(id, "switch off");
    expect([r.starts.length - before, r.listedLines(id).length]).toEqual([1, 3]);
  });

  test("a failure: one start, its error on the server's row (GET and event: mcp) until a list works; no retry, none while it backs off or is broken; a config change drops it", async () => {
    // a spawned server that did not come up: the crash record (backoff, 60 s here) first; a trigger meanwhile starts nothing
    const b = rig("fail-backoff", { backoffBaseMs: 60_000 });
    const bid = await b.create("bad");
    b.mode.set(bid, "failInit");
    await b.enable(bid);
    await b.approve(bid);
    await waitFor(() => b.logs.includes(`mcp ${bid}: listing its tools failed (mcp_spawn_failed)`), 5000, "the failure");
    expect(b.m.instancesOf(bid).map((i) => [i.state, i.error?.code])).toEqual([["backoff", "mcp_spawn_failed"]]);
    await b.m.autoList(bid, "during the backoff");
    expect([b.starts, b.listedLines(bid).length]).toEqual([[bid], 1]);
    // once the backoff is over (1 ms here): the auto-list's own error row, as GET and the event show it; nothing started again
    const r = rig("fail", { backoffBaseMs: 1 });
    const id = await r.create("bad");
    r.mode.set(id, "failInit");
    await r.enable(id);
    await r.approve(id);
    await waitFor(() => r.logs.includes(`mcp ${id}: listing its tools failed (mcp_spawn_failed)`), 5000, "the failure");
    await waitFor(() => r.m.instancesOf(id)[0]?.state === "error", 5000, "the error row");
    expect(r.m.instancesOf(id)[0]?.autoList).toBe(true);
    const v = await r.view(id);
    expect([v.instances.map((i: any) => [i.state, i.error.code]), v.tools.at]).toEqual([[["error", "mcp_spawn_failed"]], null]);
    r.m.ackTools(id, []); // (any change: event: mcp carries the row)
    await waitFor(() => r.events.at(-1)?.instances.some((i: any) => i.id === id && i.state === "error" && i.error === "mcp_spawn_failed"), 5000, "the event row");
    expect(r.starts).toEqual([id]); // (no timer starts it again)
    // a person's Test (it works now): the error goes, the tools come
    r.mode.set(id, "ok");
    expect((await r.call("POST", `/api/mcp/${id}/test`)).j.ok).toBe(true);
    expect(r.m.instancesOf(id).map((i) => [i.state, i.error])).toEqual([["ready", null]]);
    await r.call("POST", `/api/mcp/${id}/stop`);

    // a server that cannot list (tools/list answers an error): stopped at once, the error row mcp_protocol, still never listed
    const nl = await r.create("nolist");
    r.mode.set(nl, "failList");
    await r.enable(nl);
    await r.approve(nl);
    await waitFor(() => r.m.instancesOf(nl)[0]?.state === "error", 5000, "the list's failure");
    expect([r.m.instancesOf(nl).map((i) => [i.state, i.error?.code]), r.m.cachedTools(nl), r.starts.filter((x) => x === nl).length]).toEqual([[["error", "mcp_protocol"]], undefined, 1]);
    expect(r.logs).toContain(`mcp ${nl}: listing its tools failed (mcp_protocol)`);
    // a change of a hashed field (needs the approval again) drops the row; a stop does too
    const v2 = await r.view(nl);
    expect((await r.call("POST", `/api/mcp/${nl}`, { rev: v2.rev, stdio: { launch: { kind: "command", command: MCP_TEST_BUN, args: [FAKE_MCP, "--name", "x"] } } })).status).toBe(200);
    expect([r.m.instancesOf(nl), r.starts.filter((x) => x === nl).length]).toEqual([[], 1]); // (needs approval: no list)
  });

  test("turned off while its auto-list starts it: stopped, no error row (a person's stop is no failure); on again lists", async () => {
    const r = rig("offmid");
    const id = await r.create("midway");
    r.mode.set(id, "slow");
    await r.enable(id);
    await r.approve(id);
    await waitFor(() => r.m.instancesOf(id)[0]?.state === "starting", 5000, "starting");
    await r.enable(id, false); // (its initialize is held: still starting whatever the load)
    await waitFor(() => r.logs.includes(`mcp ${id}: listing its tools ended (mcp_spawn_failed)`), 5000, "the auto-list's end");
    expect([r.m.instancesOf(id), r.m.cachedTools(id)]).toEqual([[], undefined]);
    r.release();
    r.mode.set(id, "ok");
    await r.enable(id, true);
    await waitFor(() => r.m.cachedTools(id), 5000, "listed when on again");
    expect(r.starts).toEqual([id, id]);
  });

  test("the switch turned off before its start showed a row (the SDK's load): no error row once it is on again", async () => {
    const r = rig("swmid");
    const id = await r.create("early");
    await r.enable(id);
    await r.approve(id);
    await waitFor(() => r.m.cachedTools(id), 5000, "the approval's list");
    await r.gone(id);
    // autoList runs synchronously to startInst's first await (the SDK's load); the switch goes off right then, with no
    // row in status() for the switch-off handler to stop: startInst's next gate refuses it
    const p = r.m.autoList(id, "raced");
    r.sw.on = false;
    await p;
    expect(r.logs.at(-1)).toBe(`mcp ${id}: listing its tools ended (mcp_off)`);
    r.sw.on = true;
    expect([r.m.instancesOf(id), r.starts.length]).toEqual([[], 1]);
  });

  test("a listed server whose auto-list fails: the card's error row, never \"unavailable\" in the model's prompt", async () => {
    const r = rig("prompt");
    const agentTools = createMcpTools({ source: r.m, registry: { install() {}, uninstall() {} }, log: () => {}, syncMs: 5 });
    const section = () => agentTools.promptSection(PID, { only: false, selected: [mcpExtensionName(PID)] }) ?? "";
    const id = await r.create("listed");
    await r.enable(id);
    await r.approve(id);
    await waitFor(() => agentTools.installed(PID) && section().includes("- listed ("), 5000, "the listed server in the prompt");
    await r.gone(id);
    // approved again after an edit of a hashed field: the re-list fails (tools/list's error); the old cache stays
    r.mode.set(id, "failList");
    const v = await r.view(id);
    expect((await r.call("POST", `/api/mcp/${id}`, { rev: v.rev, stdio: { launch: { kind: "command", command: MCP_TEST_BUN, args: [FAKE_MCP, "--name", "y"] } } })).status).toBe(200);
    await r.approve(id);
    await waitFor(() => r.m.instancesOf(id)[0]?.state === "error", 5000, "the auto-list's error row");
    expect([r.m.instancesOf(id).map((i) => [i.error?.code, i.autoList]), !!r.m.cachedTools(id)]).toEqual([[["mcp_protocol", true]], true]);
    agentTools.sync(PID);
    expect(section()).toContain("- listed (");
    expect(section()).not.toContain("unavailable");
  });

  test("broken: no auto-list from a trigger (only a person starts it again); an install job's end is tests/mcp-install.test.ts's", async () => {
    const r = rig("broken", { backoffBaseMs: 1 });
    const id = await r.create("flaky");
    r.mode.set(id, "failInit");
    await r.enable(id);
    await r.approve(id); // the first failure (the auto-list)
    await waitFor(() => r.logs.includes(`mcp ${id}: listing its tools failed (mcp_spawn_failed)`), 5000, "the first failure");
    // calls (never a person) until it is broken: five failures before initialize in a row
    for (let k = 0; k < 6 && r.m.instancesOf(id)[0]?.state !== "broken"; k++) await r.m.acquire(id, { origin: "person" }).catch(() => {});
    expect(r.m.instancesOf(id).map((i) => i.state)).toEqual(["broken"]);
    const n = r.starts.length;
    await r.m.autoList(id, "while broken");
    expect([r.starts.length, r.listedLines(id).length]).toEqual([n, 1]);
  });

  test("a public remote server (no approval) lists its tools when turned on; the approve route answers needed:false and lists nothing more", async () => {
    const r = rig("remote");
    const f = fakeMcpHttp({ name: "pub-fake" });
    closers.push(() => f.stop());
    // the manager's own http kind: the real client to the loopback fake, whatever the saved (public) address
    r.m.registerTransport("http", async (x) => createHttpTransport({ url: f.url, name: x.server.name, origin: new URL(f.url).origin, net: "loopback", callMaxMs: 60_000, env: {}, self: noSelf }));
    const id = await r.create("pub", { http: "https://8.8.8.8/mcp" });
    const v0 = await r.view(id);
    expect([v0.approval.state, v0.http.net, v0.status.config]).toEqual(["not_needed", "public", "disabled"]);
    expect(f.requests.length).toBe(0);
    await r.enable(id);
    await waitFor(() => r.m.cachedTools(id), 5000, "the remote tools");
    expect([r.listedLines(id), f.requests.flatMap((q) => q.rpc)]).toEqual([[`mcp ${id}: started to list its tools (turned on)`], expect.arrayContaining(["initialize", "tools/list"])]);
    await r.gone(id);
    const g = await r.call("GET", `/api/mcp/${id}/approve`);
    expect((await r.call("POST", `/api/mcp/${id}/approve`, { hash: g.j.hash })).j.needed).toBe(false);
    expect(r.listedLines(id).length).toBe(1);
  });

  test("a project twin: on before its approval it hides the global server (no tool of that name); approved, its tools replace the global's in the agent's list; one that cannot list leaves none; off, the global's come back", async () => {
    const r = rig("twin");
    const agentTools = createMcpTools({ source: r.m, registry: { install() {}, uninstall() {} }, log: () => {}, syncMs: 5 });
    const names = () => (agentTools.installed(PID) ? agentTools.toolNames(PID).filter((n) => n.startsWith("mcp__dup__")).sort() : []);
    const scopeOf = (tool: string) => agentTools.cardOf(PID, tool)?.mcp.scope;
    const g = await r.create("dup");
    r.tools.set(g, [{ name: "g_only", description: "global's own" }]);
    await r.enable(g);
    await r.approve(g);
    await waitFor(() => names().includes("mcp__dup__g_only"), 5000, "the global server's tools");
    expect(scopeOf("mcp__dup__echo")).toBe("global");
    // the twin, on and not approved: the global is shadowed (config.ts effectiveServers) and the twin has nothing yet
    const p = await r.create("dup", { project: true });
    r.tools.set(p, [{ name: "p_only", description: "the project's own" }]);
    await r.enable(p);
    expect((await r.view(g)).effective).toBe("shadowed");
    await waitFor(() => !names().length, 5000, "the shadowed global's tools gone");
    expect(r.starts.filter((x) => x === p)).toEqual([]);
    // approved: the auto-list fills the twin's cache and the agent's list follows on its own (onToolsChanged)
    await r.approve(p);
    await waitFor(() => names().includes("mcp__dup__p_only"), 5000, "the twin's tools");
    expect([names().includes("mcp__dup__g_only"), scopeOf("mcp__dup__echo"), scopeOf("mcp__dup__p_only")]).toEqual([false, "project", "project"]);
    await r.gone(p);
    expect(names().includes("mcp__dup__p_only")).toBe(true); // (the cache stays after the idle stop)
    // off: the global's tools again
    await r.enable(p, false);
    await waitFor(() => names().includes("mcp__dup__g_only") && !names().includes("mcp__dup__p_only"), 5000, "the global's tools back");
    // a twin that cannot list: the global stays hidden, no tool of that name, the twin's error row
    const q = await r.create("solo", { project: true });
    const sg = await r.create("solo");
    r.tools.set(sg, [{ name: "s_only" }]);
    await r.enable(sg);
    await r.approve(sg);
    const solo = () => (agentTools.installed(PID) ? agentTools.toolNames(PID).filter((n) => n.startsWith("mcp__solo__")) : []);
    await waitFor(() => solo().length > 0, 5000, "the global solo's tools");
    r.mode.set(q, "failList");
    await r.enable(q);
    await r.approve(q);
    await waitFor(() => r.m.instancesOf(q)[0]?.state === "error", 5000, "the twin's failure");
    await waitFor(() => !solo().length, 5000, "no solo tool");
    const list = (await r.call("GET", `/api/mcp?project=${PID}`)).j;
    expect([list.effective.find((e: any) => e.id === q), list.servers.find((s: any) => s.id === q).tools.at]).toEqual([{ id: q, source: "project", shadows: sg }, null]);
  });
});

describe("auto-list from the switch and a project (Stage 3.7z, user decision 2026-10-23)", () => {
  test("the switch turned on lists each server that is on, runnable and never listed, one after another; not one listed before, off, unapproved or needing an install; a repeat of on lists nothing", async () => {
    const r = rig("switch-on");
    const listed = await r.create("listed");
    await r.enable(listed);
    await r.approve(listed);
    await waitFor(() => r.m.cachedTools(listed), 5000, "listed before");
    await r.gone(listed);
    r.setSwitch(false);
    // approved and on while the switch is off: nothing runs
    const [fresh1, fresh2, nolist, unapproved, off, pkg] = [await r.create("fresh1"), await r.create("fresh2"), await r.create("nolist"), await r.create("unapproved"), await r.create("off"), await r.create("pkg", { npm: true })];
    r.mode.set(nolist, "failList");
    for (const id of [fresh1, fresh2, nolist, unapproved, pkg]) await r.enable(id);
    for (const id of [fresh1, fresh2, nolist, off, pkg]) await r.approve(id);
    expect(r.starts).toEqual([listed]);
    r.setSwitch(true);
    expect([(await r.view(unapproved)).status.config, (await r.view(off)).status.config, (await r.view(pkg)).status.config]).toEqual(["needs_approval", "disabled", "needs_install"]);
    await waitFor(() => r.m.cachedTools(fresh1) && r.m.cachedTools(fresh2) && r.m.instancesOf(nolist)[0]?.state === "error", 5000, "the never-listed servers listed");
    // (the store's order, one at a time: each started after the one before it ended its list)
    expect([r.starts, r.listedLines(fresh1), r.listedLines(fresh2), r.listedLines(listed).length]).toEqual([
      [listed, fresh1, fresh2, nolist], [`mcp ${fresh1}: started to list its tools (switch on)`], [`mcp ${fresh2}: started to list its tools (switch on)`], 1,
    ]);
    expect(r.m.instancesOf(nolist).map((i) => [i.state, i.error?.code])).toEqual([["error", "mcp_protocol"]]);
    for (const id of [unapproved, off, pkg]) expect([id, r.m.cachedTools(id), r.listedLines(id)]).toEqual([id, undefined, []]);
    await r.gone(fresh1);
    await r.gone(fresh2);
    // on again while on (set() fires the listeners on a repeat too): no retry of the one that failed (autoList logs its
    // line before its first await: a run would show at once)
    r.setSwitch(true);
    expect([r.listedLines(nolist).length, r.starts.length]).toEqual([1, 4]);
    // off (a stop of every row: the failure's row goes) and on: only the never-listed one tries once more
    r.setSwitch(false);
    r.setSwitch(true);
    await waitFor(() => r.listedLines(nolist).length === 2 && r.m.instancesOf(nolist)[0]?.state === "error", 5000, "its second failure");
    expect([r.starts, r.listedLines(fresh1).length, r.listedLines(listed).length]).toEqual([[listed, fresh1, fresh2, nolist, nolist], 1, 1]);
  });

  test("off and on while a switch-on pass waits on a start: the newer pass starts that server afresh after the stop, one pass at a time; a broken never-listed server gets one try from off and on (the off is a person's stop)", async () => {
    const r = rig("switch-again", { backoffBaseMs: 1 });
    r.setSwitch(false);
    const [slow, next] = [await r.create("slow"), await r.create("next")];
    r.mode.set(slow, "slow");
    for (const id of [slow, next]) { await r.enable(id); await r.approve(id); }
    expect(r.starts).toEqual([]);
    r.setSwitch(true);
    await waitFor(() => r.m.instancesOf(slow)[0]?.state === "starting", 5000, "the first pass's start");
    // off (its stop ends that start: "ended", no row) and on before the stop settled: the second pass waits for the
    // first, then starts it again (not the ended run); the first pass goes no further
    r.setSwitch(false);
    r.setSwitch(true);
    await waitFor(() => r.starts.length === 2, 5000, "the second pass's start");
    expect([r.starts, r.listedLines(next)]).toEqual([[slow, slow], []]); // (next waits behind the held one: one pass)
    r.release();
    await waitFor(() => r.m.cachedTools(slow) && r.m.cachedTools(next), 5000, "both listed");
    expect([r.starts, r.listedLines(slow), r.listedLines(next)]).toEqual([
      [slow, slow, next], [`mcp ${slow}: started to list its tools (switch on)`, `mcp ${slow}: started to list its tools (switch on)`], [`mcp ${next}: started to list its tools (switch on)`],
    ]);
    expect(r.logs).toContain(`mcp ${slow}: listing its tools ended (mcp_spawn_failed)`);
    await r.gone(slow);
    await r.gone(next);
    // broken and never listed: on alone starts nothing; off (a stop of every row clears broken, as one server's off
    // does) and on gives it one try
    const flaky = await r.create("flaky");
    r.mode.set(flaky, "failInit");
    await r.enable(flaky);
    await r.approve(flaky);
    await waitFor(() => r.logs.includes(`mcp ${flaky}: listing its tools failed (mcp_spawn_failed)`), 5000, "the first failure");
    for (let k = 0; k < 6 && r.m.instancesOf(flaky)[0]?.state !== "broken"; k++) await r.m.acquire(flaky, { origin: "person" }).catch(() => {});
    expect(r.m.instancesOf(flaky).map((i) => i.state)).toEqual(["broken"]);
    const n = r.starts.length;
    r.setSwitch(true);
    expect([r.starts.length, r.listedLines(flaky).length]).toEqual([n, 1]);
    r.setSwitch(false);
    r.setSwitch(true);
    await waitFor(() => r.logs.filter((l) => l === `mcp ${flaky}: listing its tools failed (mcp_spawn_failed)`).length === 2, 5000, "its one try");
    expect([r.starts.slice(n), r.listedLines(flaky).length, r.listedLines(slow).length, r.listedLines(next).length]).toEqual([[flaky], 2, 2, 1]);
  });

  test("a global server turned on in a project where it was off lists once; not while it stays on there, before the approval, needing an install or broken", async () => {
    const r = rig("project-on", { backoffBaseMs: 1 });
    const id = await r.create("shared");
    await r.enable(id);
    await r.approve(id);
    await waitFor(() => r.m.cachedTools(id), 5000, "the approval's list");
    await r.gone(id);
    expect((await r.inProject(id, false)).status).toBe(200);
    expect((await r.view(id)).effective).toBe("off-here");
    expect(r.starts).toEqual([id]); // (off lists nothing)
    expect((await r.inProject(id, true)).status).toBe(200);
    await waitFor(() => r.starts.length === 2 && r.logs.includes(`mcp ${id}: tools listed (8)`), 5000, "the project's list");
    expect(r.listedLines(id).at(-1)).toBe(`mcp ${id}: started to list its tools (turned on in a project)`);
    await r.gone(id);
    await r.inProject(id, true); // (on already: no change, no list; autoList logs its line before its first await)
    expect(r.listedLines(id).length).toBe(2);
    // before the approval, and an npm server not installed: nothing
    const [unapproved, pkg] = [await r.create("unapproved"), await r.create("pkg", { npm: true })];
    for (const x of [unapproved, pkg]) await r.enable(x);
    await r.approve(pkg);
    for (const x of [unapproved, pkg]) { await r.inProject(x, false); await r.inProject(x, true); }
    expect([(await r.view(unapproved)).status.config, (await r.view(pkg)).status.config, r.listedLines(unapproved), r.listedLines(pkg)]).toEqual(["needs_approval", "needs_install", [], []]);
    // broken (calls failed before initialize until it is): on in the project again starts nothing
    const flaky = await r.create("flaky");
    r.mode.set(flaky, "failInit");
    await r.enable(flaky);
    await r.approve(flaky);
    await waitFor(() => r.logs.includes(`mcp ${flaky}: listing its tools failed (mcp_spawn_failed)`), 5000, "the first failure");
    for (let k = 0; k < 6 && r.m.instancesOf(flaky)[0]?.state !== "broken"; k++) await r.m.acquire(flaky, { origin: "person" }).catch(() => {});
    expect(r.m.instancesOf(flaky).map((i) => i.state)).toEqual(["broken"]);
    const n = r.starts.length;
    await r.inProject(flaky, false);
    await r.inProject(flaky, true);
    expect([r.starts.length, r.listedLines(flaky).length, r.starts.filter((x) => x === unapproved || x === pkg)]).toEqual([n, 1, []]);
    expect(r.listedLines(id).length).toBe(2);
  });
});
