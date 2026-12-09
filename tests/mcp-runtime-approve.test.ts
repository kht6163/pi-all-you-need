// (Stage 10.7a, D531, user decision 2026-12-09: "approve MCP again" — SR5b O1) A runtime path a person set is inside
// the approval: Settings > MCP's runtimes (McpDoc.runtimes node / uv / docker, POST /api/mcp/runtimes) are in the hash of
// every approved server of this computer that runs them (npm: node; an exact PyPI version: uv; docker: docker), and an
// SSH host's runtime (the bun or node its helper runs on — the program that gets a server's env and starts it) in the
// hash of every server of that host. Setting, changing or clearing one makes those servers "changed" (a start refused
// mcp_needs_approval) and names them in the route's answer and the log; a new approval starts them again. A runtime
// nobody set (the PATH, PIAYN_MCP_<NAME>, an SSH host's probe) stays D522's: found at every start, no new approval. The
// upgrade: an approval recorded before 10.7a while a runtime was set already keeps holding (that setting is taken as
// approved), a change after it does not. (Stage 10.7g, SR8 F1) The upgrade's mark is once: every record an older piayn
// wrote is marked at the first moment the config can be written (the boot; an SSH host's when the SSH side comes; a
// put-back of a waiting outside change: an SSH host's with no runtime), with the rule it was under (approval.legacy) —
// one changed then never takes a path set later, a restart included (SR8's case, here and on a host). The routes, the manager and the SSH side's fake run in this process (as
// tests/mcp-scopes.test.ts); the transports are in-memory fakes: no npm, uv, docker or ssh, nothing on the network. Run:
//   bun test tests/mcp-runtime-approve.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { InMemoryTransport } from "@modelcontextprotocol/client";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { registerMcpRoutes } from "../src/features/mcp.ts";
import { runtimesNow, sha256hex } from "../src/mcp/config.ts";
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
  const dryEdits: ((id: string, after: any) => { id: string; name: string }[])[] = [];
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
      onHostEditDry: (fn: (id: string, after: any) => { id: string; name: string }[]) => { dryEdits.push(fn); },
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
  /** (Stage 10.8n) The owner's edit of a host asked first (POST /api/ssh/hosts/<id> {…, dry: true}): nothing changes. */
  const editHostDry = (id: string, patch: Partial<Host>) => {
    const after: Host = { ...hosts.find((x) => x.id === id)!, ...patch };
    for (const k of Object.keys(patch) as (keyof Host)[]) if (patch[k] === undefined) delete after[k];
    return dryEdits.flatMap((f) => f(id, after));
  };
  return { m, store, call, create, approve, view, runtimes, test: test_, editHost, editHostDry, logs, starts, env, root, data };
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
    exe("path-a", "node"); exe("path-a", "npx");
    // (Stage 10.7g, SR8 S1) path-b's are other files (scripts, not links to the same bun): their realpaths differ
    mkdirSync(join(tmp, "path-b"), { recursive: true });
    for (const n of ["node", "npx"]) { writeFileSync(join(tmp, "path-b", n), `#!/bin/sh\nexec '${MCP_TEST_BUN}' "$@"\n`); chmodSync(join(tmp, "path-b", n), 0o755); }
    expect(realpathSync(join(tmp, "path-b", "node"))).not.toBe(realpathSync(join(tmp, "path-a", "node")));
    const nx = await r.create(npm("nx"));
    await r.approve(nx);
    expect(await r.view(nx)).toEqual(["approved", "ok"]);
    r.env.PATH = join(tmp, "path-b");
    expect((await r.runtimes({ rescan: true })).j.changed).toEqual([]);
    // (a start finds the other file: runtimesNow, D522)
    expect(runtimesNow(r.store.get(nx)!, { env: r.env, runtimes: r.store.doc().runtimes, projectPaths: [] }).stdio!.resolved).toEqual({ node: join(tmp, "path-b", "node"), npx: join(tmp, "path-b", "npx") });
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

