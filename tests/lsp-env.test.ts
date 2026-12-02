// The language servers piayn starts with bun read none of the project's .env files (Stage 7.2a, D381, the owner's
// decision 2026-12-02), while the project's own code and settings still run in them as an editor's would (decision 1:
// bunfig.toml's preload is not stopped). A server runs in the project's folder, and bun loads .env, .env.local and
// .env.<NODE_ENV> from the folder it starts in, into its own environment and so into every child's; typescript-language-
// server then forks tsserver with its own arguments (cli.mjs NodeTsServerProcessFactory), so a flag on the server's
// command line alone stayed in the parent: the fake server (tests/fixtures/fake-lsp.mjs) records its PIAYN_PROBE*
// variables and a child's of its own runtime.
// - a local project: the TypeScript and Python servers (the server's bun);
// - an SSH host through the fake ssh, its helper runtime bun, and node when there is one (node reads no .env by itself;
//   no bunfig.toml either); (Stage 7.4a, D384) a bun 1.2.15 or later but older than 1.3.3, a wrapper that says 1.2.23
//   and, as those do, ignores --no-env-file (drops it from its arguments and from BUN_OPTIONS): --env-file=/dev/null
//   and BUN_OPTIONS=--env-file=/dev/null (the real 1.2.15, 1.2.23, 1.3.2 then read none in the server, a fork or a
//   spawn of their own; 1.2.14 and older read no BUN_OPTIONS: their children did);
// - the private sshd on 127.0.0.1 (bun), an LspInstance on the remote backend;
// - src/lsp/servers.ts lspRuntime: every name bun reads (NODE_ENV production, test) and a bun too old for the flag.
// Run: bun test tests/lsp-env.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { LspInstance } from "../src/lsp/manager.ts";
import { LSP_SERVERS } from "../src/lsp/servers.ts";
import * as servers from "../src/lsp/servers.ts";
import { SshHosts } from "../src/ssh/hosts.ts";
import { createSshRemote, type SshRemote } from "../src/ssh/remote.ts";
import { createSshTransport, type SshTransport } from "../src/ssh/transport.ts";
import { SSH_PATHS } from "../src/ssh/types.ts";
import type { Project } from "../src/projects.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, runTools, type Client } from "./helpers/http.ts";
import { lspEnv, lspFixture, useLspFixtureHere } from "./helpers/lsp.ts";
import { poll } from "./helpers/poll.ts";
import { startServer, type Srv } from "./helpers/server.ts";
import { fakeSsh, sshEnv, type FakeSsh } from "./helpers/ssh.ts";
import { privateSshd, sshdAvailable, type PrivateSshd } from "./helpers/sshd.ts";

cleanEnv();
const tmp = tmpHome("piayn-lsp-env-");
const packages = lspFixture(tmp);
// (the sshd case's archive is built in this process: src/lsp/remote.ts lspArchive)
useLspFixtureHere(packages);
let srv: Srv, c: Client, f: FakeSsh;
let d: PrivateSshd | undefined, t: SshTransport | undefined, r: SshRemote | undefined, inst: LspInstance | undefined;
afterAll(async () => { await inst?.stop(); await srv?.stop(); r?.stop(); await t?.close(); await d?.stop(); });

