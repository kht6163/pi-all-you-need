// What a deleted stdio MCP server of an SSH host leaves on the host, removed (Stage 7.7b, D406), end to end: a test
// server with the fake ssh (sshEnv) and both switches on, a host and a remote project on it (the fake host is this
// machine in a fresh home; its PATH a folder with the fake npx and bun as `node` — never a real package or registry):
// - a host server deleted while the host is connected: its neutral folder ~/.cache/piayn/<serverId>/mcp/cwd/<id> goes
//   there, another server's stays;
// - one deleted while the host is not connected: its folder stays until the next connection, which removes it (and,
//   nothing of the host left, MCP's whole folder);
// - npm's cache: with only npm servers left, the _npx folders of packages no server uses go (the one in use and npm's
//   shared store stay), uv's cache too (no PyPI or command server);
// - a remote project's own server (cwd project) deleted: the project folder and what the server wrote there stay;
// - (Stage 7.7c) the host removed while connected: its servers stopped and MCP's whole folder there removed first.
// Run: bun test tests/mcp-ssh-tidy.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanEnv, ROOT, TAG, tmpHome } from "./helpers/env.ts";
import { client, type Client } from "./helpers/http.ts";
import { approveForTest, FAKE_MCP } from "./helpers/mcp.ts";
import { poll } from "./helpers/poll.ts";
import { startServer, waitLog, type Srv } from "./helpers/server.ts";
import { fakeSsh, procRunning, sshEnv, type FakeSsh } from "./helpers/ssh.ts";

cleanEnv();
afterAll(async () => {
  await srv?.stop();
  for (const pid of pidsOf(`${tmp}/.*fake-mcp`)) try { process.kill(pid, "SIGKILL"); } catch {}
});
const tmp = tmpHome("piayn-mcp-ssh-tidy-");
const home = join(tmp, "home");
const BUN = "/usr/local/bin/bun";
let srv: Srv, c: Client, f: FakeSsh;
let hostId = "", pid = "", rhome = "", root = "", rbin = "", mcpDir = "";

const alive = procRunning;
const pidsOf = (pattern: string) => Bun.spawnSync(["pgrep", "-f", pattern]).stdout.toString().split("\n").filter(Boolean).map(Number).filter((p) => p !== process.pid);
const create = async (body: Record<string, unknown>) => {
  const r = await c.post("/api/mcp", { transport: "stdio", ...body });
  expect([r.status, r.j.code ?? null]).toEqual([201, null]);
  await approveForTest(srv.base, String(r.j.server.id));
  expect((await c.post(`/api/mcp/${r.j.server.id}/enable`, { on: true })).status).toBe(200);
  return String(r.j.server.id);
};
const run = async (id: string) => {
  const t = await c.post(`/api/mcp/${id}/test`, {});
  expect([t.status, t.j.ok ?? t.j]).toEqual([200, true]);
};
const del = async (id: string) => expect((await c.del(`/api/mcp/${id}`)).status).toBe(200);
const stateOf = async () => (await c.get("/api/ssh")).j.hosts.find((h: any) => h.id === hostId)?.state;
const cwdOf = (id: string) => join(mcpDir, "cwd", id);

beforeAll(async () => {
  rbin = join(tmp, "rbin");
  mkdirSync(rbin, { recursive: true });
  copyFileSync(join(ROOT, "tests", "fixtures", "fake-npx"), join(rbin, "npx"));
  chmodSync(join(rbin, "npx"), 0o755);
  symlinkSync(BUN, join(rbin, "node"));
  f = fakeSsh(tmp, { config: `Host tidybox\n  HostName 192.0.2.94\n  IdentityFile ${join(tmp, "no-such-key")}\n  UserKnownHostsFile ${join(tmp, "no-such-kh")}\n`, path: `${rbin}:/usr/local/bin:/usr/bin:/bin` });
  rhome = f.remoteHome("192.0.2.94");
  root = join(rhome, "proj");
  mkdirSync(root, { recursive: true });
  srv = await startServer({ home, env: { ...sshEnv(f) } });
  c = client(srv.base);
  for (const id of ["ssh", "mcp"]) expect((await c.post("/api/extensions", { id, on: true })).status).toBe(200);
  const r = await c.post("/api/ssh/resolve", { dest: "tidybox" });
  const add = await c.post("/api/ssh/hosts", { dest: "tidybox", expect: r.j.hash });
  expect(add.status).toBe(201);
  hostId = add.j.id;
  await poll("the host ready", async () => (await stateOf()) === "ready", { ms: 30_000 });
  const p = await c.post("/api/projects", { host: hostId, path: root });
  expect(p.status).toBe(201);
  pid = p.j.id;
}, 60_000);

