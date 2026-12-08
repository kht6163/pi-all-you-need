// The SSH remote helper reads none of the account's .env files (Stage 7.3e, D383; D381's decision for every bun piayn
// starts: no .env, bunfig.toml as it is). sshd starts the helper in the account's home, and bun loads .env, .env.local
// and .env.<NODE_ENV> from the folder it starts in: into the helper's own environment and, through its env-dump (the
// login shell runs the helper again there), into the login environment every remote command gets — the user's
// commands, the server's own git and scripts, the language servers. When the project is the home, those are its .env.
// - the fake ssh (HTTP): a host whose runtime is bun 1.3.3 or later (--no-env-file) and one whose bun is older (a
//   wrapper that says 1.2.23 and drops --no-env-file, as bun 1.1–1.3.2 ignore it: --env-file=/dev/null);
// - the private sshd on 127.0.0.1, the project the account's home: the server's run, the user's run, the user's own
//   bun (it still reads the .env there), a language server;
// - src/bun-env.ts noEnvFileArgs, helperCommand's and the env-dump's command lines.
// The home's bunfig.toml preload still runs in the helper (the owner's decision: bunfig as it is): its mark reaches the
// login environment as before.
// Run: bun test tests/ssh-helper-env.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { LspInstance } from "../src/lsp/manager.ts";
import { LSP_SERVERS } from "../src/lsp/servers.ts";
import { SshHosts } from "../src/ssh/hosts.ts";
import * as helperClient from "../src/ssh/helper-client.ts";
import * as remoteHelper from "../src/ssh/remote-helper.ts";
import { createSshRemote, type SshRemote } from "../src/ssh/remote.ts";
import { createSshTransport, type SshTransport } from "../src/ssh/transport.ts";
import { SSH_PATHS } from "../src/ssh/types.ts";
import type { Project } from "../src/projects.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, sh, type Client } from "./helpers/http.ts";
import { lspFixture, useLspFixtureHere } from "./helpers/lsp.ts";
import { poll } from "./helpers/poll.ts";
import { startServer, type Srv } from "./helpers/server.ts";
import { fakeSsh, sshEnv, type FakeSsh } from "./helpers/ssh.ts";
import { privateSshd, sshdAvailable, type PrivateSshd } from "./helpers/sshd.ts";

cleanEnv();
const tmp = tmpHome("piayn-ssh-helper-env-");
// (the sshd case's language server archive is built in this process: src/lsp/remote.ts lspArchive)
useLspFixtureHere(lspFixture(tmp));
const BUN = process.execPath;
let srv: Srv, c: Client, f: FakeSsh;
let d: PrivateSshd | undefined, t: SshTransport | undefined, r: SshRemote | undefined, inst: LspInstance | undefined;
afterAll(async () => { await inst?.stop(); await srv?.stop(); r?.stop(); await t?.close(); await d?.stop(); });

/** The account's .env files (the names bun reads with no NODE_ENV), each its own value. */
const DOTENV = { ".env": "PIAYN_PROBE", ".env.local": "PIAYN_PROBE_LOCAL", ".env.development": "PIAYN_PROBE_DEVELOPMENT" };
/** The account's home: the .env files and a bunfig.toml whose preload marks the environment (PIAYN_HOMEPRE=ran). */
function accountHome(home: string): string {
  mkdirSync(home, { recursive: true });
  for (const [name, key] of Object.entries(DOTENV)) writeFileSync(join(home, name), `${key}=leaked\n`);
  writeFileSync(join(home, "bunfig.toml"), 'preload = ["./piayn-homepre.js"]\n');
  writeFileSync(join(home, "piayn-homepre.js"), 'process.env.PIAYN_HOMEPRE = "ran";\n');
  return home;
}
/** A remote project in `dir` with a .env of its own (a bun the user runs there reads it). */
function projectDir(dir: string): string {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, ".env"), "PIAYN_PROJ=project\n");
  return dir;
}
/** env's output: the PIAYN_* variables. */
const piayn = (out: string) => Object.fromEntries(out.split("\n").filter((l) => l.startsWith("PIAYN_")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]).sort());
const PRINT = (k: string) => `console.log(process.env.${k} ?? "none")`;

/** A bun that says it is 1.2.23 and, as bun 1.1–1.3.2 do, ignores --no-env-file (drops it; the rest goes to this bun). */
function oldBun(dir: string): string {
  mkdirSync(dir, { recursive: true });
  const p = join(dir, "bun");
  writeFileSync(p, `#!/bin/sh\ncase "$1" in --version) echo 1.2.23; exit 0;; esac\nfor a do shift; [ "$a" = --no-env-file ] || set -- "$@" "$a"; done\nexec '${BUN}' "$@"\n`);
  chmodSync(p, 0o755);
  return p;
}

const addHost = async (dest: string, more: Record<string, unknown> = {}) => {
  const res = await c.post("/api/ssh/resolve", { dest });
  const add = await c.post("/api/ssh/hosts", { dest, expect: res.j.hash, ...more });
  expect(add.status).toBe(201);
  const id = add.j.id as string;
  await poll(`the host ${dest} ready`, async () => (await c.get("/api/ssh")).j.hosts.find((h: any) => h.id === id)?.state === "ready", { ms: 30_000 });
  return id;
};