/** Every .env name bun reads (the default NODE_ENV's, production's, test's), each with its own value. */
const DOTENV = { ".env": "PIAYN_PROBE_ENV", ".env.local": "PIAYN_PROBE_LOCAL", ".env.development": "PIAYN_PROBE_DEVELOPMENT", ".env.production": "PIAYN_PROBE_PRODUCTION", ".env.test": "PIAYN_PROBE_TEST" };
/** What bun runs from the project's bunfig.toml: it notes its run in the environment (and so in a child's). */
const PRELOADED = { PIAYN_PROBE_PRELOAD: "ran" };
/** A project folder: the .env files, a bunfig.toml whose preload marks the environment, a TypeScript and a Python file. */
function project(dir: string): string {
  mkdirSync(dir, { recursive: true });
  for (const [name, key] of Object.entries(DOTENV)) writeFileSync(join(dir, name), `${key}=leaked\n`);
  writeFileSync(join(dir, "bunfig.toml"), 'preload = ["./probe-preload.js"]\n');
  writeFileSync(join(dir, "probe-preload.js"), 'process.env.PIAYN_PROBE_PRELOAD = "ran";\n');
  writeFileSync(join(dir, "a.ts"), "export function hello() {}\n");
  writeFileSync(join(dir, "a.py"), "def hello():\n    pass\n");
  return dir;
}
const state = (root: string) => JSON.parse(readFileSync(join(root, ".fake-lsp-state.json"), "utf8"));
/** What the server and its child saw: their PIAYN_PROBE* variables. */
const seen = (root: string) => { const s = state(root); return { server: s.probe, child: s.child }; };
const symbols = async (sid: string, path: string) => {
  const [s] = await runTools(c, sid, `STUB_TOOL:lsp ${JSON.stringify({ action: "symbols", path })}`, 30_000);
  expect([s.status, s.output]).toEqual(["done", "function hello  (line 1)"]);
};
const session = async (projectId: string) => String((await c.post("/api/sessions", { projectId })).j.id);
const addHost = async (dest: string, more: Record<string, unknown> = {}) => {
  const res = await c.post("/api/ssh/resolve", { dest });
  const add = await c.post("/api/ssh/hosts", { dest, expect: res.j.hash, ...more });
  expect(add.status).toBe(201);
  const id = add.j.id as string;
  await poll(`the host ${dest} ready`, async () => (await c.get("/api/ssh")).j.hosts.find((h: any) => h.id === id)?.state === "ready", { ms: 30_000 });
  return id;
};
/**
 * A bun that says it is `version` and, as bun 1.1–1.3.2 do, ignores --no-env-file: drops it from its arguments and from
 * BUN_OPTIONS (bun 1.2.15 and later read BUN_OPTIONS, the older ones none: none either), the rest to this bun.
 */
function oldBun(dir: string, version: string): string {
  mkdirSync(dir, { recursive: true });
  const p = join(dir, "bun");
  const opts = bunOlder(version, "1.2.15") ? "unset BUN_OPTIONS" : '[ "$BUN_OPTIONS" = --no-env-file ] && unset BUN_OPTIONS';
  writeFileSync(p, `#!/bin/sh\ncase "$1" in --version) echo ${version}; exit 0;; esac\nfor a do shift; [ "$a" = --no-env-file ] || set -- "$@" "$a"; done\n${opts}\nexec '${process.execPath}' "$@"\n`);
  chmodSync(p, 0o755);
  return p;
}
const bunOlder = (a: string, b: string) => Bun.semver.order(a, b) < 0;
const NODE = Bun.which("node") ?? undefined;
const nodeOk = !!NODE && /^\/[A-Za-z0-9/._+-]+$/.test(NODE);

beforeAll(async () => {
  f = fakeSsh(tmp, { config: `Host devbox\n  HostName 192.0.2.92\nHost nodebox\n  HostName 192.0.2.93\nHost oldbox\n  HostName 192.0.2.96\nHost tinybox\n  HostName 192.0.2.97\n` });
  // code mode off: the stub model calls lsp directly
  srv = await startServer({ home: join(tmp, "home"), env: { ...sshEnv(f), ...lspEnv(packages) }, args: ["--code-mode", "off"] });
  c = client(srv.base);
  expect((await c.post("/api/extensions", { id: "ssh", on: true })).status).toBe(200);
}, 60_000);

