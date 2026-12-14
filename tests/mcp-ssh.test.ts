// A stdio MCP server of an SSH host, end to end (Stage 7.6d, D394-D397, D400; the wave 7.6 design §4, §10.3): a test
// server with the fake ssh (sshEnv) and both switches on, a host and a remote project on it; the fake host is this
// machine in a fresh home, its PATH a folder with the fake npx / uvx (tests/fixtures/fake-npx, fake-uvx) and a `node`
// that is bun — never a real MCP package, npm, uv or registry:
// - a host's command server: saved with its realpath on the host (`which` by the account's login PATH), approved with
//   its program pinned there (mcp/pkgs/<id>/install.json {remote: true}), started there by the helper's mcp mode in its
//   neutral folder with PIAYN_MCP_RUN; its tool called from a remote project's session;
// - the SSH connection dropping under it: the row `closed` (mcp_ssh_closed, no crash), the process on the host gone,
//   the next use starts it again;
// - the program changed on the host since the approval: pin_changed until [Trust] and a new approval;
// - npm and PyPI kinds: npx / uvx on the host with the exact version;
// - a remote project's own server in the project folder (cwd project, ${project});
// - the ssh switch off: ssh_off and its instance stopped; a save then: 409 mcp_ssh_unavailable {reason: ssh_off}.
// Run: bun test tests/mcp-ssh.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { appendFileSync, chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanEnv, ROOT, TAG, tmpHome } from "./helpers/env.ts";
import { client, runTools, type Client } from "./helpers/http.ts";
import { approveForTest, FAKE_MCP } from "./helpers/mcp.ts";
import { poll } from "./helpers/poll.ts";
import { startServer, type Srv } from "./helpers/server.ts";
import { fakeSsh, keepLoginPath, procRunning, sshEnv, type FakeSsh } from "./helpers/ssh.ts";
import { mcpStopWaitMs, STOP_START_WAIT_MS } from "../src/mcp/manager.ts";
import { backoffMs, HostStates, sshBackoffFirstMs } from "../src/ssh/state.ts";
import { SSH_LIMITS } from "../src/ssh/types.ts";

cleanEnv();
// (the server stops before the temp folder goes: tests/ssh-remote.test.ts's note)
afterAll(async () => {
  await srv?.stop();
  for (const pid of pidsOf(`${tmp}/.*fake-mcp`)) try { process.kill(pid, "SIGKILL"); } catch {}
});
const tmp = tmpHome("piayn-mcp-ssh-");
const home = join(tmp, "home");
const BUN = "/usr/local/bin/bun";
let srv: Srv, c: Client, f: FakeSsh;
let hostId = "", pid = "", rhome = "", root = "", rbin = "", srvCopy = "", mark = "";

const pidsOf = (pattern: string) => Bun.spawnSync(["pgrep", "-f", pattern]).stdout.toString().split("\n").filter(Boolean).map(Number).filter((p) => p !== process.pid);
const alive = procRunning;
const serverOf = async (id: string) => (await c.get(`/api/mcp?host=${hostId}`)).j.servers.find((s: any) => s.id === id) ?? (await c.get(`/api/mcp?project=${pid}`)).j.servers.find((s: any) => s.id === id);
const create = async (body: Record<string, unknown>) => {
  const r = await c.post("/api/mcp", { transport: "stdio", ...body });
  expect([r.status, r.j.code ?? null]).toEqual([201, null]);
  expect((await c.post(`/api/mcp/${r.j.server.id}/enable`, { on: true })).status).toBe(200);
  return String(r.j.server.id);
};
const test1 = async (id: string) => c.post(`/api/mcp/${id}/test`, {});

