// A stdio MCP server of a Windows SSH host, this server's side (Stage 7.6h, D401; the owner's decision 2026-12-03:
// whatever the host's OS; the helper's side: tests/ssh-helper-mcp.test.ts, tests/ssh-winjob.test.ts). This machine has no
// Windows host: the pure parts by Windows paths, the routes and the transport in this process with a fake host side
// (registerMcpRoutes with a fake route table, as tests/mcp-scopes.test.ts):
// - the batch files Windows hands to cmd.exe (winBatchFile);
// - remoteMcpEnv on a Windows login environment: its names in any spelling (one spelling out, a later value replaces
//   another spelling), the variables Windows' runtimes need, PATH by ";" from absolute entries, the runtimes' folders;
// - remoteLaunch / remotePinPaths / pinnedOf: npm's npx.cmd run as node.exe with npx-cli.js (no cmd), uvx.exe, a
//   command's .exe; Windows paths for the pin (a drive's or a UNC path, a relative one against the folder);
// - a save (`which` on the host): npx.cmd resolved to node and npx-cli.js (npm kind, and a command `npx`), npx.exe as
//   it is, any other batch file refused (400 mcp_bad_command); the approval's pin in what-runs-first order; the state ok
//   (no remote_unsupported for Windows any more);
// - the ssh-stdio transport's spawn for it: argv, environment and pin as the helper gets them.
// Run: bun test tests/mcp-ssh-windows.test.ts
import { randomBytes } from "node:crypto";
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { registerMcpRoutes } from "../src/features/mcp.ts";
import { McpRefused } from "../src/mcp/config.ts";
import { mcpPaths } from "../src/mcp/host.ts";
import { createMcpManager, type HostContext } from "../src/mcp/manager.ts";
import { pinnedOf, remoteLaunch, remoteMcpEnv, remotePinPaths, type RemotePinned } from "../src/mcp/remote-env.ts";
import { SshStdioTransport } from "../src/mcp/ssh-stdio.ts";
import { type LaunchSpec, type McpServer } from "../src/mcp/types.ts";
import { winBatchFile, winProgramName } from "../src/search-path.ts";
import { pathOf } from "../src/ssh/remote-run.ts";
import type { McpSpawnInput } from "../src/ssh/helper-mcp.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
// (Stage 11.8u, FX10) run markers of this run's own: a fixed one is another run's too (tests/lint-fixed-nonce.test.ts)
const NONCE_C = randomBytes(16).toString("hex"), NONCE_D = randomBytes(16).toString("hex");

cleanEnv();
const tmp = tmpHome("piayn-mcp-ssh-windows-");
const closers: (() => unknown)[] = [];
afterAll(async () => { for (const c of closers.reverse()) await Promise.resolve(c()).catch(() => {}); });

const NODEJS = "C:\\Program Files\\nodejs";
const W = {
  npxCmd: `${NODEJS}\\npx.cmd`, cli: `${NODEJS}\\node_modules\\npm\\bin\\npx-cli.js`, node: `${NODEJS}\\node.exe`, volta: "C:\\Program Files\\Volta\\npx.exe",
  uvx: "C:\\Users\\u\\.local\\bin\\uvx.exe", uv: "C:\\Users\\u\\.local\\bin\\uv.exe", srv: "C:\\tools\\srv.exe", batch: "C:\\tools\\srv.cmd",
};
const HOME = "C:\\Users\\u", D = `${HOME}\\.cache\\piayn\\srvid\\mcp`;
const PREP = { npmrc: `${D}\\npmrc`, npmrcGlobal: `${D}\\npmrc-global`, npmCache: `${D}\\cache\\npm`, uvCache: `${D}\\cache\\uv`, python: `${D}\\python` };
const code = (f: () => unknown) => { try { f(); return "ok"; } catch (e) { return e instanceof McpRefused ? [e.code, e.params ?? null] : `throw ${String(e)}`; } };

