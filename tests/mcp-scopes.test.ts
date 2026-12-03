// MCP scopes and SSH remote projects (wave 7.6; D391): a remote project's sessions get this computer's global MCP
// servers (before, the attach gave the manager no remote project, so effective() was [] there and the agent installed
// no MCP extension), its Settings > MCP view answers and a global server can be turned off there; the `mcp` prompt
// section of a remote project's session ends each server line with where it runs ("(this computer)"), a local
// project's section keeps its bytes. The routes, the manager and the agent's MCP tools run in this process
// (registerMcpRoutes with a fake route table, as tests/mcp-autolist.test.ts; the stdio kind an in-memory fake): no
// ssh, no host process, no network. Run:
//   bun test tests/mcp-scopes.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { InMemoryTransport } from "@modelcontextprotocol/client";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { registerMcpRoutes } from "../src/features/mcp.ts";
import { createMcpManager } from "../src/mcp/manager.ts";
import { createMcpTools, MCP_SECTION_LINES, mcpExtensionName } from "../src/mcp/tools.ts";
import { fakeMcpServer } from "./fixtures/fake-mcp.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { FAKE_MCP, MCP_TEST_BUN, waitFor } from "./helpers/mcp.ts";

cleanEnv();
const tmp = tmpHome("piayn-mcp-scopes-");
const LOCAL = "plocalscope", REMOTE = "premotescop", HOST = "hscopeshost";
const closers: (() => Promise<unknown> | unknown)[] = [];
afterAll(async () => { for (const c of closers.reverse()) await Promise.resolve(c()).catch(() => {}); });

/** The routes, a manager and the agent's MCP tools in this process; one local and one remote project. */
function rig(name: string) {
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
  const all = [local, remote];
  registerMcpRoutes({
    route: (_p, _o, h) => { handler = h; }, json: (status, body) => Response.json(body, { status }), log: (l) => logs.push(l), paths,
    extensions: { isEnabled: () => true, onChange: () => {} } as any,
    // as the ProjectStore: list() the local projects only, listAll() and get() both
    projects: { get: (id: string) => all.find((p) => p.id === id), list: () => [local], listAll: () => all, knownIds: () => all.map((p) => p.id), onRemoved: () => {}, unreadable: false } as any,
    auth: "off", manager: m, env: {},
  });
  m.registerTransport("stdio", async (x) => {
    const [client, server] = InMemoryTransport.createLinkedPair();
    const fake = fakeMcpServer({ name: x.server.name, stderr: () => {} });
    server.onmessage = (msg: any) => { void Promise.resolve(fake.handle(msg)).then((r) => r && server.send(r as any)).catch(() => {}); };
    await server.start();
    closers.push(() => server.close());
    return client;
  });
  const call = async (method: string, path: string, body?: unknown) => {
    const url = new URL(`http://piayn${path}`);
    const res = await handler({ req: new Request(url, { method }), url, smallJson: async () => ({ body }) });
    return { status: res.status, j: (await res.json()) as any };
  };
  const create = async (body: Record<string, unknown>) => {
    const r = await call("POST", "/api/mcp", { transport: "stdio", stdio: { launch: { kind: "command", command: MCP_TEST_BUN, args: [FAKE_MCP] } }, ...body });
    if (r.status !== 201) throw new Error(`create: ${r.status} ${JSON.stringify(r.j)}`);
    return r.j.server.id as string;
  };
  const ready = async (id: string) => {
    const g = await call("GET", `/api/mcp/${id}/approve`);
    expect((await call("POST", `/api/mcp/${id}/approve`, { hash: g.j.hash })).status).toBe(200);
    expect((await call("POST", `/api/mcp/${id}/enable`, { on: true })).status).toBe(200);
    await waitFor(() => m.cachedTools(id), 5000, "the tools listed");
  };
  const installed: string[] = [];
  const agent = createMcpTools({ source: m, registry: { install(e: any) { installed.push(e.name); }, uninstall() {} }, log: () => {}, syncMs: 5 });
  const section = (pid: string) => agent.promptSection(pid, { only: false, selected: [mcpExtensionName(pid)] });
  return { m, call, create, ready, agent, section, installed, logs };
}

describe("a remote project gets this computer's global servers (D391)", () => {
  test("effective, the extension and the prompt section: the remote one names where the server runs, the local one keeps its bytes", async () => {
    const r = rig("global");
    const id = await r.create({ name: "alpha", scope: "global" });
    await r.ready(id);
    expect(r.m.projectIds().sort()).toEqual([LOCAL, REMOTE].sort()); // (a restart's seed syncs the remote project too)
    expect(r.m.effective(REMOTE).map((e) => [e.server.id, e.source])).toEqual([[id, "global"]]);
    await waitFor(() => r.agent.installed(REMOTE) && r.agent.installed(LOCAL), 5000, "both extensions");
    expect(r.installed).toContain(mcpExtensionName(REMOTE));
    // the local session's section: the lines as before (no place)
    expect(r.section(LOCAL)).toBe([...MCP_SECTION_LINES, "MCP servers:", "- alpha (tools mcp__alpha__*)"].join("\n"));
    expect(r.section(REMOTE)).toBe([...MCP_SECTION_LINES, "MCP servers:", "- alpha (tools mcp__alpha__*) (this computer)"].join("\n"));
  });

  test("Settings > MCP: the remote project's view answers and a global server is turned off there only; no server is made in it yet", async () => {
    const r = rig("view");
    const id = await r.create({ name: "beta", scope: "global" });
    const v = await r.call("GET", `/api/mcp?project=${REMOTE}`);
    expect([v.status, v.j.servers.map((s: any) => [s.id, s.effective]), v.j.effective]).toEqual([200, [[id, "off"]], []]);
    await r.ready(id);
    expect((await r.call("GET", `/api/mcp?project=${REMOTE}`)).j.effective).toEqual([{ id, source: "global" }]);
    const off = await r.call("POST", `/api/mcp/${id}/project`, { projectId: REMOTE, on: false });
    expect([off.status, off.j.server.effective, off.j.server.projectsOff]).toEqual([200, "off-here", [REMOTE]]);
    expect([r.m.effective(REMOTE), r.m.effective(LOCAL).length]).toEqual([[], 1]);
    await waitFor(() => !r.agent.installed(REMOTE), 5000, "the remote extension gone");
    expect(r.section(REMOTE)).toBeUndefined();
    // a server of the remote project's own: not yet (no such project for a create or an import)
    const made = await r.call("POST", "/api/mcp", { name: "own", scope: "project", projectId: REMOTE, transport: "stdio", stdio: { launch: { kind: "command", command: MCP_TEST_BUN, args: [FAKE_MCP] } } });
    expect([made.status, made.j.code]).toEqual([404, "mcp_no_project"]);
    const imp = await r.call("POST", "/api/mcp/import", { scope: "project", projectId: REMOTE, text: `${MCP_TEST_BUN} ${FAKE_MCP}` });
    expect([imp.status, imp.j.code]).toEqual([404, "mcp_no_project"]);
    expect((await r.call("GET", "/api/mcp?project=pnosuchproj")).status).toBe(404);
  });
});
