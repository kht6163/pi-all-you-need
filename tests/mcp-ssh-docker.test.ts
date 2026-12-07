// A docker MCP server of an SSH host, end to end (Stage 7.7e, D407): a test server with the fake ssh (sshEnv) and both
// switches on, a host whose PATH has the fake docker (tests/fixtures/fake-docker copied in: no daemon, its "containers"
// files beside the managed caches on the host) — never a real docker:
// - saved with the host's docker (its realpath there), approved with that docker CLI pinned, needs_install; [Install]
//   pulls on the host and pins the image's repo digest (its output in the install log); started there as this
//   computer's docker kind is (-i --rm --pull=never, the container's name and this home's label, image@sha256, -e by
//   name only, the secret in the environment); its container gone when it stops;
// - the sweep: at the host's next connection what a run that is gone left goes, another home's and another program's
//   containers stay;
// - its daemon down: the start and the install say so (mcp_docker_unavailable {reason: down}), no crash; up again: it runs;
// - the docker CLI changed on the host: pin_changed, [Trust the current file] and a new approval keep the image (no new
//   pull); [Reinstall] pulls again;
// - deleted while the host is connected: its container gone, and what an earlier run left (the sweep with the pin it had).
// Run: bun test tests/mcp-ssh-docker.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { appendFileSync, chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { containerName, containerNameRe } from "../src/docker-names.ts";
import { cleanEnv, ROOT, tmpHome } from "./helpers/env.ts";
import { client, type Client } from "./helpers/http.ts";
import { approveForTest, FAKE_MCP } from "./helpers/mcp.ts";
import { poll } from "./helpers/poll.ts";
import { startServer, type Srv } from "./helpers/server.ts";
import { fakeSsh, sshEnv, type FakeSsh } from "./helpers/ssh.ts";

cleanEnv();
afterAll(async () => {
  await srv?.stop();
  for (const pid of Bun.spawnSync(["pgrep", "-f", `${tmp}/.*(fake-mcp|docker)`]).stdout.toString().split("\n").filter(Boolean).map(Number)) try { process.kill(pid, "SIGKILL"); } catch {}
});
const tmp = tmpHome("piayn-mcp-ssh-docker-");
const home = join(tmp, "home");
const BUN = "/usr/local/bin/bun";
const SECRET = "dock-secret-0123456789abcdef";
const OTHER = "fedcba9876543210";
let srv: Srv, c: Client, f: FakeSsh;
let hostId = "", rhome = "", rbin = "", docker = "", keepId = "", homeId = "", scope = "";

