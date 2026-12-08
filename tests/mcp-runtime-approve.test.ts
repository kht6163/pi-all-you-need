// (Stage 10.7a, D531, user decision 2026-12-09: "approve MCP again" — SR5b O1) A runtime path a person set is inside
// the approval: Settings > MCP's runtimes (McpDoc.runtimes node / uv / docker, POST /api/mcp/runtimes) are in the hash of
// every approved server of this computer that runs them (npm: node; an exact PyPI version: uv; docker: docker), and an
// SSH host's runtime (the bun or node its helper runs on — the program that gets a server's env and starts it) in the
// hash of every server of that host. Setting, changing or clearing one makes those servers "changed" (a start refused
// mcp_needs_approval) and names them in the route's answer and the log; a new approval starts them again. A runtime
// nobody set (the PATH, PIAYN_MCP_<NAME>, an SSH host's probe) stays D522's: found at every start, no new approval. The
// upgrade: an approval recorded before 10.7a while a runtime was set already keeps holding (that setting is taken as
// approved), a change after it does not. The routes, the manager and the SSH side's fake run in this process (as
// tests/mcp-scopes.test.ts); the transports are in-memory fakes: no npm, uv, docker or ssh, nothing on the network. Run:
//   bun test tests/mcp-runtime-approve.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { InMemoryTransport } from "@modelcontextprotocol/client";
import { copyFileSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { registerMcpRoutes } from "../src/features/mcp.ts";
import { sha256hex } from "../src/mcp/config.ts";
import { createMcpManager } from "../src/mcp/manager.ts";
import { fakeMcpServer } from "./fixtures/fake-mcp.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { FAKE_MCP, MCP_TEST_BUN } from "./helpers/mcp.ts";

cleanEnv();
const tmp = tmpHome("piayn-mcp-runtime-approve-");
const HOST = "hrtapprove1", HOST2 = "hrtapprove2";
const closers: (() => Promise<unknown> | unknown)[] = [];
afterAll(async () => { for (const c of closers.reverse()) await Promise.resolve(c()).catch(() => {}); });

/** An executable file at <tmp>/<dir>/<name> (a link to bun: only its path matters here). */
function exe(dir: string, name: string): string {
  const d = join(tmp, dir);
  mkdirSync(d, { recursive: true });
  const p = join(d, name);
  try { symlinkSync(MCP_TEST_BUN, p); } catch {}
  return p;
}

type Host = { id: string; name: string; dest: string; runtime?: string; platform?: { os: string; runtime?: { kind: string; path: string; version: string } } };

/** The routes, the manager and a fake SSH side in this process; `env` is the routes' and the manager's (a test moves its PATH). */
function rig(name: string, o: { hosts?: Host[]; before?: (data: string) => void } = {}) {
  const root = join(tmp, name), data = join(root, "data");
  mkdirSync(data, { recursive: true });
  o.before?.(data);
  const paths = { root, data, run: join(data, "run"), logs: join(root, "logs") };
  const logs: string[] = [];
  const env: Record<string, string> = { PATH: "/nonexistent" };
  const m = createMcpManager({ paths, log: (l) => logs.push(l), env, idleMs: 150, autoList: false });
  closers.push(() => m.close());
  let handler!: (c: any) => Promise<Response>;
  const hosts: Host[] = o.hosts ?? [{ id: HOST, name: "devbox", dest: "u@devbox", platform: { os: "linux" } }];
  const edited: ((id: string, before: any) => string[] | void)[] = [];
  const store = registerMcpRoutes({
    route: (_p, _o, h) => { handler = h; }, json: (status, body) => Response.json(body, { status }), log: (l: string) => logs.push(l), paths,
    extensions: { isEnabled: (id: string) => id === "mcp" || id === "ssh", onChange: () => {} } as any,
    projects: { get: () => undefined, list: () => [], listAll: () => [], knownIds: () => [], onRemoved: () => {}, unreadable: false } as any,
    auth: "off", manager: m, env,
    ssh: () => ({
      hosts: { list: () => hosts.map((h) => ({ ...h })), get: (id: string) => { const h = hosts.find((x) => x.id === id); return h ? { ...h } : undefined; }, knownIds: () => hosts.map((h) => h.id), unreadable: false },
      transport: { state: (id: string) => ({ id, state: "ready", since: 1 }) },
      onHostRemoved: () => {},
      onHostEdited: (fn: (id: string, before: any) => string[] | void) => { edited.push(fn); },
      remote: { mcpHost: () => ({}) },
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
    const r = await call("POST", "/api/mcp", { scope: "global", transport: "stdio", ...body });
    if (r.status !== 201) throw new Error(`create: ${r.status} ${JSON.stringify(r.j)}`);
    await call("POST", `/api/mcp/${r.j.server.id}/enable`, { on: true });
    return r.j.server.id as string;
  };
  /** What the approval of a server of a host writes there (its program pin, keyed by the approval's hash). */
  const pin = (id: string) => {
    const s = store.get(id)!;
    mkdirSync(join(root, "mcp", "pkgs", id), { recursive: true });
    writeFileSync(join(root, "mcp", "pkgs", id, "install.json"), JSON.stringify({ remote: true, seq: s.install.seq, approval: s.approval?.hash, files: [{ path: "/opt/x", sha256: "ab".repeat(32) }], at: 5 }));
  };
  const approve = async (id: string) => {
    const g = await call("GET", `/api/mcp/${id}/approve`);
    const p = await call("POST", `/api/mcp/${id}/approve`, { hash: g.j.hash });
    if (p.status !== 200) throw new Error(`approve: ${p.status} ${JSON.stringify(p.j)}`);
    if (store.get(id)!.remote) pin(id);
    return g.j;
  };
  const view = async (id: string) => {
    const s = (await call("GET", "/api/mcp")).j.servers.find((x: any) => x.id === id) ?? (await call("GET", `/api/mcp?host=${store.get(id)!.remote?.hostId}`)).j.servers.find((x: any) => x.id === id);
    return [s.approval.state, s.status.config];
  };
  const runtimes = (b: Record<string, unknown>) => call("POST", "/api/mcp/runtimes", b);
  const test_ = async (id: string) => { const r = await call("POST", `/api/mcp/${id}/test`, {}); return r.j.ok === true ? "ok" : r.j.code; };
  /** The owner's edit of a host (POST /api/ssh/hosts/<id>): the host list changes, then the SSH side's listeners hear it. */
  const editHost = (id: string, patch: Partial<Host>) => {
    const h = hosts.find((x) => x.id === id)!;
    const before = { ...h };
    Object.assign(h, patch);
    for (const k of Object.keys(patch) as (keyof Host)[]) if (patch[k] === undefined) delete h[k];
    return edited.flatMap((f) => f(id, before) ?? []);
  };
  return { m, store, call, create, approve, view, runtimes, test: test_, editHost, logs, starts, env, root, data };
}

/** The MCP files of `from` written into `data` as piayn itself left them (mcp.json's text given; the state's shas match). */
function asWritten(from: string, data: string, mcpJson: string) {
  writeFileSync(join(data, "mcp.json"), mcpJson, { mode: 0o600 });
  const sec = join(from, "mcp-secrets.json");
  if (existsSync(sec)) copyFileSync(sec, join(data, "mcp-secrets.json"));
  const secretsSha = existsSync(sec) ? sha256hex(readFileSync(sec)) : "none";
  writeFileSync(join(data, "mcp-state.json"), JSON.stringify({ mcpSha: sha256hex(Buffer.from(mcpJson)), secretsSha }), { mode: 0o600 });
}

const fake = (name: string) => [{ name: "FAKE_MCP", secret: false, value: FAKE_MCP }, { name: "FAKE_NAME", secret: false, value: name }];
const npm = (name: string) => ({ name, stdio: { launch: { kind: "npm", package: "@piayn-test/fake-mcp", version: "", args: [] }, env: fake(name) } });
const pypi = (name: string, version: string) => ({ name, stdio: { launch: { kind: "pypi", package: "mcp-x", version, with: [], args: [] }, env: fake(name) } });
const docker = (name: string) => ({ name, stdio: { launch: { kind: "docker", image: "mcp/fake", tag: "1", flags: [], args: [] }, env: fake(name) } });
const command = (name: string) => ({ name, stdio: { launch: { kind: "command", command: MCP_TEST_BUN, args: [FAKE_MCP] } } });

describe("Settings > MCP's runtimes are approved (this computer)", () => {
  test("npm, an exact PyPI version and docker: a runtime set, changed or cleared makes them changed (named in the answer and the log), a start is refused, a new approval starts them; an unpinned PyPI server and a command server keep theirs", async () => {
    const r = rig("local");
    const nx = await r.create(npm("nx")), px = await r.create(pypi("px", "1.0")), pu = await r.create(pypi("pu", "")), dk = await r.create(docker("dk")), cm = await r.create(command("cm"));
    for (const id of [nx, px, pu, dk, cm]) await r.approve(id);
    for (const id of [nx, px, pu, dk, cm]) expect([id, (await r.view(id))[0]]).toEqual([id, "approved"]);
    // a runtime set where none was: the servers that run it need a new approval
    const set = await r.runtimes({ node: exe("rt-a", "node"), uv: exe("rt-a", "uv"), docker: exe("rt-a", "docker") });
    expect([set.status, [...set.j.changed].sort()]).toEqual([200, [nx, px, dk].sort()]);
    expect(r.logs.some((l) => l.includes("need a new approval") && [nx, px, dk].every((id) => l.includes(id)))).toBe(true);
    for (const id of [nx, px, dk]) expect([id, await r.view(id)]).toEqual([id, ["changed", "needs_approval"]]);
    for (const id of [pu, cm]) expect([id, (await r.view(id))[0]]).toEqual([id, "approved"]);
    expect(await r.test(nx)).toBe("mcp_needs_approval");
    expect(r.starts).toEqual([]);
    // the approval dialog shows the path that is approved now
    const ap = await r.approve(nx);
    expect(ap.spec.runtimeSet).toEqual({ node: exe("rt-a", "node") });
    expect(await r.view(nx)).toEqual(["approved", "ok"]);
    expect(await r.test(nx)).toBe("ok");
    expect(r.starts).toEqual([`stdio:${nx}`]);
    // another path: changed again; approved under it, then cleared (null): changed again
    expect((await r.runtimes({ node: exe("rt-b", "node") })).j.changed).toEqual([nx]);
    expect(await r.view(nx)).toEqual(["changed", "needs_approval"]);
    await r.approve(nx);
    expect((await r.runtimes({ node: null })).j.changed).toEqual([nx]);
    expect([await r.view(nx), await r.test(nx)]).toEqual([["changed", "needs_approval"], "mcp_needs_approval"]);
    // the same value again changes nothing
    await r.approve(nx);
    expect((await r.runtimes({ node: null, uv: exe("rt-a", "uv") })).j.changed).toEqual([]);
    for (const id of [pu, cm]) expect([id, (await r.view(id))[0]]).toEqual([id, "approved"]);
  });

  test("(D522 as it was) a runtime nobody set: the PATH moves to another node — no new approval", async () => {
    const r = rig("path");
    r.env.PATH = join(tmp, "path-a");
    exe("path-a", "node"); exe("path-a", "npx"); exe("path-b", "node"); exe("path-b", "npx");
    const nx = await r.create(npm("nx"));
    await r.approve(nx);
    expect(await r.view(nx)).toEqual(["approved", "ok"]);
    r.env.PATH = join(tmp, "path-b");
    expect((await r.runtimes({ rescan: true })).j.changed).toEqual([]);
    expect(await r.view(nx)).toEqual(["approved", "ok"]);
    expect(await r.test(nx)).toBe("ok");
  });

  test("GET /api/mcp counts the approved servers a set runtime is in (the runtimes line's warning)", async () => {
    const r = rig("count");
    const a = await r.create(npm("na")), b = await r.create(npm("nb")), d = await r.create(docker("dd"));
    await r.runtimes({ node: exe("rt-c", "node") });
    for (const id of [a, b, d]) await r.approve(id);
    expect((await r.call("GET", "/api/mcp")).j.runtimeSet).toEqual({ node: { path: exe("rt-c", "node"), servers: 2 } });
  });
});

describe("an SSH host's runtime is approved", () => {
  test("set, changed or cleared: every server of that host is changed (named by the host's edit and the log), a start is refused, a new approval starts it; another host's servers and the probe's runtime change nothing", async () => {
    const r = rig("ssh", { hosts: [{ id: HOST, name: "devbox", dest: "u@devbox", platform: { os: "linux", runtime: { kind: "node", path: "/usr/bin/node", version: "v22.0.0" } } }, { id: HOST2, name: "other", dest: "other", platform: { os: "linux" } }] });
    const fs = await r.create({ scope: "host", hostId: HOST, ...command("fs"), stdio: { launch: { kind: "command", command: "/opt/remote/mcp-x", args: [] } } });
    const ot = await r.create({ scope: "host", hostId: HOST2, ...command("ot"), stdio: { launch: { kind: "command", command: "/opt/remote/mcp-x", args: [] } } });
    for (const id of [fs, ot]) await r.approve(id);
    expect(await r.view(fs)).toEqual(["approved", "ok"]);
    // the probe found another runtime (nobody set one): no new approval
    expect(r.editHost(HOST, { platform: { os: "linux", runtime: { kind: "bun", path: "/home/u/.bun/bin/bun", version: "1.3.0" } } })).toEqual([]);
    expect(await r.view(fs)).toEqual(["approved", "ok"]);
    // the owner sets the host's runtime: its servers need a new approval
    expect(r.editHost(HOST, { runtime: "/opt/node/bin/node" })).toEqual([fs]);
    expect(r.logs.some((l) => l.includes(HOST) && l.includes("need a new approval") && l.includes(fs))).toBe(true);
    expect([await r.view(fs), (await r.view(ot))[0]]).toEqual([["changed", "needs_approval"], "approved"]);
    expect(await r.test(fs)).toBe("mcp_needs_approval");
    const ap = await r.approve(fs);
    expect(ap.spec.runtimeSet).toEqual({ helper: "/opt/node/bin/node" });
    expect(await r.view(fs)).toEqual(["approved", "ok"]);
    expect(await r.test(fs)).toBe("ok");
    expect(r.starts).toEqual([`ssh-stdio:${fs}`]);
    // changed, then cleared
    expect(r.editHost(HOST, { runtime: "/opt/node2/bin/node" })).toEqual([fs]);
    await r.approve(fs);
    expect(r.editHost(HOST, { runtime: undefined })).toEqual([fs]);
    expect(await r.view(fs)).toEqual(["changed", "needs_approval"]);
  });
});

describe("the upgrade: an approval recorded before 10.7a", () => {
  test("with a runtime set already: still approved after the upgrade (the setting taken as approved); a change after it needs a new approval; one with nothing set gets its mark too", async () => {
    // a first piayn run writes the servers; then its mcp.json is rewritten as a piayn before 10.7a left it: the approval
    // records without what they covered, the runtime set already
    const first = rig("upgrade-1");
    const nx = await first.create(npm("nx")), dk = await first.create(docker("dk"));
    for (const id of [nx, dk]) await first.approve(id);
    const doc = JSON.parse(readFileSync(join(first.data, "mcp.json"), "utf8"));
    for (const s of doc.servers) s.approval = { hash: s.approval.hash, at: s.approval.at };
    doc.runtimes = { node: exe("rt-up", "node") };
    const r = rig("upgrade-2", { before: (data) => asWritten(first.data, data, `${JSON.stringify(doc, null, 2)}\n`) });
    expect(r.store.configChanged).toBeFalsy();
    expect([await r.view(nx), await r.view(dk)]).toEqual([["approved", "ok"], ["approved", "needs_install"]]);
    expect(await r.test(nx)).toBe("ok");
    // the setting changes after the upgrade: changed
    expect((await r.runtimes({ node: exe("rt-up2", "node") })).j.changed).toEqual([nx]);
    // dk (nothing set for docker before the upgrade) is marked too: a docker path set now needs its approval
    expect((await r.runtimes({ docker: exe("rt-up2", "docker") })).j.changed).toEqual([dk]);
    // and a restart does not take the new values as approved
    const disk = readFileSync(join(r.data, "mcp.json"), "utf8");
    const again = rig("upgrade-3", { before: (data) => asWritten(r.data, data, disk) });
    expect([(await again.view(nx))[0], (await again.view(dk))[0]]).toEqual(["changed", "changed"]);
  });
});
