// A stdio MCP server of an SSH host, the pure parts (Stage 7.6d, D395, D396, D400; src/mcp/remote-env.ts): its
// environment built on the host's login environment (never this server's), its argv (the recorded realpath, npx / uvx
// with the exact version), what its approval pins there and the record of it, and the SSH side's errors as MCP codes.
// Run: bun test tests/mcp-remote-env.test.ts
import { randomBytes } from "node:crypto";
import { describe, expect, test } from "bun:test";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { McpRefused } from "../src/mcp/config.ts";
import { refuse } from "../src/refusal.ts";
import { mcpPaths, readInstall } from "../src/mcp/host.ts";
import { pinnedOf, remoteLaunch, remoteMcpEnv, remotePinPaths, remoteRuntimeNames, runtimeOf, sshRefusal, writeRemotePin, type RemotePinned } from "../src/mcp/remote-env.ts";
import type { LaunchSpec, McpServer } from "../src/mcp/types.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
// (Stage 11.8u, FX10) run markers of this run's own: a fixed one is another run's too (tests/lint-fixed-nonce.test.ts)
const NONCE_A = randomBytes(16).toString("hex"), NONCE_B = randomBytes(16).toString("hex");

cleanEnv();
const tmp = tmpHome("piayn-mcp-remote-env-");

/** A stdio server of an SSH host (a project server of a remote project when `project`). */
function server(launch: LaunchSpec, over: Partial<NonNullable<McpServer["stdio"]>> = {}, project = false): McpServer {
  return {
    id: "mremote0001", name: "remote", scope: project ? "project" : "host", ...(project ? { projectId: "pproj000001" } : {}), remote: { hostId: "hhost000001", dest: "devbox" },
    transport: "stdio", enabled: true,
    stdio: { launch, env: [], passEnv: [], cwd: "neutral", allowInstallScripts: false, allowBuild: false, allowRepoHooks: false, reachesHome: false, resolved: {}, ...over },
    install: { seq: 2 }, limits: { startSec: 30, callSec: 120, callMaxMin: 30, idleMin: 10, outputKiB: 64 }, tools: { exposure: "auto", disabled: [], readOnly: [] },
    unattended: false, instructions: true, maskPatterns: true, createdAt: 0, updatedAt: 0, rev: 1,
  };
}
const PREP = { npmrc: "/r/.cache/piayn/s/mcp/npmrc", npmrcGlobal: "/r/.cache/piayn/s/mcp/npmrc-global", npmCache: "/r/.cache/piayn/s/mcp/cache/npm", uvCache: "/r/.cache/piayn/s/mcp/cache/uv", python: "/r/.cache/piayn/s/mcp/python" };
const code = (f: () => unknown) => { try { f(); return "ok"; } catch (e) { return e instanceof McpRefused ? [e.code, e.params ?? null] : `throw ${String(e)}`; } };