beforeAll(async () => {
  // the host's PATH: the fake npx and uvx, and bun as `node`
  rbin = join(tmp, "rbin");
  mkdirSync(rbin, { recursive: true });
  for (const n of ["npx", "uvx"]) { copyFileSync(join(ROOT, "tests", "fixtures", `fake-${n}`), join(rbin, n)); chmodSync(join(rbin, n), 0o755); }
  // (Stage 10.6b) a script that runs bun, not a link to it: the server's PATH starts with the folder of node's realpath
  // (src/mcp/remote-env.ts runtimeDirs), and a link's is bun's, /usr/local/bin, where GitHub's runner has a real node
  // (which runs the fake npx's `node` and cannot run the fake server's TypeScript: mcp_exited)
  writeFileSync(join(rbin, "node"), `#!/bin/sh\nexec '${BUN}' "$@"\n`);
  chmodSync(join(rbin, "node"), 0o755);
  f = fakeSsh(tmp, { config: `Host devbox\n  HostName 192.0.2.93\n  IdentityFile ${join(tmp, "no-such-key")}\n  UserKnownHostsFile ${join(tmp, "no-such-kh")}\n`, path: `${rbin}:/usr/local/bin:/usr/bin:/bin` });
  rhome = f.remoteHome("192.0.2.93");
  keepLoginPath(rhome, `${rbin}:/usr/local/bin:/usr/bin:/bin`); // (Stage 10.6e: the fakes first on macOS too, not path_helper's order)
  root = join(rhome, "proj");
  mkdirSync(root, { recursive: true });
  // the server's program on the host: a copy of the fake (the pin test changes it)
  mkdirSync(join(rhome, "srv"), { recursive: true });
  srvCopy = join(rhome, "srv", `fake-mcp-${TAG}.ts`);
  copyFileSync(FAKE_MCP, srvCopy);
  mark = join(tmp, "marker.json");
  // (Stage 7.9d, D412) a dropped master's host is tried again after 200 ms, not 2 s (a stub server's PIAYN_SSH_BACKOFF_MS)
  // (Stage 10.8b) a stop of a start held back for a channel answers after 100 ms, not 5 s (a stub server's PIAYN_MCP_STOP_WAIT_MS)
  srv = await startServer({ home, env: { ...sshEnv(f), PIAYN_SSH_BACKOFF_MS: "200", PIAYN_MCP_STOP_WAIT_MS: "100" } });
  c = client(srv.base);
  for (const id of ["ssh", "mcp"]) expect((await c.post("/api/extensions", { id, on: true })).status).toBe(200);
  const r = await c.post("/api/ssh/resolve", { dest: "devbox" });
  const add = await c.post("/api/ssh/hosts", { dest: "devbox", expect: r.j.hash });
  expect(add.status).toBe(201);
  hostId = add.j.id;
  await poll("the host ready", async () => (await c.get("/api/ssh")).j.hosts.find((h: any) => h.id === hostId)?.state === "ready", { ms: 30_000 });
  const p = await c.post("/api/projects", { host: hostId, path: root });
  expect(p.status).toBe(201);
  pid = p.j.id;
}, 60_000);

describe("(Stage 7.9d, D412) the SSH backoff's first step", () => {
  test("2 s; PIAYN_SSH_BACKOFF_MS only in a stub server (PIAYN_STUB=1) and only a positive whole number; it doubles from there", () => {
    expect(SSH_LIMITS.backoffMs.first).toBe(2000);
    expect([
      sshBackoffFirstMs({}), sshBackoffFirstMs({ PIAYN_SSH_BACKOFF_MS: "200" }), sshBackoffFirstMs({ PIAYN_STUB: "0", PIAYN_SSH_BACKOFF_MS: "200" }),
      ...["0", "-5", "1.5", "x", ""].map((v) => sshBackoffFirstMs({ PIAYN_STUB: "1", PIAYN_SSH_BACKOFF_MS: v })), sshBackoffFirstMs({ PIAYN_STUB: "1", PIAYN_SSH_BACKOFF_MS: "200" }),
    ]).toEqual([2000, 2000, 2000, 2000, 2000, 2000, 2000, 2000, 200]);
    let t = 1000;
    const states = new HostStates(() => t, 200);
    const steps = [1, 2, 3].map(() => { t += 1; const s = states.set("h", "failed", "unreachable"); return s.retryAt! - s.since; });
    expect([steps, backoffMs(1), backoffMs(10, 200)]).toEqual([[200, 400, 800], 2000, 60_000]);
  });
});

describe("(Stage 10.8b) a stop's wait for a start in flight", () => {
  test("5 s; PIAYN_MCP_STOP_WAIT_MS only in a stub server (PIAYN_STUB=1) and only a positive whole number", () => {
    expect(STOP_START_WAIT_MS).toBe(5000);
    expect([
      mcpStopWaitMs({}), mcpStopWaitMs({ PIAYN_MCP_STOP_WAIT_MS: "300" }), mcpStopWaitMs({ PIAYN_STUB: "0", PIAYN_MCP_STOP_WAIT_MS: "300" }),
      ...["0", "-5", "1.5", "x", ""].map((v) => mcpStopWaitMs({ PIAYN_STUB: "1", PIAYN_MCP_STOP_WAIT_MS: v })), mcpStopWaitMs({ PIAYN_STUB: "1", PIAYN_MCP_STOP_WAIT_MS: "300" }),
    ]).toEqual([5000, 5000, 5000, 5000, 5000, 5000, 5000, 5000, 300]);
  });
});