function server(launch: LaunchSpec, over: Partial<NonNullable<McpServer["stdio"]>> = {}, project = false): McpServer {
  return {
    id: "mwindows001", name: "win", scope: project ? "project" : "host", ...(project ? { projectId: "pproj000001" } : {}), remote: { hostId: "hwin0000001", dest: "winbox" },
    transport: "stdio", enabled: true,
    stdio: { launch, env: [], passEnv: [], cwd: "neutral", allowInstallScripts: false, allowBuild: false, allowRepoHooks: false, reachesHome: false, resolved: {}, ...over },
    install: { seq: 0 }, limits: { startSec: 30, callSec: 120, callMaxMin: 30, idleMin: 10, outputKiB: 64 }, tools: { exposure: "auto", disabled: [], readOnly: [] },
    unattended: false, instructions: true, maskPatterns: true, createdAt: 0, updatedAt: 0, rev: 1,
  };
}

describe("the pure parts by Windows' rules", () => {
  test("winBatchFile: what CreateProcess hands to cmd.exe (a .bat or .cmd, any case, a trailing dot or blank) and a stream's name", () => {
    const yes = ["C:\\a\\x.cmd", "C:\\a\\X.BAT", "C:\\a\\x.cmd.", "C:\\a\\x.bat ", "C:\\a\\x.Cmd. .", "\\\\srv\\share\\x.cmd", "C:/a/x.cmd", "C:\\a\\x.exe:s", "C:\\a\\NPX~1.CMD", "x.cmd"];
    const no = ["C:\\a\\x.exe", "C:\\a\\x.com", "C:\\a\\x.cmdx", "C:\\a.cmd\\x.exe", "C:\\a\\x", "C:\\a\\cmd", "/usr/bin/x.sh", "C:\\a\\x.ps1"];
    expect([yes.filter((p) => !winBatchFile(p)), no.filter(winBatchFile)]).toEqual([[], []]);
    // what the helper starts there at all (the allowlist): an .exe or .com, no trailing dot or blank, no stream
    const run = ["C:\\a\\x.exe", "C:\\a\\X.COM", "\\\\srv\\s\\x.exe", "C:/a/x.Exe"];
    const not = ["C:\\a\\x.cmd", "C:\\a\\x.exe.", "C:\\a\\x.exe ", "C:\\a\\x", "C:\\a\\x.exe:s", "C:\\a\\x.js", "C:\\a.exe\\x", "C:\\a\\x.exe.com."];
    expect([run.filter((p) => !winProgramName(p)), not.filter(winProgramName)]).toEqual([[], []]);
  });

  test("the login PATH in any spelling (the first in sort order, as node passes it on)", () => {
    expect([pathOf({ Path: "C:\\a" }, true), pathOf({ path: "C:\\l", PATH: "C:\\u", Path: "C:\\m" }, true), pathOf({ Path: "C:\\a" }, false), pathOf({}, true, "C:\\own")]).toEqual(["C:\\a", "C:\\u", undefined, "C:\\own"]);
  });

  test("remoteMcpEnv on a Windows host: the variables Windows' runtimes need, one spelling each, PATH by ';' from absolute entries, the runtimes' folders first", () => {
    const login = {
      Path: `C:\\Windows\\system32;${NODEJS}\\;.;rel;"C:\\q;x";C:rel`, SystemRoot: "C:\\Windows", windir: "C:\\Windows", SystemDrive: "C:", ComSpec: "C:\\Windows\\system32\\cmd.exe",
      PATHEXT: ".COM;.EXE;.BAT;.CMD", TEMP: `${HOME}\\AppData\\Local\\Temp`, TMP: `${HOME}\\AppData\\Local\\Temp`, USERPROFILE: HOME, HOMEDRIVE: "C:", HOMEPATH: "\\Users\\u",
      APPDATA: `${HOME}\\AppData\\Roaming`, LOCALAPPDATA: `${HOME}\\AppData\\Local`, ProgramData: "C:\\ProgramData", ProgramFiles: "C:\\Program Files", USERNAME: "u",
      USERDOMAIN: "BOX", COMPUTERNAME: "BOX", OS: "Windows_NT", PROCESSOR_ARCHITECTURE: "AMD64", NUMBER_OF_PROCESSORS: "8", HTTPS_PROXY: "http://proxy:3128",
      npm_config_registry: "https://registry.example.invalid/", SECRET_TOKEN: "not passed", PSModulePath: "not passed", Pass_Me: "passed",
    };
    const s = server({ kind: "npm", package: "@x/srv", version: "1.2.3", args: [] }, {
      resolved: { npx: W.cli, node: W.node }, passEnv: ["PASS_ME"], env: [{ name: "temp", secret: false, value: "${project}\\t" }, { name: "TOKEN", secret: true }],
    }, true);
    const env = remoteMcpEnv({ server: s, secrets: { env: { TOKEN: "t0ken" } }, login, nonce: NONCE_C, prep: PREP, project: "D:\\proj", win: true });
    expect(env).toEqual({
      SystemRoot: "C:\\Windows", windir: "C:\\Windows", SystemDrive: "C:", ComSpec: "C:\\Windows\\system32\\cmd.exe", PATHEXT: ".COM;.EXE;.BAT;.CMD",
      TMP: `${HOME}\\AppData\\Local\\Temp`, USERPROFILE: HOME, HOMEDRIVE: "C:", HOMEPATH: "\\Users\\u", APPDATA: `${HOME}\\AppData\\Roaming`,
      LOCALAPPDATA: `${HOME}\\AppData\\Local`, ProgramData: "C:\\ProgramData", ProgramFiles: "C:\\Program Files", USERNAME: "u", USERDOMAIN: "BOX", COMPUTERNAME: "BOX",
      OS: "Windows_NT", PROCESSOR_ARCHITECTURE: "AMD64", NUMBER_OF_PROCESSORS: "8", HTTPS_PROXY: "http://proxy:3128",
      Path: `${NODEJS};C:\\Windows\\system32;${NODEJS}\\`,
      NO_COLOR: "1", TERM: "dumb", NO_UPDATE_NOTIFIER: "1", NPM_CONFIG_UPDATE_NOTIFIER: "false",
      NPM_CONFIG_USERCONFIG: PREP.npmrc, NPM_CONFIG_GLOBALCONFIG: PREP.npmrcGlobal, npm_config_cache: PREP.npmCache,
      UV_NO_CONFIG: "1", UV_CACHE_DIR: PREP.uvCache, UV_PYTHON_INSTALL_DIR: PREP.python, PYTHONSAFEPATH: "1", PYTHONNOUSERSITE: "1", PYTHONUNBUFFERED: "1",
      npm_config_ignore_scripts: "true", UV_NO_BUILD: "1",
      GIT_CONFIG_COUNT: "2", GIT_CONFIG_KEY_0: "core.fsmonitor", GIT_CONFIG_VALUE_0: "false", GIT_CONFIG_KEY_1: "core.hooksPath", GIT_CONFIG_VALUE_1: "/dev/null",
      Pass_Me: "passed", temp: "D:\\proj\\t", TOKEN: "t0ken", PIAYN_MCP_RUN: NONCE_C,
    });
    // (a name once whatever its spelling: TEMP went for the entry's temp)
    const upper = Object.keys(env).map((k) => k.toUpperCase());
    expect(upper.length).toBe(new Set(upper).size);
    // no PATH in the login environment: the runtimes' folders alone, as PATH
    expect(remoteMcpEnv({ server: s, secrets: undefined, login: {}, nonce: NONCE_C, prep: PREP, project: "D:\\proj", win: true }).PATH).toBe(NODEJS);
    // a ComSpec that is not absolute (npm runs a package's bin by it; an older libuv looks a relative one up in the folder): the system's cmd.exe, or none
    const cs = (login: Record<string, string>) => remoteMcpEnv({ server: s, secrets: undefined, login, nonce: NONCE_C, prep: PREP, project: "D:\\proj", win: true });
    expect([cs({ COMSPEC: "cmd.exe", SystemRoot: "C:\\Windows" }).COMSPEC, "ComSpec" in cs({ ComSpec: "cmd.exe" }), cs({ ComSpec: "D:\\tcc\\tcc.exe" }).ComSpec]).toEqual(["C:\\Windows\\System32\\cmd.exe", false, "D:\\tcc\\tcc.exe"]);
  });

  test("remoteLaunch: npm's npx-cli.js run by node.exe (npx.cmd's own line, no cmd); npx.exe as it is; uvx.exe; a command's .exe; a command `npx` the same way; never on a posix host", () => {
    const pkg = { kind: "npm", package: "@x/srv", version: "1.2.3", bin: "srv", args: ["--a b", "C:\\x y\\\""] } as const;
    expect(remoteLaunch(server(pkg, { resolved: { npx: W.cli, node: W.node } }), null, true)).toEqual([W.node, W.cli, "--yes", "--package=@x/srv@1.2.3", "--", "srv", "--a b", "C:\\x y\\\""]);
    expect(remoteLaunch(server(pkg, { resolved: { npx: W.volta, node: W.node } }), null, true)).toEqual([W.volta, "--yes", "--package=@x/srv@1.2.3", "--", "srv", "--a b", "C:\\x y\\\""]);
    expect(code(() => remoteLaunch(server(pkg, { resolved: { npx: W.cli } }), null, true))).toEqual(["mcp_runtime_missing", { runtime: "node" }]);
    expect(remoteLaunch(server({ kind: "pypi", package: "mcp-x", version: "0.4.0", with: [], args: [] }, { resolved: { uvx: W.uvx, uv: W.uv } }), null, true)).toEqual([W.uvx, "--from", "mcp-x==0.4.0", "mcp-x"]);
    expect(remoteLaunch(server({ kind: "command", command: W.srv, args: ["${project}\\db"] }, { resolved: { command: W.srv } }, true), "D:\\proj", true)).toEqual([W.srv, "D:\\proj\\db"]);
    expect(remoteLaunch(server({ kind: "command", command: W.cli, args: ["-y", "@x/srv"] }, { resolved: { command: W.cli, node: W.node } }), null, true)).toEqual([W.node, W.cli, "-y", "@x/srv"]);
    // a relative or drive-relative command is no realpath of the host's
    for (const c of ["srv.exe", "C:srv.exe", "\\tools\\srv.exe"]) expect([c, code(() => remoteLaunch(server({ kind: "command", command: c, args: [] }), null, true))]).toEqual([c, ["mcp_runtime_missing", { runtime: "command" }]]);
    // a posix host: a path's shape is no platform — never node first, never a Windows path
    expect([code(() => remoteLaunch(server({ kind: "command", command: W.srv, args: [] }), null)), remoteLaunch(server({ kind: "command", command: "//srv/share/x.js", args: [] }, { resolved: { command: "//srv/share/x.js", node: "/n/node" } }), null)])
      .toEqual([["mcp_runtime_missing", { runtime: "command" }], ["//srv/share/x.js"]]);
  });

  test("remotePinPaths and pinnedOf by Windows paths: what runs first, then its script; an argument as a path (a drive's, a UNC one; a relative one against the folder; '\\x' and '/x' on its drive; 'C:x' in it when on C:)", () => {
    const cwd = `${D}\\cwd\\mwindows001`;
    const cmd = server({ kind: "command", command: W.srv, args: ["C:\\data\\x.py", "rel\\y.js", "-v", "/opt", "\\root", "C:rel", "D:other", "\\\\fs\\share\\z.py", "${project}\\p.py"] }, { resolved: { command: W.srv } }, true);
    expect(remotePinPaths(cmd, "D:\\proj", cwd, true)).toEqual([W.srv, "C:\\data\\x.py", `${cwd}\\rel\\y.js`, "C:\\opt", "C:\\root", `${cwd}\\rel`, "D:\\other", "\\\\fs\\share\\z.py", "D:\\proj\\p.py"]);
    const npm = server({ kind: "npm", package: "p", version: "1", args: [] }, { resolved: { npx: W.cli, node: W.node } });
    expect([remotePinPaths(npm, null, cwd, true), remotePinPaths(server({ kind: "npm", package: "p", version: "1", args: [] }, { resolved: { npx: W.volta, node: W.node } }), null, cwd, true)]).toEqual([[W.node, W.cli], [W.volta, W.node]]);
    const viaNpx = server({ kind: "command", command: W.cli, args: ["-y", "@x/srv", "D:\\s.js"] }, { resolved: { command: W.cli, node: W.node } });
    expect(remotePinPaths(viaNpx, null, cwd, true)).toEqual([W.node, W.cli, `${cwd}\\@x\\srv`, "D:\\s.js"]); // (the pin op answers which are files)
    const f = (path: string, exec: boolean): RemotePinned => ({ path, real: path, sha256: "a".repeat(64), size: 1, identity: "i", exec });
    // node and npx-cli.js both needed (a script); a data file is not pinned
    expect(pinnedOf(viaNpx, [f(W.node, true), f(W.cli, false), f("D:\\s.js", false)], true).map((x) => x.path)).toEqual([W.node, W.cli, "D:\\s.js"]);
    expect(code(() => pinnedOf(viaNpx, [f(W.node, true), null, null], true))).toEqual(["mcp_runtime_missing", { runtime: "command" }]);
    expect(pinnedOf(cmd, [f(W.srv, true), f("C:\\data\\x.py", false), null, f("\\\\fs\\share\\z.db", false), null], true).map((x) => x.path)).toEqual([W.srv, "C:\\data\\x.py"]);
  });
});