describe("remoteMcpEnv: built on the host's login environment, never this server's", () => {
  test("PASSED names and LC_*, the runtimes' folders and the login PATH's absolute entries, the managed npm and uv, scripts and builds off, passEnv, the entries, the nonce last", () => {
    process.env.PIAYN_LEAK_CHECK = "this-server";
    const login = {
      HOME: "/r", USER: "u", LANG: "ko_KR.UTF-8", LC_TIME: "C", TZ: "Asia/Seoul", PATH: "rel::/usr/bin:/opt/bin:.", NODE_OPTIONS: "--require /x.js",
      SSH_AUTH_SOCK: "/tmp/agent", PASS_ME: "passed", PIAYN_X: "no", OTHER: "not passed", HTTPS_PROXY: "http://proxy:3128",
    };
    const s = server({ kind: "npm", package: "pkg", version: "1.0.0", args: [] }, {
      resolved: { npx: "/opt/node/bin/npx", node: "/opt/node/bin/node" }, passEnv: ["PASS_ME", "SSH_AUTH_SOCK", "PIAYN_X", "MISSING"],
      env: [{ name: "PLAIN", secret: false, value: "${project}/data" }, { name: "TOKEN", secret: true }, { name: "PIAYN_MCP_RUN", secret: false, value: "forged" }],
    }, true);
    const env = remoteMcpEnv({ server: s, secrets: { env: { TOKEN: "t0ken-value" } }, login, nonce: NONCE_A, prep: PREP, project: "/r/proj" });
    expect(env).toEqual({
      HOME: "/r", USER: "u", LANG: "ko_KR.UTF-8", TZ: "Asia/Seoul", HTTPS_PROXY: "http://proxy:3128", LC_TIME: "C",
      PATH: "/opt/node/bin:/usr/bin:/opt/bin",
      NO_COLOR: "1", TERM: "dumb", NO_UPDATE_NOTIFIER: "1", NPM_CONFIG_UPDATE_NOTIFIER: "false",
      NPM_CONFIG_USERCONFIG: PREP.npmrc, NPM_CONFIG_GLOBALCONFIG: PREP.npmrcGlobal, npm_config_cache: PREP.npmCache,
      UV_NO_CONFIG: "1", UV_CACHE_DIR: PREP.uvCache, UV_PYTHON_INSTALL_DIR: PREP.python, PYTHONSAFEPATH: "1", PYTHONNOUSERSITE: "1", PYTHONUNBUFFERED: "1",
      npm_config_ignore_scripts: "true", UV_NO_BUILD: "1",
      GIT_CONFIG_COUNT: "2", GIT_CONFIG_KEY_0: "core.fsmonitor", GIT_CONFIG_VALUE_0: "false", GIT_CONFIG_KEY_1: "core.hooksPath", GIT_CONFIG_VALUE_1: "/dev/null",
      PASS_ME: "passed", PLAIN: "/r/proj/data", TOKEN: "t0ken-value", PIAYN_MCP_RUN: NONCE_A,
    });
    expect(Object.keys(env).at(-1)).toBe("PIAYN_MCP_RUN");
    // the owner's choices: scripts, builds and repository hooks allowed
    const open = remoteMcpEnv({ server: server({ kind: "pypi", package: "p", version: "1", with: [], args: [] }, { allowInstallScripts: true, allowBuild: true, allowRepoHooks: true, resolved: { uvx: "/u/bin/uvx", uv: "/u/bin/uv" } }), secrets: undefined, login: { PATH: "/usr/bin" }, nonce: NONCE_B, prep: PREP, project: null });
    expect([open.npm_config_ignore_scripts, open.UV_NO_BUILD, open.GIT_CONFIG_COUNT, open.PATH]).toEqual([undefined, undefined, undefined, "/u/bin:/usr/bin"]);
    delete process.env.PIAYN_LEAK_CHECK;
  });
});

