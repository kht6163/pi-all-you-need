// MCP scopes and SSH hosts (wave 7.6). D391: a remote project's sessions get this computer's global MCP servers (before,
// the attach gave the manager no remote project, so effective() was [] there and the agent installed no MCP extension),
// its Settings > MCP view answers; the `mcp` prompt section of a remote project's session ends each server line with
// where it runs ("(this computer)", "(host <name>)"), a local project's section keeps its bytes. D392-D393, D396, D402,
// D403 (Stage 7.6b): scope "host" and `remote` (a remote project's own servers run on its host), one name per scope key,
// project > host > global and the per-project off of a host's server (only on that host), the approval spec with the
// host, the SSH states (ssh_off, no_host, remote_unsupported, no pin), a server of a host never starting on this
// computer's kinds, and a removed host's servers going with it (and at startup). The routes, the manager and the agent's
// MCP tools run in this process (registerMcpRoutes with a fake route table, as tests/mcp-autolist.test.ts; the SSH
// feature a fake host list; the transport kinds in-memory fakes): no ssh, no host process, no network. Run:
//   bun test tests/mcp-scopes.test.ts
import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { InMemoryTransport } from "@modelcontextprotocol/client";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { registerMcpRoutes } from "../src/features/mcp.ts";
import { launchHash, McpRefused } from "../src/mcp/config.ts";
import { refuse } from "../src/refusal.ts";
import { createMcpManager } from "../src/mcp/manager.ts";
import { createMcpTools, MCP_SECTION_LINES, mcpExtensionName } from "../src/mcp/tools.ts";
import { fakeMcpServer } from "./fixtures/fake-mcp.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { FAKE_MCP, MCP_TEST_BUN, waitFor, NO_RUNTIMES_SET } from "./helpers/mcp.ts";

setDefaultTimeout(10_000); // (Stage 12.3x) twice its waits' longest cap (5 s): a slow wait fails with its message, not bun's kill of the file's processes

cleanEnv();
const tmp = tmpHome("piayn-mcp-scopes-");
const LOCAL = "plocalscope", REMOTE = "premotescop", OTHER = "pothersshpj", HOST = "hscopeshost", HOST2 = "hscopehost2";
const closers: (() => Promise<unknown> | unknown)[] = [];
afterAll(async () => { for (const c of closers.reverse()) await Promise.resolve(c()).catch(() => {}); });
const cmd = { kind: "command", command: MCP_TEST_BUN, args: [FAKE_MCP] };

type Host = { id: string; name: string; dest: string; platform?: { os: string } };

