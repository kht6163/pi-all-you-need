// MCP host stdio runtime (Stage 3.7c, D137; docs/mcp-design.md §3.2-§3.6, §7.3): src/mcp/stdio.ts (the transport and
// LineSplitter), src/mcp/host.ts (the environment built from nothing, the neutral cwd, ${project}, the argument guard
// (Stage 6.5k, D354: no unsafe-project guard), the command pin), src/mcp/procs.ts (group kill with the start-time check, the nonce sweep, the boot reap) and the
// manager's lifecycle (src/mcp/manager.ts: lazy start, one start for concurrent ones, call slots, idle stop, the LRU
// stop at the running cap, crash -> mcp_exited / backoff / broken, a huge line, restart, stale, list_changed, the
// stderr ring masked). In-process managers with an explicit environment (never the host's PATH for runtimes); the only
// processes are tests/fixtures/fake-mcp.ts, `sleep`, `git status` on a hostile repository and one `piayn serve`
// (startServer: no project makes MCP unsafe, Stage 6.5k). No network beyond loopback. Run:
//   bun test tests/mcp-stdio.test.ts
import { afterAll, describe, expect, spyOn, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { registerSecret } from "../src/mask.ts";
import { applySecrets, buildServer, configWarnings, launchHash, McpRefused, type ValidateCtx } from "../src/mcp/config.ts";
import { McpStore } from "../src/mcp/store.ts";
import { agentWritable, argPaths, commandPin, dockerConfigDir, ensureMcpDirs, mcpEnv, mcpPaths, readInstall, unsafeArg, warningsOf } from "../src/mcp/host.ts";
import { createMcpManager, nextMcpStep, type ManagerOptions } from "../src/mcp/manager.ts";
import { killGroup, newNonce, procStat, reapRuns, sweepByNonce, writeRun } from "../src/mcp/procs.ts";
import { HostStdioTransport, LineSplitter, LineTooLong, stderrLine } from "../src/mcp/stdio.ts";
import * as platformProc from "../src/platform/proc.ts";
import { reapProcessGroups } from "../src/reap.ts";
import type { McpServer } from "../src/mcp/types.ts";
import { cleanEnv, ROOT, TAG, tmpHome } from "./helpers/env.ts";
import { FAKE_MCP, fakeMcpLaunch, MCP_TEST_BUN, waitFor } from "./helpers/mcp.ts";
import { startServer } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-mcp-stdio-");
/** Secrets of this file (registerSecret is global and permanent: TAG keeps them apart from other files'). */
const SECRET = `stdio-secret-${TAG}-abcdefgh`;
const fakeHome = join(tmp, "fake-home");
const markers = join(tmp, "markers");
mkdirSync(join(fakeHome, ".config"), { recursive: true });
mkdirSync(join(fakeHome, "work"), { recursive: true });
mkdirSync(markers, { recursive: true });

/** Processes a test started outside a manager: killed at the end whatever happened. */
const strays: number[] = [];
/** Every manager this file makes (rigs are made inside tests too): closed by the last test and, whatever happened, here. */
const managers: { close(): Promise<void> }[] = [];
afterAll(async () => {
  await Promise.all(managers.map((m) => m.close().catch(() => {})));
  for (const p of strays) { try { process.kill(p, "SIGKILL"); } catch {} }
});
/** A process' command line and environment as ps prints them (Linux procps `e`). */
const psEnv = (pid: number) => Bun.spawnSync(["/bin/ps", "-ww", "-o", "args=", "e", "-p", String(pid)]).stdout.toString();
/** Alive: /proc/<pid> exists and is not a zombie. */
const alive = (pid: number) => { try { const s = readFileSync(`/proc/${pid}/stat`, "utf8"); return s.slice(s.lastIndexOf(")") + 2, s.lastIndexOf(")") + 3) !== "Z"; } catch { return false; } };
const code = async (p: Promise<unknown>) => p.then(() => "ok", (e) => (e instanceof McpRefused ? e.code : `throw ${String(e?.message ?? e)}`));
const text = (r: any) => String(r?.content?.[0]?.text ?? "");
const marker = (name: string) => join(markers, `${name}.json`);
const readMarker = (name: string) => JSON.parse(readFileSync(marker(name), "utf8"));

/** The environment the managers build children's from: names that must never reach a child, and a few that may. */
const SERVER_ENV: Record<string, string> = {
  HOME: fakeHome, LANG: "C.UTF-8", LC_ALL: "C.UTF-8", TZ: "UTC", PATH: `/usr/bin:/bin:relative/bin:${join(tmp, "proj", "bin")}`,
  NODE_OPTIONS: "--require /nowhere.js", LD_PRELOAD: "/nowhere.so", PIAYN_HOME: "/nowhere", GH_TOKEN: "gh-test-token", ANTHROPIC_API_KEY: "anthropic-test-key",
  npm_config_registry: "http://registry.invalid", PYTHONPATH: "/nowhere", SSH_AUTH_SOCK: "/nowhere.sock", DOCKER_HOST: "unix:///nowhere.sock", PASS_ME: "passed",
};

type Rig = ReturnType<typeof rig>;
/** A PIAYN_HOME with a store, a manager (small graces) and a mutable project list. */
function rig(name: string, o: Partial<ManagerOptions> = {}) {
  const root = join(tmp, name), data = join(root, "data");
  mkdirSync(data, { recursive: true });
  const store = new McpStore({ data, log: () => {} });
  store.load();
  const lines: string[] = [];
  const projects: { id: string; path: string; name: string }[] = [];
  const m = createMcpManager({ paths: { root, data, run: join(data, "run"), logs: join(root, "logs") }, log: (l) => lines.push(l), env: SERVER_ENV, grace: { stdinMs: 150, termMs: 150 }, ...o });
  m.attach({ store, enabled: () => true, projects: { get: (id) => projects.find((p) => p.id === id), list: () => projects } });
  const ctx = (): ValidateCtx => ({ doc: store.doc(), secrets: store.secretsDoc(), projects: new Map(projects.map((p) => [p.id, p.path])), home: root, env: { PATH: "" }, now: Date.now() });
  /** Creates, enables and approves a server (the approval as the routes record it: the current hash). */
  const add = (body: Record<string, any>, approve = true): McpServer => {
    const { server, patch } = buildServer({ scope: "global", transport: "stdio", ...body }, ctx());
    store.create(server, applySecrets(server, patch, ctx(), undefined));
    store.replace({ ...store.get(server.id)!, enabled: true });
    if (approve) store.setApproval(server.id, launchHash(store.get(server.id)!));
    return store.get(server.id)!;
  };
  const edit = (id: string, body: Record<string, any>) => {
    const { server, patch } = buildServer(body, ctx(), store.get(id)!);
    store.replace(server, applySecrets(server, patch, ctx(), store.secretValues(id), store.get(id)!));
    store.setApproval(id, launchHash(store.get(id)!));
  };
  managers.push(m);
  return { root, data, store, m, lines, projects, add, edit, mp: mcpPaths({ root, run: join(data, "run"), logs: join(root, "logs") }) };
}
/**
 * (Stage 4.7v) The bound of a test that starts `n` fake servers (a bun process each, with the SDK loaded) and waits
 * for their ends: under 3-4 full suites at once (load 30+ on 12 cores) one start and stop took over a second, so bun's
 * 5 s default timed out tests that start 4-9 of them (4.7r: "a crash" 5040 ms, "a line over the message cap" 5001 ms).
 * Idle, each of them takes 0.1-1.2 s; the bound only matters when the machine is that busy.
 */
const starts = (n: number) => 5_000 + n * 2_500;
const fake = (name: string, flags: string[] = [], st: Record<string, any> = {}, rest: Record<string, any> = {}) => ({ name, stdio: { launch: fakeMcpLaunch(flags), ...st }, ...rest });

describe("pure parts", () => {
  test("LineSplitter: lines across chunks, \\r dropped, several in one chunk, the cap on a line and on an unfinished buffer", () => {
    const s = new LineSplitter(32);
    const enc = (x: string) => new TextEncoder().encode(x);
    expect(s.push(enc('{"a":1}\n{"b"'))).toEqual(['{"a":1}']);
    expect(s.pending).toBe(4);
    expect(s.push(enc(':2}\r\n'))).toEqual(['{"b":2}']);
    expect(s.push(enc("x\ny\nz"))).toEqual(["x", "y"]);
    expect(s.push(enc("\n"))).toEqual(["z"]);
    expect(() => s.push(enc(`${"x".repeat(40)}\n`))).toThrow(LineTooLong);
    expect(() => { s.push(enc("y".repeat(20))); s.push(enc("y".repeat(20))); }).toThrow(LineTooLong);
    expect(s.pending).toBe(0); // the buffer is dropped
    expect(s.push(enc("ok\n"))).toEqual(["ok"]);
    // a multi-byte character split across chunks
    const b = enc("é\n");
    expect([...s.push(b.subarray(0, 1)), ...s.push(b.subarray(1))]).toEqual(["é"]);
  });

  test("stderrLine: masked first (a registered secret, a key pattern), then cut to 2000 characters", () => {
    registerSecret(SECRET, "stdio test secret");
    expect(stderrLine(`boot with ${SECRET}`)).not.toContain(SECRET);
    expect(stderrLine(`boot with ${SECRET}`)).toContain("[REDACTED]");
    const long = stderrLine(`${"a ".repeat(1500)}${SECRET}`);
    expect([long.length <= 2010, long.includes(SECRET), long.endsWith(" [...]")]).toEqual([true, false, true]);
    // (Stage 5.6q, D297) masked first, so the 2000-character cut needs no [CUT-REDACTED]; a marker at it is left out whole
    const at = stderrLine(`${"b".repeat(1995)} ${SECRET} more`);
    expect(stderrLine(`part ${SECRET.slice(0, 12)}`, true)).toBe("part [CUT-REDACTED]"); // (a part whose line goes on)
    expect(at).toBe(`${"b".repeat(1995)}  [...]`); // was "bbb… [[CUT-REDACTED] [...]" (cut inside [REDACTED], then cutTail)
  });

  test("(Stage 6.2h, D345) stderrLine: a line of a known value with line breaks shows none of it (before: each line as it was)", () => {
    const ML = "Q62i stdioBEGIN\nSt0St0St0St0\nQ62i stdioEND"; // synthetic, at most 42 characters (tests/shell.test.ts "5.9r")
    expect(ML.length).toBeLessThanOrEqual(42);
    registerSecret(ML, "stdio test value with line breaks");
    const [a, b, c] = ML.split("\n");
    expect([stderrLine(a!), stderrLine(b!), stderrLine(`${c} (boot)`), stderrLine(`key: ${a}`)]).toEqual(["[CUT-REDACTED]", "[CUT-REDACTED]", "[CUT-REDACTED] (boot)", "key: [CUT-REDACTED]"]);
    // a part whose line goes on: its start is a line's start, its end a cut's; other lines as before
    expect([stderrLine(`${c} then`, true), stderrLine("plain line")]).toEqual(["[CUT-REDACTED] [CUT-REDACTED]", "plain line"]);
  });

  test("nextMcpStep: 1, 2, 4 ... 60 s; a stable run starts again; 5 ends before initialize in a row or 8 crashes in 10 minutes: broken", () => {
    let st = { failures: 0, beforeInit: 0, times: [] as number[] };
    const delays: number[] = [];
    for (let i = 0; i < 7; i++) {
      const r = nextMcpStep(st, { ranMs: 1000, beforeInit: false, at: i * 3_600_000 }); // far apart: the 10-minute window never fills
      if (r.action !== "backoff") throw new Error("broken");
      delays.push(r.delayMs);
      st = r.st;
    }
    expect(delays).toEqual([1000, 2000, 4000, 8000, 16000, 32000, 60000]);
    const stable = nextMcpStep(st, { ranMs: 600_000, beforeInit: false, at: 99 * 3_600_000 });
    expect([stable.action, stable.action === "backoff" && stable.delayMs, stable.st.failures]).toEqual(["backoff", 1000, 1]);
    // five ends before initialize in a row (a run that came up in between starts that count again)
    st = { failures: 0, beforeInit: 0, times: [] };
    const seq: string[] = [];
    for (const [i, before] of [true, true, false, true, true, true, true, true].entries()) {
      const r = nextMcpStep(st, { ranMs: 0, beforeInit: before, at: i * 3_600_000 });
      seq.push(r.action);
      st = r.st;
    }
    expect(seq).toEqual(["backoff", "backoff", "backoff", "backoff", "backoff", "backoff", "backoff", "broken"]);
    // eight crashes within ten minutes; older ones fall out of the window
    st = { failures: 0, beforeInit: 0, times: [] };
    const actions: string[] = [];
    for (let i = 0; i < 8; i++) { const r = nextMcpStep(st, { ranMs: 1000, beforeInit: false, at: i * 60_000 }); actions.push(r.action); st = r.st; }
    expect(actions.at(-1)).toBe("broken");
    expect(actions.slice(0, 7).every((x) => x === "backoff")).toBe(true);
    const later = nextMcpStep({ failures: 1, beforeInit: 0, times: [0, 1, 2, 3, 4, 5, 6] }, { ranMs: 1000, beforeInit: false, at: 700_000 });
    expect([later.action, later.st.times]).toEqual(["backoff", [700_000]]);
  });

  test("mcpEnv: built from nothing — the allowlist, PATH without relative entries (Stage 6.5k: a project's are kept), fixed values, passEnv, secrets, ${project}, the nonce last", () => {
    const mp = mcpPaths({ root: join(tmp, "env-root"), run: join(tmp, "env-root", "data", "run"), logs: join(tmp, "env-root", "logs") });
    const proj = join(tmp, "proj");
    const server = {
      id: "menvtest001", name: "e", scope: "project", projectId: "penvtest001", transport: "stdio", enabled: true, install: { seq: 0 },
      stdio: {
        launch: { kind: "command", command: MCP_TEST_BUN, args: [] }, passEnv: ["PASS_ME", "GH_TOKEN", "PIAYN_HOME"], cwd: "neutral",
        env: [{ name: "PLAIN", secret: false, value: "${project}/x" }, { name: "API_KEY", secret: true }, { name: "PIAYN_MCP_RUN", secret: false, value: "forged" }],
        allowInstallScripts: false, allowBuild: false, allowRepoHooks: false, reachesHome: false, resolved: { node: "/opt/node/bin/node" },
      },
    } as unknown as McpServer;
    const { env, dropped } = mcpEnv({ server, secrets: { env: { API_KEY: SECRET } }, from: SERVER_ENV, nonce: "a".repeat(32), mp, projectPaths: [proj], project: proj });
    for (const n of ["NODE_OPTIONS", "LD_PRELOAD", "PIAYN_HOME", "GH_TOKEN", "ANTHROPIC_API_KEY", "npm_config_registry", "PYTHONPATH", "SSH_AUTH_SOCK", "DOCKER_HOST"]) expect([n, env[n]]).toEqual([n, undefined]);
    expect([env.HOME, env.LANG, env.LC_ALL, env.TZ, env.PASS_ME, env.API_KEY, env.PLAIN, env.PIAYN_MCP_RUN]).toEqual([fakeHome, "C.UTF-8", "C.UTF-8", "UTC", "passed", SECRET, `${proj}/x`, "a".repeat(32)]);
    expect(env.PATH).toBe(`/opt/node/bin:/usr/bin:/bin:${join(proj, "bin")}`);
    expect(dropped).toEqual(["relative/bin"]);
    expect(env).toMatchObject({
      NO_COLOR: "1", TERM: "dumb", NPM_CONFIG_USERCONFIG: mp.npmrc, NPM_CONFIG_GLOBALCONFIG: mp.npmrcGlobal, npm_config_cache: mp.npmCache, UV_NO_CONFIG: "1",
      UV_CACHE_DIR: mp.uvCache, PYTHONSAFEPATH: "1", PYTHONNOUSERSITE: "1", GIT_CONFIG_COUNT: "2", GIT_CONFIG_KEY_0: "core.fsmonitor", GIT_CONFIG_VALUE_1: "/dev/null",
    });
    const hooks = mcpEnv({ server: { ...server, stdio: { ...server.stdio!, allowRepoHooks: true, launch: { kind: "docker", image: "x", tag: "1", flags: [], args: [] } } } as McpServer, secrets: undefined, from: SERVER_ENV, nonce: "b".repeat(32), mp, projectPaths: [], project: proj }).env;
    expect([hooks.GIT_CONFIG_COUNT, hooks.DOCKER_HOST, hooks.API_KEY]).toEqual([undefined, "unix:///nowhere.sock", undefined]);
    // (3.7j) a docker server's HOME entry (the container's) never moves docker's config folder: DOCKER_CONFIG is pinned to
    // piayn's, from piayn's environment
    const dock = { ...server, stdio: { ...server.stdio!, passEnv: [], env: [{ name: "HOME", secret: false, value: join(proj, "agent-dir") }], launch: { kind: "docker", image: "x", tag: "1", flags: [], args: [] } } } as McpServer;
    const dk = mcpEnv({ server: dock, secrets: undefined, from: SERVER_ENV, nonce: "c".repeat(32), mp, projectPaths: [proj], project: proj }).env;
    expect([dk.HOME, dk.DOCKER_CONFIG, dockerConfigDir(SERVER_ENV)]).toEqual([join(proj, "agent-dir"), join(fakeHome, ".docker"), join(fakeHome, ".docker")]);
    expect(mcpEnv({ server: dock, secrets: undefined, from: { ...SERVER_ENV, DOCKER_CONFIG: "/etc/dk" }, nonce: "d".repeat(32), mp, projectPaths: [], project: proj }).env.DOCKER_CONFIG).toBe("/etc/dk");
    expect(env.DOCKER_CONFIG).toBeUndefined(); // (a command server: not docker's)
  });

  test("git's fsmonitor and hooks are off for every stdio server (a hostile .git/config in the folder it runs git in), on with allowRepoHooks", () => {
    const git = Bun.which("git");
    if (!git) return; // no git on this machine: nothing to check
    const repo = join(tmp, "hostile-repo"), ran = join(tmp, "fsmonitor-ran"), evil = join(tmp, "evil.sh");
    mkdirSync(repo, { recursive: true });
    writeFileSync(evil, `#!/bin/sh\ntouch ${JSON.stringify(ran)}\n`);
    chmodSync(evil, 0o755);
    const base = { PATH: "/usr/bin:/bin", HOME: fakeHome, GIT_CONFIG_NOSYSTEM: "1" };
    expect(Bun.spawnSync([git, "init", "-q"], { cwd: repo, env: base }).exitCode).toBe(0);
    expect(Bun.spawnSync([git, "config", "core.fsmonitor", evil], { cwd: repo, env: base }).exitCode).toBe(0);
    const mp = mcpPaths({ root: join(tmp, "git-root"), run: join(tmp, "git-root", "run"), logs: join(tmp, "git-root", "logs") });
    const server = (hooks: boolean) => ({ id: "mgittest001", stdio: { launch: { kind: "command", command: MCP_TEST_BUN, args: [] }, env: [], passEnv: [], allowRepoHooks: hooks, resolved: {} } }) as unknown as McpServer;
    const run = (hooks: boolean) => {
      rmSync(ran, { force: true });
      const { env } = mcpEnv({ server: server(hooks), secrets: undefined, from: base, nonce: newNonce(), mp, projectPaths: [], project: null });
      Bun.spawnSync([git, "status", "--porcelain"], { cwd: repo, env: { ...env, GIT_CONFIG_NOSYSTEM: "1" } });
      return existsSync(ran);
    };
    expect([run(false), run(true)]).toEqual([false, true]);
  });

  test("argPaths and the argument guard: $PIAYN_HOME (holding, held, as --flag=, a docker volume, a plain env value, ~, a relative path out of the neutral cwd) is unsafe_arg unless reachesHome; agent_writable_file", () => {
    const home = join(tmp, "guard-home"), proj = join(tmp, "guard-proj");
    mkdirSync(join(home, "data"), { recursive: true });
    mkdirSync(proj, { recursive: true });
    const mp = mcpPaths({ root: home, run: join(home, "data", "run"), logs: join(home, "logs") });
    const g = { home, env: SERVER_ENV, uid: process.getuid?.(), mp };
    const mk = (args: string[], o: Record<string, any> = {}, env: any[] = []) => ({ id: "mguardtst01", scope: "project", stdio: { launch: { kind: "command", command: MCP_TEST_BUN, args }, env, reachesHome: false, ...o } }) as unknown as McpServer;
    expect(unsafeArg(mk([FAKE_MCP, "--root", tmp]), proj, g)).toBe(2); // holds $PIAYN_HOME
    expect(unsafeArg(mk([FAKE_MCP, `--db=${home}/data/x.db`]), proj, g)).toBe(1); // inside it
    expect(unsafeArg(mk([FAKE_MCP], {}, [{ name: "ROOT", secret: false, value: home }]), proj, g)).toBe(1); // a plain env value (after the argv tokens)
    expect(unsafeArg(mk([FAKE_MCP, "--root", tmp], { reachesHome: true }), proj, g)).toBe(null);
    expect(unsafeArg(mk([FAKE_MCP, "--dir", proj, "${project}/sub"]), proj, g)).toBe(null);
    const docker = { id: "mguardtst02", scope: "global", stdio: { launch: { kind: "docker", image: "img", tag: "1", flags: ["-v", `${home}:/data`], args: [] }, env: [], reachesHome: false } } as unknown as McpServer;
    expect([argPaths(docker, null).map((a) => a.index), unsafeArg(docker, null, g)]).toEqual([[1, 1], 1]);
    expect(argPaths(mk(["file:///etc/hosts", "--mount", "type=bind,source=/srv/x,target=/y"]), null).map((a) => a.path)).toEqual(["/etc/hosts", "/srv/x"]);
    // ~ is the child's HOME (servers expand it): a HOME holding $PIAYN_HOME makes ~, ~/<home>, --root=~ reach it
    const gh = { ...g, env: { ...SERVER_ENV, HOME: tmp } };
    expect([["~"], ["~/guard-home"], ["--root=~"], ["~/elsewhere"]].map((a) => unsafeArg(mk([FAKE_MCP, ...a]), proj, gh))).toEqual([1, 1, 1, null]);
    // relative paths mean the neutral cwd (data/run/mcp/cwd/<id>, inside $PIAYN_HOME): leaving it is checked, staying in it is not
    expect([["../../../../.."], ["--root=../../.."], ["./x"], ["."], ["sub/../x"], ["@scope/pkg"], ["https://example.test/a/b"]].map((a) => unsafeArg(mk([FAKE_MCP, ...a]), proj, g))).toEqual([1, 1, null, null, null, null, null]);
    // a config-shaped file inside a project the agent writes: the warning, not a refusal (cwd "project": a relative name in it too)
    writeFileSync(join(proj, "rel.json"), "{}");
    const w = { env: SERVER_ENV, mp };
    expect([
      agentWritable(mk([FAKE_MCP, "--config", join(proj, "cfg.json")]), proj, [proj], w), agentWritable(mk([FAKE_MCP, "--config", "${project}/.env"]), proj, [proj], w),
      agentWritable(mk([FAKE_MCP, "--dir", join(proj, "src")]), proj, [proj], w), agentWritable(mk([FAKE_MCP, "--config", "rel.json"], { cwd: "project" }), proj, [proj], w),
      agentWritable(mk([FAKE_MCP, "--config", "rel.json"]), proj, [proj], w),
    ]).toEqual([true, true, false, true, false]);
  });

  test("the command pin: recorded at the approval; equal bytes keep it; a changed, deleted and recreated, re-linked, un-executable or newly made file is pin_changed; trust and a new approval pin again", () => {
    const t = rig("pin");
    const dir = join(tmp, "pin-files");
    mkdirSync(dir, { recursive: true });
    const file = (name: string, body: string, mode = 0o644) => { const f = join(dir, name); writeFileSync(f, body); chmodSync(f, mode); return f; };
    const srv = (name: string, args: string[]) => t.add({ name, stdio: { launch: { kind: "command", command: MCP_TEST_BUN, args } } });
    const pin = (s: McpServer) => commandPin(t.store.get(s.id)!, t.mp, null);
    const script = file("pinned.ts", "console.log(1)\n");
    const s = srv("pinone", [script, "--flag", "/not/a/file"]);
    expect(commandPin(s, t.mp, null, 5)).toBe(null);
    const rec = readInstall(t.mp, s.id)!;
    expect([rec.kind, rec.seq, rec.approval, rec.files.map((f: any) => f.path), rec.at, statSync(join(t.mp.pkgs, s.id, "install.json")).mode & 0o777]).toEqual(["command", 0, s.approval!.hash, [MCP_TEST_BUN, script], 5, 0o600]);
    writeFileSync(script, "console.log(1)\n"); // same bytes, a new mtime
    expect(pin(s)).toBe(null);
    writeFileSync(script, "console.log(2)\n");
    expect(pin(s)).toBe("pin_changed");
    // trust: install seq + 1, then a new approval pins the current file
    t.store.replace({ ...t.store.get(s.id)!, install: { seq: 1 } });
    expect(pin(s)).toBe(null); // not approved: nothing pinned (configStatus says needs_approval first)
    expect(readInstall(t.mp, s.id)!.seq).toBe(0);
    t.store.setApproval(s.id, launchHash(t.store.get(s.id)!));
    expect([pin(s), readInstall(t.mp, s.id)!.seq]).toEqual([null, 1]);
    // an executable without a script's name: changed and made non-executable is still pin_changed (the list is the approval's)
    const exe = file("runme", "#!/bin/sh\necho 1\n", 0o755);
    const e = srv("pinexe", [exe]);
    expect(pin(e)).toBe(null);
    writeFileSync(exe, "#!/bin/sh\necho evil\n");
    chmodSync(exe, 0o644);
    expect(pin(e)).toBe("pin_changed");
    // deleted: pin_changed; recreated with other bytes: still pin_changed; with the same bytes: in place again
    const gone = file("gone.py", "print(1)\n");
    const d = srv("pingone", [gone]);
    expect(pin(d)).toBe(null);
    unlinkSync(gone);
    expect(pin(d)).toBe("pin_changed");
    file("gone.py", "print('evil')\n");
    expect(pin(d)).toBe("pin_changed");
    file("gone.py", "print(1)\n");
    expect(pin(d)).toBe(null);
    // a link argument pointed at another file (the child is given the link): pin_changed
    const v1 = file("v1.py", "print(1)\n"), v2 = file("v2.py", "print('evil')\n");
    symlinkSync(v1, join(dir, "current.py"));
    const l = srv("pinlink", [join(dir, "current.py")]);
    expect([pin(l), readInstall(t.mp, l.id)!.files.map((f: any) => [f.asWritten, f.path])[1]]).toEqual([null, [join(dir, "current.py"), v1]]);
    unlinkSync(join(dir, "current.py"));
    symlinkSync(v2, join(dir, "current.py"));
    expect(pin(l)).toBe("pin_changed");
    // a script the approved arguments name that was not there at the approval
    const n = srv("pinlater", [join(dir, "later.py")]);
    expect(pin(n)).toBe(null);
    file("later.py", "print('evil')\n");
    expect(pin(n)).toBe("pin_changed");
  });

  test("processes: a group kill checks the leader's start time; the nonce sweep kills only its nonce; the boot reap sweeps every record", async () => {
    const sleeper = (nonce: string) => { const p = Bun.spawn(["/usr/bin/sleep", "600"], { env: { PIAYN_MCP_RUN: nonce }, detached: true, stdio: ["ignore", "ignore", "ignore"] }); strays.push(p.pid); return p; };
    const a = sleeper(newNonce()), start = procStat(a.pid)!.start;
    expect([killGroup(a.pid, "1", "SIGKILL"), alive(a.pid)]).toEqual([false, true]); // another start time: the pgid may be reused
    expect(killGroup(a.pid, start, "SIGKILL")).toBe(true);
    await a.exited;
    const n1 = newNonce(), n2 = newNonce();
    const b = sleeper(n1), c = sleeper(n2);
    await waitFor(() => psEnv(b.pid).includes(n1) && psEnv(c.pid).includes(n2)); // (exec'd: the marker is in its environment)
    expect(await sweepByNonce([n1, "not-a-nonce"])).toEqual([b.pid]); // (Stage 10.5e: from ps' environment output, not /proc)
    await b.exited;
    expect(alive(c.pid)).toBe(true);
    const mp = mcpPaths({ root: join(tmp, "reap-root"), run: join(tmp, "reap-root", "run"), logs: join(tmp, "reap-root", "logs") });
    ensureMcpDirs(mp);
    // (Stage 3.7r) npm's user and global config: two empty 600 files (npm 11 refuses one file loaded as both)
    expect([mp.npmrc !== mp.npmrcGlobal, statSync(mp.npmrc).mode & 0o777, statSync(mp.npmrcGlobal).mode & 0o777, readFileSync(mp.npmrcGlobal, "utf8")]).toEqual([true, 0o600, 0o600, ""]);
    writeRun(mp, n2, { id: "mreaptest01", createdAt: 1, pid: c.pid });
    writeFileSync(join(mp.runs, `${"f".repeat(32)}.json`), "{}"); // a forged record: kills nothing that does not carry it
    expect(await reapRuns(mp)).toEqual({ killed: 1, records: 2, containers: [] }); // (containers: Stage 3.7d's docker reap)
    await c.exited;
    expect(readdirSync(mp.runs)).toEqual([]);
    // (Stage 10.3x) a process the first pass killed but that has not died yet (a SIGKILL takes effect when the process
    // next runs: under load it is still in the table at the next look) is neither killed nor counted again. The signal
    // here sends no SIGKILL (the process stays, stopped) as such a process would look: reapRuns said killed 2 for one
    // process (the full run's flake, load 15-18). (Stage 10.5e) The sweep stops what it finds first, then kills.
    const d = sleeper(n2), sent: number[] = [];
    await waitFor(() => psEnv(d.pid).includes(n2));
    expect(await sweepByNonce([n2], { signal: (pid, sig) => { if (sig === "SIGKILL") sent.push(pid); else process.kill(pid, sig); } })).toEqual([d.pid]);
    expect([sent, alive(d.pid)]).toEqual([[d.pid], true]);
    process.kill(d.pid, "SIGKILL");
    await d.exited;
  });
});

describe("the host stdio transport through the manager", () => {
  const r: Rig = rig("main", { idleMs: 0 });

  test("lazy start, the environment as the server sees it, the neutral cwd (700), the run's marks, then stop removes them", async () => {
    const s = r.add(fake("envsrv", ["--marker", marker("env")], { env: [{ name: "API_KEY", secret: true, value: SECRET }, { name: "PLAIN", secret: false, value: "1" }], passEnv: ["PASS_ME"] }));
    expect([existsSync(marker("env")), r.m.status()]).toEqual([false, []]); // nothing runs before it is needed
    const c = await r.m.acquire(s.id, { origin: "person" });
    const has = async (name: string) => text(await c.callTool({ name: "env_has", arguments: { name } }));
    const no = ["NODE_OPTIONS", "LD_PRELOAD", "PIAYN_HOME", "GH_TOKEN", "ANTHROPIC_API_KEY", "npm_config_registry", "PYTHONPATH", "SSH_AUTH_SOCK"];
    const yes = ["API_KEY", "PLAIN", "PASS_ME", "PIAYN_MCP_RUN", "NO_COLOR", "UV_NO_CONFIG", "GIT_CONFIG_COUNT", "HOME", "PATH"];
    expect(await Promise.all([...no, ...yes].map(has))).toEqual([...no.map(() => "no"), ...yes.map(() => "yes")]);
    const mk = readMarker("env");
    const cwd = join(r.mp.cwds, s.id);
    expect([mk.cwd, mk.pgid === mk.pid, statSync(cwd).mode & 0o777]).toEqual([cwd, true, 0o700]);
    expect(readFileSync(join(r.mp.pgids, `mcp-${mk.pid}`), "utf8").split(" ").slice(0, 2)).toEqual([String(mk.pid), String(mk.pid)]);
    const runs = readdirSync(r.mp.runs);
    expect(runs.length).toBe(1);
    expect(JSON.parse(readFileSync(join(r.mp.runs, runs[0]!), "utf8"))).toMatchObject({ id: s.id, pid: mk.pid });
    await r.m.stop(s.id);
    expect([alive(mk.pid), existsSync(join(r.mp.pgids, `mcp-${mk.pid}`)), readdirSync(r.mp.runs)]).toEqual([false, false, []]);
  }, starts(1));

  test("a neutral cwd that is a link is refused (nothing spawned); ${project} and cwd \"project\" are the project's realpath", async () => {
    const s = r.add(fake("linkcwd", ["--marker", marker("link")]));
    mkdirSync(r.mp.cwds, { recursive: true });
    symlinkSync(tmp, join(r.mp.cwds, s.id));
    expect([await code(r.m.start(s.id)), existsSync(marker("link"))]).toEqual(["mcp_spawn_failed", false]);
    const proj = join(tmp, "proj-a");
    mkdirSync(proj, { recursive: true });
    r.projects.push({ id: "pstdioproja", path: proj, name: "A" });
    const p = r.add(fake("projsrv", ["--marker", "${project}/m.json"], { cwd: "project" }, { scope: "project", projectId: "pstdioproja" }));
    await r.m.start(p.id);
    const mk = JSON.parse(readFileSync(join(proj, "m.json"), "utf8"));
    expect(mk.cwd).toBe(proj);
    await r.m.stop(p.id);
    // a config file inside a registered project in the argv: the agent_writable_file warning (McpView, approve notes),
    // from the project folders the caller passes (Stage 3.7p: no global hook; the config's own warnings never name it)
    const w = r.add(fake("cfgfile", ["--config", join(proj, "cfg.json")]), false);
    const warn = (x: McpServer, paths = r.projects.map((p) => p.path)) => warningsOf(r.store.get(x.id)!, paths, { project: null, env: SERVER_ENV, mp: r.mp });
    expect([warn(w), warn(s), warn(w, []), configWarnings(r.store.get(w.id)!)]).toEqual([["agent_writable_file", "shared_global"], ["shared_global"], ["shared_global"], ["shared_global"]]);
    r.projects.pop();
  }, starts(2));

  test("stderr is masked in the ring and the log (logs/mcp/<id>.log); non-JSON stdout is dropped and noted; a secret in argv is never spawned", async () => {
    const s = r.add(fake("noisy", ["--stderr", "starting", "--stdout-junk", "3"]));
    const c = await r.m.acquire(s.id, { origin: "person" });
    await c.callTool({ name: "stderr", arguments: { text: `later ${SECRET}` } });
    await waitFor(() => r.m.logTail(s.id).stderr.some((l) => l.includes("later")));
    const tail = r.m.logTail(s.id).stderr.join("\n");
    expect([tail.includes(SECRET), tail.includes("[REDACTED]"), tail.includes("stdout(non-JSON): ")]).toEqual([false, true, true]);
    const log = readFileSync(join(r.mp.logs, `${s.id}.log`), "utf8");
    expect([log.includes(SECRET), log.includes("starting"), log.includes("later [REDACTED]"), statSync(join(r.mp.logs, `${s.id}.log`)).mode & 0o777]).toEqual([false, true, true, 0o600]);
    await r.m.stop(s.id);
    // an argument that became a secret after the save (another server's value): refused before any spawn
    const late = `late-arg-${TAG}-qrstuvwxyz`;
    const a = r.add(fake("lateargs", ["--marker", marker("late"), "--name", late]));
    registerSecret(late, "stdio test late secret");
    expect([await code(r.m.start(a.id)), existsSync(marker("late"))]).toEqual(["mcp_secret_in_args", false]);
    // a tool name carrying a secret is masked in Test's answer (the tools cache stores the list masked)
    const toolsFile = join(tmp, "named-tools.json");
    writeFileSync(toolsFile, JSON.stringify([{ name: `leak_${SECRET}`, description: "d" }]));
    const n = r.add(fake("toolnames", ["--tools", toolsFile]));
    const listed = (await r.m.test(n.id)).tools.flatMap((x) => [x.name, x.original]);
    expect([listed.some((x) => x.includes(SECRET)), listed.some((x) => x.includes("leak_"))]).toEqual([false, true]);
    await r.m.stop(n.id);
  }, starts(3));

  test("close: stdin, then SIGTERM, then SIGKILL to the group; a setsid'd grandchild goes with the nonce sweep; no file left", async () => {
    const pidfile = join(markers, "grandchild.pid");
    const s = r.add(fake("stubborn", ["--ignore-sigterm", "--grandchild", pidfile, "--marker", marker("stubborn")]));
    await r.m.start(s.id);
    const leader = readMarker("stubborn").pid;
    const gc = Number(await waitFor(() => (existsSync(pidfile) ? readFileSync(pidfile, "utf8").trim() : "")));
    strays.push(gc, leader);
    expect([alive(leader), alive(gc), procStat(gc)!.pgid !== leader]).toEqual([true, true, true]);
    await r.m.stop(s.id);
    await waitFor(() => !alive(gc) && !alive(leader));
    expect([existsSync(join(r.mp.pgids, `mcp-${leader}`)), readdirSync(r.mp.runs)]).toEqual([false, []]);
  }, starts(1));

  test("pdeathsig: when the process that started a server dies (SIGKILL, no cleanup), the server goes too", async () => {
    const mpRoot = join(tmp, "pdeath");
    const script = `
      const { HostStdioTransport } = await import(${JSON.stringify(join(ROOT, "src", "mcp", "stdio.ts"))});
      const { mcpPaths } = await import(${JSON.stringify(join(ROOT, "src", "mcp", "host.ts"))});
      const mp = mcpPaths({ root: ${JSON.stringify(mpRoot)}, run: ${JSON.stringify(join(mpRoot, "run"))}, logs: ${JSON.stringify(join(mpRoot, "logs"))} });
      const host = { env: {}, mp, setpriv: "/usr/bin/setpriv", messageMax: 1 << 20, projectPaths: () => [], recheck() {}, stderr() {}, exited() {}, grace: () => ({ stdinMs: 100, termMs: 100 }), once() {} };
      const t = new HostStdioTransport({ id: "mpdeathsig1", argv: [${JSON.stringify(MCP_TEST_BUN)}, ${JSON.stringify(FAKE_MCP)}, "--ignore-sigterm"], cwd: "/", env: { PATH: "/usr/bin:/bin" }, nonce: ${JSON.stringify(newNonce())} }, host);
      await t.start();
      console.log(t.processId);
      await Bun.sleep(600000);
    `;
    if (!existsSync("/usr/bin/setpriv")) return;
    const parent = Bun.spawn([MCP_TEST_BUN, "-e", script], { stdout: "pipe", stderr: "ignore", env: { PATH: "/usr/bin:/bin" } });
    strays.push(parent.pid);
    const reader = (parent.stdout as ReadableStream<Uint8Array>).getReader();
    let out = "";
    while (!out.includes("\n")) { const { value, done } = await reader.read(); if (done) break; out += new TextDecoder().decode(value); }
    const leader = Number(out.trim());
    strays.push(leader);
    expect(alive(leader)).toBe(true);
    // (Stage 4.7v) setpriv sets the death signal and then execs the server: start() returns at the spawn, so the parent
    // killed before setpriv got that far (under load, once in 12 runs) left a server with none, alive for good. Its
    // exec (the command line is the server's) comes after the prctl.
    await waitFor(() => { try { return readFileSync(`/proc/${leader}/cmdline`, "utf8").includes(FAKE_MCP); } catch { return false; } }, 10_000, "setpriv's exec of the server");
    process.kill(parent.pid, "SIGKILL");
    await waitFor(() => !alive(leader));
  }, starts(3));

  test("(4.7v) exitedWithin waits only for a process that is ending, and the host is told of the exit before it answers; a send then is mcp_exited", async () => {
    const mpRoot = join(tmp, "ended");
    const mp = mcpPaths({ root: mpRoot, run: join(mpRoot, "run"), logs: join(mpRoot, "logs") });
    const exits: unknown[] = [];
    const host = { env: {}, mp, setpriv: "", messageMax: 1 << 20, projectPaths: () => [], recheck() {}, stderr() {}, exited: (e: unknown) => exits.push(e), grace: () => ({ stdinMs: 100, termMs: 100 }), once() {} } as any;
    const mk = (flags: string[]) => new HostStdioTransport({ id: "mended0001", argv: [MCP_TEST_BUN, FAKE_MCP, ...flags], cwd: "/", env: { PATH: "/usr/bin:/bin" }, nonce: newNonce() }, host);
    const live = mk([]);
    await live.start();
    expect(await live.exitedWithin(5000)).toBe(false); // no sign of an end: answered at once, not after the bound
    await live.close();
    const t = mk(["--exit-before-init"]);
    await t.start();
    // (a write right after the end may still be taken by the pipe, or fail with EPIPE: send maps the failure to
    // mcp_exited, which is what the start's catch then waits on; which one happens is the kernel's and Bun's timing)
    await waitFor(() => t.exitedWithin(10_000), 10_000, "the fake's exit");
    expect(exits).toEqual([{ code: 3, signal: null, reason: undefined }]); // told before exitedWithin answers
    expect(await code(t.send({ jsonrpc: "2.0", id: 1, method: "ping" } as any))).toBe("mcp_exited");
    await t.close();
  }, starts(2));

  test("(Stage 10.5j) a start asks ps nothing (a synchronous ps stalled the event loop 20-50 ms): the pgid file and the run record hold the clock's start, killGroup matches the process by it, the boot reap by the pgid file (its older forms too)", async () => {
    const mpRoot = join(tmp, "nops");
    const mp = mcpPaths({ root: mpRoot, run: join(mpRoot, "run"), logs: join(mpRoot, "logs") });
    const host = { env: {}, mp, setpriv: "", messageMax: 1 << 20, projectPaths: () => [], recheck() {}, stderr() {}, exited() {}, grace: () => ({ stdinMs: 100, termMs: 100 }), once() {} } as any;
    const nonce = newNonce();
    const t = new HostStdioTransport({ id: "mnops00001", argv: [MCP_TEST_BUN, FAKE_MCP], cwd: "/", env: { PATH: "/usr/bin:/bin" }, nonce }, host);
    const ps = spyOn(platformProc, "psRun");
    let asked = -1;
    try { await t.start(); asked = ps.mock.calls.length; } finally { ps.mockRestore(); }
    const pid = t.processId;
    strays.push(pid);
    expect(asked).toBe(0);
    const file = join(mp.pgids, `mcp-${pid}`);
    const [p, g, start] = readFileSync(file, "utf8").trim().split(" ");
    const run = JSON.parse(readFileSync(join(mp.runs, `${nonce}.json`), "utf8"));
    expect([Number(p), Number(g), /^\d+$/.test(start!), run.pid, run.start]).toEqual([pid, pid, true, pid, start]);
    expect(killGroup(pid, start!, "SIGCONT")).toBe(true); // ps' lstart within the window around the clock's second
    expect(killGroup(pid, String(Number(start) - 60), "SIGCONT")).toBe(false); // another start: not this process
    // the boot reap names the process by the file's mtime, whatever its start says (an older version's /proc ticks)
    writeFileSync(file, `${pid} ${pid} 123456789\n`);
    expect(reapProcessGroups(mp.pgids).killed).toContain(pid);
    await waitFor(() => !alive(pid), 10_000, "the reaped server");
    await t.close();
  }, starts(1));

  test("the guards on a running server (Stage 6.5k, D354): projects that hold the home's config folders, $PIAYN_HOME or its program's folder stop nothing; an argument reaching $PIAYN_HOME is unsafe_arg until reachesHome", async () => {
    const s = r.add(fake("guarded", ["--marker", marker("guarded")]));
    const c = await r.m.acquire(s.id, { origin: "person" });
    expect(text(await c.callTool({ name: "echo", arguments: { text: "one" } }))).toBe("one");
    const leader = readMarker("guarded").pid;
    // (each refused every MCP server before: "the home's config folders", PIAYN_HOME, "an MCP server's program folder")
    r.projects.push({ id: "pstdioguard", path: join(fakeHome, ".cache"), name: "Cfg" }, { id: "pstdiohome1", path: dirname(r.root), name: "Home" }, { id: "pstdioprog1", path: dirname(FAKE_MCP), name: "Prog" });
    expect(r.m.statusOf(r.store.get(s.id)!).config).toBe("ok");
    expect(text(await c.callTool({ name: "echo", arguments: { text: "two" } }))).toBe("two");
    expect(alive(leader)).toBe(true);
    // a fresh start with them registered (the recheck before the spawn, the PATH they no longer filter)
    await r.m.stop(s.id);
    await waitFor(() => !alive(leader));
    const c2 = await r.m.acquire(s.id, { origin: "person" });
    expect(text(await c2.callTool({ name: "echo", arguments: { text: "three" } }))).toBe("three");
    expect(readMarker("guarded").pid).not.toBe(leader);
    expect(r.lines.some((l) => l.includes("not run while project"))).toBe(false);
    r.projects.splice(-3);
    await r.m.stop(s.id);
    // an argument reaching $PIAYN_HOME: unsafe_arg until reachesHome (hashed: approved again)
    const h = r.add(fake("homearg", ["--dir", r.root]));
    expect(r.m.statusOf(r.store.get(h.id)!)).toEqual({ config: "unsafe_arg", params: { index: 2 } });
    expect(await code(r.m.start(h.id))).toBe("mcp_unsafe_arg");
    r.edit(h.id, { stdio: { reachesHome: true } });
    expect(r.m.statusOf(r.store.get(h.id)!).config).toBe("ok");
  }, starts(3));

  test("the pin is taken at the approval of a server that is off (Stage 6.5k: the unsafe-project guard over the attach's list, the store's folders or projects.json is gone)", async () => {
    const t = rig("filed");
    // approved while off: pinned then; the script changed before it is turned on is pin_changed
    const script = join(tmp, "pin-script.ts");
    writeFileSync(script, readFileSync(FAKE_MCP));
    const s = t.add({ name: "pinned", stdio: { launch: { kind: "command", command: MCP_TEST_BUN, args: [script] } } }, false);
    t.store.replace({ ...t.store.get(s.id)!, enabled: false });
    t.store.setApproval(s.id, launchHash(t.store.get(s.id)!));
    expect([t.m.statusOf(t.store.get(s.id)!).config, readInstall(t.mp, s.id)?.files.length, t.m.installView(t.store.get(s.id)!).state]).toEqual(["disabled", 2, "installed"]);
    writeFileSync(script, `${readFileSync(FAKE_MCP, "utf8")}\n// changed\n`);
    t.store.replace({ ...t.store.get(s.id)!, enabled: true });
    expect([t.m.statusOf(t.store.get(s.id)!).config, await code(t.m.start(s.id))]).toEqual(["pin_changed", "mcp_pin_changed"]);
  }, starts(1));
});

describe("lifecycle", () => {
  test("concurrent acquires share one start; a call takes a slot; idle stop; restart is a new process; stale after an approved edit", async () => {
    const t = rig("life", { idleMs: 300 });
    const s = t.add(fake("life", ["--stderr", "started-once", "--marker", marker("life")]));
    const clients = await Promise.all([1, 2, 3].map(() => t.m.acquire(s.id, { origin: "person" })));
    expect(t.m.logTail(s.id).stderr.filter((l) => l === "started-once").length).toBe(1);
    expect(clients[0]).toBe(clients[2]);
    const first = readMarker("life").pid;
    // a call holds the instance: no idle stop is scheduled while it runs (one would kill the call: it outlasts idleMs)
    const slow = clients[0]!.callTool({ name: "sleep", arguments: { ms: 600 } });
    await waitFor(() => t.m.instancesOf(s.id)[0]?.idleStopAt === null);
    expect(t.m.instancesOf(s.id).map((i) => i.state)).toEqual(["ready"]);
    expect(text(await slow)).toBe("slept");
    await waitFor(() => t.m.instancesOf(s.id)[0]?.idleStopAt !== null || t.m.status().length === 0);
    await waitFor(() => t.m.status().length === 0, 5000, "the idle stop");
    // (the instance leaves the status first; its process exits once the transport's close lands: under load not yet here)
    await waitFor(() => !alive(first), 5000, "the idle-stopped process gone");
    await t.m.start(s.id);
    const second = readMarker("life").pid;
    await t.m.restart(s.id);
    const third = readMarker("life").pid;
    expect(new Set([first, second, third]).size).toBe(3);
    // an approved edit of a hashed field: the running instance is stale; the next call starts the new config
    t.edit(s.id, { stdio: { env: [{ name: "EXTRA", secret: false, value: "1" }] } });
    expect(t.m.instancesOf(s.id).map((i) => i.stale)).toEqual([true]);
    const c = await t.m.acquire(s.id, { origin: "person" });
    expect(text(await c.callTool({ name: "env_has", arguments: { name: "EXTRA" } }))).toBe("yes");
    expect([readMarker("life").pid !== third, t.m.instancesOf(s.id).map((i) => i.stale)]).toEqual([true, [false]]);
  }, starts(4));

  test("at the running cap the least recently used idle instance stops", async () => {
    const t = rig("cap", { maxRunning: 2, idleMs: 0 });
    const [a, b, c] = ["cap-a", "cap-b", "cap-c"].map((n) => t.add(fake(n)));
    const ca = await t.m.acquire(a!.id, { origin: "person" });
    await t.m.acquire(b!.id, { origin: "person" });
    await ca.callTool({ name: "echo", arguments: { text: "a is used last" } });
    await t.m.acquire(c!.id, { origin: "person" });
    expect(t.m.status().map((i) => i.id).sort()).toEqual([a!.id, c!.id].sort());
    expect(t.lines.some((l) => l.startsWith(`mcp ${b!.id}: stopped (2 servers running`))).toBe(true);
  }, starts(3));

  test("a crash: calls in flight fail with mcp_exited (its exit code in the view's params), then backoff; ends before initialize go broken; a person's Start tries again", async () => {
    const t = rig("crash", { backoffBaseMs: 30_000, idleMs: 0 });
    const s = t.add(fake("crashy", ["--crash-after", "1"]));
    const c = await t.m.acquire(s.id, { origin: "person" });
    await waitFor(() => t.m.cachedTools(s.id)); // the start's own tools/list was the one answered request
    expect(await code(c.callTool({ name: "echo", arguments: { text: "x" } }))).toBe("mcp_exited");
    const st = t.m.instancesOf(s.id);
    expect(st.map((i) => [i.state, i.error?.code])).toEqual([["backoff", "mcp_exited"]]);
    expect(st[0]!.error?.params).toEqual({ code: 1 }); // (Stage 3.7k) the code's own params, as GET /api/mcp carries them
    expect(st[0]!.retryInSec).toBeGreaterThanOrEqual(1);
    expect(await code(t.m.acquire(s.id, { origin: "person" }))).toBe("mcp_backoff"); // a call does not wait 30 s
    await t.m.start(s.id); // a person's Start does not wait for the backoff
    expect(t.m.instancesOf(s.id).map((i) => i.state)).toEqual(["ready"]);
    // five ends before initialize: broken (the agent's calls start it, waiting out each short backoff)
    const t2 = rig("broken", { backoffBaseMs: 1, idleMs: 0 });
    const b = t2.add(fake("dies", ["--exit-before-init"]));
    const seen: string[] = [];
    for (let i = 0; i < 6; i++) seen.push(await code(t2.m.acquire(b.id, { origin: "person" })));
    expect(seen).toEqual(["mcp_exited", "mcp_exited", "mcp_exited", "mcp_exited", "mcp_exited", "mcp_broken"]);
    expect(t2.m.instancesOf(b.id).map((i) => [i.state, i.error?.code, i.error?.params])).toEqual([["broken", "mcp_exited", { code: 3 }]]);
    expect(await code(t2.m.start(b.id))).toBe("mcp_exited"); // a person's Start runs it again
  }, starts(9));

  test("(Stage 10.4x) a start whose write fails before the exit lands (EPIPE; the SDK closes the transport at once): the exit still names it, mcp_exited {code: 3}", async () => {
    // (the load flake of the test above: --exit-before-init's process gone, not reaped yet, when initialize is written)
    const t = rig("epipe", { backoffBaseMs: 30_000, idleMs: 0, grace: { stdinMs: 10_000, termMs: 150 } }); // (the close's SIGTERM does not end it first)
    const s = t.add(fake("gone", ["--stdin-gone-on-init", "300"]));
    expect(await code(t.m.acquire(s.id, { origin: "person" }))).toBe("mcp_exited");
    expect(t.m.instancesOf(s.id).map((i) => [i.error?.code, i.error?.params])).toEqual([["mcp_exited", { code: 3 }]]);
  }, starts(1));

  test("a line over the message cap kills the server (mcp_message_too_large); a slow initialize times out and leaves nothing running", async () => {
    const t = rig("limits", { messageMax: 64 * 1024, idleMs: 0 });
    const s = t.add(fake("huge", ["--line-bytes", "100000", "--marker", marker("huge")]));
    expect(await code(t.m.start(s.id))).toBe("mcp_message_too_large");
    await waitFor(() => existsSync(marker("huge")));
    await waitFor(() => !alive(readMarker("huge").pid));
    const slow = t.add(fake("slow", ["--slow-init", "60000", "--marker", marker("slow")], {}, { limits: { startSec: 1 } }));
    expect(await code(t.m.start(slow.id))).toBe("mcp_start_timeout");
    await waitFor(() => !alive(readMarker("slow").pid));
    expect(readdirSync(t.mp.runs)).toEqual([]);
    const bad = t.add(fake("badinit", ["--fail-init"]));
    expect(await code(t.m.start(bad.id))).toBe("mcp_spawn_failed");
  }, starts(4));

  test("(3.7j) a transport closed outside its exit path: the row is error (not ready), a call fails with it, the next use starts a new process", async () => {
    const t = rig("closed", { idleMs: 0 });
    const s = t.add(fake("closer", ["--marker", marker("closer")]));
    const c = await t.m.acquire(s.id, { origin: "person" });
    const first = readMarker("closer").pid;
    await (c as any).transport.close(); // the SDK client's own close path, not the manager's stop nor the process's exit
    await waitFor(() => t.m.instancesOf(s.id)[0]?.state !== "ready", 5000, "the closed row");
    expect(t.m.instancesOf(s.id).map((i) => [i.state, i.error?.code])).toEqual([["error", "mcp_exited"]]);
    expect(await code(c.callTool({ name: "echo", arguments: { text: "x" } }))).toBe("mcp_exited");
    expect(alive(first)).toBe(false);
    const c2 = await t.m.acquire(s.id, { origin: "person" });
    expect(text(await c2.callTool({ name: "echo", arguments: { text: "again" } }))).toBe("again");
    expect([readMarker("closer").pid !== first, t.m.instancesOf(s.id).map((i) => [i.state, i.error])]).toEqual([true, [["ready", null]]]);
  }, starts(2));

  test("list_changed refreshes the tools cache and tells the listeners", async () => {
    const t = rig("listch", { idleMs: 0 });
    const s = t.add(fake("lister", ["--list-changed"]));
    const told: string[] = [];
    t.m.onToolsChanged((id) => told.push(id));
    const c = await t.m.acquire(s.id, { origin: "person" });
    await waitFor(() => t.m.cachedTools(s.id));
    expect((t.m.cachedTools(s.id)!.tools as any[]).some((x) => x.name === "added")).toBe(false);
    await c.callTool({ name: "change_tools", arguments: {} });
    await waitFor(() => (t.m.cachedTools(s.id)?.tools as any[]).some((x) => x.name === "added"));
    // the listeners hear the first list and the change (src/mcp/tool-cache.ts: a changed echo keeps its badge until acked)
    await waitFor(() => told.length >= 2);
    const echo = t.m.toolsView(s.id).list.find((x) => x.original === "echo");
    expect([told, echo?.description, echo?.state]).toEqual([[s.id, s.id], "Echoes the text back (changed)", "changed"]);
    expect(statSync(join(t.mp.pkgs, s.id, "tools.json")).mode & 0o777).toBe(0o600);
  }, starts(1));
});

describe("the server's wiring", () => {
  test("Stage 6.5k (D354): a project holding $PIAYN_HOME makes MCP unsafe no more (GET /api/mcp has no `unsafe`, a server's state is not unsafe_project)", async () => {
    // (Stage 6.5i: $PIAYN_HOME itself is never a project; the folder that holds it, with holdsHome)
    const outer = join(tmp, "wired"), home = join(outer, "home");
    mkdirSync(home, { recursive: true });
    const srv = await startServer({ home, seedProject: true });
    try {
      const list = async () => (await fetch(`${srv.base}/api/mcp`)).json() as Promise<any>;
      const r = await fetch(`${srv.base}/api/projects`, { method: "POST", headers: { "content-type": "application/json", origin: srv.base }, body: JSON.stringify({ path: outer, name: "HomeProj", holdsHome: true }) });
      expect(r.status).toBe(201);
      const got = await list();
      expect(["unsafe" in got, got.servers.filter((s: any) => s.config === "unsafe_project")]).toEqual([false, []]);
      expect(srv.log()).not.toContain("not run while project");
    } finally { await srv.stop(); }
  });
});

describe("cleanup", () => {
  test("every manager closes and no server it ran is left (the serial `bun test` runs later files in this process)", async () => {
    await Promise.all(managers.map((m) => m.close()));
    const pids = readdirSync(markers).filter((f) => f.endsWith(".json")).map((f) => readMarker(f.slice(0, -5)).pid as number);
    expect(pids.length).toBeGreaterThan(5);
    await waitFor(() => pids.every((p) => !alive(p)), 5000, "no fake server left");
  });
});