const serverOf = async (id: string) => (await c.get(`/api/mcp?host=${hostId}`)).j.servers.find((s: any) => s.id === id);
const stateOf = async () => (await c.get("/api/ssh")).j.hosts.find((h: any) => h.id === hostId)?.state;
/** the fake daemon's folder on the host (beside its managed caches: fake-docker keeps it by $UV_CACHE_DIR) */
const dock = () => join(rhome, ".cache", "piayn", homeId, "mcp", "cache");
const boxes = () => join(dock(), "fake-docker", "containers");
const has = (name: string) => existsSync(join(boxes(), `${name}.json`));
const box = (name: string, labels: Record<string, string>) => {
  mkdirSync(boxes(), { recursive: true });
  writeFileSync(join(boxes(), `${name}.json`), JSON.stringify({ name, id: createHash("sha256").update(name).digest("hex").slice(0, 12), labels, image: "x", args: [] }));
};
const calls = (): { argv: string[]; env: string[] }[] => (existsSync(join(dock(), "fake-docker.log")) ? readFileSync(join(dock(), "fake-docker.log"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const createDocker = async (name: string, image: string) => {
  const r = await c.post("/api/mcp", {
    name, scope: "host", hostId, transport: "stdio",
    stdio: { line: `docker run -i --rm -e API_TOKEN ${image}:1 --name ${name}`, env: [{ name: "FAKE_MCP", secret: false, value: FAKE_MCP }, { name: "API_TOKEN", secret: true, value: SECRET }] },
  });
  expect([r.status, r.j.code ?? null]).toEqual([201, null]);
  expect((await c.post(`/api/mcp/${r.j.server.id}/enable`, { on: true })).status).toBe(200);
  return String(r.j.server.id);
};
const install = async (id: string, want: string) => {
  const r = await c.post(`/api/mcp/${id}/install`, {});
  expect([r.status, r.j.code ?? null]).toEqual([202, null]);
  return poll(`the install ${want}`, async () => { const s = await serverOf(id); return s.install.state === want ? s : undefined; }, { ms: 30_000, every: 200 });
};
const test1 = (id: string) => c.post(`/api/mcp/${id}/test`, {});

beforeAll(async () => {
  // the host's PATH: the fake docker (a copy: the pin test changes it)
  rbin = join(tmp, "rbin");
  mkdirSync(rbin, { recursive: true });
  docker = join(rbin, "docker");
  copyFileSync(join(ROOT, "tests", "fixtures", "fake-docker"), docker);
  chmodSync(docker, 0o755);
  f = fakeSsh(tmp, { config: `Host dockbox\n  HostName 192.0.2.95\n  IdentityFile ${join(tmp, "no-such-key")}\n  UserKnownHostsFile ${join(tmp, "no-such-kh")}\n`, path: `${rbin}:/usr/local/bin:/usr/bin:/bin` });
  rhome = f.remoteHome("192.0.2.95");
  mkdirSync(rhome, { recursive: true });
  srv = await startServer({ home, env: { ...sshEnv(f) } });
  c = client(srv.base);
  for (const id of ["ssh", "mcp"]) expect((await c.post("/api/extensions", { id, on: true })).status).toBe(200);
  const r = await c.post("/api/ssh/resolve", { dest: "dockbox" });
  const add = await c.post("/api/ssh/hosts", { dest: "dockbox", expect: r.j.hash });
  expect(add.status).toBe(201);
  hostId = add.j.id;
  await poll("the host ready", async () => (await stateOf()) === "ready", { ms: 30_000 });
  // a command server stays on the host throughout (its caches and folder are kept: the tidy never takes MCP's folder)
  const k = await c.post("/api/mcp", { name: "keep", scope: "host", hostId, transport: "stdio", stdio: { launch: { kind: "command", command: BUN, args: [FAKE_MCP] } } });
  expect(k.status).toBe(201);
  keepId = String(k.j.server.id);
  await approveForTest(srv.base, keepId);
}, 60_000);

describe("a docker MCP server of an SSH host", () => {
  let id = "";
  test("saved with the host's docker, approved with it pinned, installed there (pull, the repo digest), run as this computer's docker kind; its container gone when it stops", async () => {
    id = await createDocker("rdock", "mcp/fake");
    const spec = (await c.get(`/api/mcp/${id}/approve`)).j.spec;
    expect([spec.remote.hostId, spec.stdio.launch.kind, spec.stdio.resolved]).toEqual([hostId, "docker", {}]); // (Stage 10.5v, D522: found at every start, not approved)
    await approveForTest(srv.base, id);
    const pin = JSON.parse(readFileSync(join(home, "mcp", "pkgs", id, "install.json"), "utf8"));
    expect([pin.remote, pin.files.map((x: any) => x.path), pin.docker]).toEqual([true, [realpathSync(docker)], undefined]);
    homeId = readdirSync(join(rhome, ".cache", "piayn")).find((n) => /^[0-9a-f]{16}$/.test(n))!;
    expect((await serverOf(id)).status.config).toBe("needs_install");
    const v = await install(id, "installed");
    expect([v.status.config, v.install.version, v.install.digest12]).toEqual(["ok", "1", expect.stringMatching(/^[0-9a-f]{12}$/)]);
    const rec = JSON.parse(readFileSync(join(home, "mcp", "pkgs", id, "install.json"), "utf8"));
    expect([rec.docker.image, rec.docker.tag, rec.docker.ref]).toEqual(["mcp/fake", "1", `mcp/fake@${rec.docker.digest}`]);
    // (then the auto-list's start: Stage 3.7u, an install that ended starts a server that is on once)
    expect(calls().slice(0, 2).map((x) => x.argv.slice(0, 2))).toEqual([["pull", "mcp/fake:1"], ["image", "inspect"]]);
    // the pull's environment: no entry or secret of the server's (this computer's toolEnv), docker's config
    expect([calls()[0]!.env.includes("API_TOKEN"), calls()[0]!.env.includes("FAKE_MCP"), calls()[0]!.env.includes("DOCKER_CONFIG")]).toEqual([false, false, true]);
    expect((await c.get(`/api/mcp/${id}/log`)).j.install).toContain("Downloaded newer image for mcp/fake:1");
    const t = await test1(id);
    expect([t.status, t.j.ok ?? t.j]).toEqual([200, true]);
    const run = calls().find((x) => x.argv[0] === "run")!;
    const name = run.argv[run.argv.indexOf("--name") + 1]!;
    expect(containerNameRe(homeId).test(name) && name.includes(id)).toBe(true);
    // (and the scope of the host account's pidfiles: its sweeps take only its own runs' containers)
    scope = run.argv[run.argv.indexOf(`piayn.mcp=${homeId}`) + 2]!.replace(/^piayn\.mcp\.scope=/, "");
    expect(scope).toMatch(/^[0-9a-f]{16}$/);
    expect(run.argv).toEqual(["run", "-i", "--rm", "-e", "API_TOKEN", "-i", "--rm", "--pull=never", "--name", name, "--label", `piayn.mcp=${homeId}`, "--label", `piayn.mcp.scope=${scope}`, rec.docker.ref, "--name", "rdock"]); // (Stage 10.5x, SR5b F1: a tag image as the digest its install pulled)
    expect([run.env.includes("API_TOKEN"), run.argv.some((a) => a.includes(SECRET))]).toEqual([true, false]);
    // a sweep before every docker start: this home's label only
    expect(calls().some((x) => x.argv.join(" ") === `ps -aq --filter label=piayn.mcp=${homeId}`)).toBe(true);
    expect(has(name)).toBe(true);
    expect((await c.post(`/api/mcp/${id}/stop`, {})).status).toBe(200);
    await poll("its container gone", () => !has(name), { ms: 15_000 });
  }, 90_000);

  test("the host's next connection sweeps what runs that are gone left — another home's, another account's and another program's containers stay", async () => {
    const orphan = containerName(homeId, id, "e".repeat(32)), otherHome = containerName(OTHER, id, "e".repeat(32)), otherAccount = containerName(homeId, id, "d".repeat(32));
    box(orphan, { "piayn.mcp": homeId, "piayn.mcp.scope": scope });
    box(otherHome, { "piayn.mcp": OTHER });
    box(otherAccount, { "piayn.mcp": homeId, "piayn.mcp.scope": "f".repeat(16) }); // (this home's host entry of another account, one daemon)
    box("my-app", { "piayn.mcp": homeId, "piayn.mcp.scope": scope });
    box("postgres", {});
    const idOf = (n: string) => createHash("sha256").update(n).digest("hex").slice(0, 12);
    // (Stage 10.6b) what `ps --filter label=piayn.mcp=<home>` lists: the sweep inspects each, in ps' order
    const listed = readdirSync(boxes()).map((f) => JSON.parse(readFileSync(join(boxes(), f), "utf8"))).filter((b) => b.labels?.["piayn.mcp"] === homeId).map((b) => b.id as string);
    expect((await c.post(`/api/ssh/hosts/${hostId}/disconnect`, {})).status).toBe(200);
    await poll("the host not connected", async () => (await stateOf()) !== "ready", { ms: 10_000 });
    expect((await c.post(`/api/ssh/hosts/${hostId}/test`, {})).status).toBe(200);
    await poll("the leftover swept", () => !has(orphan), { ms: 15_000 });
    // (Stage 10.6b) and the sweep done: the leftover can go before the others' look (GitHub's runner: one came after the
    // next test had counted the calls)
    await poll("the sweep's look at every container ps listed", () => listed.every((i) => calls().some((x) => x.argv[0] === "container" && x.argv.at(-1) === i)), { ms: 15_000 });
    expect([has(otherHome), has(otherAccount), has("my-app"), has("postgres")]).toEqual([true, true, true, true]);
    // removed by id (the sweep: the leftover's only) or by name (a run's own end)
    expect(calls().filter((x) => x.argv[0] === "rm").map((x) => x.argv[2]).filter((n) => n !== idOf(orphan) && !n!.startsWith(`piayn-mcp-${homeId}-${id}-`))).toEqual([]);
  }, 60_000);

  test("(Stage 10.5x, SR5b O3) the next connection's sweep runs docker's own program only: another file at the recorded docker path is skipped, its leftovers stay till docker is back", async () => {
    const orphan = containerName(homeId, id, "b".repeat(32));
    box(orphan, { "piayn.mcp": homeId, "piayn.mcp.scope": scope });
    const other = join(rbin, "not-it");
    renameSync(docker, other);
    symlinkSync("not-it", docker);
    try {
      const n = calls().length;
      expect((await c.post(`/api/ssh/hosts/${hostId}/disconnect`, {})).status).toBe(200);
      await poll("the host not connected", async () => (await stateOf()) !== "ready", { ms: 10_000 });
      expect((await c.post(`/api/ssh/hosts/${hostId}/test`, {})).status).toBe(200);
      await poll("the sweep skipped", () => srv.log().includes("is not docker's own program now"), { ms: 15_000 });
      expect([calls().slice(n).map((x) => x.argv[0]), has(orphan)]).toEqual([[], true]);
    } finally { rmSync(docker, { force: true }); renameSync(other, docker); rmSync(join(boxes(), `${orphan}.json`), { force: true }); }
  }, 60_000);

  test("its daemon down: the start and the install say so (mcp_docker_unavailable {reason: down}), never a crash; up again, it runs", async () => {
    writeFileSync(join(dock(), "fake-docker.down"), "");
    try {
      const t = await test1(id);
      expect([t.status, t.j.code, t.j.params]).toEqual([409, "mcp_docker_unavailable", { reason: "down" }]);
      const other = await createDocker("rdock2", "mcp/other");
      await approveForTest(srv.base, other);
      const v = await install(other, "failed");
      expect(v.install.error).toContain("docker daemon");
      const row = (await c.get(`/api/mcp?host=${hostId}`)).j.servers.find((s: any) => s.id === other).instances[0];
      expect([row?.state, row?.error?.code, row?.error?.params]).toEqual(["install_failed", "mcp_docker_unavailable", { reason: "down" }]);
      expect((await c.del(`/api/mcp/${other}`)).status).toBe(200);
    } finally { rmSync(join(dock(), "fake-docker.down"), { force: true }); }
    const again = await test1(id);
    expect([again.status, again.j.ok ?? again.j]).toEqual([200, true]);
    expect((await serverOf(id)).instances.map((i: any) => i.state)).toEqual(["ready"]);
    expect((await c.post(`/api/mcp/${id}/stop`, {})).status).toBe(200);
  }, 60_000);

  test("(Stage 10.5v, D522) the docker CLI changed on the host (an update): no pin_changed, the next start runs it, no new pull; [Check for updates] pulls the tag again; [Reinstall] pulls again", async () => {
    appendFileSync(docker, "\n// changed on the host\n");
    const pulls = () => calls().filter((x) => x.argv[0] === "pull").length;
    const before = pulls();
    const t = await test1(id);
    expect([t.status, t.j.ok ?? t.j]).toEqual([200, true]);
    expect([(await serverOf(id)).status.config, pulls()]).toEqual(["ok", before]);
    expect((await c.post(`/api/mcp/${id}/stop`, {})).status).toBe(200);
    // (Stage 10.5x, SR5b F1) the tag moved on the host's daemon (a build there, a pull by hand, another account): the next
    // start runs the digest the install recorded; [Check for updates] records the new one, and the start after runs it
    const recOf = () => JSON.parse(readFileSync(join(home, "mcp", "pkgs", id, "install.json"), "utf8")).docker;
    const lastRun = () => calls().filter((x) => x.argv[0] === "run").at(-1)!.argv;
    const was = recOf();
    writeFileSync(join(dock(), "fake-docker.moved"), "");
    try {
      const m = await test1(id);
      expect([m.status, m.j.ok ?? m.j, lastRun().at(-3)]).toEqual([200, true, was.ref]);
      expect((await c.post(`/api/mcp/${id}/stop`, {})).status).toBe(200);
      expect((await c.post(`/api/mcp/${id}/check`, {})).j.pulling).toBe(true);
      await poll("the new pull", async () => (await serverOf(id)).install.state === "installed" && pulls() === before + 1, { ms: 20_000, every: 100 });
      expect((await serverOf(id)).status.config).toBe("ok");
      const now = recOf();
      expect([now.digest === was.digest, now.ref]).toEqual([false, `mcp/fake@${now.digest}`]);
      const n = await test1(id);
      expect([n.status, n.j.ok ?? n.j, lastRun().at(-3)]).toEqual([200, true, now.ref]);
      expect((await c.post(`/api/mcp/${id}/stop`, {})).status).toBe(200);
    } finally { rmSync(join(dock(), "fake-docker.moved"), { force: true }); }
    expect((await c.post(`/api/mcp/${id}/reinstall`, {})).status).toBe(200);
    await approveForTest(srv.base, id);
    expect((await serverOf(id)).status.config).toBe("needs_install");
    // the tag moved on the host between the pull and the inspect: never pinned
    writeFileSync(join(dock(), "fake-docker.retag"), "");
    try {
      const v = await install(id, "failed");
      expect(v.install.error).toContain("changed on the SSH host during the install");
    } finally { rmSync(join(dock(), "fake-docker.retag"), { force: true }); }
    await install(id, "installed");
    expect(pulls()).toBe(before + 3);
  }, 60_000);

  test("a remote project's docker server naming `${project}` (cwd neutral): its folder there checked at the start — replaced by a link, refused", async () => {
    const root = join(rhome, "proj");
    mkdirSync(root, { recursive: true });
    const p = await c.post("/api/projects", { host: hostId, path: root });
    expect(p.status).toBe(201);
    const r = await c.post("/api/mcp", { name: "pdock", scope: "project", projectId: p.j.id, transport: "stdio", stdio: { line: "docker run -i --rm -v ${project}:/w mcp/fake:1", env: [{ name: "FAKE_MCP", secret: false, value: FAKE_MCP }] } });
    expect([r.status, r.j.code ?? null, r.j.server?.warnings]).toEqual([201, null, ["docker_host_mount"]]);
    const pd = String(r.j.server.id);
    expect((await c.post(`/api/mcp/${pd}/enable`, { on: true })).status).toBe(200);
    await approveForTest(srv.base, pd);
    const sv = async () => (await c.get(`/api/mcp?project=${p.j.id}`)).j.servers.find((s: any) => s.id === pd);
    expect((await c.post(`/api/mcp/${pd}/install`, {})).status).toBe(202);
    await poll("installed", async () => (await sv()).install.state === "installed", { ms: 30_000 });
    expect((await test1(pd)).j.ok).toBe(true);
    expect(calls().filter((x) => x.argv[0] === "run").at(-1)!.argv).toContain(`${root}:/w`);
    expect((await c.post(`/api/mcp/${pd}/stop`, {})).status).toBe(200);
    renameSync(root, `${root}-real`);
    symlinkSync(`${root}-real`, root);
    try {
      const t = await test1(pd);
      expect([t.status, t.j.code, t.j.error]).toEqual([409, "mcp_spawn_failed", expect.stringContaining("project_replaced")]);
    } finally { rmSync(root, { force: true }); renameSync(`${root}-real`, root); }
    expect((await c.del(`/api/mcp/${pd}`)).status).toBe(200);
    expect((await c.post(`/api/projects/${p.j.id}/remove`, { sessions: "delete" })).status).toBe(200);
  }, 60_000);

  test("deleted while the host is connected: its running container goes, and what an earlier run of it left (the sweep with the docker it had)", async () => {
    expect((await test1(id)).j.ok).toBe(true);
    // (its latest run: started by Test, or by the auto-list after its install, still running)
    const run = calls().filter((x) => x.argv[0] === "run" && x.argv.some((a) => a.startsWith(`piayn-mcp-${homeId}-${id}-`))).at(-1)!;
    const name = run.argv[run.argv.indexOf("--name") + 1]!;
    const left = containerName(homeId, id, "f".repeat(32));
    box(left, { "piayn.mcp": homeId, "piayn.mcp.scope": scope });
    expect([has(name), has(left)]).toEqual([true, true]);
    expect((await c.del(`/api/mcp/${id}`)).status).toBe(200);
    // (Stage 9.1d: a timeout shows the docker calls since, the server's mcp lines and which of the two is left)
    await poll("its containers gone", () => !has(name) && !has(left), {
      ms: 20_000,
      last: () => ({ calls: calls().slice(-10).map((x) => x.argv.slice(0, 2).join(" ")), log: srv.log().split("\n").filter((l) => l.includes("mcp")).slice(-6).map((l) => l.slice(0, 160)), name: has(name), left: has(left) }),
    });
    expect([has(containerName(OTHER, id, "e".repeat(32))), has(containerName(homeId, id, "d".repeat(32))), has("my-app")]).toEqual([true, true, true]);
    // (no docker server is left on the host: the next connection sweeps nothing) — once the sweep's last calls are in
    let last = -1;
    await poll("the sweep's calls settled", () => { const k = calls().length; const same = k === last; last = k; return same; }, { ms: 10_000, every: 400 });
    const n = calls().length;
    expect((await c.post(`/api/ssh/hosts/${hostId}/disconnect`, {})).status).toBe(200);
    await poll("the host not connected", async () => (await stateOf()) !== "ready", { ms: 10_000 });
    expect((await c.post(`/api/ssh/hosts/${hostId}/test`, {})).status).toBe(200);
    await Bun.sleep(500);
    expect(calls().slice(n).map((x) => x.argv)).toEqual([]);
    expect((await serverOf(keepId))?.id).toBe(keepId);
  }, 60_000);
});