describe("a deleted stdio MCP server of an SSH host leaves nothing there", () => {
  let a = "", b = "";
  test("deleted while the host is connected: its neutral folder goes there; another server's stays", async () => {
    const mark = join(tmp, `a-${TAG}.json`);
    a = await create({ name: "ta", scope: "host", hostId, stdio: { launch: { kind: "command", command: BUN, args: [FAKE_MCP, "--marker", mark] } } });
    b = await create({ name: "tb", scope: "host", hostId, stdio: { launch: { kind: "command", command: BUN, args: [FAKE_MCP] } } });
    await run(a);
    await run(b);
    const cwd = JSON.parse(readFileSync(mark, "utf8")).cwd as string;
    mcpDir = join(cwd, "..", "..");
    expect(cwd).toBe(join(rhome, ".cache", "piayn", cwd.split("/").at(-4)!, "mcp", "cwd", a));
    expect([existsSync(cwdOf(a)), existsSync(cwdOf(b))]).toEqual([true, true]);
    await del(a);
    await poll("its folder gone on the host", () => !existsSync(cwdOf(a)), { ms: 15_000 });
    expect(existsSync(cwdOf(b))).toBe(true);
  }, 60_000);

  test("deleted while the host is not connected: its folder stays until the next connection removes it (nothing of the host left: MCP's whole folder)", async () => {
    expect((await c.post(`/api/ssh/hosts/${hostId}/disconnect`, {})).status).toBe(200);
    await poll("the host not connected", async () => (await stateOf()) !== "ready", { ms: 10_000 });
    await del(b);
    await Bun.sleep(500);
    expect([await stateOf() !== "ready", existsSync(cwdOf(b))]).toEqual([true, true]); // (never connected for it)
    const t = await c.post(`/api/ssh/hosts/${hostId}/test`, {});
    expect(t.status).toBe(200);
    await poll("its folder gone at the next connection", () => !existsSync(cwdOf(b)), { ms: 15_000 });
    await poll("MCP's whole folder gone (no server of the host left)", () => !existsSync(mcpDir), { ms: 5000 });
  }, 60_000);

  test("npm servers only: the _npx folders of packages none of them uses go, the one in use and npm's shared store stay; uv's cache goes", async () => {
    const keep = await create({ name: "tnpm", scope: "host", hostId, stdio: { line: "npx -y fake-pkg@1.2.3", env: [{ name: "FAKE_MCP", secret: false, value: FAKE_MCP }] } });
    const npx = join(mcpDir, "cache", "npm", "_npx");
    const used = join(npx, "aaaa000000000001"), gone = join(npx, "bbbb000000000002");
    for (const [d, spec] of [[used, "fake-pkg@1.2.3"], [gone, "gone-pkg@0.1.0"]] as const) {
      mkdirSync(join(d, "node_modules"), { recursive: true });
      writeFileSync(join(d, "package.json"), JSON.stringify({ dependencies: {}, _npx: { packages: [spec] } }));
    }
    mkdirSync(join(mcpDir, "cache", "npm", "_cacache"), { recursive: true });
    mkdirSync(join(mcpDir, "cache", "uv", "archive-v0"), { recursive: true });
    // (Stage 10.6ah) a cache of some size: its removal takes a while after the _npx folder's (the same tidy, in that order)
    for (let i = 0; i < 2000; i++) writeFileSync(join(mcpDir, "cache", "uv", "archive-v0", `f${i}`), "x");
    // another npm server, tried and deleted
    const tried = await create({ name: "ttry", scope: "host", hostId, stdio: { line: "npx -y gone-pkg@0.1.0", env: [{ name: "FAKE_MCP", secret: false, value: FAKE_MCP }] } });
    await del(tried);
    // (Stage 10.6ah) the tidy's end, as it says it: the _npx folder goes before uv's cache in the same run, so a wait for the
    // folder alone read uv's cache while it was still being removed (macOS CI, 3 in 17)
    await waitLog(srv, new RegExp(`mcp: SSH host ${hostId}: removed .*npx package folder`), 15_000);
    expect(existsSync(gone)).toBe(false);
    expect([existsSync(used), existsSync(join(mcpDir, "cache", "npm", "_cacache")), existsSync(join(mcpDir, "cache", "uv"))]).toEqual([true, true, false]);
    await del(keep);
  }, 60_000);

  test("a remote project's own server (cwd project) deleted: the project folder and what the server wrote there stay", async () => {
    const pm = join(root, "m.json");
    writeFileSync(join(root, "own.txt"), "the owner's file");
    const s = await create({ name: "tproj", scope: "project", projectId: pid, stdio: { launch: { kind: "command", command: BUN, args: [FAKE_MCP, "--marker", "${project}/m.json"] }, cwd: "project" } });
    await run(s);
    expect(realpathSync(JSON.parse(readFileSync(pm, "utf8")).cwd)).toBe(realpathSync(root));
    // a folder no server of the host has (left by an older piayn): the tidy after the delete removes it
    const stray = cwdOf("m0000000000");
    mkdirSync(stray, { recursive: true });
    await del(s);
    await poll("the tidy after the delete", () => !existsSync(stray), { ms: 15_000 });
    expect([existsSync(root), existsSync(pm), readFileSync(join(root, "own.txt"), "utf8"), readdirSync(root).sort()]).toEqual([true, true, "the owner's file", ["m.json", "own.txt"]]);
  }, 60_000);

  test("(Stage 7.7c) the host removed while connected: its servers stopped and MCP's folder there gone before the host is", async () => {
    const mark = join(tmp, `h-${TAG}.json`);
    const s = await create({ name: "thost", scope: "host", hostId, stdio: { launch: { kind: "command", command: BUN, args: [FAKE_MCP, "--marker", mark] } } });
    await run(s);
    const running = JSON.parse(readFileSync(mark, "utf8")).pid as number;
    mkdirSync(join(mcpDir, "cache", "npm", "_cacache"), { recursive: true });
    expect([existsSync(cwdOf(s)), await stateOf()]).toEqual([true, "ready"]);
    expect((await c.post(`/api/projects/${pid}/remove`, { sessions: "delete" })).status).toBe(200);
    const rm = await c.post(`/api/ssh/hosts/${hostId}/remove`, {});
    expect(rm.status).toBe(200);
    // (the removal waited for it: no poll)
    expect([existsSync(mcpDir), existsSync(root), alive(running)]).toEqual([false, true, false]);
    expect((await c.get("/api/mcp")).j.servers.map((x: any) => x.id)).toEqual([]);
  }, 60_000);
});