describe("remoteLaunch: what runs on the host", () => {
  test("the command's recorded realpath; npx / uvx with the exact version (no lock, D400); ${project}; a missing runtime refused (docker: tests/mcp-remote-docker.test.ts)", () => {
    expect(remoteLaunch(server({ kind: "command", command: "srv", args: ["--root", "${project}/a"] }, { resolved: { command: "/opt/srv/bin/srv" } }, true), "/r/p")).toEqual(["/opt/srv/bin/srv", "--root", "/r/p/a"]);
    expect(remoteLaunch(server({ kind: "command", command: "/abs/srv", args: [] }), null)).toEqual(["/abs/srv"]);
    const npx = { resolved: { npx: "/n/npx", node: "/n/node" } };
    expect(remoteLaunch(server({ kind: "npm", package: "@scope/pkg", version: "1.2.3", args: ["-x"] }, npx), null)).toEqual(["/n/npx", "--yes", "--", "@scope/pkg@1.2.3", "-x"]);
    expect(remoteLaunch(server({ kind: "npm", package: "pkg", version: "1.2.3", bin: "srv", args: ["a"] }, npx), null)).toEqual(["/n/npx", "--yes", "--package=pkg@1.2.3", "--", "srv", "a"]);
    const uvx = { resolved: { uvx: "/u/uvx" } };
    expect(remoteLaunch(server({ kind: "pypi", package: "mcp-x", version: "0.4.0", with: ["extra==1"], python: "3.12", args: ["--port", "1"] }, uvx), null))
      .toEqual(["/u/uvx", "--from", "mcp-x==0.4.0", "--with", "extra==1", "--python", "3.12", "mcp-x", "--port", "1"]);
    expect(remoteLaunch(server({ kind: "pypi", package: "mcp-x", version: "0.4.0", bin: "serve", with: [], args: [] }, uvx), null)).toEqual(["/u/uvx", "--from", "mcp-x==0.4.0", "serve"]);
    expect(code(() => remoteLaunch(server({ kind: "npm", package: "p", version: "1", args: [] }), null))).toEqual(["mcp_runtime_missing", { runtime: "node" }]);
    expect(code(() => remoteLaunch(server({ kind: "pypi", package: "p", version: "1", with: [], args: [] }), null))).toEqual(["mcp_runtime_missing", { runtime: "uv" }]);
    expect(code(() => remoteLaunch(server({ kind: "command", command: "bare", args: [] }), null))).toEqual(["mcp_runtime_missing", { runtime: "command" }]);
    expect(code(() => remoteLaunch(server({ kind: "docker", image: "i", tag: "t", flags: [], args: [] }), null))).toEqual(["mcp_not_installed", null]); // (Stage 7.7e: no image pinned yet)
    expect([remoteRuntimeNames({ kind: "command", command: "bun", args: [] }), remoteRuntimeNames({ kind: "npm", package: "p", version: "1", args: [] }), remoteRuntimeNames({ kind: "pypi", package: "p", version: "1", with: [], args: [] })])
      .toEqual([["bun"], ["npx", "node"], ["uvx", "uv"]]);
    expect([runtimeOf(server({ kind: "npm", package: "p", version: "1", args: [] })), runtimeOf(server({ kind: "command", command: "/x", args: [] }))]).toEqual(["node", "command"]);
  });
});

