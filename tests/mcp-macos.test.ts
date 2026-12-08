// MCP on Linux and macOS with the same code (Stage 10.5f, D518; the wave 10.5 design stage-2-3.md §2.1, §5): no
// parent-death wrapper in front of a stdio server or an install job — a pidfile at the spawn (src/reap.ts trackPid) and
// the lifeline end what the server leaves; the `mcp` switch runs on macOS; docker found where macOS puts it.
//  1. a stdio server's start and an npm install job spawn their programs as they are (no setpriv); the server's pidfile
//     is trackPid's "<pid> <pid>", gone at its stop;
//  2. the `mcp` switch has no platforms: turned on with darwin given;
//  3. docker by the PATH, else darwin's places (src/mcp/docker-paths.ts, an SSH host's list too): ~/.docker/bin found;
//  4. a docker server's PATH has docker's own folder last (its credential helpers sit there on macOS; Stage 10.5r, SR5
//     S1: after the server's PATH, so no other `ssh` or tool of a PATH name is found there first);
//  5. no setpriv, /proc or synchronous ps in MCP's files;
//  6. a stdio server with a setsid'd grandchild, the process that ran it SIGKILLed with the lifeline's marker sweep off
//     (PIAYN_LIFELINE_NO_MARKS=1: macOS hides a hardened program's environment from ps) — within 2 s neither is left.
// Only fakes run (tests/fixtures/fake-mcp.ts, fake-npm). Run:
//   bun test tests/mcp-macos.test.ts
import { afterAll, describe, expect, spyOn, test } from "bun:test";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, symlinkSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { applySecrets, buildServer, launchHash, resolveRuntime, type ValidateCtx } from "../src/mcp/config.ts";
import { McpStore } from "../src/mcp/store.ts";
import { mcpEnv, mcpPaths } from "../src/mcp/host.ts";
import { dockerOnly } from "../src/mcp/install.ts";
import { createMcpManager } from "../src/mcp/manager.ts";
import type { McpServer } from "../src/mcp/types.ts";
import * as ext from "../src/features/extensions.ts";
import { cleanEnv, ROOT, tmpHome } from "./helpers/env.ts";
import { FAKE_MCP, fakeBin, fakeMcpLaunch, MCP_TEST_BUN, waitFor, NO_RUNTIMES_SET } from "./helpers/mcp.ts";
import { poll } from "./helpers/poll.ts";

cleanEnv();
const tmp = realpathSync(tmpHome("piayn-mcp-macos-"));
const fakeHome = join(tmp, "fake-home");
mkdirSync(fakeHome, { recursive: true });
const strays: number[] = [];
const managers: { close(): Promise<void> }[] = [];
afterAll(async () => {
  await Promise.all(managers.map((m) => m.close().catch(() => {})));
  for (const p of strays) { try { process.kill(p, "SIGKILL"); } catch {} }
});
/** Alive: ps knows it and it is not a zombie. */
const alive = (pid: number) => { const st = Bun.spawnSync(["/bin/ps", "-o", "stat=", "-p", String(pid)]).stdout.toString().trim(); return st !== "" && !st.startsWith("Z"); };

const SERVER_ENV: Record<string, string> = {
  HOME: fakeHome, LANG: "C.UTF-8", PATH: "/usr/bin:/bin",
  PIAYN_MCP_NODE: MCP_TEST_BUN, PIAYN_MCP_NPM: fakeBin("npm"), PIAYN_MCP_UV: fakeBin("uv"), PIAYN_MCP_DOCKER: fakeBin("docker"), PIAYN_MCP_REGISTRY: "off",
};
function rig(name: string) {
  const root = join(tmp, name), data = join(root, "data");
  mkdirSync(join(root, "mcp", "cache"), { recursive: true });
  mkdirSync(data, { recursive: true });
  const store = new McpStore({ data, log: () => {} });
  store.load();
  const m = createMcpManager({ paths: { root, data, run: join(data, "run"), logs: join(root, "logs") }, log: () => {}, env: SERVER_ENV, grace: { stdinMs: 150, termMs: 150 }, autoList: false });
  m.attach({ store, enabled: () => true, projects: { get: () => undefined, list: () => [] } });
  const ctx = (): ValidateCtx => ({ doc: store.doc(), secrets: store.secretsDoc(), projects: new Map(), home: root, env: SERVER_ENV, now: Date.now() });
  const add = (body: Record<string, any>): McpServer => {
    const { server, patch } = buildServer({ scope: "global", transport: "stdio", ...body }, ctx());
    store.create(server, applySecrets(server, patch, ctx(), undefined));
    store.replace({ ...store.get(server.id)!, enabled: true });
    store.setApproval(server.id, launchHash(store.get(server.id)!, NO_RUNTIMES_SET));
    return store.get(server.id)!;
  };
  managers.push(m);
  return { root, store, m, add, mp: mcpPaths({ root, run: join(data, "run"), logs: join(root, "logs") }) };
}
/** Bun.spawn's argv in a call (the array form or the options form). */
const argvOf = (c: unknown[]) => (Array.isArray(c[0]) ? c[0] : (c[0] as { cmd: string[] }).cmd) as string[];