describe("a language server reads none of the project's .env files; its bunfig.toml preload still runs", () => {
  test("a local project: the TypeScript and Python servers (the server's bun) and their children", async () => {
    const root = project(join(tmp, "local"));
    const pid = (await c.post("/api/projects", { path: root })).j.id;
    const sid = await session(pid);
    await symbols(sid, "a.ts");
    expect(seen(root)).toEqual({ server: PRELOADED, child: PRELOADED });
    expect(state(root).execArgv).toContain("--no-env-file");
    await symbols(sid, "a.py");
    expect(seen(root)).toEqual({ server: PRELOADED, child: PRELOADED });
  }, 60_000);

  test("an SSH host whose runtime is bun (the fake ssh): the server and its child", async () => {
    const id = await addHost("devbox");
    const root = project(join(f.remoteHome("192.0.2.92"), "proj"));
    const p = await c.post("/api/projects", { host: id, path: root });
    expect(p.status).toBe(201);
    await symbols(await session(p.j.id), "a.ts");
    expect(seen(root)).toEqual({ server: PRELOADED, child: PRELOADED });
  }, 90_000);

  test("an SSH host whose bun is 1.2.15 or later but older than 1.3.3 (it ignores --no-env-file): --env-file=/dev/null for the server and, through BUN_OPTIONS, its child", async () => {
    const id = await addHost("oldbox", { runtime: oldBun(join(tmp, "old-bun"), "1.2.23") });
    expect((await c.get("/api/ssh")).j.hosts.find((h: any) => h.id === id)?.platform?.runtime?.version).toBe("1.2.23");
    const root = project(join(f.remoteHome("192.0.2.96"), "proj"));
    const p = await c.post("/api/projects", { host: id, path: root });
    expect(p.status).toBe(201);
    await symbols(await session(p.j.id), "a.ts");
    expect(seen(root)).toEqual({ server: PRELOADED, child: PRELOADED });
    expect(state(root).execArgv).toContain("--env-file=/dev/null");
  }, 90_000);

  test("an SSH host whose bun is older than 1.2.15 (no BUN_OPTIONS): unavailable with why, before the servers are installed there", async () => {
    const id = await addHost("tinybox", { runtime: oldBun(join(tmp, "tiny-bun"), "1.2.14") });
    const home = f.remoteHome("192.0.2.97");
    const root = project(join(home, "proj"));
    const p = await c.post("/api/projects", { host: id, path: root });
    expect(p.status).toBe(201);
    const sid = await session(p.j.id);
    for (const path of ["a.ts", "a.py"]) {
      const [s] = await runTools(c, sid, `STUB_TOOL:lsp ${JSON.stringify({ action: "symbols", path })}`, 30_000);
      expect([s.status, s.output]).toEqual(["error", expect.stringContaining("the language servers need bun 1.2.15 or later (this one is 1.2.14) or node 20 or later")]);
    }
    // (Stage 7.4c, D384) refused before the archive went there: no ~/.cache/piayn/lsp, nothing started
    expect([existsSync(join(home, ".cache/piayn/lsp")), existsSync(join(root, ".fake-lsp-state.json"))]).toEqual([false, false]);
    // Settings > LSP: the same why
    const rows = (await c.get("/api/lsp")).j.servers.filter((x: any) => x.projectId === p.j.id).map((x: any) => [x.state, x.lastError]);
    expect(rows.length).toBe(2);
    for (const r of rows) expect(r).toEqual(["unavailable", expect.stringContaining("the language servers need bun 1.2.15 or later (this one is 1.2.14) or node 20 or later")]);
  }, 90_000);

  test.skipIf(!nodeOk)("an SSH host whose runtime is node (the fake ssh): node reads no .env and no bunfig.toml", async () => {
    const id = await addHost("nodebox", { runtime: NODE });
    expect((await c.get("/api/ssh")).j.hosts.find((h: any) => h.id === id)?.platform?.runtime?.kind).toBe("node");
    const root = project(join(f.remoteHome("192.0.2.93"), "proj"));
    const p = await c.post("/api/projects", { host: id, path: root });
    expect(p.status).toBe(201);
    await symbols(await session(p.j.id), "a.ts");
    expect(seen(root)).toEqual({ server: {}, child: {} });
    expect(state(root).execArgv).toEqual([]);
  }, 90_000);
});

(sshdAvailable ? describe : describe.skip)("the private sshd on 127.0.0.1 (its runtime bun)", () => {
  test("a language server on the remote backend: no .env, the preload runs", async () => {
    d = await privateSshd(tmp);
    const root = project(join(d.home, "proj"));
    const shome = join(tmp, "home-sshd");
    mkdirSync(join(shome, "spill"), { recursive: true, mode: 0o700 });
    const hosts = new SshHosts({ file: join(shome, SSH_PATHS.hosts) });
    hosts.load();
    const env = sshEnv(d);
    const list: Project[] = [];
    t = createSshTransport({ home: shome, hosts, enabled: () => true, log: () => {}, env });
    r = createSshRemote({ transport: t, hosts, projects: { get: (id) => list.find((p) => p.id === id), listAll: () => list }, enabled: () => true, log: () => {}, spillDir: join(shome, "spill"), env });
    const res = await t.resolve({ dest: d.alias });
    const id = (await hosts.add({ dest: d.alias }, { approved: res.hash, addedBy: "t" })).id;
    expect((await t.connect(id)).state).toBe("ready");
    const p: Project = { id: "plspenv00001", path: root, name: "", color: null, createdAt: 0, lastUsed: 0, defaultModel: null, host: id };
    list.push(p);
    inst = new LspInstance(`${p.id}:typescript`, { id: p.id, path: root, host: id }, r.get(p), LSP_SERVERS.find((s) => s.id === "typescript")!, () => {});
    await inst.ready();
    expect(seen(root)).toEqual({ server: PRELOADED, child: PRELOADED });
  }, 90_000);
});