// ---- the routes and the transport, in this process ----------------------------------------------------------------------

const WINHOST = "hwinhost001";
/** The routes and a manager; a Windows SSH host whose MCP side answers from `found` (which by name) and `files` (what exists). */
function rig(name: string, found: Record<string, string | null>, files: string[]) {
  const root = join(tmp, name), data = join(root, "data");
  mkdirSync(data, { recursive: true });
  const paths = { root, data, run: join(data, "run"), logs: join(root, "logs") };
  const m = createMcpManager({ paths, log: () => {}, env: {}, idleMs: 150 });
  closers.push(() => m.close());
  let handler!: (c: any) => Promise<Response>;
  const exists = new Set(files);
  const asked: string[][] = [];
  const spawned: McpSpawnInput[] = [];
  const mh = {
    info: async () => ({ family: "powershell", runtime: "node", platform: { os: "windows", arch: "AMD64", flavor: "win32", home: HOME, family: "powershell", shell: "powershell", runtime: { kind: "node", path: W.node, version: "v24.0.0" } }, env: { Path: "C:\\Windows\\system32", SystemRoot: "C:\\Windows" }, envSource: "process" }),
    which: async (names: readonly string[]) => { asked.push([...names]); return Object.fromEntries(names.map((n) => [n, /^[A-Za-z]:\\/.test(n) ? (exists.has(n) ? n : null) : found[n] ?? null])); },
    pin: async (ps: readonly string[]) => ps.map((p) => (exists.has(p) ? { path: p, real: p, sha256: "ab".repeat(32), size: 1, identity: `id:${p}`, exec: /\.(exe|com)$/i.test(p) } : null)),
    prep: async (id?: string) => ({ home: HOME, dir: D, ...(id ? { cwd: `${D}\\cwd\\${id}` } : {}), ...PREP }),
    resolve: async () => [],
    spawn: async (input: McpSpawnInput) => { spawned.push(input); throw Object.assign(new Error("stop here"), { code: "spawn_failed" }); },
  };
  const store = registerMcpRoutes({
    route: (_p, _o, h) => { handler = h; }, json: (status, body) => Response.json(body, { status }), log: () => {}, paths,
    extensions: { isEnabled: () => true, onChange: () => {} } as any,
    projects: { get: () => undefined, list: () => [], listAll: () => [], knownIds: () => [], onRemoved: () => {}, unreadable: false } as any,
    auth: "off", manager: m, env: {},
    ssh: () => ({
      hosts: { list: () => [{ id: WINHOST, name: "winbox", dest: "winbox", platform: { os: "windows" } }], get: (id: string) => (id === WINHOST ? { id, name: "winbox", dest: "winbox", platform: { os: "windows" } } : undefined), knownIds: () => [WINHOST], unreadable: false },
      transport: { state: (id: string) => ({ id, state: "ready", since: 1 }) },
      onHostRemoved: () => {},
      remote: { mcpHost: () => mh },
    }) as any,
  });
  const call = async (method: string, path: string, body?: unknown) => {
    const url = new URL(`http://piayn${path}`);
    const res = await handler({ req: new Request(url, { method }), url, smallJson: async () => ({ body }) });
    return { status: res.status, j: (await res.json()) as any };
  };
  const create = (stdio: Record<string, unknown>) => call("POST", "/api/mcp", { name: `s${Math.random().toString(36).slice(2, 8)}`, scope: "host", hostId: WINHOST, transport: "stdio", stdio });
  const approve = async (id: string) => {
    const g = await call("GET", `/api/mcp/${id}/approve`);
    const p = await call("POST", `/api/mcp/${id}/approve`, { hash: g.j.hash });
    return { spec: g.j.spec, status: p.status, code: p.j.code };
  };
  const pinned = (id: string) => JSON.parse(readFileSync(join(root, "mcp", "pkgs", id, "install.json"), "utf8"));
  return { m, store, call, create, approve, pinned, asked, spawned, mh, paths };
}
const ALL = [W.npxCmd, W.cli, W.node, W.volta, W.uvx, W.uv, W.srv, W.batch];

