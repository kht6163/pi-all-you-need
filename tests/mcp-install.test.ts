// MCP installs and pins (Stage 3.7d, D138; docs/mcp-design.md §3.7, §3.4 docker, §7.3): src/mcp/install.ts and the
// manager's install / check / installStatus / installView / the pseudo-instance rows / the container reap, and the
// start of an installed npm / pypi / docker server (src/mcp/stdio.ts). The host tools are the committed fakes
// (tests/fixtures/fake-npm, fake-uv, fake-docker: no registry, no daemon), the JS runtime /usr/local/bin/bun, the
// registry a loopback Bun.serve; nothing reaches the network. In-process managers with an explicit environment (never
// the host's PATH for runtimes) and one `piayn serve` for the routes. Stage 3.7m: a docker image no registry serves (a
// local build) fails its install with mcp_install_failed {pull}; no image id is pinned. Run:
//   bun test tests/mcp-install.test.ts
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { basename, join } from "node:path";
import { longestKnownSecret, maskAll, registerSecret } from "../src/mask.ts";
import { applySecrets, buildServer, launchHash, McpRefused, type ValidateCtx } from "../src/mcp/config.ts";
import { McpStore } from "../src/mcp/store.ts";
import { ensureMcpDirs, installFile, mcpPaths, readInstall } from "../src/mcp/host.ts";
import { containerNameRe, dockerRm, dockerRunFlags, homeTagOf, latestVersion, packageLaunch, packagePin, registryUrl, runHost, specHash, trustDockerFile } from "../src/mcp/install.ts";
import { createMcpManager, type ManagerOptions } from "../src/mcp/manager.ts";
import { newNonce, writeRun } from "../src/mcp/procs.ts";
import * as platformProc from "../src/platform/proc.ts";
import type { McpServer } from "../src/mcp/types.ts";
import { cleanEnv, TAG, tmpHome } from "./helpers/env.ts";
import { gate } from "./helpers/gate.ts";
import { client } from "./helpers/http.ts";
import { approveForTest, fakeBin, waitFor } from "./helpers/mcp.ts";
import { startServer, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-mcp-install-");
/** This file's secret (registerSecret is global and permanent: TAG keeps it apart from other files'). */
const SECRET = `install-secret-${TAG}-abcdefgh`;
registerSecret(SECRET, "install test secret");
const fakeHome = join(tmp, "fake-home");
const markers = join(tmp, "markers");
mkdirSync(fakeHome, { recursive: true });
mkdirSync(markers, { recursive: true });
const BUN = realpathSync("/usr/local/bin/bun");

/**
 * A child script that writes `first` (a line longer than 8192 characters, without its end), waits until the test has
 * taken an output line (the gate the test's `line` opens: runHost has read `first` and sent its forced cut's part),
 * then writes `second`. (Stage 6.6g: it slept 400 ms instead; a test process held for longer than that, a GC or another
 * test's synchronous work in the same bun, read both writes as one chunk: one whole line, no forced cut, the test failed.)
 */
function twoWrites(name: string, first: string, second: string): { script: string; opened: () => void } {
  const g = gate(tmp, name);
  const wait = `for (let i = 0; i < 1000 && !(await Bun.file(${JSON.stringify(g.flag)}).exists()); i++) await Bun.sleep(10);`;
  return { script: `process.stdout.write(${JSON.stringify(first)}); ${wait} process.stdout.write(${JSON.stringify(second)});`, opened: g.open };
}

// the loopback fake registry: <base>npm/<pkg>/latest and <base>pypi/<pkg>/json (src/mcp/install.ts registryUrl)
const regHits: string[] = [];
const reg = Bun.serve({
  hostname: "127.0.0.1", port: 0,
  fetch(req) {
    const p = new URL(req.url).pathname;
    regHits.push(p);
    if (p === "/npm/@piayn-test%2Ffake-mcp/latest") return Response.json({ name: "@piayn-test/fake-mcp", version: "0.0.2" });
    if (p === "/pypi/fake-tool/json") return Response.json({ info: { name: "fake-tool", version: "1.2.0" } });
    if (p === "/npm/moved/latest") return new Response(null, { status: 302, headers: { location: "https://registry.npmjs.org/moved/latest" } });
    if (p === "/npm/huge/latest") return new Response("x".repeat(5 * 1024 * 1024));
    if (p === "/npm/tagonly/latest") return Response.json({ version: "latest" });
    return new Response("not found", { status: 404 });
  },
});
const REGISTRY = `http://127.0.0.1:${reg.port}/`;

/** The environment the managers build children's from (and resolve runtimes in): the fakes and bun, never the host's. */
const SERVER_ENV: Record<string, string> = {
  HOME: fakeHome, LANG: "C.UTF-8", PATH: "/usr/bin:/bin", NODE_OPTIONS: "--require /nowhere.js", GH_TOKEN: "gh-test-token",
  PIAYN_MCP_NODE: "/usr/local/bin/bun", PIAYN_MCP_NPM: fakeBin("npm"), PIAYN_MCP_UV: fakeBin("uv"), PIAYN_MCP_DOCKER: fakeBin("docker"),
  PIAYN_MCP_REGISTRY: `http://127.0.0.1:${reg.port}/`,
};

const managers: { close(): Promise<void> }[] = [];
let srv: Srv | undefined;
afterAll(async () => {
  await Promise.all(managers.map((m) => m.close().catch(() => {})));
  await srv?.stop();
  reg.stop(true);
});

const code = async (p: Promise<unknown>) => p.then(() => "ok", (e) => (e instanceof McpRefused ? e.code : `throw ${String(e?.message ?? e)}`));
type Rig = ReturnType<typeof rig>;
/** A PIAYN_HOME with a store and a manager (the fakes as runtimes, switch on). */
function rig(name: string, o: Partial<ManagerOptions> = {}, env: Record<string, string> = SERVER_ENV) {
  const root = join(tmp, name), data = join(root, "data");
  mkdirSync(data, { recursive: true });
  const store = new McpStore({ data, log: () => {} });
  store.load();
  const lines: string[] = [];
  // (Stage 3.7u) no auto-list after an install unless a test asks for it: these tests drive each start themselves
  const m = createMcpManager({ paths: { root, data, run: join(data, "run"), logs: join(root, "logs") }, log: (l) => lines.push(l), env, grace: { stdinMs: 150, termMs: 150 }, autoList: false, ...o });
  /** The switch and the guard's project list (tests change them). */
  const sw = { on: true, projects: [] as { path: string; name: string }[] };
  m.attach({ store, enabled: () => sw.on, projects: { get: () => undefined, list: () => sw.projects } });
  const ctx = (): ValidateCtx => ({ doc: store.doc(), secrets: store.secretsDoc(), projects: new Map(), home: root, env, now: Date.now() });
  const approve = (id: string) => store.setApproval(id, launchHash(store.get(id)!));
  /** Creates, enables and (by default) approves a server. */
  const add = (body: Record<string, any>, ok = true): McpServer => {
    const { server, patch } = buildServer({ scope: "global", transport: "stdio", ...body }, ctx());
    store.create(server, applySecrets(server, patch, ctx(), undefined));
    store.replace({ ...store.get(server.id)!, enabled: true });
    if (ok) approve(server.id);
    return store.get(server.id)!;
  };
  /** What the routes' update / reinstall do: a new version (or the same), install.seq + 1. */
  const bump = (id: string, version?: string) => {
    const s = store.get(id)!;
    if (version) (s.stdio!.launch as any).version = version;
    s.install.seq++;
    s.rev++;
    store.replace(s);
  };
  const mp = mcpPaths({ root, run: join(data, "run"), logs: join(root, "logs") });
  const cacheDir = join(root, "mcp", "cache");
  /** A fake tool's calls (tests/fixtures/fake-<tool>: argv, cwd, env NAMES). */
  const calls = (tool: string): { argv: string[]; cwd: string; env: string[]; noBuild?: string | null }[] => {
    const f = join(cacheDir, `fake-${tool}.log`);
    return existsSync(f) ? readFileSync(f, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
  };
  /** Runs an install to its end; the server's install state then. */
  const install = async (id: string) => {
    await m.install(id);
    await waitFor(() => m.installView(store.get(id)!).state !== "installing", 20_000, "the install's end");
    return m.installView(store.get(id)!);
  };
  const status = (id: string) => m.statusOf(store.get(id)!).config;
  const dirs = (id: string) => { try { return readdirSync(join(mp.pkgs, id)).filter((n) => /-[0-9a-f]{8}$/.test(n)).sort(); } catch { return []; } };
  managers.push(m);
  mkdirSync(cacheDir, { recursive: true });
  return { root, data, store, m, lines, mp, cacheDir, sw, add, approve, bump, calls, install, status, dirs };
}
const npm = (name: string, version = "0.0.1", st: Record<string, any> = {}, args: string[] = []) =>
  ({ name, stdio: { launch: { kind: "npm", package: "@piayn-test/fake-mcp", version, args: ["--name", name, ...args] }, ...st } });
/** The command line of a running process (ps' args, split at spaces: the fakes' arguments have none; Stage 10.5f: not /proc). */
const cmdline = (pid: number) => Bun.spawnSync(["/bin/ps", "-ww", "-o", "args=", "-p", String(pid)]).stdout.toString().trim().split(" ").filter(Boolean);

describe("pure parts", () => {
  test("specHash: the install's fields only (version, opt-in, runtime) — args, env and cwd do not count; docker run flags without -t; registry URLs", () => {
    const base = {
      id: "mspec000001", install: { seq: 0 },
      stdio: { launch: { kind: "npm", package: "p", version: "1.0.0", args: ["--a"] }, env: [], passEnv: [], cwd: "neutral", allowInstallScripts: false, allowBuild: false, allowRepoHooks: false, reachesHome: false, resolved: { node: "/n", npm: "/m" } },
    } as unknown as McpServer;
    const h = specHash(base);
    const w = (f: (s: any) => void) => { const s = structuredClone(base) as any; f(s); return specHash(s); };
    expect([w((s) => { s.stdio.launch.args = ["--b"]; }), w((s) => { s.stdio.env = [{ name: "X", secret: false, value: "1" }]; }), w((s) => { s.stdio.cwd = "project"; }), w((s) => { s.stdio.allowBuild = true; })]).toEqual([h, h, h, h]);
    for (const f of [(s: any) => { s.stdio.launch.version = "1.0.1"; }, (s: any) => { s.stdio.allowInstallScripts = true; }, (s: any) => { s.stdio.resolved.node = "/n2"; }, (s: any) => { s.stdio.launch.bin = "x"; }]) expect(w(f)).not.toBe(h);
    expect(dockerRunFlags(["-it", "-e", "-t", "--tty", "-v", "/a:/b", "--rm", "-t", "--tty=true", "-iP"])).toEqual(["-i", "-e", "-t", "-v", "/a:/b", "--rm", "-iP"]);
    expect(containerNameRe(homeTagOf("/x")).test(`piayn-mcp-${homeTagOf("/x")}-mabcdefghij-0123abcd`)).toBe(true);
    expect(containerNameRe(homeTagOf("/x")).test(`piayn-mcp-${homeTagOf("/y")}-mabcdefghij-0123abcd`)).toBe(false);
    // the public registries when nothing is set (no request is made here), a loopback base, and everything else refused
    const n = { kind: "npm", package: "@scope/pkg", version: "1.0.0", args: [] } as const, py = { kind: "pypi", package: "x-y", version: "1", with: [], args: [] } as const;
    expect([registryUrl(n, undefined), registryUrl(py, ""), registryUrl(n, "http://localhost:4873/r/"), registryUrl(py, REGISTRY)])
      .toEqual(["https://registry.npmjs.org/@scope%2Fpkg/latest", "https://pypi.org/pypi/x-y/json", "http://localhost:4873/r/npm/@scope%2Fpkg/latest", `${REGISTRY}pypi/x-y/json`]);
    for (const v of ["off", "https://registry.npmjs.org/", "http://10.0.0.1/", "http://u:p@127.0.0.1/"]) {
      let got = "";
      try { registryUrl(n, v); } catch (e) { got = (e as McpRefused).code; }
      expect([v, got]).toEqual([v, "mcp_installer_missing"]);
    }
  });

  test("(Stage 5.3b) runHost: a long output line without a newline goes out cut where no known secret straddles (the old 8192-character pieces showed a secret's end at the next one's start)", async () => {
    const S = `install.split.${TAG}.zz9q`; // (dots: not a base64url run, no pattern: only the exact value masks it)
    registerSecret(S, "install split secret");
    const head = `${"x".repeat(8980)} ${S.slice(0, 10)}`, rest = `${S.slice(10)} tail\n`;
    const { script, opened } = twoWrites("split", head, rest);
    const root = join(tmp, "split");
    const lines: string[] = [];
    const r = await runHost({ argv: [BUN, "-e", script], cwd: tmp, env: { PATH: "/usr/bin:/bin", HOME: fakeHome }, nonce: newNonce(), id: "split",
      mp: mcpPaths({ root, run: join(root, "run"), logs: join(root, "logs") }), timeoutMs: 20_000, line: (l) => { lines.push(l); opened(); }, runtime: "bun" });
    expect(r.code).toBe(0);
    expect(lines.filter((l) => l.includes(S.slice(0, 10)) || l.includes(S.slice(10)))).toEqual([]);
    expect(lines.at(-1)).toEndWith("[REDACTED] tail");
  }, 30_000);

  test("(Stage 10.5j, 10.5f) runHost asks ps nothing at the start (a synchronous ps stalled the event loop): the pidfile is trackPid's, and the run record holds the clock's start", async () => {
    const root = join(tmp, "nops"), mp = mcpPaths({ root, run: join(root, "run"), logs: join(root, "logs") }), nonce = newNonce();
    const ps = spyOn(platformProc, "psRun");
    const ac = new AbortController();
    let seen: { asked: number; pgid: string[]; run: any } | undefined;
    try {
      const r = await runHost({ argv: [BUN, "-e", `console.log("up"); setTimeout(() => {}, 60000)`], cwd: tmp, env: { PATH: "/usr/bin:/bin", HOME: fakeHome }, nonce, id: "nops", mp, timeoutMs: 20_000, signal: ac.signal, runtime: "bun",
        line: () => {
          if (seen) return;
          const asked = ps.mock.calls.length;
          const name = readdirSync(mp.pgids).find((n) => n.startsWith("mcp-"))!;
          const pgid = readFileSync(join(mp.pgids, name), "utf8").trim().split(" ");
          seen = { asked, pgid, run: JSON.parse(readFileSync(join(mp.runs, `${nonce}.json`), "utf8")) };
          ac.abort();
        } });
      expect(r.aborted).toBe(true);
    } finally { ps.mockRestore(); }
    const { asked, pgid, run } = seen!;
    expect([asked, pgid.length, pgid[0] === pgid[1], /^\d+$/.test(run.start), run.pid]).toEqual([0, 2, true, true, Number(pgid[0])]);
    expect(readdirSync(mp.pgids)).toEqual([]);
  }, 30_000);

  test("(Stage 5.6q, D297) runHost: a line's 2000-character cut leaves a marker out whole (it showed \"[REDA [...]\")", async () => {
    const script = `console.log(${JSON.stringify(`${"y".repeat(1995)} `)} + process.env.S + " more")`;
    const root = join(tmp, "cut2000");
    const lines: string[] = [];
    const r = await runHost({ argv: [BUN, "-e", script], cwd: tmp, env: { PATH: "/usr/bin:/bin", HOME: fakeHome, S: SECRET }, nonce: newNonce(), id: "cut2000",
      mp: mcpPaths({ root, run: join(root, "run"), logs: join(root, "logs") }), timeoutMs: 20_000, line: (l) => lines.push(l), runtime: "bun" });
    expect(r.code).toBe(0);
    expect(lines).toEqual([`${"y".repeat(1995)}  [...]`]);
  }, 30_000);

  test("(Stage 5.6q) runHost: the part after a forced cut starts at a cut: its first word is marked (a Bearer credential whose scheme the part before kept showed)", async () => {
    // (Stage 6.6m) the forced cut keeps max(42, the longest known value - 1) characters back and moves to the start of
    // a base64url run that long at the end (mask.ts forcedCut): the credential is longer than that, whatever the files
    // before this one in the same bun registered (a serial `bun test` ran a long enough one before it, 60 characters do:
    // the cut fell before "Bearer", the last line was "[CUT-REDACTED] Bearer [REDACTED] and the rest of the line")
    const hold = Math.max(42, longestKnownSecret() - 1);
    const cred = `npm_${"A1b2C3d4E5".repeat(Math.max(4, Math.ceil((hold + 1 - 4) / 10)))}`; // only Bearer's pattern hides it
    expect([cred.length > hold, maskAll(cred)]).toEqual([true, cred]);
    const line = `${"x".repeat(8128)}Authorization: Bearer ${cred} and the rest of the line`;
    expect(maskAll(line)).not.toContain(cred.slice(10));
    const split = line.indexOf(cred) + cred.length - 1; // (the first write: all of it but its last character)
    const { script, opened } = twoWrites("carried", line.slice(0, split), `${line.slice(split)}\n`);
    const root = join(tmp, "carried");
    const lines: string[] = [];
    const r = await runHost({ argv: [BUN, "-e", script], cwd: tmp, env: { PATH: "/usr/bin:/bin", HOME: fakeHome }, nonce: newNonce(), id: "carried",
      mp: mcpPaths({ root, run: join(root, "run"), logs: join(root, "logs") }), timeoutMs: 20_000, line: (l) => { lines.push(l); opened(); }, runtime: "bun" });
    expect(r.code).toBe(0);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.filter((l) => l.includes(cred.slice(10)))).toEqual([]);
    expect(lines.at(-1)).toBe("[CUT-REDACTED] and the rest of the line");
  }, 30_000);

  test("(Stage 6.2h, D345) runHost: the lines of a known value with line breaks show none of it (before: each line as it was)", async () => {
    const ML = "Q62i instBEGIN\nIn5In5In5In5\nQ62i instEND"; // synthetic, at most 42 characters (tests/shell.test.ts "5.9r")
    expect(ML.length).toBeLessThanOrEqual(42);
    registerSecret(ML, "install test value with line breaks");
    const script = "console.log('setup: ' + process.env.M + ' done'); console.log('next line')";
    const root = join(tmp, "lines62h");
    const lines: string[] = [];
    const r = await runHost({ argv: [BUN, "-e", script], cwd: tmp, env: { PATH: "/usr/bin:/bin", HOME: fakeHome, M: ML }, nonce: newNonce(), id: "lines62h",
      mp: mcpPaths({ root, run: join(root, "run"), logs: join(root, "logs") }), timeoutMs: 20_000, line: (l) => lines.push(l), runtime: "bun" });
    expect(r.code).toBe(0);
    expect(lines).toEqual(["setup: [CUT-REDACTED]", "[CUT-REDACTED]", "[CUT-REDACTED] done", "next line"]);
  }, 30_000);
});

describe("npm", () => {
  let t: Rig;
  beforeAll(() => { t = rig("npm"); });

  test("not without the approval; then the exact pkg@ver in its own folder (--ignore-scripts, the managed npmrc and cache, no server env or secret), install.json; the start runs [node, entry], and a second start installs nothing", async () => {
    const s = t.add(npm("alpha", "0.0.1", { env: [{ name: "API_TOKEN", secret: true, value: SECRET }] }, ["--marker", join(markers, "alpha.json")]), false);
    expect([t.status(s.id), await code(t.m.install(s.id)), t.calls("npm").length]).toEqual(["needs_approval", "mcp_needs_approval", 0]);
    t.approve(s.id);
    expect([t.status(s.id), t.m.installView(t.store.get(s.id)!).state, await code(t.m.start(s.id))]).toEqual(["needs_install", "needed", "mcp_not_installed"]);
    const v = await t.install(s.id);
    expect([v.state, v.version, v.error, t.status(s.id)]).toEqual(["installed", "0.0.1", null, "ok"]);
    const [call] = t.calls("npm");
    expect(t.calls("npm").length).toBe(1);
    expect(call!.argv).toEqual(["install", "--save-exact", "--ignore-scripts", "--no-audit", "--no-fund", "--omit=dev", "--no-update-notifier"]);
    expect(call!.cwd).toMatch(new RegExp(`/mcp/pkgs/${s.id}/0\\.0\\.1-[0-9a-f]{8}$`));
    expect(call!.env).toEqual(expect.arrayContaining(["NPM_CONFIG_USERCONFIG", "NPM_CONFIG_GLOBALCONFIG", "npm_config_cache", "NPM_CONFIG_IGNORE_SCRIPTS", "PIAYN_MCP_RUN", "PATH", "HOME"]));
    for (const n of ["API_TOKEN", "NODE_OPTIONS", "GH_TOKEN", "PIAYN_MCP_NPM"]) expect([n, call!.env.includes(n)]).toEqual([n, false]);
    expect(JSON.parse(readFileSync(join(call!.cwd, "package.json"), "utf8"))).toEqual({ private: true, dependencies: { "@piayn-test/fake-mcp": "0.0.1" } });
    expect(existsSync(join(call!.cwd, "node_modules", "@piayn-test", "fake-mcp", "postinstall-ran"))).toBe(false);
    const rec = readInstall(t.mp, s.id)!;
    expect(rec).toMatchObject({ seq: 0, specHash: specHash(t.store.get(s.id)!), kind: "npm", package: "@piayn-test/fake-mcp", version: "0.0.1", dir: call!.cwd, exec: "node", scripts: false, runtime: { name: "node", path: BUN, version: null } });
    expect([rec.entry, rec.integrity.startsWith("sha512-"), rec.lockSha256.length, rec.files.length, rec.sha256 === rec.files[0].sha256]).toEqual([join(call!.cwd, "node_modules", "@piayn-test", "fake-mcp", "bin.js"), true, 64, 3, true]);
    expect(v.digest12).toBe(rec.lockSha256.slice(0, 12));
    // the start: [node, entry, ...args] (the leader is bun running bin.js; bin.js runs the fake server)
    const r = await t.m.test(s.id);
    expect([r.ok, r.serverInfo?.name]).toEqual([true, "alpha"]);
    const mk = JSON.parse(readFileSync(join(markers, "alpha.json"), "utf8"));
    expect(cmdline(mk.ppid)).toEqual([BUN, rec.entry, "--name", "alpha", "--marker", join(markers, "alpha.json")]);
    expect(mk.envNames).toEqual(expect.arrayContaining(["API_TOKEN", "PIAYN_MCP_RUN"]));
    await t.m.stop(s.id);
    await t.m.start(s.id);
    await t.m.stop(s.id);
    expect(t.calls("npm").length).toBe(1); // a second start installs nothing
    // an installed server's install is a no-op
    await t.m.install(s.id);
    expect(t.calls("npm").length).toBe(1);
    // an env or argument edit needs a new approval, not a new install
    const e = t.store.get(s.id)!;
    e.stdio!.launch.args.push("--stderr", "x");
    t.store.replace(e);
    expect(t.status(s.id)).toBe("needs_approval");
    t.approve(s.id);
    expect(t.status(s.id)).toBe("ok");
  });

  test("(Stage 3.7u) an install's end lists the tools of an approved server that is on (one start, then the idle stop); one turned off during its install, or a failed install, lists nothing", async () => {
    const u = rig("npm-auto", { autoList: true, idleMs: 200 });
    const s = u.add(npm("auto"), false);
    await u.m.autoList(s.id, "turned on"); // not approved: nothing
    u.approve(s.id);
    await u.m.autoList(s.id, "approved"); // needs_install: nothing
    expect([u.status(s.id), u.m.status(), u.lines.filter((l) => l.includes("to list its tools"))]).toEqual(["needs_install", [], []]);
    expect((await u.install(s.id)).state).toBe("installed");
    await waitFor(() => u.m.cachedTools(s.id), 10_000, "the tools after the install");
    expect(u.lines.filter((l) => l.startsWith(`mcp ${s.id}: started to list`))).toEqual([`mcp ${s.id}: started to list its tools (installed)`]);
    await waitFor(() => !u.m.status().some((i) => i.id === s.id), 5000, "the idle stop");
    // turned off during its install: the watch cancels the job, nothing starts
    const off = u.add(npm("auto-off"));
    await u.m.install(off.id);
    u.store.replace({ ...u.store.get(off.id)!, enabled: false });
    await waitFor(() => u.m.installView(u.store.get(off.id)!).state !== "installing", 20_000, "the install's end");
    // a failed install: install_failed, no start
    writeFileSync(join(u.cacheDir, "fake-npm.fail"), "npm ERR! 500");
    try {
      const f = u.add(npm("auto-fail"));
      expect((await u.install(f.id)).state).toBe("failed");
      await u.m.autoList(f.id, "again");
      expect(u.lines.some((l) => l.startsWith(`mcp ${f.id}: started to list`))).toBe(false);
    } finally { rmSync(join(u.cacheDir, "fake-npm.fail"), { force: true }); }
    expect([u.lines.some((l) => l.startsWith(`mcp ${off.id}: started to list`)), u.m.cachedTools(off.id)]).toEqual([false, undefined]);
  });

  test("allowInstallScripts drops --ignore-scripts; a changed entry is pin_changed (start and install refused); reinstall: seq + 1, the approval, a new folder, the old one gone", async () => {
    const s = t.add(npm("beta", "0.0.1", { allowInstallScripts: true }));
    const before = t.calls("npm").length;
    expect((await t.install(s.id)).state).toBe("installed");
    const call = t.calls("npm")[before]!;
    expect([call.argv.includes("--ignore-scripts"), call.env.includes("NPM_CONFIG_IGNORE_SCRIPTS"), existsSync(join(call.cwd, "node_modules", "@piayn-test", "fake-mcp", "postinstall-ran"))]).toEqual([false, false, true]);
    const rec = readInstall(t.mp, s.id)!;
    expect(rec.scripts).toBe(true);
    // the same bytes written again: only the identity moved
    writeFileSync(rec.entry, readFileSync(rec.entry));
    expect(t.status(s.id)).toBe("ok");
    appendFileSync(rec.entry, "\n// changed\n");
    expect([t.status(s.id), await code(t.m.start(s.id)), await code(t.m.install(s.id))]).toEqual(["pin_changed", "mcp_pin_changed", "mcp_pin_changed"]);
    const old = t.dirs(s.id);
    t.bump(s.id); // [Reinstall]
    expect(t.status(s.id)).toBe("needs_approval");
    t.approve(s.id);
    expect(t.status(s.id)).toBe("needs_install");
    expect((await t.install(s.id)).state).toBe("installed");
    const now = t.dirs(s.id);
    expect([old.length, now.length, now[0] !== old[0], readInstall(t.mp, s.id)!.seq, t.status(s.id)]).toEqual([1, 1, true, 1, "ok"]);
  });

  test("update: a new version needs the approval and an install; the pin moves to the new folder; the old folder goes when the instance running it stops", async () => {
    const s = t.add(npm("gamma", "0.0.1"));
    await t.install(s.id);
    await t.m.start(s.id);
    const old = t.dirs(s.id);
    t.bump(s.id, "0.0.2"); // [Update 0.0.2]
    expect([t.status(s.id), t.m.instancesOf(s.id)[0]?.stale]).toEqual(["needs_approval", true]);
    t.approve(s.id);
    expect((await t.install(s.id)).version).toBe("0.0.2");
    const both = t.dirs(s.id);
    expect([both.length, both.includes(old[0]!), basename(readInstall(t.mp, s.id)!.dir).startsWith("0.0.2-")]).toEqual([2, true, true]); // the running instance keeps its folder
    await t.m.stop(s.id);
    const after = t.dirs(s.id);
    expect([after.length, after[0]!.startsWith("0.0.2-")]).toEqual([1, true]);
    expect((await t.m.test(s.id)).ok).toBe(true); // the new version starts
    await t.m.stop(s.id);
    expect(existsSync(join(t.mp.pkgs, s.id, "tools.json"))).toBe(true); // the tools cache is not an install folder
  });

  test("one install at a time (409 mcp_installing, a call too), the pseudo-instance; a failure: masked, the folder removed, install_failed; delete cancels a job and removes the folder", async () => {
    writeFileSync(join(t.cacheDir, "fake-npm.slow"), "4000");
    const a = t.add(npm("delta")), b = t.add(npm("epsilon"));
    try {
      await t.m.install(a.id);
      expect([t.m.installView(t.store.get(a.id)!).state, await code(t.m.install(b.id)), await code(t.m.install(a.id)), await code(t.m.acquire(a.id, { origin: "person" }))])
        .toEqual(["installing", "mcp_installing", "mcp_installing", "mcp_installing"]);
      expect(t.m.status().find((i) => i.id === a.id)?.state).toBe("installing");
      expect(t.m.installs().find((i) => i.id === a.id)).toEqual({ id: a.id, state: "installing", version: null });
      await waitFor(() => t.calls("npm").some((c) => c.cwd.includes(a.id)), 10_000, "npm started");
      await t.m.forget(a.id); // a delete: the job is cancelled, its folder goes
      expect([existsSync(join(t.mp.pkgs, a.id)), t.m.status().some((i) => i.id === a.id)]).toEqual([false, false]);
      await waitFor(() => !readdirSync(t.mp.runs).length && !readdirSync(t.mp.pgids).some((f) => f.startsWith("mcp-")), 5000, "the job's files gone");
    } finally { rmSync(join(t.cacheDir, "fake-npm.slow"), { force: true }); }
    // a failure: its output masked (a registered secret), no folder left, "failed" and the install_failed row
    writeFileSync(join(t.cacheDir, "fake-npm.fail"), `npm ERR! 401 token ${SECRET} was refused`);
    try {
      const v = await t.install(b.id);
      expect([v.state, v.error?.includes("npm failed (exit 1)"), t.dirs(b.id), t.status(b.id)]).toEqual(["failed", true, [], "needs_install"]);
      expect(t.m.status().find((i) => i.id === b.id)).toMatchObject({ state: "install_failed", error: { code: "mcp_install_failed" } });
      const tail = t.m.logTail(b.id).install;
      const log = readFileSync(join(t.root, "logs", "mcp", `${b.id}.log`), "utf8");
      expect([tail.includes("$ npm install --save-exact"), tail.includes("[REDACTED]"), tail.includes(SECRET), log.includes("install: "), log.includes(SECRET)]).toEqual([true, true, false, true, false]);
    } finally { rmSync(join(t.cacheDir, "fake-npm.fail"), { force: true }); }
    expect((await t.install(b.id)).state).toBe("installed");
    expect(t.m.status().some((i) => i.id === b.id)).toBe(false);
  });

  test("a stop (switch off, revoke, disable) cancels a running install at once (no failure, no folder, no record); a revoke alone stops it within the watch's second", async () => {
    writeFileSync(join(t.cacheDir, "fake-npm.slow"), "8000");
    try {
      const s = t.add(npm("theta"));
      const npmGone = async () => {
        await waitFor(() => !readdirSync(t.mp.runs).length && !readdirSync(t.mp.pgids).some((f) => f.startsWith("mcp-")), 5000, "the job's files gone");
      };
      await t.m.install(s.id);
      await waitFor(() => t.calls("npm").some((c) => c.cwd.includes(s.id)), 10_000, "npm started");
      const t0 = Date.now();
      await t.m.stop(s.id); // what the switch off, a revoke and the server's own switch do (src/features/mcp.ts)
      expect(Date.now() - t0).toBeLessThan(4000);
      expect([t.m.installView(t.store.get(s.id)!).state, t.m.status().some((i) => i.id === s.id), t.dirs(s.id), readInstall(t.mp, s.id)]).toEqual(["needed", false, [], undefined]);
      expect(t.m.logTail(s.id).install).toContain("the install was cancelled");
      await npmGone();
      // a revoke without a stop: the watch sees the gate refuse while npm runs and cancels it (its reason kept)
      await t.m.install(s.id);
      await waitFor(() => t.calls("npm").filter((c) => c.cwd.includes(s.id)).length === 2, 10_000, "npm started again");
      t.store.setApproval(s.id, null);
      await waitFor(() => t.m.installView(t.store.get(s.id)!).state !== "installing", 4000, "the watch's cancel");
      expect([t.m.installView(t.store.get(s.id)!).state, t.dirs(s.id), readInstall(t.mp, s.id)]).toEqual(["failed", [], undefined]);
      await npmGone();
    } finally { rmSync(join(t.cacheDir, "fake-npm.slow"), { force: true }); }
  });

  test("check: only on the button, from the loopback registry (no proxy, no redirect); its errors; remembered in installView", async () => {
    const s = t.add(npm("zeta"));
    regHits.length = 0;
    await t.install(s.id);
    expect(regHits).toEqual([]); // creating, approving and installing never ask the registry
    t.sw.on = false; // MCP's switch off: no registry GET either
    try { expect(await code(t.m.check(s.id))).toBe("mcp_off"); } finally { t.sw.on = true; }
    expect(regHits).toEqual([]);
    const proxy = process.env.HTTP_PROXY;
    process.env.HTTP_PROXY = "http://127.0.0.1:9"; // a fetch through an env proxy would fail
    try { expect(await t.m.check(s.id)).toEqual({ latest: "0.0.2" }); } finally { if (proxy === undefined) delete process.env.HTTP_PROXY; else process.env.HTTP_PROXY = proxy; }
    expect(regHits).toEqual(["/npm/@piayn-test%2Ffake-mcp/latest"]);
    expect(t.m.installView(t.store.get(s.id)!).check).toMatchObject({ latest: "0.0.2", error: null });
    const npmOf = (pkg: string) => ({ kind: "npm", package: pkg, version: "1.0.0", args: [] }) as const;
    const env = { PIAYN_MCP_REGISTRY: `http://127.0.0.1:${reg.port}/` };
    const got = async (pkg: string) => latestVersion(npmOf(pkg), env).then((v) => v, (e) => [e.code, e.params ?? null]);
    expect(await got("moved")).toEqual(["mcp_redirect", null]);
    expect(await got("missing")).toEqual(["mcp_http_error", { status: 404 }]);
    expect(await got("huge")).toEqual(["mcp_too_large", null]);
    expect(await got("tagonly")).toEqual(["mcp_protocol", null]);
    expect(await latestVersion({ kind: "pypi", package: "fake-tool", version: "1.0.0", with: [], args: [] }, env)).toBe("1.2.0");
    // the registry off (every test server's default): refused, and remembered as the check's error
    const off = rig("npm-off", {}, { ...SERVER_ENV, PIAYN_MCP_REGISTRY: "off" });
    const o = off.add(npm("eta"));
    expect(await code(off.m.check(o.id))).toBe("mcp_installer_missing");
    expect(off.m.installView(off.store.get(o.id)!).check).toMatchObject({ latest: null, error: "mcp_installer_missing" });
  });
});

describe("pypi", () => {
  let t: Rig;
  beforeAll(() => { t = rig("pypi"); });
  const py = (name: string, pkg: string, st: Record<string, any> = {}) =>
    ({ name, stdio: { launch: { kind: "pypi", package: pkg, version: "1.0.0", with: ["extra-dep==2.0"], args: ["--name", name, "--marker", join(markers, `${name}.json`)] }, ...st } });

  test("uv tool install PKG==VER --with in its own folder with UV_NO_BUILD=1, requirements.lock; the start runs <folder>/bin/<cmd> directly; an sdist needs allowBuild", async () => {
    const s = t.add(py("pya", "fake-tool"));
    const v = await t.install(s.id);
    expect([v.state, v.version, t.status(s.id)]).toEqual(["installed", "1.0.0", "ok"]);
    const calls = t.calls("uv");
    expect(calls.map((c) => c.argv.slice(0, 2).join(" "))).toEqual(["tool install", "pip freeze"]);
    expect(calls[0]!.argv).toEqual(["tool", "install", "fake-tool==1.0.0", "--with", "extra-dep==2.0"]);
    expect([calls[0]!.noBuild, calls[0]!.cwd]).toEqual(["1", expect.stringMatching(new RegExp(`/mcp/pkgs/${s.id}/1\\.0\\.0-[0-9a-f]{8}$`))]);
    expect(calls[0]!.env).toEqual(expect.arrayContaining(["UV_TOOL_DIR", "UV_TOOL_BIN_DIR", "UV_NO_CONFIG", "UV_CACHE_DIR", "UV_PYTHON_INSTALL_DIR", "PIAYN_MCP_RUN"]));
    const rec = readInstall(t.mp, s.id)!;
    const dir = calls[0]!.cwd;
    expect([readFileSync(join(dir, "requirements.lock"), "utf8"), rec.entry, rec.exec, rec.build, rec.runtime.name]).toEqual(["fake-tool==1.0.0\nextra-dep==2.0\n", join(dir, "bin", "fake-tool"), "direct", false, "uv"]);
    expect((await t.m.test(s.id)).ok).toBe(true);
    const mk = JSON.parse(readFileSync(join(markers, "pya.json"), "utf8"));
    expect(cmdline(mk.ppid).slice(1, 3)).toEqual([join(dir, "bin", "fake-tool"), "--name"]); // the tool script itself (no uvx, no uv)
    await t.m.stop(s.id);
    expect(t.calls("uv").length).toBe(2);
    // an sdist: refused without allowBuild (the folder goes), installed with it (UV_NO_BUILD not set)
    const b = t.add(py("pyb", "my-sdist"));
    const failed = await t.install(b.id);
    expect([failed.state, t.dirs(b.id)]).toEqual(["failed", []]);
    expect(t.m.logTail(b.id).install).toContain("building from source is disabled");
    const e = t.store.get(b.id)!;
    e.stdio!.allowBuild = true;
    t.store.replace(e);
    t.approve(b.id);
    expect((await t.install(b.id)).state).toBe("installed");
    expect(t.calls("uv").filter((c) => c.argv[0] === "tool").at(-1)!.noBuild).toBe(null);
  });
});

describe("docker", () => {
  let t: Rig;
  beforeAll(() => { t = rig("docker"); });
  const dock = (name: string, image: string, flags: string[] = []) =>
    ({ name, stdio: { launch: { kind: "docker", image, tag: "1", flags, args: ["--name", name] }, env: [{ name: "API_TOKEN", secret: true, value: SECRET }] } });

  test("pull, then the repo digest pinned; the run: -i --rm --pull=never, piayn's name and label, no -t, -e by name; a close removes the container; a local build is refused (pullable from a registry only); a failed pull is masked", async () => {
    const tag = homeTagOf(t.root);
    const s = t.add(dock("dk", "mcp/fake", ["-it", "-e", "API_TOKEN", "--rm"]));
    expect([(await t.install(s.id)).state, t.m.logTail(s.id).install]).toEqual(["installed", expect.any(String)]);
    const rec = readInstall(t.mp, s.id)!;
    expect([rec.kind, rec.image, rec.tag, rec.digest, rec.ref, rec.runtime.name]).toEqual(["docker", "mcp/fake", "1", expect.stringMatching(/^sha256:[0-9a-f]{64}$/), `mcp/fake@${rec.digest}`, "docker"]);
    expect(t.calls("docker").map((c) => c.argv.slice(0, 2))).toEqual([["pull", "mcp/fake:1"], ["image", "inspect"]]);
    expect(t.m.installView(t.store.get(s.id)!)).toMatchObject({ state: "installed", version: "1", digest12: rec.digest.slice(7, 19) });
    expect((await t.m.test(s.id)).ok).toBe(true);
    const run = t.calls("docker").find((c) => c.argv[0] === "run")!;
    const name = run.argv[run.argv.indexOf("--name") + 1]!;
    expect(containerNameRe(tag).test(name) && name.includes(s.id)).toBe(true);
    expect(run.argv).toEqual(["run", "-i", "-e", "API_TOKEN", "--rm", "-i", "--rm", "--pull=never", "--name", name, "--label", `piayn.mcp=${tag}`, rec.ref, "--name", "dk"]);
    expect([run.env.includes("API_TOKEN"), run.argv.some((a) => a.includes(SECRET))]).toEqual([true, false]);
    // the run record carries the container while it runs; the close removes it with the recorded docker
    expect(readdirSync(t.mp.runs).map((f) => JSON.parse(readFileSync(join(t.mp.runs, f), "utf8")).container).filter(Boolean)).toEqual([name]);
    await t.m.stop(s.id);
    expect(t.calls("docker").filter((c) => c.argv[0] === "rm").map((c) => c.argv)).toEqual([["rm", "-f", name]]);
    expect(existsSync(join(t.cacheDir, "fake-docker", "containers", `${name}.json`))).toBe(false);
    // a server's own DOCKER_HOST entry: refused at save (Stage 3.7j); one saved before (mcp.json as an older piayn wrote
    // it) never reaches docker run (its pull, inspect and rm use piayn's): the same daemon
    expect(() => t.add({ ...dock("dh0", "mcp/fake"), stdio: { ...dock("dh0", "mcp/fake").stdio, env: [{ name: "DOCKER_HOST", value: "unix:///elsewhere.sock" }] } })).toThrow(/DOCKER_HOST/);
    const h0 = t.add(dock("dh", "mcp/fake"), false);
    t.store.replace({ ...h0, stdio: { ...h0.stdio!, env: [{ name: "DOCKER_HOST", secret: false, value: "unix:///elsewhere.sock" }] } });
    t.approve(h0.id);
    const h = t.store.get(h0.id)!;
    await t.install(h.id);
    expect((await t.m.test(h.id)).ok).toBe(true);
    expect(t.calls("docker").filter((c) => c.argv[0] === "run").at(-1)!.env.includes("DOCKER_HOST")).toBe(false);
    // the close's rm is a host docker call: (Stage 6.5k, D354) also while a project holds docker's folders (here the home's)
    t.sw.projects = [{ path: fakeHome, name: "homeproj" }];
    try {
      await t.m.stop(h.id);
      expect(t.calls("docker").filter((c) => c.argv[0] === "rm").length).toBe(2); // the first server's and this one's
      expect(t.lines.some((l) => l.includes("its container was left"))).toBe(false);
    } finally { t.sw.projects = []; }
    // (Stage 3.7m, user decision 2026-10-22) a local build no registry serves: the pull fails and the install says the
    // image must be pullable from a registry ({pull}); no image id is ever pinned — nor for a pulled image with no repo
    // digest; a record pinned by an image id (an older install) is no pin
    const l = t.add(dock("dl", "local/thing"));
    const lv = await t.install(l.id);
    expect([lv.state, lv.params, lv.error]).toEqual(["failed", { pull: "local/thing:1" }, expect.stringContaining("must be pullable from a registry")]);
    expect([readInstall(t.mp, l.id), t.calls("docker").filter((c) => c.argv[0] === "image" && c.argv.includes("local/thing:1")).length]).toEqual([undefined, 0]);
    expect(t.m.logTail(l.id).install).toContain("pull access denied");
    expect(t.m.status().find((i) => i.id === l.id)).toMatchObject({ state: "install_failed", error: { code: "mcp_install_failed", params: { pull: "local/thing:1" } } });
    const nd = t.add(dock("dn", "mcp/nodigest"));
    expect(await t.install(nd.id)).toMatchObject({ state: "failed", params: { pull: "mcp/nodigest:1" }, error: expect.stringContaining("only a local image id") });
    expect(readInstall(t.mp, nd.id)).toBeUndefined();
    // a long image pinned by its digest: the whole reference in {pull} (not cut at the params' usual 100 characters)
    const longRef = `ghcr.io/example/a-local-mcp-server-image@sha256:${"b".repeat(64)}`;
    const lg = t.add({ name: "dg", stdio: { launch: { kind: "docker", image: longRef.split("@")[0], tag: "1", digest: longRef.split("@")[1], flags: [], args: [] } } });
    expect(await t.install(lg.id)).toMatchObject({ state: "failed", params: { pull: longRef } });
    expect(t.m.status().find((i) => i.id === lg.id)?.error?.params).toEqual({ pull: longRef });
    const idPinned = { ...readInstall(t.mp, s.id)!, ref: `sha256:${"a".repeat(64)}` };
    writeFileSync(installFile(t.mp, s.id), JSON.stringify(idPinned));
    expect(packagePin(t.store.get(s.id)!, t.mp)).toBe("needs_install");
    // a failed pull: masked output, failed
    writeFileSync(join(t.cacheDir, "fake-docker.fail"), `denied: token ${SECRET}`);
    try {
      const f = t.add(dock("df", "mcp/other"));
      const v = await t.install(f.id);
      expect([v.state, t.m.logTail(f.id).install.includes(SECRET), t.m.logTail(f.id).install.includes("[REDACTED]")]).toEqual(["failed", false, true]);
    } finally { rmSync(join(t.cacheDir, "fake-docker.fail"), { force: true }); }
  }, 30_000); // (Stage 10.5f: 1.8 s idle, past 5 s at load 20)

  test("the boot reap trusts no record: no docker call without a docker install record; with one, only piayn's names with this home's label, then the labelled ones docker lists", async () => {
    // no docker install record: docker is never called, whatever the run records name
    const bare = rig("reap-bare");
    ensureMcpDirs(bare.mp);
    const tag = homeTagOf(bare.root);
    writeRun(bare.mp, newNonce(), { id: "mreapbare01", createdAt: 1, container: `piayn-mcp-${tag}-mreapbare01-0123abcd` });
    await bare.m.reapLeftovers();
    expect([bare.calls("docker").length, readdirSync(bare.mp.runs)]).toEqual([0, []]);
    // with one (the docker rig's install records): leftovers made by hand in the fake daemon
    const r = rig("reap-docker");
    const rt = homeTagOf(r.root);
    const s = r.add(dock("rd", "mcp/fake"));
    await r.install(s.id);
    const boxes = join(r.cacheDir, "fake-docker", "containers");
    mkdirSync(boxes, { recursive: true });
    const idOf = (name: string) => createHash("sha256").update(name).digest("hex").slice(0, 12); // fake-docker's container id
    const box = (name: string, label: string) => writeFileSync(join(boxes, `${name}.json`), JSON.stringify({ name, id: idOf(name), labels: { "piayn.mcp": label }, image: "x", args: [] }));
    const good = `piayn-mcp-${rt}-${s.id}-0123abcd`, foreign = `piayn-mcp-${rt}-${s.id}-89abcdef`, listed = `piayn-mcp-${rt}-mother00001-00000000`;
    box(good, rt);
    box(foreign, "someone-else"); // our name, another label: left
    box("victim", "someone-else"); // not our name: never inspected from a record
    box(listed, rt); // only `docker ps` finds it
    for (const c of [good, foreign, "victim"]) writeRun(r.mp, newNonce(), { id: s.id, createdAt: 1, container: c });
    await r.m.reapLeftovers();
    const calls = r.calls("docker").filter((c) => c.argv[0] !== "pull" && c.argv[0] !== "image");
    expect(calls.filter((c) => c.argv[0] === "rm").map((c) => c.argv[2]).sort()).toEqual([good, idOf(listed)].sort());
    expect(calls.some((c) => c.argv.includes("victim"))).toBe(false);
    expect(readdirSync(boxes).sort()).toEqual([`${foreign}.json`, "victim.json"]);
    expect(calls.every((c) => c.argv[0] !== "rm" || c.cwd === r.mp.runMcp)).toBe(true);
  }, 30_000);

  // (Stage 10.5r, SR5 S1) on macOS the docker CLI (/usr/local/bin, /opt/homebrew/bin, ~/.docker/bin) is the user's own
  // file: its realpath alone was approved, so other bytes there ran at the next start, close and boot reap
  test("(SR5 S1) the docker program's file is pinned at the install: other bytes at the same path are pin_changed — no start, close rm or boot reap runs it; Trust keeps the image and pins the file again at the approval; an older record is pinned at its check", async () => {
    const dir = join(tmp, "swap-docker-bin");
    mkdirSync(dir, { recursive: true });
    const docker = join(dir, "docker"), ran = join(dir, "swapped-ran");
    const good = `#!/bin/sh\nexec ${fakeBin("docker")} "$@"\n`;
    writeFileSync(docker, good, { mode: 0o755 });
    // (found by a PATH of that folder only — the committed fake behind it; the PIAYN_MCP_* runtimes stay fakes, helpers.test.ts)
    const noDocker = Object.fromEntries(Object.entries(SERVER_ENV).filter(([k]) => !k.endsWith("_DOCKER")));
    const r = rig("swap-docker", {}, { ...noDocker, PATH: dir });
    const real = realpathSync(docker), tag = homeTagOf(r.root);
    const sha = (t: string) => createHash("sha256").update(t).digest("hex");
    const s = r.add(dock("sw", "mcp/fake"));
    expect((await r.install(s.id)).state).toBe("installed");
    expect(readInstall(r.mp, s.id)!.files).toEqual([{ asWritten: real, path: real, identity: expect.any(String), sha256: sha(good) }]);
    expect(r.status(s.id)).toBe("ok");
    // the same path, other bytes
    writeFileSync(docker, `#!/bin/sh\necho x >> ${ran}\nexec ${fakeBin("docker")} "$@"\n`);
    expect(r.status(s.id)).toBe("pin_changed");
    expect(await code(r.m.test(s.id))).toBe("mcp_pin_changed");
    expect(() => packageLaunch(r.store.get(s.id)!, r.mp, null, newNonce(), tag)).toThrow("the docker program is not the approved file");
    const name = `piayn-mcp-${tag}-${s.id}-0123abcd`;
    writeRun(r.mp, newNonce(), { id: s.id, createdAt: 1, container: name });
    await r.m.reapLeftovers();
    expect(await dockerRm({ docker: real, name, mp: r.mp, from: SERVER_ENV, projectPaths: [], id: s.id })).toBe(false);
    expect(existsSync(ran)).toBe(false);
    // [Trust the current file]: install seq + 1, the image record carried without its pin; the approval pins the new file
    const before = readInstall(r.mp, s.id)!;
    r.bump(s.id);
    trustDockerFile(r.mp, s.id, r.store.get(s.id)!.install.seq);
    expect(readInstall(r.mp, s.id)!.files).toBeUndefined();
    r.approve(s.id);
    expect(r.status(s.id)).toBe("ok");
    const after = readInstall(r.mp, s.id)!;
    expect([after.ref, after.files[0].sha256, after.files[0].sha256 === before.files[0].sha256]).toEqual([before.ref, sha(readFileSync(docker, "utf8")), false]);
    expect(r.calls("docker").filter((c) => c.argv[0] === "pull").length).toBe(1); // (no new pull)
    // a record an older piayn wrote (no docker pin): pinned at its first check, then held to it
    const { files: _f, ...older } = after;
    writeFileSync(installFile(r.mp, s.id), JSON.stringify(older));
    expect(r.status(s.id)).toBe("ok");
    expect(readInstall(r.mp, s.id)!.files?.[0]?.sha256).toBe(after.files[0].sha256);
    writeFileSync(docker, good);
    expect(r.status(s.id)).toBe("pin_changed");
  }, 30_000);
});

describe("the routes", () => {
  test("install answers 202 and runs to installed, the log tail, check from the registry, update needs the approval again, delete removes the folder", async () => {
    const home = join(tmp, "srv");
    srv = await startServer({
      home, seedProject: true,
      env: { HOME: fakeHome, PIAYN_MCP_NODE: "/usr/local/bin/bun", PIAYN_MCP_NPM: fakeBin("npm"), PIAYN_MCP_REGISTRY: `http://127.0.0.1:${reg.port}/` },
    });
    const c = client(srv.base);
    expect((await c.post("/api/extensions", { id: "mcp", on: true })).status).toBe(200);
    const made = await c.post("/api/mcp", { name: "routed", scope: "global", transport: "stdio", stdio: { line: "npx -y @piayn-test/fake-mcp@0.0.1 --name routed" } });
    expect(made.status).toBe(201);
    const id = made.j.server.id;
    await c.post(`/api/mcp/${id}/enable`, { on: true });
    await approveForTest(srv.base, id);
    const view = async () => (await c.get("/api/mcp")).j.servers.find((x: any) => x.id === id);
    expect((await view()).status.config).toBe("needs_install");
    const r = await c.post(`/api/mcp/${id}/install`, {});
    expect(r.status).toBe(202);
    await waitFor(async () => (await view()).install.state === "installed", 20_000, "installed");
    // (Stage 3.7u) on and approved: the install's end lists its tools with no [Test]
    await waitFor(async () => (await view()).tools.at, 20_000, "the tools listed after the install");
    const v = await view();
    expect([v.status.config, v.install.version, v.tools.list.some((x: any) => x.name === "mcp__routed__echo")]).toEqual(["ok", "0.0.1", true]);
    expect((await c.get(`/api/mcp/${id}/log`)).j.install).toContain("$ npm install --save-exact --ignore-scripts");
    const t = await c.post(`/api/mcp/${id}/test`, {});
    expect([t.status, t.j.serverInfo?.name]).toEqual([200, "routed"]);
    const ck = await c.post(`/api/mcp/${id}/check`, {});
    expect([ck.status, ck.j.latest]).toEqual([200, "0.0.2"]);
    expect((await view()).install.check).toMatchObject({ latest: "0.0.2", error: null });
    // (Stage 3.7r) the add form's lookup of a package not saved yet: names only, the switch's gate, nothing stored
    const latest = (b: Record<string, unknown>) => c.post("/api/mcp/latest", b).then((x) => [x.status, x.j.latest ?? x.j.code]);
    expect(await latest({ kind: "npm", package: "@piayn-test/fake-mcp" })).toEqual([200, "0.0.2"]);
    expect(await latest({ kind: "pypi", package: "fake-tool" })).toEqual([200, "1.2.0"]);
    for (const b of [{ kind: "npm", package: "@piayn-test/fake-mcp@0.0.1" }, { kind: "pypi", package: "x==1.0" }, { kind: "docker", package: "x" }, { kind: "npm" }, { kind: "npm", package: "" }]) expect([b, await latest(b)]).toEqual([b, [400, "bad_mcp"]]);
    for (const p of ["github:a/b", "pkg --x"]) expect(await latest({ kind: "npm", package: p })).toEqual([400, "mcp_unpinnable"]);
    expect(await latest({ kind: "npm", package: "missing" })).toEqual([409, "mcp_http_error"]); // (as check answers it)
    expect((await c.post("/api/extensions", { id: "mcp", on: false })).status).toBe(200);
    expect(await latest({ kind: "npm", package: "@piayn-test/fake-mcp" })).toEqual([409, "mcp_off"]);
    expect((await c.post("/api/extensions", { id: "mcp", on: true })).status).toBe(200);
    await c.post(`/api/mcp/${id}/update`, { version: "0.0.2" });
    expect((await view()).status.config).toBe("needs_approval");
    await approveForTest(srv.base, id);
    expect((await c.post(`/api/mcp/${id}/install`, {})).status).toBe(202);
    await waitFor(async () => (await view()).install.version === "0.0.2", 20_000, "0.0.2 installed");
    expect(existsSync(join(home, "mcp", "pkgs", id))).toBe(true);
    expect((await c.call(`/api/mcp/${id}`, { method: "DELETE", headers: { origin: srv.base, "content-type": "application/json" } })).status).toBe(200);
    expect(existsSync(join(home, "mcp", "pkgs", id))).toBe(false);
  });
});