describe("the pin on the host (D396)", () => {
  test("remotePinPaths: the command and each argument that is no option as a path (a relative one against the folder it runs in); npx and node; uvx and uv; at most 16", () => {
    const cmd = server({ kind: "command", command: "srv", args: ["${project}/srv.py", "-v", "rel/x.js", "start", "/abs/tool", "x.py", "--flag=/no", "/abs/tool"] }, { resolved: { command: "/real/srv" } }, true);
    expect(remotePinPaths(cmd, "/r/p", "/c")).toEqual(["/real/srv", "/r/p/srv.py", "/c/rel/x.js", "/c/start", "/abs/tool", "/c/x.py"]);
    expect(remotePinPaths(server({ kind: "npm", package: "p", version: "1", args: [] }, { resolved: { npx: "/n/npx", node: "/n/node" } }), null, "/c")).toEqual(["/n/npx", "/n/node"]);
    expect(remotePinPaths(server({ kind: "pypi", package: "p", version: "1", with: [], args: [] }, { resolved: { uvx: "/u/uvx" } }), null, "/c")).toEqual(["/u/uvx"]);
    expect(remotePinPaths(server({ kind: "command", command: "/c/s", args: Array.from({ length: 40 }, (_, i) => `/a/${i}`) }), null, "/c")).toHaveLength(16);
  });

  test("pinnedOf: the program (missing: mcp_runtime_missing), and of the arguments the executable and script files only; the record", () => {
    const f = (path: string, exec: boolean, real = path): RemotePinned => ({ path, real, sha256: "0".repeat(64), size: 1, identity: "1:2:3:4:5", exec });
    const cmd = server({ kind: "command", command: "/c/srv", args: [] });
    expect(pinnedOf(cmd, [f("/c/srv", true), f("/c/x.py", false), f("/c/data.json", false), null, f("/c/tool", true), f("/c/link", false, "/c/real.sh")]).map((x) => x.path))
      .toEqual(["/c/srv", "/c/x.py", "/c/tool", "/c/link"]);
    expect(code(() => pinnedOf(cmd, [null, f("/c/x.py", false)]))).toEqual(["mcp_runtime_missing", { runtime: "command" }]);
    const npm = server({ kind: "npm", package: "p", version: "1", args: [] });
    expect(code(() => pinnedOf(npm, [f("/n/npx", false), null]))).toEqual(["mcp_runtime_missing", { runtime: "node" }]);
    expect(pinnedOf(npm, [f("/n/npx", false, "/n/lib/npx-cli.js"), f("/n/node", true)]).map((x) => x.real)).toEqual(["/n/lib/npx-cli.js", "/n/node"]);
    const pypi = server({ kind: "pypi", package: "p", version: "1", with: [], args: [] });
    expect(pinnedOf(pypi, [f("/u/uvx", true), null]).map((x) => x.path)).toEqual(["/u/uvx"]);
    // the record: this install seq and approval, the files without `exec`
    const mp = mcpPaths({ root: join(tmp, "home"), run: join(tmp, "home", "data", "run"), logs: join(tmp, "home", "logs") });
    writeRemotePin(mp, cmd, "f".repeat(64), [f("/c/srv", true)], 42);
    expect(readInstall(mp, cmd.id)).toEqual({ remote: true, seq: 2, approval: "f".repeat(64), files: [{ path: "/c/srv", real: "/c/srv", sha256: "0".repeat(64), size: 1, identity: "1:2:3:4:5" }], at: 42 });
    expect([statSync(join(mp.pkgs, cmd.id)).mode & 0o777, readFileSync(join(mp.pkgs, cmd.id, "install.json"), "utf8").endsWith("\n")]).toEqual([0o700, true]);
  });
});

describe("sshRefusal: the SSH side's errors as MCP codes", () => {
  test("the host (unavailable {reason}, busy), the helper's refusals by meaning; an MCP refusal kept", () => {
    const e = (c: string, params?: Record<string, unknown>) => Object.assign(new Error("m"), { code: c, ...(params ? { params } : {}) });
    const of = (x: unknown, runtime?: string) => { const r = sshRefusal(x, runtime); return [r.code, r.params ?? null]; };
    expect([
      of(e("ssh_busy")), of(e("ssh_unreachable")), of(e("ssh_off")), of(e("ssh_auth_needed")), of(e("no_such_host")), of(e("ssh_helper_failed")),
      of(e("pin_changed")), of(e("command_not_found"), "node"), of(e("not_found")), of(e("remote_unsupported", { params: { os: "windows" } })), of(e("dns_failed")),
      of(e("project_missing")), of(e("unsafe_folder")), of(e("spawn_failed")), of(new Error("weird")), of(refuse(McpRefused, "mcp_off", "x", { status: 409 })),
    ]).toEqual([
      ["mcp_ssh_busy", null], ["mcp_ssh_unavailable", { reason: "ssh_unreachable" }], ["mcp_ssh_unavailable", { reason: "ssh_off" }], ["mcp_ssh_unavailable", { reason: "ssh_auth_needed" }],
      ["mcp_ssh_unavailable", { reason: "ssh_no_host" }], ["mcp_ssh_unavailable", { reason: "ssh_helper_failed" }],
      ["mcp_pin_changed", null], ["mcp_runtime_missing", { runtime: "node" }], ["mcp_runtime_missing", { runtime: "command" }], ["mcp_remote_unsupported", { what: "windows" }], ["mcp_dns_failed", null],
      ["mcp_spawn_failed", null], ["mcp_spawn_failed", null], ["mcp_spawn_failed", null], ["mcp_spawn_failed", null], ["mcp_off", null],
    ]);
  });
});