describe("src/lsp/servers.ts lspRuntime: how a shipped server's runtime starts", () => {
  test("bun: every .env name it reads stays out (NODE_ENV production and test too); the preload runs", () => {
    const lspRuntime = (servers as any).lspRuntime;
    expect(typeof lspRuntime).toBe("function");
    const rt = lspRuntime({ runtime: process.execPath, kind: "bun", version: Bun.version });
    const root = project(join(tmp, "unit"));
    // (the servers above run with no NODE_ENV: development's names; here the others, with the fake server's check)
    for (const NODE_ENV of ["production", "test"]) {
      const code = 'process.stdout.write(JSON.stringify(Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith("PIAYN_PROBE")))))';
      const out = (env: Record<string, string>) => JSON.parse(Bun.spawnSync([...rt.argv, "-e", code], { cwd: root, env: { PATH: "/usr/bin:/bin", NODE_ENV, ...env } }).stdout.toString());
      expect(out(rt.env)).toEqual(PRELOADED);
      // (the check works: without the runtime's flag and environment bun reads them)
      expect(Object.keys(JSON.parse(Bun.spawnSync([process.execPath, "-e", code], { cwd: root, env: { PATH: "/usr/bin:/bin", NODE_ENV } }).stdout.toString())).sort())
        .toEqual(["PIAYN_PROBE_ENV", ...(NODE_ENV === "test" ? [] : ["PIAYN_PROBE_LOCAL"]), "PIAYN_PROBE_PRELOAD", `PIAYN_PROBE_${NODE_ENV.toUpperCase()}`].sort());
    }
  });

  test("node as it is; bun 1.2.15–1.3.2 (no --no-env-file) the null device; a bun older than 1.2.15 (no BUN_OPTIONS) refused; rust-analyzer has no runtime", () => {
    const lspRuntime = (servers as any).lspRuntime;
    expect(lspRuntime({ runtime: "/usr/bin/node", kind: "node", version: "20.0.0" })).toEqual({ argv: ["/usr/bin/node"], env: {} });
    expect(lspRuntime({ runtime: "/b/bun", kind: "bun", version: "1.3.3" })).toEqual({ argv: ["/b/bun", "--no-env-file"], env: { BUN_OPTIONS: "--no-env-file" } });
    expect(lspRuntime({ runtime: "/b/bun", kind: "bun", version: "1.10.0" }).argv).toEqual(["/b/bun", "--no-env-file"]);
    for (const version of ["1.3.2", "1.2.23", "1.2.15"]) expect([version, lspRuntime({ runtime: "/b/bun", kind: "bun", version })]).toEqual([version, { argv: ["/b/bun", "--env-file=/dev/null"], env: { BUN_OPTIONS: "--env-file=/dev/null" } }]);
    for (const version of ["1.2.14", "1.2.0", "1.1.45", "1.1.0", "", "x"]) expect(() => lspRuntime({ runtime: "/b/bun", kind: "bun", version })).toThrow(`the language servers need bun 1.2.15 or later (this one is ${version || "of an unknown version"}) or node 20 or later`);
    const ts = LSP_SERVERS.find((s) => s.id === "typescript")!, py = LSP_SERVERS.find((s) => s.id === "python")!, rust = LSP_SERVERS.find((s) => s.id === "rust")!;
    const rt = lspRuntime({ runtime: "/b/bun", kind: "bun", version: "1.4.3" });
    expect(ts.start({ runtime: rt.argv, bundle: "/p" }).argv).toEqual(["/b/bun", "--no-env-file", "/p/typescript-language-server/lib/cli.mjs", "--stdio"]);
    expect(py.start({ runtime: rt.argv, bundle: "/p" }).argv).toEqual(["/b/bun", "--no-env-file", "/p/basedpyright/langserver.index.js", "--stdio"]);
    expect(rust.start({ runtime: [], bundle: "", binary: "/x/rust-analyzer" }).argv).toEqual(["/x/rust-analyzer"]);
  });

  test("a host whose bun is older: the server is unavailable with why, nothing started", async () => {
    const spawned: string[][] = [];
    const backend: any = {
      kind: "ssh", root: "/r", pathKind: async () => "missing",
      lspHost: async () => ({ runtime: "/h/.bun/bin/bun", kind: "bun", version: "1.2.14", bundle: "/h/.cache/piayn/lsp/x" }),
      spawn: async (argv: string[]) => { spawned.push(argv); throw new Error("no"); },
    };
    const i = new LspInstance("pold:typescript", { id: "pold", path: "/r", host: "h" }, backend, LSP_SERVERS.find((s) => s.id === "typescript")!, () => {});
    expect(await i.ready().then(() => "ready", (e) => e.code)).toBe("unavailable");
    expect([i.state, i.lastError, spawned]).toEqual(["unavailable", "typescript-language-server: the language servers need bun 1.2.15 or later (this one is 1.2.14) or node 20 or later", []]);
  });
});