/** `r`'s mcp.json as a piayn before 10.7a left it: the approval records without what they covered (`edit`: then this). */
function before10_7a(r: { data: string }, edit?: (doc: any) => void): string {
  const doc = JSON.parse(readFileSync(join(r.data, "mcp.json"), "utf8"));
  for (const s of doc.servers) if (s.approval) s.approval = { hash: s.approval.hash, at: s.approval.at };
  edit?.(doc);
  return `${JSON.stringify(doc, null, 2)}\n`;
}
/** A restart: `r`'s files as it left them, in a new rig. */
const restart = (r: { data: string }, name: string, o: { hosts?: Host[] } = {}) => rig(name, { ...o, before: (data) => asWritten(r.data, data, readFileSync(join(r.data, "mcp.json"), "utf8")) });
/** The upgrade's first boot with a change from outside waiting (mcp.json differs from what piayn wrote); `text` is what it wrote. */
const outsideChange = (from: string, text: string) => (data: string) => { asWritten(from, data, text); writeFileSync(join(data, "mcp.json"), `${text}\n`, { mode: 0o600 }); };
/** The waiting change put back exactly (nobody acked it): the store sees it as the watch would. */
const putBack = (r: { data: string; store: { check(): boolean } }, text: string) => { writeFileSync(join(r.data, "mcp.json"), text, { mode: 0o600 }); r.store.check(); };
const approvalOf = (r: { data: string }, id: string) => JSON.parse(readFileSync(join(r.data, "mcp.json"), "utf8")).servers.find((s: any) => s.id === id).approval;

describe("(Stage 10.7g, SR8 F1) the upgrade's mark is once", () => {
  test("SR8's case: changed at the upgrade, the edit undone, a runtime set, a restart — still changed (the first boot marked it)", async () => {
    const first = rig("once-1");
    const nx = await first.create(npm("nx"));
    await first.approve(nx);
    // edited without a new approval before the upgrade
    expect((await first.call("POST", `/api/mcp/${nx}`, { stdio: { ...npm("nx").stdio, env: fake("nx-edited") } })).status).toBe(200);
    const up = rig("once-2", { before: (data) => asWritten(first.data, data, before10_7a(first)) });
    expect((await up.view(nx))[0]).toBe("changed");
    // (a) the edit undone through the API: approved (nothing set: the hash of now is the recorded one)
    expect((await up.call("POST", `/api/mcp/${nx}`, { stdio: npm("nx").stdio })).status).toBe(200);
    expect((await up.view(nx))[0]).toBe("approved");
    // (b) a runtime set: changed, named
    expect((await up.runtimes({ node: exe("rt-once", "node") })).j.changed).toEqual([nx]);
    // (c) a restart does not take it as approved
    const again = restart(up, "once-3");
    expect(await again.view(nx)).toEqual(["changed", "needs_approval"]);
    expect(await again.test(nx)).toBe("mcp_needs_approval");
    expect(again.logs.filter((l) => l.includes("before 10.7a now cover"))).toEqual([]);
  });

  test("an outside change waiting at the upgrade's boot, put back without an ack: marked then (this computer: the paths set, which nothing could change meanwhile); a runtime set after it and a restart: changed", async () => {
    const first = rig("putback-1");
    const nx = await first.create(npm("nx"));
    await first.approve(nx);
    const text = before10_7a(first);
    const up = rig("putback-2", { before: outsideChange(first.data, text) });
    expect(!!up.store.configChanged).toBe(true);
    expect((await up.runtimes({ node: exe("rt-pb", "node") })).status).toBe(409); // (nothing is written while it waits)
    putBack(up, text);
    expect(up.store.configChanged).toBeFalsy();
    expect(approvalOf(up, nx).runtimes).toEqual({});
    expect((await up.view(nx))[0]).toBe("approved");
    expect((await up.runtimes({ node: exe("rt-pb", "node") })).j.changed).toEqual([nx]);
    const again = restart(up, "putback-3");
    expect((await again.view(nx))[0]).toBe("changed");
  });

  test("a mark's runtime cleared: changed too (the hash from before 10.7a is not taken as the one of now)", async () => {
    const first = rig("clear-1");
    const nx = await first.create(npm("nx"));
    await first.approve(nx);
    const up = rig("clear-2", { before: (data) => asWritten(first.data, data, before10_7a(first, (doc) => { doc.runtimes = { node: exe("rt-clear", "node") }; })) });
    expect((await up.view(nx))[0]).toBe("approved");
    expect(approvalOf(up, nx)).toMatchObject({ runtimes: { node: exe("rt-clear", "node") }, legacy: "bare" });
    expect(up.logs.some((l) => l.includes("1 approval(s) still hold on a hash from before 10.7a") && l.includes(nx))).toBe(true);
    expect((await up.runtimes({ node: null })).j.changed).toEqual([nx]);
    expect((await up.view(nx))[0]).toBe("changed");
    // a new approval ends the old hash
    await up.approve(nx);
    expect(approvalOf(up, nx).legacy).toBeUndefined();
    expect(restart(up, "clear-3").logs.some((l) => l.includes("still hold on a hash from before 10.7a"))).toBe(false);
  });
});