describe("a Windows host's stdio server through the routes (a fake host side)", () => {
  test("npm: npx.cmd resolved to node.exe beside it and npm's npx-cli.js; the pin node first; the state ok, not remote_unsupported", async () => {
    const r = rig("npm", { npx: W.npxCmd, node: "C:\\elsewhere\\node.exe" }, ALL);
    const c = await r.create({ launch: { kind: "npm", package: "@x/srv", version: "1.2.3", args: [] } });
    expect([c.status, c.j.code ?? null]).toEqual([201, null]);
    const a = await r.approve(c.j.server.id);
    // (Stage 10.5v, D522: the save's lookup, kept; not in the approval)
    expect([a.status, a.spec.stdio.resolved, r.store.get(c.j.server.id)!.stdio!.resolved]).toEqual([200, {}, { npx: W.cli, node: W.node }]); // (the node beside npx.cmd, as npx.cmd runs it)
    expect(r.pinned(c.j.server.id).files.map((x: any) => x.path)).toEqual([W.node, W.cli]);
    expect(r.m.statusOf({ ...r.store.get(c.j.server.id)!, enabled: true }).config).toBe("ok"); // (turned on, without a start here)
  });

  test("npm: npx.exe (Volta) as it is; npx.cmd without npm beside it, a node that is a batch file: 400 mcp_bad_command", async () => {
    const v = rig("volta", { npx: W.volta, node: W.node }, ALL);
    const c = await v.create({ launch: { kind: "npm", package: "p", version: "1.0.0", args: [] } });
    await v.approve(c.j.server.id);
    expect(v.store.get(c.j.server.id)!.stdio!.resolved).toEqual({ npx: W.volta, node: W.node });
    expect(v.pinned(c.j.server.id).files.map((x: any) => x.path)).toEqual([W.volta, W.node]);
    const lone = rig("lone", { npx: "C:\\shims\\npx.cmd", node: W.node }, ["C:\\shims\\npx.cmd", W.node]);
    const l = await lone.create({ launch: { kind: "npm", package: "p", version: "1.0.0", args: [] } });
    expect([l.status, l.j.code]).toEqual([400, "mcp_bad_command"]);
    const batchNode = rig("batch-node", { npx: W.volta, node: "C:\\nvs\\node.cmd" }, [W.volta, "C:\\nvs\\node.cmd"]);
    const b = await batchNode.create({ launch: { kind: "npm", package: "p", version: "1.0.0", args: [] } });
    expect([b.status, b.j.code]).toEqual([400, "mcp_bad_command"]);
  });

  test("a command `npx` the same way (node.exe and npx-cli.js); a command's .exe; a command's .js by node (an npm install's own, else PATH's); any other batch file refused; pypi's uvx.exe, a uvx.cmd refused", async () => {
    const r = rig("cmds", { npx: W.npxCmd, node: W.node, srv: W.srv, tool: "C:\\x\\tool.bat", uvx: W.uvx, uv: W.uv }, [...ALL, "C:\\srv\\server.js"]);
    // (a launch saved as npx-cli.js — an edit's `which` answers that — keeps its npm's node; the owner's .js PATH's node)
    for (const [command, node] of [[W.cli, W.node], ["C:\\srv\\server.js", W.node]] as const) {
      const js = await r.create({ launch: { kind: "command", command, args: [] } });
      expect([command, js.status, (await r.approve(js.j.server.id)).spec.stdio.resolved]).toEqual([command, 201, { command, node }]);
    }
    const viaNpx = await r.create({ launch: { kind: "command", command: "npx", args: ["-y", "@x/srv"] } });
    expect(viaNpx.status).toBe(201);
    const a = await r.approve(viaNpx.j.server.id);
    expect([a.spec.stdio.launch.command, a.spec.stdio.resolved]).toEqual([W.cli, { command: W.cli, node: W.node }]);
    expect(r.pinned(viaNpx.j.server.id).files.map((x: any) => x.path)).toEqual([W.node, W.cli]);
    const exe = await r.create({ launch: { kind: "command", command: "srv", args: [] } });
    expect((await r.approve(exe.j.server.id)).spec.stdio.resolved).toEqual({ command: W.srv });
    for (const command of ["tool", W.batch]) {
      const x = await r.create({ launch: { kind: "command", command, args: [] } });
      expect([command, x.status, x.j.code]).toEqual([command, 400, "mcp_bad_command"]);
    }
    const py = await r.create({ launch: { kind: "pypi", package: "mcp-x", version: "0.4.0", with: [], args: [] } });
    await r.approve(py.j.server.id);
    expect(r.store.get(py.j.server.id)!.stdio!.resolved).toEqual({ uvx: W.uvx, uv: W.uv });
    const r2 = rig("uvx-cmd", { uvx: "C:\\py\\uvx.cmd" }, ["C:\\py\\uvx.cmd"]);
    const bad = await r2.create({ launch: { kind: "pypi", package: "mcp-x", version: "0.4.0", with: [], args: [] } });
    expect([bad.status, bad.j.code]).toEqual([400, "mcp_bad_command"]);
  });

  test("the ssh-stdio transport's spawn for it: node.exe with npx-cli.js, the Windows environment, the pin as approved (node first), its neutral folder", async () => {
    const r = rig("spawn", { npx: W.npxCmd, node: W.node }, ALL);
    const c = await r.create({ launch: { kind: "npm", package: "@x/srv", version: "1.2.3", bin: "srv", args: ["a b"] } });
    await r.approve(c.j.server.id);
    const s = r.store.get(c.j.server.id)!;
    const h: HostContext = {
      env: {}, mp: mcpPaths(r.paths), setpriv: null, messageMax: 1 << 20, projectPaths: () => [], recheck: () => {}, stderr: () => {}, exited: () => {},
      grace: () => ({ stdinMs: 100, termMs: 100 }), once: () => {}, notePin: () => {},
    };
    const t = new SshStdioTransport({ server: s, secrets: undefined, project: null, nonce: NONCE_D }, h, r.mh as any, 1 << 20);
    const err = await t.open().then(() => undefined, (e) => e);
    expect(err?.code).toBe("mcp_spawn_failed");
    const [input] = r.spawned;
    expect(input!.argv).toEqual([W.node, W.cli, "--yes", "--package=@x/srv@1.2.3", "--", "srv", "a b"]);
    expect([input!.cwd, input!.pin!.map((x) => x.path)]).toEqual([{ kind: "neutral", id: s.id }, [W.node, W.cli]]);
    expect([input!.env.Path, input!.env.SystemRoot, input!.env.PATH, input!.env.PIAYN_MCP_RUN]).toEqual([`${NODEJS};C:\\Windows\\system32`, "C:\\Windows", undefined, NONCE_D]);
  });
});