/** The routes, a manager and the agent's MCP tools in this process; a local project, two remote ones on two hosts. */
function rig(name: string, o: { hosts?: Host[]; ssh?: boolean; skipped?: string[] } = {}) {
  const root = join(tmp, name), data = join(root, "data"), proj = join(root, "proj");
  mkdirSync(data, { recursive: true });
  mkdirSync(proj, { recursive: true });
  const paths = { root, data, run: join(data, "run"), logs: join(root, "logs") };
  const logs: string[] = [];
  const m = createMcpManager({ paths, log: (l) => logs.push(l), env: {}, idleMs: 150 });
  closers.push(() => m.close());
  let handler!: (c: any) => Promise<Response>;
  const local = { id: LOCAL, path: proj, name: "Local" };
  const remote = { id: REMOTE, path: "/home/u/proj", name: "Remote", host: HOST };
  const other = { id: OTHER, path: "/home/u/other", name: "Other", host: HOST2 };
  const all = [local, remote, other];
  const sw: Record<string, boolean> = { mcp: true, ssh: o.ssh ?? true };
  const swFns: ((v: { id: string; on: boolean }) => void)[] = [];
  const setSwitch = (id: string, on: boolean) => { sw[id] = on; for (const f of swFns) f({ id, on }); };
  let hosts: Host[] = o.hosts ?? [{ id: HOST, name: "devbox", dest: "u@devbox", platform: { os: "linux" } }, { id: HOST2, name: "other", dest: "other" }];
  const removedFns: ((id: string) => void)[] = [];
  const store = registerMcpRoutes({
    route: (_p, _o, h) => { handler = h; }, json: (status, body) => Response.json(body, { status }), log: (l) => logs.push(l), paths,
    extensions: { isEnabled: (id: string) => !!sw[id], onChange: (fn: (v: { id: string; on: boolean }) => void) => { swFns.push(fn); } } as any,
    // as the ProjectStore: list() the local projects only, listAll() and get() both
    projects: { get: (id: string) => all.find((p) => p.id === id), list: () => [local], listAll: () => all, knownIds: () => all.map((p) => p.id), onRemoved: () => {}, unreadable: false } as any,
    auth: "off", manager: m, env: {},
    ssh: () => ({
      hosts: { list: () => hosts.map((h) => ({ ...h })), get: (id: string) => hosts.find((h) => h.id === id), knownIds: () => [...hosts.map((h) => h.id), ...(o.skipped ?? [])], unreadable: false },
      transport: { state: (id: string) => ({ id, state: "ready", since: 1 }) },
      onHostRemoved: (fn: (id: string) => void) => { removedFns.push(fn); },
      // (Stage 7.6e) the host resolves an http server's name at a save: here a public answer for example.com
      remote: { mcpHost: () => ({ resolve: async (name: string) => (name === "example.com" ? ["93.184.216.34"] : []) }) },
    }) as any,
  });
  const starts: string[] = [];
  const fakeKind = (kind: string) => async (x: any) => {
    starts.push(`${kind}:${x.server.id}`);
    const [client, server] = InMemoryTransport.createLinkedPair();
    const fake = fakeMcpServer({ name: x.server.name, stderr: () => {} });
    server.onmessage = (msg: any) => { void Promise.resolve(fake.handle(msg)).then((r) => r && server.send(r as any)).catch(() => {}); };
    await server.start();
    closers.push(() => server.close());
    return client;
  };
  m.registerTransport("stdio", fakeKind("stdio"));
  m.registerTransport("ssh-stdio", fakeKind("ssh-stdio"));
  const call = async (method: string, path: string, body?: unknown) => {
    const url = new URL(`http://piayn${path}`);
    const res = await handler({ req: new Request(url, { method }), url, smallJson: async () => ({ body }) });
    return { status: res.status, j: (await res.json()) as any };
  };
  const create = async (body: Record<string, unknown>) => {
    const r = await call("POST", "/api/mcp", { transport: "stdio", stdio: { launch: cmd }, ...body });
    if (r.status !== 201) throw new Error(`create: ${r.status} ${JSON.stringify(r.j)}`);
    return r.j.server as any;
  };
  /** What Stage 7.6d's approval writes for a server of a host: its program pin (mcp/pkgs/<id>/install.json {remote: true}). */
  const pin = (id: string) => {
    const s = store.get(id)!;
    mkdirSync(join(root, "mcp", "pkgs", id), { recursive: true });
    writeFileSync(join(root, "mcp", "pkgs", id, "install.json"), JSON.stringify({ remote: true, seq: s.install.seq, approval: s.approval?.hash, files: [{ path: MCP_TEST_BUN, sha256: "ab".repeat(32) }], at: 5 }));
  };
  const approve = async (id: string) => {
    const g = await call("GET", `/api/mcp/${id}/approve`);
    expect((await call("POST", `/api/mcp/${id}/approve`, { hash: g.j.hash })).status).toBe(200);
    return g.j;
  };
  const ready = async (id: string) => {
    const remoteOne = !!store.get(id)!.remote;
    await approve(id);
    if (remoteOne) pin(id);
    expect((await call("POST", `/api/mcp/${id}/enable`, { on: true })).status).toBe(200);
    if (remoteOne) void m.autoList(id, "test"); // (the pin came after the approval's auto-list)
    await waitFor(() => m.cachedTools(id), 5000, "the tools listed");
  };
  const installed: string[] = [];
  const agent = createMcpTools({ source: m, registry: { install(e: any) { installed.push(e.name); }, uninstall() {} }, log: () => {}, syncMs: 5 });
  const section = (pid: string) => agent.promptSection(pid, { only: false, selected: [mcpExtensionName(pid)] });
  const removeHost = (id: string) => { hosts = hosts.filter((h) => h.id !== id); for (const f of removedFns) f(id); };
  return { m, store, call, create, approve, ready, pin, agent, section, installed, logs, starts, setSwitch, removeHost, root, paths };
}
const ids = (list: any[]) => list.map((s: any) => s.id).sort();