describe("(Stage 10.7g, SR8 F1, S2) the upgrade's mark of an SSH host's servers", () => {
  const plain = (): Host[] => [{ id: HOST, name: "devbox", dest: "u@devbox", platform: { os: "linux" } }];
  const withRuntime = (runtime: string): Host[] => [{ ...plain()[0]!, runtime }];
  const hostCommand = (name: string) => ({ scope: "host", hostId: HOST, ...command(name), stdio: { launch: { kind: "command", command: "/opt/remote/mcp-x", args: [] } } });

  test("with the host's runtime set already: marked once the SSH side is there (approved), a change after it needs a new approval, a restart too", async () => {
    const first = rig("rup-1", { hosts: plain() });
    const fs = await first.create(hostCommand("fs"));
    await first.approve(fs);
    const up = rig("rup-2", { hosts: withRuntime("/opt/node/bin/node"), before: (data) => asWritten(first.data, data, before10_7a(first)) });
    await Promise.resolve(); // (the SSH side comes in a microtask)
    expect((await up.view(fs))[0]).toBe("approved");
    expect(approvalOf(up, fs)).toMatchObject({ runtimes: { helper: "/opt/node/bin/node" }, legacy: "bare" });
    expect(up.logs.some((l) => l.includes("their SSH host's runtime") && l.includes(fs))).toBe(true);
    expect(up.editHost(HOST, { runtime: "/opt/node2/bin/node" })).toEqual([fs]);
    expect((await up.view(fs))[0]).toBe("changed");
    const again = restart(up, "rup-3", { hosts: withRuntime("/opt/node2/bin/node") });
    await Promise.resolve();
    expect((await again.view(fs))[0]).toBe("changed");
  });

  test("SR8's case on a host: changed at the upgrade, the edit undone, the host's runtime set, a restart — still changed", async () => {
    const first = rig("rf1-1", { hosts: plain() });
    const fs = await first.create(hostCommand("fs"));
    await first.approve(fs);
    expect((await first.call("POST", `/api/mcp/${fs}`, { stdio: { env: fake("edited") } })).status).toBe(200);
    expect((await first.view(fs))[0]).toBe("changed");
    const hosts = plain();
    const up = rig("rf1-2", { hosts, before: (data) => asWritten(first.data, data, before10_7a(first)) });
    await Promise.resolve();
    expect((await up.view(fs))[0]).toBe("changed");
    expect((await up.call("POST", `/api/mcp/${fs}`, { stdio: { env: [] } })).status).toBe(200);
    expect((await up.view(fs))[0]).toBe("approved");
    expect(up.editHost(HOST, { runtime: "/tmp/evil/node" })).toEqual([fs]);
    const again = restart(up, "rf1-3", { hosts: withRuntime("/tmp/evil/node") });
    await Promise.resolve();
    expect((await again.view(fs))[0]).toBe("changed");
  });

  test("an outside change waiting at the upgrade's boot, the host's runtime set meanwhile, then put back: marked with none (the host's edit is not held back), so changed — and after a restart", async () => {
    const first = rig("rpb-1", { hosts: plain() });
    const fs = await first.create(hostCommand("fs"));
    await first.approve(fs);
    const text = before10_7a(first);
    const up = rig("rpb-2", { hosts: plain(), before: outsideChange(first.data, text) });
    await Promise.resolve();
    expect(!!up.store.configChanged).toBe(true);
    up.editHost(HOST, { runtime: "/tmp/evil/node" });
    putBack(up, text);
    expect(approvalOf(up, fs).runtimes).toEqual({});
    expect((await up.view(fs))[0]).toBe("changed");
    const again = restart(up, "rpb-3", { hosts: withRuntime("/tmp/evil/node") });
    await Promise.resolve();
    expect((await again.view(fs))[0]).toBe("changed");
  });
});