describe("no parent-death wrapper (1)", () => {
  test("1: a stdio server's start and an npm install spawn their programs as they are; the pidfile is trackPid's, gone at the stop", async () => {
    const r = rig("spawn");
    const mk = join(tmp, "plain.json");
    const spy = spyOn(Bun, "spawn");
    let argvs: string[][] = [];
    let pidfile = "", text = "", leader = 0, installed = "";
    try {
      const s = r.add({ name: "plain", stdio: { launch: fakeMcpLaunch(["--marker", mk]) } });
      await r.m.start(s.id);
      leader = JSON.parse(readFileSync(mk, "utf8")).pid;
      strays.push(leader);
      pidfile = join(r.mp.pgids, `mcp-${leader}`);
      text = readFileSync(pidfile, "utf8");
      await r.m.stop(s.id);
      const n = r.add({ name: "pkg", stdio: { launch: { kind: "npm", package: "@piayn-test/fake-mcp", version: "0.0.1", args: ["--name", "pkg"] } } });
      await r.m.install(n.id);
      installed = (await waitFor(() => { const v = r.m.installView(r.store.get(n.id)!).state; return v === "installing" ? "" : v; }, 20_000, "the install's end"));
      argvs = spy.mock.calls.map((c) => argvOf(c as unknown[]));
    } finally { spy.mockRestore(); }
    expect([text, existsSync(pidfile), installed]).toEqual([`${leader} ${leader}\n`, false, "installed"]);
    expect(argvs.filter((a) => a.some((x) => /setpriv|pdeath/i.test(x)))).toEqual([]);
    // the server's own argv and the install's npm came straight to Bun.spawn
    expect(argvs.some((a) => a[0] === MCP_TEST_BUN && a[1] === FAKE_MCP)).toBe(true);
    expect(argvs.some((a) => a.some((x) => x.endsWith("fake-npm")) && a.includes("install"))).toBe(true);
  }, 40_000);
});

describe("macOS (2-4)", () => {
  test("2: the mcp switch has no platforms: on with darwin given (it was 409 platform_unsupported)", () => {
    expect(ext.extensions.get("mcp")).toEqual({ id: "mcp", order: 47, default: false });
    const mac = ext.extensionSettings({ file: join(tmp, "ext-mac.json"), os: "darwin" } as any);
    expect(mac.set("mcp", true).on).toBe(true);
    expect([mac.isEnabled("mcp"), mac.list().find((v) => v.id === "mcp")]).toEqual([true, { id: "mcp", on: true, default: false, set: true }]);
  });
  test("3: docker by the PATH, else where darwin puts it (the SSH host's list): Docker Desktop's ~/.docker/bin found; a link to another program is not docker", async () => {
    const paths = await import("../src/mcp/docker-paths.ts");
    const remote = await import("../src/mcp/remote-env.ts");
    expect(remote.dockerCandidates).toBe(paths.dockerCandidates);
    const home = join(tmp, "mac-home"), bin = join(home, ".docker", "bin");
    mkdirSync(bin, { recursive: true });
    const env = { PATH: join(tmp, "nowhere"), HOME: home };
    expect(paths.dockerCandidates("darwin", env)).toContain(join(bin, "docker"));
    // a link named docker to another program (a snap's is snapd): not taken
    symlinkSync(fakeBin("uv"), join(bin, "docker"));
    expect(resolveRuntime("docker", { env, projectPaths: [], os: "darwin" } as any)).toBe(null);
    unlinkSync(join(bin, "docker"));
    copyFileSync(fakeBin("docker"), join(bin, "docker"));
    chmodSync(join(bin, "docker"), 0o755);
    expect(resolveRuntime("docker", { env, projectPaths: [], os: "darwin" } as any)).toEqual({ path: join(bin, "docker"), version: null, source: "path" });
    expect(resolveRuntime("docker", { env, projectPaths: [], os: "linux" } as any)).toBe(null); // (Linux: by the PATH only)
    expect(resolveRuntime("node", { env, projectPaths: [], os: "darwin" } as any)).toBe(null);
  });
  test("4: a docker server's PATH has docker's own folder after the server's (credsStore desktop / osxkeychain helpers sit beside it; SR5 S1: never ahead of the PATH)", () => {
    const mp = mcpPaths({ root: join(tmp, "env"), run: join(tmp, "env", "run"), logs: join(tmp, "env", "logs") });
    const docker = "/Applications/Docker.app/Contents/Resources/bin/docker";
    const { env } = mcpEnv({ server: dockerOnly(docker), secrets: undefined, from: { PATH: "/usr/bin:/bin", HOME: "/Users/someone" }, nonce: "a".repeat(32), mp, projectPaths: [], project: null });
    expect(env.PATH!.split(":")).toEqual(["/usr/bin", "/bin", "/Applications/Docker.app/Contents/Resources/bin"]);
    expect(env.DOCKER_CONFIG).toBe("/Users/someone/.docker");
  });
});

