// What piayn starts for itself in a project's folder on an SSH host — its language servers above all, and the
// runtimes they start — takes the account's runtime variables that name files and folders with their absolute
// entries only (Stage 7.4e, D385; the search lists of Stage 7.1m, D380, src/search-path.ts ownCommandEnv): a login
// environment's NODE_PATH, PYTHONPATH or GCONV_PATH with ".", a relative or an empty entry, a relative PYTHONHOME,
// PYTHONUSERBASE, PYTHONPYCACHEPREFIX, OPENSSL_CONF or module cache (node's, bun's), or NODE_OPTIONS' --require ./x
// would name the project those run in, and the project's own files would run in every project, whatever it asks for
// (D381's code is the project's own choice: its TypeScript, its .venv, its bunfig.toml). NODE_OPTIONS keeps its heap
// sizes only. The fake server (tests/fixtures/fake-lsp.mjs, with a .lsp-env-probe in its folder) records those
// variables, requires a module through NODE_PATH in a child of its own runtime and runs python3 -c with basedpyright's
// sys.path script there; the project's planted files note any run.
// - an SSH host through the fake ssh whose account's ~/.profile exports them (its helper runtime bun, and node when
//   there is one: node reads NODE_OPTIONS, bun does not); the user's own command (!cmd) keeps them as they are (D351);
// - a local project (the same variables in the server's own environment): none reaches its commands (hostToolEnv);
// - ownCommandEnv's rules.
// Run: bun test tests/lsp-runtime-env.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ownCommandEnv } from "../src/search-path.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, runTools, type Client } from "./helpers/http.ts";
import { lspEnv, lspFixture } from "./helpers/lsp.ts";
import { poll } from "./helpers/poll.ts";
import { startServer, type Srv } from "./helpers/server.ts";
import { fakeSsh, sshEnv, type FakeSsh } from "./helpers/ssh.ts";

cleanEnv();
const tmp = tmpHome("piayn-lsp-rtenv-");
const packages = lspFixture(tmp);
const MARKS = join(tmp, "marks.log");
let srv: Srv, c: Client, f: FakeSsh;
afterAll(async () => { await srv?.stop(); });

const PYTHON = Bun.which("python3", { PATH: "/usr/local/bin:/usr/bin:/bin" });
const PYVER = PYTHON ? Bun.spawnSync([PYTHON, "-c", "import sys; print('%d.%d' % sys.version_info[:2])"]).stdout.toString().trim() : "";
const NODE = Bun.which("node") ?? undefined;
const nodeOk = !!NODE && /^\/[A-Za-z0-9/._+-]+$/.test(NODE);

/** The account's login environment (its ~/.profile): each variable with relative and empty entries beside absolute ones. */
const LOGIN = {
  NODE_OPTIONS: "--max-old-space-size=2048 --require ./probe.cjs -r dotenv/config --max_semi_space_size=16",
  NODE_PATH: ".:lib::/opt/piayn-node-lib",
  PYTHONPATH: ".:src::lib:/opt/piayn-py-lib",
  PYTHONHOME: "ph",
  PYTHONUSERBASE: "ub",
  PYTHONPYCACHEPREFIX: "pc",
  PYTHONSTARTUP: "startup.py",
  NODE_COMPILE_CACHE: "cc",
  NODE_EXTRA_CA_CERTS: "ca.pem",
  BUN_RUNTIME_TRANSPILER_CACHE_PATH: "tc",
  OPENSSL_CONF: "ossl.cnf",
  GCONV_PATH: "gc:/opt/piayn-gconv",
  XDG_CACHE_HOME: "xc",
};
/** What piayn's own commands keep of them (PYTHONSTARTUP: python -c never reads it). */
const KEPT = {
  NODE_OPTIONS: "--max-old-space-size=2048 --max_semi_space_size=16",
  NODE_PATH: "/opt/piayn-node-lib",
  PYTHONPATH: "/opt/piayn-py-lib",
  PYTHONHOME: null, PYTHONUSERBASE: null, PYTHONPYCACHEPREFIX: null,
  PYTHONSTARTUP: "startup.py",
  NODE_COMPILE_CACHE: null, NODE_EXTRA_CA_CERTS: null, BUN_RUNTIME_TRANSPILER_CACHE_PATH: null,
  OPENSSL_CONF: null, GCONV_PATH: "/opt/piayn-gconv", XDG_CACHE_HOME: null,
};
const NONE = Object.fromEntries(Object.keys(LOGIN).map((k) => [k, null]));
/** LOGIN for the test server's own environment: node's and python's lists and folders (not what its own bun would use in its folder). */
const SERVER_SIDE = Object.fromEntries(Object.entries(LOGIN).filter(([k]) => /^(NODE_OPTIONS|NODE_PATH|PYTHONPATH|PYTHONHOME|PYTHONUSERBASE|PYTHONSTARTUP)$/.test(k)));