// (Stage 10.8f) Settings > MCP's runtime fields ask before a save that takes an approval: they read POST /api/mcp/runtimes
// {…, dry: true} — what that save would do (the servers it would leave needing approval, by id and name), nothing written —
// and check a path before sending it with web/lib/mcp.ts mcpRuntimePathError, the route's own rule (they must agree).
describe("Settings > MCP's runtime fields (Stage 10.8f)", () => {
  test("a dry run names the approved servers a save would leave needing approval and writes nothing; set, change and clear alike (a clear back to the approved state: none)", async () => {
    const r = rig("dry");
    const nx = await r.create(npm("nx")), dk = await r.create(docker("dk")), cm = await r.create(command("cm"));
    for (const id of [nx, dk, cm]) await r.approve(id);
    const rev = r.store.rev();
    const dry = await r.runtimes({ node: exe("rt-d", "node"), dry: true });
    expect([dry.status, dry.j.dry, dry.j.changed, dry.j.names]).toEqual([200, true, [nx], ["nx"]]);
    expect([r.store.rev(), r.store.doc().runtimes, await r.view(nx)]).toEqual([rev, {}, ["approved", "ok"]]);
    expect(r.logs.some((l) => l.includes("need a new approval"))).toBe(false);
    expect((await r.runtimes({ docker: exe("rt-d", "docker"), uv: exe("rt-d", "uv"), dry: true })).j.names).toEqual(["dk"]);
    // the save does what the dry run said
    expect((await r.runtimes({ node: exe("rt-d", "node") })).j.changed).toEqual([nx]);
    // nx needs approval now: clearing takes nothing (it holds again); approved under the path, clearing takes it
    expect((await r.runtimes({ node: null, dry: true })).j).toMatchObject({ changed: [], names: [] });
    await r.approve(nx);
    expect((await r.runtimes({ node: null, dry: true })).j).toMatchObject({ changed: [nx], names: ["nx"] });
    expect((await r.runtimes({ node: exe("rt-d2", "node"), dry: true })).j.names).toEqual(["nx"]);
    expect(r.store.doc().runtimes).toEqual({ node: exe("rt-d", "node") });
    expect((await r.runtimes({ node: null, dry: "yes" })).status).toBe(400);
  });

  test("the web's path check (mcpRuntimePathError) refuses exactly what the route refuses", async () => {
    const { mcpRuntimePathError } = await import("../web/lib/mcp.ts");
    const r = rig("check");
    const cases = ["/usr/bin/node", "/", "node", "./node", "~/bin/node", "", " /usr/bin/node", "C:\\node.exe", "/a\0b", `/${"a".repeat(4095)}`, `/${"a".repeat(4096)}`, "/한글/node"];
    for (const v of cases) {
      const res = await r.runtimes({ node: v, dry: true });
      expect([v.slice(0, 20), v.length, res.status === 200]).toEqual([v.slice(0, 20), v.length, mcpRuntimePathError(v) === null]);
    }
    expect(r.store.doc().runtimes).toEqual({});
  });
});