beforeAll(async () => {
  f = fakeSsh(tmp, { config: `Host devbox\n  HostName 192.0.2.94\nHost oldbox\n  HostName 192.0.2.95\n` });
  srv = await startServer({ home: join(tmp, "home"), env: sshEnv(f) });
  c = client(srv.base);
  expect((await c.post("/api/extensions", { id: "ssh", on: true })).status).toBe(200);
}, 60_000);

describe("the helper on an SSH host reads none of the account's .env files (the fake ssh)", () => {
  const cases = [
    { dest: "devbox", ip: "192.0.2.94", flag: "--no-env-file", why: "bun 1.3.3 or later" },
    { dest: "oldbox", ip: "192.0.2.95", flag: "--env-file=/dev/null", why: "an older bun (1.2.23, which ignores --no-env-file)", old: true },
  ];
  for (const k of cases) {
    test(`${k.why}: the login environment and the user's commands have none of them; the home's bunfig.toml preload ran; a bun the user runs reads its folder's`, async () => {
      const home = accountHome(f.remoteHome(k.ip));
      const id = await addHost(k.dest, k.old ? { runtime: oldBun(join(tmp, "old-bun")) } : {});
      const runtime = (await c.get("/api/ssh")).j.hosts.find((h: any) => h.id === id)?.platform?.runtime;
      expect([runtime?.kind, k.old ? runtime?.version : ""]).toEqual(["bun", k.old ? "1.2.23" : ""]);
      const root = projectDir(join(home, "proj"));
      const p = await c.post("/api/projects", { host: id, path: root });
      expect(p.status).toBe(201);
      const sid = String((await c.post("/api/sessions", { projectId: p.j.id })).j.id);
      const env = await sh(c, sid, "env");
      expect(env.status).toBe("done");
      expect(piayn(env.output)).toEqual({ PIAYN_HOMEPRE: "ran" });
      // the user's own bun: its folder's .env as bun reads it (the project's; the home's when run there)
      const bun = await sh(c, sid, `'${BUN}' -e '${PRINT("PIAYN_PROJ")}'; cd && '${BUN}' -e '${PRINT("PIAYN_PROBE")}'`);
      expect([bun.status, bun.output.trim()]).toEqual(["done", "project\nleaked"]);
      // every helper the server started on this host carried the runtime's flag
      const helpers = f.calls().map((x) => x.command ?? "").filter((x) => x.startsWith(`/bin/sh -c 'exec "${runtime.path}" `));
      expect(helpers.length).toBeGreaterThan(2); // (hash, env, reap, fs, run)
      for (const x of helpers) expect([x, x.includes(` ${k.flag} .cache/piayn/helper/`)]).toEqual([x, true]);
    }, 90_000);
  }
});

(sshdAvailable ? describe : describe.skip)("the private sshd on 127.0.0.1 (its runtime bun), the project the account's home", () => {
  test("the server's run and the user's have none of the .env files; the user's bun reads them; a language server does not", async () => {
    d = await privateSshd(tmp);
    const root = accountHome(d.home);
    const shome = join(tmp, "hs"); // (short: the ControlPath fits macOS' 86 bytes under /private/tmp/pX/…; "home-sshd" made it 90, latched — Stage 10.6e)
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
    const p: Project = { id: "phelperenv01", path: root, name: "", color: null, createdAt: 0, lastUsed: 0, defaultModel: null, host: id };
    list.push(p);
    const b = r.get(p);
    const own = await b.run(["/usr/bin/env"]);
    expect([own.code, piayn(own.stdout)]).toEqual([0, { PIAYN_HOMEPRE: "ran" }]);
    const user = await b.run(["/usr/bin/env"], { userCommand: true });
    expect([user.code, piayn(user.stdout)]).toEqual([0, { PIAYN_HOMEPRE: "ran" }]);
    const bun = await b.run([BUN, "-e", PRINT("PIAYN_PROBE")], { userCommand: true });
    expect([bun.code, bun.stdout.trim()]).toEqual([0, "leaked"]);
    // the fake language server (tests/fixtures/fake-lsp.mjs, a .env in its folder) records its PIAYN_PROBE* and its child's
    inst = new LspInstance(`${p.id}:typescript`, { id: p.id, path: root, host: id }, b, LSP_SERVERS.find((s) => s.id === "typescript")!, () => {});
    await inst.ready();
    const s = JSON.parse(readFileSync(join(root, ".fake-lsp-state.json"), "utf8"));
    expect({ server: s.probe, child: s.child }).toEqual({ server: {}, child: {} });
  }, 90_000);
});