describe("a remote project gets this computer's global servers (D391)", () => {
  test("effective, the extension and the prompt section: the remote one names where the server runs, the local one keeps its bytes", async () => {
    const r = rig("global");
    const id = (await r.create({ name: "alpha", scope: "global" })).id;
    await r.ready(id);
    expect(r.m.projectIds().sort()).toEqual([LOCAL, REMOTE, OTHER].sort()); // (a restart's seed syncs the remote project too)
    expect(r.m.effective(REMOTE).map((e) => [e.server.id, e.source])).toEqual([[id, "global"]]);
    await waitFor(() => r.agent.installed(REMOTE) && r.agent.installed(LOCAL), 5000, "both extensions");
    expect(r.installed).toContain(mcpExtensionName(REMOTE));
    // the local session's section: the lines as before (no place)
    expect(r.section(LOCAL)).toBe([...MCP_SECTION_LINES, "MCP servers:", "- alpha (tools mcp__alpha__*)"].join("\n"));
    expect(r.section(REMOTE)).toBe([...MCP_SECTION_LINES, "MCP servers:", "- alpha (tools mcp__alpha__*) (this computer)"].join("\n"));
  });

  test("Settings > MCP: the remote project's view answers and a global server is turned off there only", async () => {
    const r = rig("view");
    const id = (await r.create({ name: "beta", scope: "global" })).id;
    const v = await r.call("GET", `/api/mcp?project=${REMOTE}`);
    expect([v.status, v.j.servers.map((s: any) => [s.id, s.effective, s.host]), v.j.effective]).toEqual([200, [[id, "off", null]], []]);
    await r.ready(id);
    expect((await r.call("GET", `/api/mcp?project=${REMOTE}`)).j.effective).toEqual([{ id, source: "global" }]);
    const off = await r.call("POST", `/api/mcp/${id}/project`, { projectId: REMOTE, on: false });
    expect([off.status, off.j.server.effective, off.j.server.projectsOff]).toEqual([200, "off-here", [REMOTE]]);
    expect([r.m.effective(REMOTE), r.m.effective(LOCAL).length]).toEqual([[], 1]);
    await waitFor(() => !r.agent.installed(REMOTE), 5000, "the remote extension gone");
    expect(r.section(REMOTE)).toBeUndefined();
    expect((await r.call("GET", "/api/mcp?project=pnosuchproj")).status).toBe(404);
  });
});