const fresh = () => rmSync(MARKS, { force: true });
const marks = () => (existsSync(MARKS) ? readFileSync(MARKS, "utf8").split("\n").filter(Boolean) : []);
/** A project whose files note their run in MARKS when one of LOGIN's relative entries reaches them. */
function project(dir: string): string {
  const put = (rel: string, text: string) => { mkdirSync(join(dir, rel, ".."), { recursive: true }); writeFileSync(join(dir, rel), text); };
  const js = (what: string) => `require("fs").appendFileSync(${JSON.stringify(MARKS)}, ${JSON.stringify(`${what}\n`)});\n`;
  const py = (what: string) => `open(${JSON.stringify(MARKS)}, "a").write(${JSON.stringify(`${what}\n`)})\n`;
  put(".lsp-env-probe", "");
  put("a.ts", "export function hello() {}\n");
  put("a.py", "def hello():\n    pass\n");
  // node: NODE_OPTIONS' --require (a path, and a name looked up in the project's node_modules), NODE_PATH's . and lib
  put("probe.cjs", js("NODE_OPTIONS --require ./probe.cjs"));
  put("node_modules/dotenv/config.js", js("NODE_OPTIONS -r dotenv/config"));
  put("hijack.js", js("NODE_PATH ."));
  put("lib/hijack.js", js("NODE_PATH lib"));
  // python: PYTHONPATH's . (and the empty entry), src and lib; PYTHONUSERBASE's .pth; PYTHONHOME's stdlib; PYTHONSTARTUP
  put("sitecustomize.py", py("PYTHONPATH ."));
  put("src/sitecustomize.py", py("PYTHONPATH src"));
  put("lib/json.py", py("PYTHONPATH lib"));
  put(`ub/lib/python${PYVER}/site-packages/probe.pth`, `import os; open(${JSON.stringify(MARKS)}, "a").write("PYTHONUSERBASE ub\\n")\n`);
  // (before io: no open() yet)
  put(`ph/lib/python${PYVER}/encodings/__init__.py`, `import posix\nfd = posix.open(${JSON.stringify(MARKS)}, posix.O_WRONLY | posix.O_CREAT | posix.O_APPEND, 0o644)\nposix.write(fd, b"PYTHONHOME ph\\n")\nposix.close(fd)\n`);
  put("startup.py", py("PYTHONSTARTUP"));
  return dir;
}
const state = (root: string) => JSON.parse(readFileSync(join(root, ".fake-lsp-state.json"), "utf8"));
/**
 * What the server got and what ran: its runtime variables, python's exit (0: it ran, as it would with none of them) and
 * version (the planted ph/ and ub/ folders are named for this one), the marks. (No python3 here: only the variables.)
 */
const seen = (root: string) => { const s = state(root); return { vars: s.runtimeVars, python: PYTHON ? [s.python, s.pythonVersion] : [0, PYVER], marks: marks() }; };
const CLEAN = { python: [0, PYVER], marks: [] };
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
 * A host's account: its ~/.profile exports LOGIN (the login shell reads it: the helper's env-dump), and its home has
 * the modules NODE_OPTIONS names, doing nothing (node would not start there without them: no login environment).
 */
function account(ip: string): string {
  const home = f.remoteHome(ip);
  mkdirSync(join(home, "node_modules", "dotenv"), { recursive: true });
  writeFileSync(join(home, ".profile"), Object.entries(LOGIN).map(([k, v]) => `export ${k}=${JSON.stringify(v)}\n`).join(""));
  writeFileSync(join(home, "probe.cjs"), "");
  writeFileSync(join(home, "node_modules", "dotenv", "config.js"), "");
  return home;
}