describe("how the helper's runtime starts (src/bun-env.ts noEnvFileArgs, helperCommand, the env-dump)", () => {
  test("bun 1.3.3 or later --no-env-file; an older one (or no version) --env-file=<the null device>; node nothing", () => {
    const noEnvFileArgs = (helperClient as any).noEnvFileArgs;
    expect(typeof noEnvFileArgs).toBe("function");
    for (const v of ["1.3.3", "1.4.3", "1.10.0", "2.0.0"]) expect(noEnvFileArgs("bun", v, "posix")).toEqual(["--no-env-file"]);
    for (const v of ["1.3.2", "1.2.23", "1.1.0", "1.4", "", "x"]) expect([v, noEnvFileArgs("bun", v, "posix")]).toEqual([v, ["--env-file=/dev/null"]]);
    expect(noEnvFileArgs("bun", "1.2.0", "win32")).toEqual(["--env-file=NUL"]);
    expect(noEnvFileArgs("bun", "1.4.3", "win32")).toEqual(["--no-env-file"]);
    for (const v of ["20.0.0", "22.11.0", ""]) expect(noEnvFileArgs("node", v, "posix")).toEqual([]);
  });

  test("this bun with an older bun's argument: none of the names (NODE_ENV production, test too); bunfig.toml's preload runs", () => {
    const noEnvFileArgs = (helperClient as any).noEnvFileArgs;
    const home = accountHome(join(tmp, "unit-home"));
    for (const [name, key] of Object.entries({ ".env.production": "PIAYN_PROBE_PRODUCTION", ".env.test": "PIAYN_PROBE_TEST" })) writeFileSync(join(home, name), `${key}=leaked\n`);
    const code = 'process.stdout.write(JSON.stringify(Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith("PIAYN_")))))';
    for (const NODE_ENV of ["", "production", "test"]) {
      const run = (args: string[]) => JSON.parse(Bun.spawnSync([BUN, ...args, "-e", code], { cwd: home, env: { PATH: "/usr/bin:/bin", ...(NODE_ENV ? { NODE_ENV } : {}) } }).stdout.toString());
      for (const v of ["1.2.23", Bun.version]) expect([NODE_ENV, v, run(noEnvFileArgs("bun", v, "posix"))]).toEqual([NODE_ENV, v, { PIAYN_HOMEPRE: "ran" }]);
      // (the check works: bun with neither reads them)
      expect(Object.keys(run([])).length).toBeGreaterThan(2);
    }
  });

  test("helperCommand: the runtime's argument before the bundle, per shell family; nothing else varies", () => {
    const { helperCommand } = helperClient;
    const rt = (path: string, kind: "bun" | "node", version: string) => ({ path, kind, version }) as any;
    expect(helperCommand("posix", rt("/usr/local/bin/bun", "bun", "1.4.3"), "0123456789ab", "fs")).toBe(`/bin/sh -c 'exec "/usr/local/bin/bun" --no-env-file .cache/piayn/helper/0123456789ab.mjs fs'`);
    expect(helperCommand("posix", rt("/h/.bun/bin/bun", "bun", "1.2.23"), "0123456789ab", "run")).toBe(`/bin/sh -c 'exec "/h/.bun/bin/bun" --env-file=/dev/null .cache/piayn/helper/0123456789ab.mjs run'`);
    expect(helperCommand("posix", rt("/usr/bin/node", "node", "22.11.0"), "0123456789ab", "env")).toBe(`/bin/sh -c 'exec "/usr/bin/node" .cache/piayn/helper/0123456789ab.mjs env'`);
    expect(helperCommand("cmd", rt("C:\\bun\\bun.exe", "bun", "1.2.0"), "0123456789ab", "run")).toBe('"C:\\bun\\bun.exe" --env-file=NUL .cache/piayn/helper/0123456789ab.mjs run');
    expect(helperCommand("powershell", rt("C:\\bun\\bun.exe", "bun", "1.4.3"), "0123456789ab", "env")).toBe("& 'C:\\bun\\bun.exe' --no-env-file .cache/piayn/helper/0123456789ab.mjs env");
    expect(() => helperCommand("posix", rt("/a b/bun", "bun", "1.4.3"), "0123456789ab", "fs")).toThrow();
    expect(() => helperCommand("posix", rt("/usr/local/bin/bun", "deno" as any, "1.4.3"), "0123456789ab", "fs")).toThrow();
  });

  test("the env-dump's login shell line: the helper's own runtime with the same argument, in the home as before", () => {
    const envDumpLine = (remoteHelper as any).envDumpLine;
    expect(typeof envDumpLine).toBe("function");
    const me = "/h/.cache/piayn/helper/0123456789ab.mjs", n = "0".repeat(32);
    expect(envDumpLine("/h/.bun/bin/bun", me, n, "1.4.3")).toBe(`exec '/h/.bun/bin/bun' --no-env-file '${me}' env-dump ${n}`);
    expect(envDumpLine("/h/.bun/bin/bun", me, n, "1.2.23")).toBe(`exec '/h/.bun/bin/bun' --env-file=/dev/null '${me}' env-dump ${n}`);
    expect(envDumpLine("/usr/bin/node", me, n, undefined)).toBe(`exec '/usr/bin/node' '${me}' env-dump ${n}`);
  });
});