describe("the files (5)", () => {
  test("5: no setpriv, /proc, LINUX_ONLY or synchronous ps in MCP's files", () => {
    for (const f of ["src/mcp/stdio.ts", "src/mcp/install.ts", "src/mcp/manager.ts", "src/mcp/host.ts", "src/mcp/remote-env.ts", "src/mcp/docker-paths.ts"]) {
      const t = readFileSync(join(ROOT, f), "utf8");
      expect([f, /setpriv|pdeath/i.exec(t)?.[0], /\/proc\b/.exec(t)?.[0], /LINUX_ONLY/.exec(t)?.[0], /\b(procStat|psRun|psTable|spawnSync|execFileSync|groupHasMembers)\(/.exec(t)?.[0]])
        .toEqual([f, undefined, undefined, undefined, undefined]);
    }
  });
});

describe("the lifeline ends a server whose process died (6)", () => {
  test("6: a stdio server and its setsid'd grandchild, the marker sweep off (macOS' hidden environments): the process that ran it SIGKILLed, within 2 s neither is left", async () => {
    const run = join(tmp, "life", "run");
    const p = Bun.spawn([process.execPath, join(ROOT, "tests", "fixtures", "mcp-lifeline-stand-in.ts"), run], {
      env: { PATH: "/usr/bin:/bin", HOME: tmp, PIAYN_LIFELINE_NO_MARKS: "1" }, stdout: "pipe", stderr: "pipe",
    });
    strays.push(p.pid);
    const reader = p.stdout.getReader();
    const first = await Promise.race([reader.read(), Bun.sleep(30_000).then(() => undefined)]);
    const line = first && !first.done ? new TextDecoder().decode(first.value) : "";
    if (!line.includes("leader")) throw new Error(`the stand-in did not start: ${line} ${await new Response(p.stderr).text()}`);
    const { leader, lifeline } = JSON.parse(line.trim().split("\n")[0]!) as { leader: number; lifeline: number };
    strays.push(leader, lifeline);
    const gcFile = join(run, "gc.pid");
    const gc = Number(await waitFor(() => (existsSync(gcFile) ? readFileSync(gcFile, "utf8").trim() : ""), 10_000, "the grandchild"));
    strays.push(gc);
    // the lifeline saw it below the leader (its pidfile's .seen) while the leader runs
    const seen = join(run, "pgids", `mcp-${leader}.seen`);
    await poll("the lifeline's .seen", () => existsSync(seen) && readFileSync(seen, "utf8").split("\n").some((l) => l.startsWith(`${gc}\t`)), { ms: 15_000 });
    expect([alive(leader), alive(gc)]).toEqual([true, true]);
    process.kill(p.pid, "SIGKILL");
    await poll("neither left", () => !alive(leader) && !alive(gc), { ms: 2000, every: 20, last: () => [alive(leader), alive(gc)] });
  }, 40_000);
});