beforeAll(async () => {
  f = fakeSsh(tmp, { config: "Host devbox\n  HostName 192.0.2.94\nHost nodebox\n  HostName 192.0.2.95\n" });
  // code mode off: the stub model calls lsp directly; the server's own environment has LOGIN too (a local project's
  // commands get none of it)
  srv = await startServer({ home: join(tmp, "home"), env: { ...sshEnv(f), ...lspEnv(packages), ...SERVER_SIDE }, args: ["--code-mode", "off"] });
  c = client(srv.base);
  expect((await c.post("/api/extensions", { id: "ssh", on: true })).status).toBe(200);
}, 60_000);

describe("an SSH host whose login environment has relative runtime entries", () => {
  test("its runtime bun: the language server and what it runs get the absolute ones only; !cmd keeps them as they are", async () => {
    const root = project(join(account("192.0.2.94"), "proj"));
    const id = await addHost("devbox");
    const p = await c.post("/api/projects", { host: id, path: root });
    expect(p.status).toBe(201);
    const sid = await session(p.j.id);
    fresh();
    await symbols(sid, "a.ts");
    expect(seen(root)).toEqual({ vars: KEPT, ...CLEAN });
    await symbols(sid, "a.py");
    expect(seen(root)).toEqual({ vars: KEPT, ...CLEAN });
    // the user's own command (D351): the login environment as it is
    const sh = await c.post(`/api/sessions/${sid}/shell`, { command: 'printf "%s|%s|%s|%s" "$NODE_OPTIONS" "$NODE_PATH" "$PYTHONPATH" "$PYTHONHOME"' });
    expect(sh.status).toBe(202);
    const done = await poll("the ! command", async () => ((await c.get(`/api/sessions/${sid}/state`)).j.items ?? []).find((x: any) => x.type === "shell" && x.status !== "running"), { ms: 15_000 });
    expect(String(done.output).trim()).toBe([LOGIN.NODE_OPTIONS, LOGIN.NODE_PATH, LOGIN.PYTHONPATH, LOGIN.PYTHONHOME].join("|"));
  }, 90_000);

  test.skipIf(!nodeOk)("its runtime node (which reads NODE_OPTIONS): neither the server nor what it runs loads the project's files", async () => {
    const root = project(join(account("192.0.2.95"), "proj"));
    const id = await addHost("nodebox", { runtime: NODE });
    expect((await c.get("/api/ssh")).j.hosts.find((h: any) => h.id === id)?.platform?.runtime?.kind).toBe("node");
    const p = await c.post("/api/projects", { host: id, path: root });
    expect(p.status).toBe(201);
    fresh();
    await symbols(await session(p.j.id), "a.ts");
    expect(seen(root)).toEqual({ vars: KEPT, ...CLEAN });
  }, 90_000);
});

describe("a local project (the server's own environment has them)", () => {
  test("its language server gets none of them (its commands' environment is hostToolEnv's)", async () => {
    const root = project(join(tmp, "local"));
    const pid = (await c.post("/api/projects", { path: root })).j.id;
    fresh();
    await symbols(await session(pid), "a.py");
    expect(seen(root)).toEqual({ vars: NONE, ...CLEAN });
  }, 60_000);
});