describe("a stdio MCP server of an SSH host", () => {
  let id = "";
  test("a host's command server: its realpath on the host at the save, its pin there at the approval, run there in its neutral folder; a remote project's session calls its tool", async () => {
    id = await create({ name: "rfake", scope: "host", hostId, stdio: { launch: { kind: "command", command: "bun", args: [srvCopy, "--marker", mark] } } });
    expect((await serverOf(id)).status.config).toBe("needs_approval");
    const spec = (await c.get(`/api/mcp/${id}/approve`)).j.spec;
    expect([spec.remote, spec.stdio.resolved.command]).toEqual([{ hostId, dest: "devbox" }, realpathSync(BUN)]); // `which` on the host
    await approveForTest(srv.base, id);
    const rec = JSON.parse(readFileSync(join(home, "mcp", "pkgs", id, "install.json"), "utf8"));
    expect([rec.remote, rec.seq, rec.files.map((x: any) => x.path)]).toEqual([true, 0, [realpathSync(BUN), srvCopy]]);
    expect((await serverOf(id)).status.config).toBe("ok");
    const t = await test1(id);
    expect([t.status, t.j.ok, t.j.tools.map((x: any) => x.name)]).toEqual([200, true, expect.arrayContaining(["mcp__rfake__echo", "mcp__rfake__env_has"])]);
    const m = JSON.parse(readFileSync(mark, "utf8"));
    expect(m.cwd).toMatch(new RegExp(`^${rhome}/\\.cache/piayn/[A-Za-z0-9_-]+/mcp/cwd/${id}$`));
    expect([m.envNames.includes("PIAYN_MCP_RUN"), m.envNames.includes("PIAYN_HOME"), m.envNames.includes("SSH_CONNECTION")]).toEqual([true, false, false]);
    // the helper's mcp mode ran it (a long channel over the master)
    expect(f.calls().some((x) => (x.command ?? "").endsWith(" mcp'"))).toBe(true);
    const sid = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    const [call] = await runTools(c, sid, `STUB_TOOL:mcp__rfake__echo ${JSON.stringify({ text: "from the host" })}`, 60_000);
    expect([call.status, call.output]).toEqual(["done", expect.stringContaining("from the host")]);
  }, 90_000);

  test("the SSH connection drops under it: closed (mcp_ssh_closed, no crash), its process on the host gone; the next use starts it again", async () => {
    const before = JSON.parse(readFileSync(mark, "utf8")).pid;
    expect(alive(before)).toBe(true);
    process.kill(JSON.parse(readFileSync(join(home, "data", "run", "ssh", `${hostId}.sock.fake`), "utf8")).pid, "SIGUSR1");
    const row = await poll("the closed row", async () => (await serverOf(id)).instances.find((i: any) => i.closed), { ms: 20_000 });
    expect([row.state, row.error.code]).toEqual(["error", "mcp_ssh_closed"]);
    // the host failed with the stub server's first backoff (D412)
    const host = await poll("the host failed", async () => (await c.get("/api/ssh")).j.hosts.find((h: any) => h.id === hostId && h.state === "failed"), { ms: 10_000 });
    expect(host.retryAt - host.since).toBe(200);
    await poll("the process on the host", () => !alive(before), { ms: 10_000 });
    const again = await poll("a start again", async () => { const t = await test1(id); return t.status === 200 ? t : undefined; }, { ms: 30_000, every: 50 });
    expect(again.j.ok).toBe(true);
    expect(JSON.parse(readFileSync(mark, "utf8")).pid).not.toBe(before);
    expect((await serverOf(id)).instances.map((i: any) => i.state)).toEqual(["ready"]); // never broken or backing off
  }, 90_000);

  test("the program changed on the host: pin_changed until [Trust the current file] and a new approval", async () => {
    appendFileSync(srvCopy, "\n// changed on the host\n");
    expect((await c.post(`/api/mcp/${id}/stop`, {})).status).toBe(200);
    const t = await test1(id);
    expect([t.status, t.j.code]).toEqual([409, "mcp_pin_changed"]);
    expect((await serverOf(id)).status.config).toBe("pin_changed");
    expect((await c.post(`/api/mcp/${id}/trust`, {})).status).toBe(200);
    expect((await serverOf(id)).status.config).toBe("needs_approval");
    await approveForTest(srv.base, id);
    expect([(await serverOf(id)).status.config, (await test1(id)).j.ok]).toEqual(["ok", true]);
  }, 60_000);

  test("npm and PyPI: npx and uvx on the host with the exact version (no lock)", async () => {
    const logs = { npx: join(tmp, "npx.log"), uvx: join(tmp, "uvx.log") };
    const kinds = [["rnpm", "npx -y fake-pkg@1.2.3", "FAKE_NPX_LOG", "npx"], ["rpy", "uvx fake-py==0.1.0", "FAKE_UVX_LOG", "uvx"]] as const;
    for (const [name, line, logVar, tool] of kinds) {
      const sid = await create({ name, scope: "host", hostId, stdio: { line, env: [{ name: "FAKE_MCP", secret: false, value: FAKE_MCP }, { name: logVar, secret: false, value: logs[tool] }] } });
      const spec = (await c.get(`/api/mcp/${sid}/approve`)).j.spec;
      expect(spec.stdio.resolved).toEqual({}); // (Stage 10.5v, D522: found on the host at every start, not approved)
      await approveForTest(srv.base, sid);
      const t = await test1(sid);
      expect([name, t.status, t.j.ok, t.j.code ?? null, t.j.message ?? null]).toEqual([name, 200, true, null, null]);
      // (three remote stdio servers a host at a time: SSH_LIMITS.longRunsPerSession; the next tests start others)
      expect((await c.post(`/api/mcp/${sid}/stop`, {})).status).toBe(200);
    }
    expect(readFileSync(logs.npx, "utf8").trim().split("\t")).toEqual(["--yes", "--", "fake-pkg@1.2.3"]);
    expect(readFileSync(logs.uvx, "utf8").trim().split("\t")).toEqual(["--from", "fake-py==0.1.0", "fake-py"]);
  }, 90_000);

  test("a remote project's own server runs in the project folder (cwd project, ${project})", async () => {
    const pm = join(root, "m.json");
    const sid = await create({ name: "rproj", scope: "project", projectId: pid, stdio: { launch: { kind: "command", command: BUN, args: [FAKE_MCP, "--marker", "${project}/m.json"] }, cwd: "project" } });
    expect((await serverOf(sid)).host?.id).toBe(hostId);
    await approveForTest(srv.base, sid);
    const t = await test1(sid);
    expect([t.status, t.j.ok ?? t.j]).toEqual([200, true]);
    expect(JSON.parse(readFileSync(pm, "utf8")).cwd).toBe(root);
    expect((await c.post(`/api/mcp/${sid}/stop`, {})).status).toBe(200);
  }, 60_000);

  test("(Stage 10.7a, D531; 10.7g SR8 S2) the host's edit setting its runtime answers mcpChanged with its approved servers, which are changed then; clearing it brings them back", async () => {
    expect((await serverOf(id)).approval.state).toBe("approved");
    // (Stage 10.8n, SR10 O3) asked first (dry): the servers it would take by id and name, nothing saved; dry is a boolean
    const runtimeNow = async () => (await c.get("/api/ssh")).j.hosts.find((h: any) => h.id === hostId).runtime ?? null;
    const dry = await c.post(`/api/ssh/hosts/${hostId}`, { runtime: BUN, dry: true });
    expect([dry.status, dry.j.dry, dry.j.mcpChanged, dry.j.mcpNames?.length === dry.j.mcpChanged?.length, await runtimeNow(), (await serverOf(id)).approval.state]).toEqual([200, true, expect.arrayContaining([id]), true, null, "approved"]);
    expect(dry.j.mcpNames).toContain((await serverOf(id)).name);
    expect((await c.post(`/api/ssh/hosts/${hostId}`, { runtime: BUN, dry: "yes" })).status).toBe(400);
    expect((await c.post(`/api/ssh/hosts/${hostId}`, { runtime: "relative/node", dry: true })).j.code).toBe("bad_runtime");
    const set = await c.post(`/api/ssh/hosts/${hostId}`, { runtime: BUN });
    expect([set.status, set.j.mcpChanged]).toEqual([200, expect.arrayContaining([id])]);
    expect((await serverOf(id)).approval.state).toBe("changed");
    // an edit of another field: nothing changes for MCP (no mcpChanged)
    expect((await c.post(`/api/ssh/hosts/${hostId}`, { idleMin: 30 })).j.mcpChanged).toBeUndefined();
    const clear = await c.post(`/api/ssh/hosts/${hostId}`, { runtime: null });
    expect([clear.status, clear.j.mcpChanged]).toEqual([200, undefined]);
    expect((await serverOf(id)).approval.state).toBe("approved");
  }, 30_000);

  test("three running a host take its MCP channels: a fourth waits for one; stopped while it waits, it never runs on (nothing left on the host)", async () => {
    // rfake runs; two more make three (SSH_LIMITS.longRunsPerSession)
    const marks: Record<string, string> = {};
    const ids: string[] = [];
    for (const name of ["rb1", "rb2", "rb3"]) {
      marks[name] = join(tmp, `${name}-${TAG}.json`);
      ids.push(await create({ name, scope: "host", hostId, stdio: { launch: { kind: "command", command: BUN, args: [FAKE_MCP, "--marker", marks[name]] } } }));
      await approveForTest(srv.base, ids.at(-1)!);
    }
    expect((await test1(id)).j.ok).toBe(true);
    for (const x of ids.slice(0, 2)) expect((await test1(x)).j.ok).toBe(true);
    const fourth = test1(ids[2]!); // (waits for a channel)
    await poll("the fourth starting", async () => (await serverOf(ids[2]!)).instances.some((i: any) => i.state === "starting"), { ms: 10_000 });
    // (its start still waits for a channel: the stop answers after its wait for that start, PIAYN_MCP_STOP_WAIT_MS here)
    expect((await c.post(`/api/mcp/${ids[2]}/stop`, {})).status).toBe(200);
    expect((await c.post(`/api/mcp/${ids[1]}/stop`, {})).status).toBe(200); // a channel frees: the fourth's spawn goes on, then ends
    const r = await fourth;
    expect([r.status, r.j.code]).toEqual([409, "mcp_spawn_failed"]);
    await poll("nothing of the fourth on the host", () => pidsOf(marks.rb3!).length === 0 && (!existsSync(marks.rb3!) || !alive(JSON.parse(readFileSync(marks.rb3!, "utf8")).pid)), { ms: 15_000 });
    expect((await serverOf(ids[2]!)).instances).toEqual([]);
    // its channel was given back: the fourth starts now that two run
    expect((await test1(ids[2]!)).j.ok).toBe(true);
    for (const x of ids) await c.post(`/api/mcp/${x}/stop`, {});
  }, 90_000);

  test("a program not on the host: 400; the ssh switch off: ssh_off and its process on the host stopped, a save then 409 mcp_ssh_unavailable", async () => {
    const none = await c.post("/api/mcp", { name: "rnone", scope: "host", hostId, transport: "stdio", stdio: { launch: { kind: "command", command: `no-such-program-${TAG}`, args: [] } } });
    expect([none.status, none.j.code]).toEqual([400, "mcp_bad_command"]);
    expect((await test1(id)).j.ok).toBe(true);
    const running = JSON.parse(readFileSync(mark, "utf8")).pid;
    expect((await c.post("/api/extensions", { id: "ssh", on: false })).status).toBe(200);
    await poll("ssh_off", async () => (await serverOf(id)).status.config === "ssh_off", { ms: 10_000 });
    await poll("the process on the host", () => !alive(running), { ms: 15_000 });
    const off = await c.post("/api/mcp", { name: "roff", scope: "host", hostId, transport: "stdio", stdio: { launch: { kind: "command", command: "bun", args: [] } } });
    expect([off.status, off.j.code, off.j.params]).toEqual([409, "mcp_ssh_unavailable", { reason: "ssh_off" }]);
    expect((await c.get("/api/mcp")).j.servers.map((s: any) => s.name).filter((n: string) => n === "roff" || n === "rnone")).toEqual([]);
    // (Stage 12.3o) the server stopped right after the switch's off: no ssh of its left (the off's stop of the master
    // was still under way and the server's stop did not wait for it: CI 49208378534's leftover master)
    await srv.stop();
    expect(pidsOf(`fixtures/fake-ssh -F ${tmp}/`)).toEqual([]);
  }, 60_000);
});