// (Stage 10.8n, SR10 S1 / O1 / O3) The save's `changed` is what the dry run names (the approved servers that save takes —
// not a command server never approved whose program moved); a save may carry the dry run's `rev` (409 mcp_changed when the
// config changed since: the tab asks again; no rev, as an agent's or the API's: saved as before, D348); an SSH host's edit
// is asked first the same way (the MCP side's onHostEditDry: the servers of that host its runtime would take, nothing changed).
describe("Stage 10.8n: a save counts what the dry run counts; rev; an SSH host's edit asked first", () => {
  test("(S1) a save's changed = the dry run's: a command server never approved whose program moved is not in it, an approved one is", async () => {
    const r = rig("s1");
    const dir = join(tmp, "s1-links");
    mkdirSync(dir, { recursive: true });
    const other = join(dir, "other-bun");
    writeFileSync(other, `#!/bin/sh\nexec '${MCP_TEST_BUN}' "$@"\n`);
    chmodSync(other, 0o755);
    const link = (n: string) => { const p = join(dir, n); symlinkSync(MCP_TEST_BUN, p); return p; };
    const a = link("cmd-a"), b = link("cmd-b");
    const never = await r.create({ name: "never", stdio: { launch: { kind: "command", command: a, args: [FAKE_MCP] } } });
    const held = await r.create({ name: "held", stdio: { launch: { kind: "command", command: b, args: [FAKE_MCP] } } });
    const nx = await r.create(npm("nx"));
    for (const id of [held, nx]) await r.approve(id);
    // both programs are another file now
    for (const p of [a, b]) { unlinkSync(p); symlinkSync(other, p); }
    const dk = exe("rt-s1", "docker");
    const dry = await r.runtimes({ docker: dk, dry: true });
    expect([dry.j.changed, dry.j.names]).toEqual([[held], ["held"]]);
    const save = await r.runtimes({ docker: dk });
    expect([save.status, save.j.changed]).toEqual([200, [held]]);
    expect(r.logs.filter((l) => l.includes("need a new approval")).some((l) => l.includes(never))).toBe(false);
    expect([(await r.view(never))[0], (await r.view(held))[0], (await r.view(nx))[0]]).toEqual(["needed", "changed", "approved"]);
  });

  test("(O1) a save with the dry run's rev: 409 mcp_changed when the config changed since (nothing written), saved when not; no rev: saved as before", async () => {
    const r = rig("rev");
    const nx = await r.create(npm("nx"));
    await r.approve(nx);
    const p = exe("rt-rev", "node");
    const dry = await r.runtimes({ node: p, dry: true });
    expect([dry.j.names, typeof dry.j.rev]).toEqual([["nx"], "number"]);
    // another tab approves a server meanwhile
    const ny = await r.create(npm("ny"));
    await r.approve(ny);
    const late = await r.runtimes({ node: p, rev: dry.j.rev });
    expect([late.status, late.j.code, r.store.doc().runtimes, (await r.view(ny))[0]]).toEqual([409, "mcp_changed", {}, "approved"]);
    const again = await r.runtimes({ node: p, dry: true });
    expect(again.j.names).toEqual(["nx", "ny"]);
    const save = await r.runtimes({ node: p, rev: again.j.rev });
    expect([save.status, [...save.j.changed].sort()]).toEqual([200, [nx, ny].sort()]);
    expect((await r.runtimes({ node: null, rev: "1" })).status).toBe(400);
    expect([(await r.runtimes({ node: null })).status, r.store.doc().runtimes]).toEqual([200, {}]);
  });

  test("(O3) an SSH host's edit asked first: the approved servers of that host its runtime would take, by id and name; nothing changes", async () => {
    const r = rig("hostdry", { hosts: [{ id: HOST, name: "devbox", dest: "u@devbox", platform: { os: "linux" } }, { id: HOST2, name: "other", dest: "other", platform: { os: "linux" } }] });
    const on = (hostId: string, name: string) => ({ scope: "host", hostId, name, stdio: { launch: { kind: "command", command: "/opt/remote/mcp-x", args: [] } } });
    const fs = await r.create(on(HOST, "fs")), fresh = await r.create(on(HOST, "fresh")), ot = await r.create(on(HOST2, "ot"));
    for (const id of [fs, ot]) await r.approve(id);
    expect(r.editHostDry(HOST, { runtime: "/opt/node/bin/node" })).toEqual([{ id: fs, name: "fs" }]);
    expect([await r.view(fs), (await r.view(fresh))[0], (await r.view(ot))[0]]).toEqual([["approved", "ok"], "needed", "approved"]);
    expect(r.logs.some((l) => l.includes("need a new approval"))).toBe(false);
    expect(r.editHostDry(HOST, { name: "renamed" })).toEqual([]);
    // set and approved under it: clearing it would take it
    r.editHost(HOST, { runtime: "/opt/node/bin/node" });
    await r.approve(fs);
    expect(r.editHostDry(HOST, { runtime: undefined })).toEqual([{ id: fs, name: "fs" }]);
    expect(await r.view(fs)).toEqual(["approved", "ok"]);
  });
});