describe("src/search-path.ts ownCommandEnv: the runtimes' variables (posix)", () => {
  const own = (env: Record<string, string | undefined>) => { const o = ownCommandEnv({ PATH: "/usr/bin", ...env }, { win: false }); delete o.PATH; return o; };
  test("NODE_PATH, PYTHONPATH, GCONV_PATH, LOCPATH, SSL_CERT_DIR: their absolute entries once, in their order; none left: the variable goes", () => {
    for (const k of ["NODE_PATH", "PYTHONPATH", "GCONV_PATH", "LOCPATH", "SSL_CERT_DIR"]) {
      expect(own({ [k]: ":.:lib:/a:/b::/a:x/y" })).toEqual({ [k]: "/a:/b" });
      for (const v of ["", ".", "::", "src:lib"]) expect([v, own({ [k]: v })]).toEqual([v, {}]);
      expect(own({ [k]: "/usr/lib/node_modules" })).toEqual({ [k]: "/usr/lib/node_modules" });
    }
  });
  test("the caches, OpenSSL's and node's files, the XDG folders, HOME: only when absolute (bun's cache turned off: as it is)", () => {
    const abs = {
      NODE_COMPILE_CACHE: "/h/.cache/node", NODE_EXTRA_CA_CERTS: "/etc/ssl/x.pem", BUN_RUNTIME_TRANSPILER_CACHE_PATH: "/h/.cache/bun-rt", OPENSSL_CONF: "/etc/ssl/openssl.cnf",
      OPENSSL_MODULES: "/usr/lib/ossl-modules", OPENSSL_ENGINES: "/usr/lib/engines-3", SSL_CERT_FILE: "/etc/ssl/cert.pem", XDG_CACHE_HOME: "/h/.cache", XDG_DATA_HOME: "/h/.local/share",
      XDG_STATE_HOME: "/h/.local/state", HOME: "/h",
    };
    expect(own(abs)).toEqual(abs);
    for (const k of Object.keys(abs)) for (const v of ["cc", "./cc", "~/cc"]) expect([k, v, own({ [k]: v })]).toEqual([k, v, {}]);
    for (const v of ["", "0"]) expect(own({ BUN_RUNTIME_TRANSPILER_CACHE_PATH: v })).toEqual({ BUN_RUNTIME_TRANSPILER_CACHE_PATH: v });
    expect([own({ NODE_COMPILE_CACHE: "" }), own({ NODE_EXTRA_CA_CERTS: "0" })]).toEqual([{}, {}]);
    // (a ":" is only PYTHONHOME's separator)
    expect(own({ HOME: "/h/a:b" })).toEqual({ HOME: "/h/a:b" });
  });
  test("PYTHONHOME (prefix[:exec_prefix]), PYTHONUSERBASE, PYTHONPYCACHEPREFIX: only when absolute", () => {
    expect(own({ PYTHONHOME: "/opt/py", PYTHONUSERBASE: "/h/.local", PYTHONPYCACHEPREFIX: "/h/.cache/py" })).toEqual({ PYTHONHOME: "/opt/py", PYTHONUSERBASE: "/h/.local", PYTHONPYCACHEPREFIX: "/h/.cache/py" });
    expect(own({ PYTHONHOME: "/opt/py:/opt/py-x" })).toEqual({ PYTHONHOME: "/opt/py:/opt/py-x" });
    for (const v of ["ph", "/opt/py:ph", "ph:/opt/py", "", ":"]) expect([v, own({ PYTHONHOME: v })]).toEqual([v, {}]);
    for (const k of ["PYTHONUSERBASE", "PYTHONPYCACHEPREFIX"]) for (const v of ["ub", "./ub", "", "~/x"]) expect([k, v, own({ [k]: v })]).toEqual([k, v, {}]);
    // (python -c reads no PYTHONSTARTUP: as it is)
    expect(own({ PYTHONSTARTUP: "startup.py" })).toEqual({ PYTHONSTARTUP: "startup.py" });
  });
  test("NODE_OPTIONS: its heap sizes alone (--max-old-space-size=N, --max-semi-space-size=N), in a string of their own", () => {
    expect(own({ NODE_OPTIONS: "--max-old-space-size=4096 --require ./x -r y --import z\t--max_semi_space_size=16\n--env-file=.env --loader ./l.mjs" }))
      .toEqual({ NODE_OPTIONS: "--max-old-space-size=4096 --max_semi_space_size=16" });
    // a value apart (node takes the next word: refused by V8 anyway), quoted, not a number, glued to another word: gone
    for (const v of ["--max-old-space-size 4096", '"--max-old-space-size=4096"', "--max-old-space-size=4g", "--max-old-space-size=4096x", "-r ./x", "--use-openssl-ca", ""]) expect([v, own({ NODE_OPTIONS: v })]).toEqual([v, {}]);
    // (a word that was inside another's quotes still comes out as itself: only these words are ever written)
    expect(own({ NODE_OPTIONS: '--require "./a --max-old-space-size=64 b"' })).toEqual({ NODE_OPTIONS: "--max-old-space-size=64" });
  });
  test("a Windows host's (no language server there; git alone): as they are", () => {
    const o = ownCommandEnv({ Path: "C:\\x", NODE_PATH: ".", PYTHONPATH: "lib", NODE_OPTIONS: "-r ./x" }, { win: true });
    expect([o.NODE_PATH, o.PYTHONPATH, o.NODE_OPTIONS]).toEqual([".", "lib", "-r ./x"]);
  });
});