describe("servers of SSH hosts (D392, D393, D396, D403)", () => {
  test("create: scope host and a remote project's own server get `remote`; one name per scope key; no local PATH, no reachesHome; (Stage 7.7e) a docker image, installed there", async () => {
    const r = rig("create");
    const h = await r.create({ name: "fs", scope: "host", hostId: HOST, stdio: { launch: cmd, reachesHome: true } });
    expect([h.scope, h.projectId, h.host, h.opts.reachesHome, h.warnings]).toEqual(["host", null, { id: HOST, name: "devbox", dest: "u@devbox" }, false, ["shared_host"]]);
    expect(r.store.get(h.id)!.remote).toEqual({ hostId: HOST, dest: "u@devbox" });
    const p = await r.create({ name: "fs", scope: "project", projectId: REMOTE, stdio: { launch: cmd, cwd: "project" } });
    expect([p.scope, p.projectId, p.host?.id, p.launch.cwd, p.warnings]).toEqual(["project", REMOTE, HOST, "project", []]);
    // a hand-edited row (approved as it is) never runs where its project is not: no `remote`, or another host's
    const row = r.store.get(p.id)!;
    const { remote: _r, ...bare } = row;
    const moved = { ...row, remote: { hostId: HOST2, dest: "other" } };
    for (const x of [bare, moved] as any[]) expect(r.m.statusOf({ ...x, enabled: true, approval: { hash: launchHash(x, NO_RUNTIMES_SET), at: 1, runtimes: {} } }).config).toBe("no_host");
    // the same name: in this computer's globals, in the other host, and in a local project — each its own scope key
    for (const b of [{ scope: "global" }, { scope: "host", hostId: HOST2 }, { scope: "project", projectId: LOCAL }]) await r.create({ name: "fs", ...b });
    const again = await r.call("POST", "/api/mcp", { name: "fs", scope: "host", hostId: HOST, transport: "stdio", stdio: { launch: cmd } });
    expect([again.status, again.j.code]).toEqual([409, "mcp_name_taken"]);
    const refusals: [Record<string, unknown>, number, string][] = [
      [{ scope: "host", hostId: "hnosuchhost" }, 400, "mcp_no_host"],
      [{ scope: "host" }, 400, "mcp_no_host"],
      [{ scope: "global", hostId: HOST }, 400, "bad_mcp"],
      [{ scope: "host", hostId: HOST, remote: { hostId: HOST2, dest: "x" } }, 400, "mcp_immutable"],
      [{ scope: "host", hostId: HOST, stdio: { launch: { kind: "command", command: "fake-mcp", args: [] } } }, 400, "mcp_bad_command"],
      [{ scope: "host", hostId: HOST, stdio: { launch: { ...cmd, args: ["${project}"] } } }, 400, "mcp_project_only"],
    ];
    for (const [b, status, code] of refusals) {
      const x = await r.call("POST", "/api/mcp", { name: "nope", transport: "stdio", stdio: { launch: cmd }, ...b });
      expect([b, x.status, x.j.code]).toEqual([b, status, code]);
    }
    // (Stage 7.7e, D407) a docker image on a host: taken (its CLI is the host's: none known without the host's side here)
    const dk = await r.create({ name: "dk", scope: "host", hostId: HOST, stdio: { launch: { kind: "docker", image: "mcp/x", tag: "1", flags: ["-e", "API_KEY"], args: [] } } });
    expect([dk.launch.kind, dk.host?.id, dk.install.state, r.store.get(dk.id)!.stdio!.resolved]).toEqual(["docker", HOST, "needed", {}]);
    const dh = await r.call("POST", "/api/mcp", { name: "dh", scope: "host", hostId: HOST, transport: "stdio", stdio: { launch: { kind: "docker", image: "mcp/x", tag: "1", flags: [], args: [] }, env: [{ name: "DOCKER_HOST", secret: false, value: "tcp://x:2375" }] } });
    expect([dh.status, dh.j.code]).toEqual([400, "bad_mcp"]); // (docker's own variables are the host's login environment's)
    // an absolute command that is not a file here is fine for a host (it is the host's path)
    const abs = await r.create({ name: "abs", scope: "host", hostId: HOST, stdio: { launch: { kind: "command", command: "/opt/remote/mcp-x", args: [] } } });
    expect(abs.launch.display).toContain("/opt/remote/mcp-x");
    // scope, projectId, hostId: immutable
    const ed = await r.call("POST", `/api/mcp/${h.id}`, { hostId: HOST2 });
    expect([ed.status, ed.j.code, ed.j.params]).toEqual([400, "mcp_immutable", { field: "hostId" }]);
    // the import takes scope host too
    const imp = await r.call("POST", "/api/mcp/import", { scope: "host", hostId: HOST, text: `${MCP_TEST_BUN} ${FAKE_MCP}`, apply: true, pick: ["fake-mcp"], values: { "fake-mcp": { name: "imported" } } });
    expect([imp.status, imp.j.created?.map((s: any) => [s.name, s.scope, s.host?.id])]).toEqual([200, [["imported", "host", HOST]]]);
  });

  test("the approval: always needed (a public http server too), the spec names the host, another host is another hash; the notes name the host", async () => {
    const r = rig("approve");
    const h = await r.create({ name: "fs", scope: "host", hostId: HOST });
    const info = await r.approve(h.id);
    expect([info.spec.remote, info.spec.scope, info.notes.host, info.notes.needed]).toEqual([{ hostId: HOST, dest: "u@devbox" }, "host", { name: "devbox", dest: "u@devbox" }, true]);
    const local = r.store.get((await r.create({ name: "fs", scope: "global" })).id)!;
    expect("remote" in (await r.call("GET", `/api/mcp/${local.id}/approve`)).j.spec).toBe(false); // (this computer's hash as before)
    const twin = r.store.get((await r.create({ name: "fs", scope: "host", hostId: HOST2 })).id)!;
    expect(launchHash(twin, NO_RUNTIMES_SET)).not.toBe(launchHash(r.store.get(h.id)!, NO_RUNTIMES_SET));
    const web = await r.create({ name: "web", scope: "host", hostId: HOST, transport: "http", http: { url: "https://example.com/mcp" }, stdio: undefined });
    expect([web.http.net, web.approval.state]).toEqual(["public", "needed"]);
  });

  test("states: no pin is needs_install (a Windows host's too); ssh off is ssh_off (and stops them); a host's server starts on the ssh kind only", async () => {
    const r = rig("states", { hosts: [{ id: HOST, name: "devbox", dest: "u@devbox", platform: { os: "linux" } }, { id: HOST2, name: "win", dest: "win", platform: { os: "windows" } }] });
    const h = (await r.create({ name: "fs", scope: "host", hostId: HOST })).id;
    await r.approve(h);
    await r.call("POST", `/api/mcp/${h}/enable`, { on: true });
    const st = async (id: string) => (await r.call("GET", `/api/mcp?host=${HOST}`)).j.servers.find((s: any) => s.id === id)?.status ?? r.m.statusOf(r.store.get(id)!);
    expect((await st(h)).config).toBe("needs_install");
    const ins = await r.call("POST", `/api/mcp/${h}/install`, {});
    expect([ins.status, ins.j.code]).toEqual([400, "bad_mcp"]); // (a command server has nothing to install)
    r.pin(h);
    expect((await st(h)).config).toBe("ok");
    await r.call("POST", `/api/mcp/${h}/test`, {});
    expect(r.starts).toEqual([`ssh-stdio:${h}`]); // never this computer's stdio kind
    // the start found another file: pin_changed until a new approval; trust (seq + 1) then approve again
    r.m.notePin(h, true);
    expect((await st(h)).config).toBe("pin_changed");
    expect((await r.call("POST", `/api/mcp/${h}/trust`, {})).status).toBe(200);
    await r.approve(h);
    r.pin(h);
    expect((await st(h)).config).toBe("ok");
    // the ssh switch off: ssh_off, and its running instance stops
    expect(r.m.status().some((i) => i.id === h)).toBe(true);
    r.setSwitch("ssh", false);
    expect(r.m.statusOf(r.store.get(h)!).config).toBe("ssh_off");
    await waitFor(() => !r.m.status().some((i) => i.id === h && i.state === "ready"), 5000, "the host's server stopped");
    const run = await r.call("POST", `/api/mcp/${h}/start`, {});
    expect([run.status, run.j.code, run.j.params]).toEqual([409, "mcp_ssh_unavailable", { reason: "ssh_off" }]);
    const g = await r.call("GET", "/api/mcp");
    expect([g.j.ssh, g.j.hosts]).toEqual([false, undefined]);
    r.setSwitch("ssh", true);
    expect((await r.call("GET", "/api/mcp")).j.hosts.map((x: any) => [x.id, x.name, x.os, x.state])).toEqual([[HOST, "devbox", "linux", "ready"], [HOST2, "win", "windows", "ready"]]);
    // a stdio server of a Windows host runs there too since Stage 7.6h (D401): no pin yet is needs_install, as on Linux
    // (remote_unsupported is a platform no host's stdio server runs on)
    const w = (await r.create({ name: "fs", scope: "host", hostId: HOST2 })).id;
    await r.approve(w);
    await r.call("POST", `/api/mcp/${w}/enable`, { on: true });
    expect(r.m.statusOf(r.store.get(w)!)).toEqual({ config: "needs_install" });
    // a package server on a host: no install job; its view shows the version
    const npm = await r.create({ name: "pkg", scope: "host", hostId: HOST, stdio: { launch: { kind: "npm", package: "@x/mcp", version: "1.2.3", args: [] } } });
    expect([npm.install.state, npm.install.version]).toEqual(["none", "1.2.3"]);
    expect((await r.call("POST", `/api/mcp/${npm.id}/reinstall`, {})).j.code).toBe("mcp_remote_unsupported");
  });

  test("project > host > global: shadows, per-project off only on its host (mcp_not_here elsewhere), the views, the prompt's places", async () => {
    const r = rig("merge");
    const g = (await r.create({ name: "fs", scope: "global" })).id;
    const gOnly = (await r.create({ name: "web", scope: "global" })).id;
    const h = (await r.create({ name: "fs", scope: "host", hostId: HOST })).id;
    const hOnly = (await r.create({ name: "git", scope: "host", hostId: HOST })).id;
    for (const id of [g, gOnly, h, hOnly]) await r.ready(id);
    const eff = (pid: string) => r.m.effective(pid).map((e) => `${e.server.id}:${e.source}${e.shadows ? `>${e.shadows}` : ""}`);
    expect(eff(REMOTE)).toEqual([`${gOnly}:global`, `${h}:host>${g}`, `${hOnly}:host`]);
    expect(eff(LOCAL)).toEqual([`${g}:global`, `${gOnly}:global`]);
    expect(eff(OTHER)).toEqual([`${g}:global`, `${gOnly}:global`]);
    const p = (await r.create({ name: "fs", scope: "project", projectId: REMOTE })).id;
    await r.ready(p);
    expect(eff(REMOTE)).toEqual([`${gOnly}:global`, `${hOnly}:host`, `${p}:project>${h}`]);
    const view = await r.call("GET", `/api/mcp?project=${REMOTE}`);
    expect([ids(view.j.servers), view.j.servers.find((s: any) => s.id === g).effective, view.j.servers.find((s: any) => s.id === g).shadowedBy, view.j.servers.find((s: any) => s.id === h).shadowedBy])
      .toEqual([[g, gOnly, h, hOnly, p].sort(), "shadowed", p, p]);
    expect(ids((await r.call("GET", `/api/mcp?project=${LOCAL}`)).j.servers)).toEqual([g, gOnly].sort());
    expect(ids((await r.call("GET", `/api/mcp?host=${HOST}`)).j.servers)).toEqual([g, gOnly, h, hOnly].sort());
    expect(ids((await r.call("GET", `/api/mcp?host=${HOST2}`)).j.servers)).toEqual([g, gOnly].sort());
    expect((await r.call("GET", "/api/mcp?host=hnosuchhost")).j.code).toBe("mcp_no_host");
    // a host's server off in one of its projects; not in a local project or one on another host
    for (const pid of [LOCAL, OTHER]) expect((await r.call("POST", `/api/mcp/${hOnly}/project`, { projectId: pid, on: false })).j.code).toBe("mcp_not_here");
    expect((await r.call("POST", `/api/mcp/${p}/project`, { projectId: REMOTE, on: false })).j.code).toBe("bad_mcp");
    const off = await r.call("POST", `/api/mcp/${hOnly}/project`, { projectId: REMOTE, on: false });
    expect([off.status, off.j.server.effective]).toEqual([200, "off-here"]);
    expect(eff(REMOTE)).toEqual([`${gOnly}:global`, `${p}:project>${h}`]);
    // the remote session's prompt: where each runs
    await waitFor(() => (r.section(REMOTE) ?? "").includes("- fs ") && !(r.section(REMOTE) ?? "").includes("- git "), 5000, "the remote section");
    expect(r.section(REMOTE)!.split("\n").filter((l) => l.startsWith("- "))).toEqual(["- web (tools mcp__web__*) (this computer)", "- fs (tools mcp__fs__*) (host devbox)"]);
    expect(r.section(LOCAL)!.split("\n").filter((l) => l.startsWith("- "))).toEqual(["- fs (tools mcp__fs__*)", "- web (tools mcp__web__*)"]);
    // (Stage 7.6f) a tool card names the SSH host its server runs on (details only: never the model's text)
    expect([r.agent.cardOf(REMOTE, "mcp__fs__echo")?.mcp, r.agent.cardOf(REMOTE, "mcp__web__echo")?.mcp.host, r.agent.cardOf(LOCAL, "mcp__fs__echo")?.mcp.host])
      .toEqual([{ server: "fs", transport: "stdio", scope: "project", tool: "echo", host: "devbox" }, undefined, undefined]);
  });

  test("(Stage 7.6j) no pin at the start: the model reads that a server of an SSH host is not approved there; a local server's text keeps its bytes", async () => {
    const r = rig("unpinned");
    const g = (await r.create({ name: "loc", scope: "global" })).id;
    const h = (await r.create({ name: "rem", scope: "host", hostId: HOST })).id;
    for (const id of [g, h]) await r.ready(id);
    // the start refuses mcp_not_installed (the ssh-stdio transport's pin gone between the state and the start; a local
    // package server not installed): the agent's tools over the same manager, its acquire refusing
    const exts: any[] = [];
    const tools = createMcpTools({
      source: { ...r.m, acquire: async () => { throw refuse(McpRefused, "mcp_not_installed", "the program on the SSH host is not pinned: approve the server again"); } },
      registry: { install(e: any) { exts.push(e); }, uninstall() {} }, log: () => {}, syncMs: 5,
    });
    tools.sync(REMOTE);
    const ext = exts.findLast((e) => e.name === mcpExtensionName(REMOTE));
    const run = async (name: string) => (await ext.tools.find((x: any) => x.name === name).execute({ text: "x" }, { conversationId: 5 }, {})).output[0].text;
    expect(await run("mcp__rem__echo")).toBe("MCP server rem is not approved on its SSH host: approve it again in Settings > MCP");
    expect(await run("mcp__loc__echo")).toBe("MCP server loc is not installed: install it in Settings > MCP");
  });

  test("a removed host takes its servers and their off marks (D403); at startup those of a host removed meanwhile", async () => {
    const r = rig("remove");
    const h = (await r.create({ name: "fs", scope: "host", hostId: HOST })).id;
    const h2 = (await r.create({ name: "fs", scope: "host", hostId: HOST2 })).id;
    const g = (await r.create({ name: "web", scope: "global" })).id;
    await r.call("POST", `/api/mcp/${h}/project`, { projectId: REMOTE, on: false });
    await r.call("POST", `/api/mcp/${g}/project`, { projectId: REMOTE, on: false });
    await Bun.sleep(0); // (the routes link the SSH feature in a microtask)
    r.removeHost(HOST);
    expect(r.store.list().map((s) => s.id).sort()).toEqual([h2, g].sort());
    expect(r.store.doc().projects[REMOTE]).toEqual({ disabledGlobals: [g] });
    expect(r.logs).toContain(`ssh host ${HOST}: its MCP servers were removed (${h})`);
    // a restart (the same home) with HOST2 gone from the host list too: its server goes at the link
    r.store.close();
    const kept = rig("remove", { hosts: [], skipped: [HOST2] }); // (a row the host list skipped: its servers stay)
    await Bun.sleep(0);
    expect(kept.store.list().map((s) => s.id).sort()).toEqual([h2, g].sort());
    kept.store.close();
    const r2 = rig("remove", { hosts: [] });
    expect(r2.store.list().map((s) => s.id).sort()).toEqual([h2, g].sort());
    await Bun.sleep(0);
    expect(r2.store.list().map((s) => s.id)).toEqual([g]);
    expect(r2.logs).toContain(`mcp: removed 1 server(s) of SSH hosts that are gone (${h2})`);
  });
});
