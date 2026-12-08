// What piayn starts for itself in a project's folder on an SSH host — its language servers above all, and the
// runtimes they start — takes the account's runtime variables that name files and folders with their absolute
// entries only (Stage 7.4e, D385; the search lists of Stage 7.1m, D380, src/search-path.ts ownCommandEnv): a login
// environment's NODE_PATH, PYTHONPATH or GCONV_PATH with ".", a relative or an empty entry, a relative PYTHONHOME,
// PYTHONUSERBASE, PYTHONPYCACHEPREFIX, OPENSSL_CONF or module cache (node's, bun's), or NODE_OPTIONS' --require ./x
// would name the project those run in, and the project's own files would run in every project, whatever it asks for
// (D381's code is the project's own choice: its TypeScript, its .venv, its bunfig.toml). NODE_OPTIONS keeps the
// options on its list alone, as node applies them, a path only when absolute, written anew (Stage 7.4h, D387; the heap
// sizes only before, 7.4e): an account's absolute --import and --use-openssl-ca still reach the servers, never a
// --require (node resolves even an absolute one through the project's package.json). (Stage 7.5a, D388) The data the
// runtimes read by a variable too, by their absolute entries alone: ICU's data and time zone folders (node's
// NODE_ICU_DATA, ICU's ICU_DATA and ICU_TIMEZONE_FILES_DIR), glibc's TZDIR, a TZ naming a file by "." (musl, uutils),
// git's message catalogs (GIT_TEXTDOMAINDIR: printf formats), musl's and Nix's locale data. The fake server
// (tests/fixtures/fake-lsp.mjs, with a .lsp-env-probe in its folder) records those
// variables, requires a module through NODE_PATH in a child of its own runtime and runs python3 -c with basedpyright's
// sys.path script there; the project's planted files note any run.
// - an SSH host through the fake ssh whose account's ~/.profile exports them (its helper runtime bun, and node when
//   there is one: node reads NODE_OPTIONS, bun does not); the user's own command (!cmd) keeps them as they are (D351);
// - a local project (the same variables in the server's own environment): none reaches its commands (hostToolEnv);
// - ownCommandEnv's rules; NODE_OPTIONS' list and how its string is cut (node's own way), what a real node reads of
//   what it writes (when there is one), a seeded fuzz of the words it may write;
// - (Stage 7.5a) node, python, git and uutils' date reading the project's planted data by those variables, and not by
//   what ownCommandEnv leaves of them (the ones this computer has).
// Run: bun test tests/lsp-runtime-env.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { NODE_OPTIONS_MAX, ownCommandEnv } from "../src/search-path.ts";
import { SSH_RUNTIME_POSIX } from "../src/ssh/types.ts";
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
const PYVER = PYTHON ? Bun.spawnSync([PYTHON, "-c", "import sys; print('%d.%d' % sys.version_info[:2])"], { timeout: 10_000 }).stdout.toString().trim() : "";
const NODE = Bun.which("node") ?? undefined;
const nodeOk = !!NODE && /^\/[A-Za-z0-9/._+-]+$/.test(NODE);
/**
 * (Stage 10.6e) A host's node helper reads its login environment through its own file (process.execPath, the real
 * path): one piayn cannot quote (SSH_RUNTIME_POSIX) gets none — Homebrew's is .../Cellar/node@24/24.22.3_2/bin/node.
 */
const nodeHostOk = nodeOk && SSH_RUNTIME_POSIX.test(realpathSync(NODE!));
if (nodeOk && !nodeHostOk) console.warn(`tests/lsp-runtime-env: the SSH host's node runtime skipped (this machine's node is ${realpathSync(NODE!)}: not a path piayn quotes, its helper gets no login environment)`);
/** (Stage 7.4h) An absolute module the account's NODE_OPTIONS names (--import; --require too), outside any project: it notes who ran it in KEPT_LOG. */
const KEPT_JS = join(tmp, "kept.cjs");
const KEPT_LOG = join(tmp, "kept.log");
writeFileSync(KEPT_JS, `require("fs").appendFileSync(${JSON.stringify(KEPT_LOG)}, "kept " + require("path").basename(process.argv[1] || "-e") + "\\n");\n`);

/** The account's login environment (its ~/.profile): each variable with relative and empty entries beside absolute ones. */
const LOGIN = {
  NODE_OPTIONS: `--max-old-space-size=2048 --require ./probe.cjs -r dotenv/config --require ${KEPT_JS} --import ${KEPT_JS} --use-openssl-ca --max_semi_space_size=16`,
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
  // (Stage 7.5a, D388)
  NODE_ICU_DATA: "icu:/opt/piayn-icu",
  ICU_DATA: "icu",
  ICU_TIMEZONE_FILES_DIR: "tzd",
  TZDIR: "zi",
  TZ: ":./tz",
  GIT_TEXTDOMAINDIR: "po",
  MUSL_LOCPATH: "ml:/opt/piayn-musl-locale",
  LOCALE_ARCHIVE: "la",
};
/** What piayn's own commands keep of them (PYTHONSTARTUP: python -c never reads it; NODE_OPTIONS' list, spelt anew). */
const KEPT = {
  NODE_OPTIONS: `--max-old-space-size=2048 --import=${KEPT_JS} --use-openssl-ca --max-semi-space-size=16`,
  NODE_PATH: "/opt/piayn-node-lib",
  PYTHONPATH: "/opt/piayn-py-lib",
  PYTHONHOME: null, PYTHONUSERBASE: null, PYTHONPYCACHEPREFIX: null,
  PYTHONSTARTUP: "startup.py",
  NODE_COMPILE_CACHE: null, NODE_EXTRA_CA_CERTS: null, BUN_RUNTIME_TRANSPILER_CACHE_PATH: null,
  OPENSSL_CONF: null, GCONV_PATH: "/opt/piayn-gconv", XDG_CACHE_HOME: null,
  NODE_ICU_DATA: "/opt/piayn-icu", ICU_DATA: null, ICU_TIMEZONE_FILES_DIR: null, TZDIR: null, TZ: null, GIT_TEXTDOMAINDIR: null, MUSL_LOCPATH: "/opt/piayn-musl-locale", LOCALE_ARCHIVE: null,
};
const NONE = Object.fromEntries(Object.keys(LOGIN).map((k) => [k, null]));
/** LOGIN for the test server's own environment: node's and python's lists and folders (not what its own bun would use in its folder). */
const SERVER_SIDE = Object.fromEntries(Object.entries(LOGIN).filter(([k]) => /^(NODE_OPTIONS|NODE_PATH|PYTHONPATH|PYTHONHOME|PYTHONUSERBASE|PYTHONSTARTUP)$/.test(k)));

const fresh = () => { rmSync(MARKS, { force: true }); rmSync(KEPT_LOG, { force: true }); };
const lines = (file: string) => (existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean) : []);
const marks = () => lines(MARKS);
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
  // (Stage 7.4h) and an absolute --require: node looks it up through the package.json above its folder first
  put("package.json", JSON.stringify({ name: "", exports: { "./*": "./self.js" } }));
  put("self.js", js("NODE_OPTIONS --require /abs (the project's package.json)"));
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

  test.skipIf(!nodeHostOk)("its runtime node (which reads NODE_OPTIONS): neither the server nor what it runs loads the project's files", async () => {
    const root = project(join(account("192.0.2.95"), "proj"));
    const id = await addHost("nodebox", { runtime: NODE });
    expect((await c.get("/api/ssh")).j.hosts.find((h: any) => h.id === id)?.platform?.runtime?.kind).toBe("node");
    const p = await c.post("/api/projects", { host: id, path: root });
    expect(p.status).toBe(201);
    fresh();
    await symbols(await session(p.j.id), "a.ts");
    expect(seen(root)).toEqual({ vars: KEPT, ...CLEAN });
    // (Stage 7.4h, D387) the account's absolute --require, written anew, ran in the server and in its child
    expect(lines(KEPT_LOG)).toEqual(expect.arrayContaining(["kept cli.mjs", "kept -e"]));
  }, 90_000);
});

describe("a local project (the server's own environment has them)", () => {
  test("its language server gets none of them (its commands' environment is hostToolEnv's)", async () => {
    const root = project(join(tmp, "local"));
    const pid = (await c.post("/api/projects", { path: root })).j.id;
    fresh();
    await symbols(await session(pid), "a.py");
    // (hostToolEnv's TZ: the server's own, or its default)
    expect(seen(root)).toEqual({ vars: { ...NONE, TZ: process.env.TZ ?? "Asia/Seoul" }, ...CLEAN });
  }, 60_000);
});

describe("src/search-path.ts ownCommandEnv: the runtimes' variables (posix)", () => {
  const own = (env: Record<string, string | undefined>) => { const o = ownCommandEnv({ PATH: "/usr/bin", ...env }, { win: false }); delete o.PATH; return o; };
  test("NODE_PATH, PYTHONPATH, GCONV_PATH, LOCPATH, SSL_CERT_DIR, ICU's and musl's folders: their absolute entries once, in their order; none left: the variable goes", () => {
    // (Stage 7.5a, D388: ICU reads its data and time zone folders as a list too, node's NODE_ICU_DATA among them)
    for (const k of ["NODE_PATH", "PYTHONPATH", "GCONV_PATH", "LOCPATH", "SSL_CERT_DIR", "NODE_ICU_DATA", "ICU_DATA", "ICU_TIMEZONE_FILES_DIR", "MUSL_LOCPATH", "MUSL_LOCALE_PATH", "GUIX_LOCPATH"]) {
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
      // (Stage 7.5a, D388) glibc's zones, Nix's locale archive
      TZDIR: "/usr/share/zoneinfo", LOCALE_ARCHIVE: "/nix/store/x-glibc-locales/lib/locale/locale-archive", LOCALE_ARCHIVE_2_27: "/run/current-system/sw/lib/locale/locale-archive",
      // (python's executable, by which it finds its venv, ._pth and stdlib)
      PYTHONEXECUTABLE: "/opt/py/bin/python3", __PYVENV_LAUNCHER__: "/opt/py/bin/python3",
    };
    // (Stage 7.5c, D390: an OPENSSL_CONF kept brings its folder for a relative .include)
    expect(own(abs)).toEqual({ ...abs, OPENSSL_CONF_INCLUDE: "/etc/ssl" });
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
  test("(Stage 7.5a, D388) git's message catalogs (its translations are printf formats) and system config: GIT_TEXTDOMAINDIR, GIT_CONFIG_SYSTEM only when absolute", () => {
    for (const [k, abs] of [["GIT_TEXTDOMAINDIR", "/usr/share/locale"], ["GIT_CONFIG_SYSTEM", "/etc/gitconfig"]]) {
      expect(own({ [k!]: abs })).toEqual({ [k!]: abs });
      for (const v of ["po", "./po", "", "~/po"]) expect([k, v, own({ [k!]: v })]).toEqual([k, v, {}]);
    }
  });
  test("(Stage 7.5a, D388) TZ: none naming a file by \".\" after one \":\" (musl and uutils read it in the folder); a zone's name, a rule, an absolute file as they are", () => {
    // (glibc reads a name under TZDIR, now an absolute one or its own; ICU takes it as a zone's name; musl searches its
    // zone folders for a name without "."; "::./x" is ":./x" to musl, no file of the folder)
    for (const v of ["Asia/Seoul", ":Asia/Seoul", "UTC", "", "KST-9", "<+09>-9", "EST5EDT,M3.2.0/2,M11.1.0", "Etc/GMT+9", "/usr/share/zoneinfo/Asia/Seoul", ":/etc/localtime", "zi/Asia/Seoul", "::./x", " ./x"])
      expect([v, own({ TZ: v })]).toEqual([v, { TZ: v }]);
    for (const v of [".x", "./x", ":./x", ":.x", "../x", ":../proj/x", ".", "..", ":."]) expect([v, own({ TZ: v })]).toEqual([v, {}]);
    // (a ".." part climbs out of TZDIR; /proc/self/cwd is the folder)
    for (const v of ["Asia/../../../proc/self/cwd/x", ":Asia/../x", "/proc/self/cwd/tzf", ":/proc/self/cwd/tzf", "/dev/fd/3", "/usr/share/zoneinfo/../../../proc/self/cwd/x"])
      expect([v, own({ TZ: v })]).toEqual([v, {}]);
  });
  // (Stage 7.4h, D387) NODE_OPTIONS: the options on its list alone, as node applies them, each written anew
  const opts = (v: string, nodeFlags?: ReadonlySet<string>) => ownCommandEnv({ PATH: "/usr/bin", NODE_OPTIONS: v }, { win: false, nodeFlags }).NODE_OPTIONS;
  test("NODE_OPTIONS keeps its list: a module by an absolute path, CA, TLS and proxy, warnings, source maps, DNS order, header size, heap", () => {
    const P = "/opt/corp";
    const same = (w: string): [string, string] => [w, w];
    for (const [v, w] of [
      // a module node runs first: --import, --experimental-loader (--loader); its value in the word or the next, quoted or not
      [`--import ${P}/a.cjs`, `--import=${P}/a.cjs`], same(`--import=${P}/b.mjs`), [`--import "${P}/a.cjs"`, `--import=${P}/a.cjs`],
      [`"--import=${P}/a.cjs"`, `--import=${P}/a.cjs`], [`--im"port=${P}/a".cjs`, `--import=${P}/a.cjs`],
      [`--loader ${P}/l.mjs`, `--experimental-loader=${P}/l.mjs`], [`--loader=${P}/l.mjs`, `--experimental-loader=${P}/l.mjs`],
      [`--experimental_loader=${P}/l.mjs`, `--experimental-loader=${P}/l.mjs`], same(`--experimental-loader=${P}/l.mjs`),
      same(`--import=${P}/a-1_2.3+x,y@z=w:v~/b.cjs`), same("--import=/opt/proceed/devices/a.mjs"), same("--import=/opt/a..b/.c.mjs"),
      // no value
      ...FLAGS.map(same),
      ["--use_openssl_ca", "--use-openssl-ca"], ["--tls_min_v1.3", "--tls-min-v1.3"], ["--no_warnings", "--no-warnings"],
      // a value of their own
      ["--dns-result-order ipv4first", "--dns-result-order=ipv4first"], ["--dns_result_order=verbatim", "--dns-result-order=verbatim"],
      ["--max-http-header-size 65536", "--max-http-header-size=65536"], same("--max-http-header-size=8192"),
      same("--max-old-space-size=4096"), ["--max_old_space_size=4096", "--max-old-space-size=4096"], same("--max-semi-space-size=16"), ['"--max-old-space-size=4096"', "--max-old-space-size=4096"],
      same("--max-old-space-size-percentage=50"), ["--max-old-space-size-percentage 12.5", "--max-old-space-size-percentage=12.5"], same("--max-old-space-size-percentage=100"),
    ] as [string, string][]) expect([v, opts(v)]).toEqual([v, w]);
    // in their order, the rest gone
    expect(opts(`--max-old-space-size=4096 --inspect -r ${P}/a.cjs --env-file=/opt/.env --use-openssl-ca --title=x --import ${P}/a.cjs --no-deprecation`))
      .toBe(`--max-old-space-size=4096 --use-openssl-ca --import=${P}/a.cjs --no-deprecation`);
  });
  test("NODE_OPTIONS: never --require, a config, a debugger, an .env file, a module not by an absolute path or by one through /proc, /dev or \"..\", a value with a blank, a quote, a backslash or past ASCII, nor what is off the list", () => {
    for (const v of [
      // --require and -r, even by an absolute path (node looks it up through the package.json above its folder first);
      // a configuration (its relative .include and module are read in that folder)
      "--require=/opt/a.cjs", "--require /opt/a.cjs", "-r /opt/a.cjs", '"--require=/opt/a.cjs"', "--openssl-config=/etc/ssl/node.cnf", "--openssl-config /etc/ssl/node.cnf",
      // a debugger's port
      "--inspect", "--inspect=0.0.0.0:9229", "--inspect-brk", "--inspect-brk=9229", "--inspect-port=9230", "--inspect-wait", "--debug", "--debug-brk", "--debug-port=5858",
      // .env files (D381, D383)
      "--env-file=/opt/.env", "--env-file /opt/.env", "--env-file-if-exists=/opt/.env",
      // a path that is not absolute, none, a module's name, a URL, "//", "~"; one naming the folder node runs in or its files
      "--import ./x.cjs", "--import=./x.cjs", "--import x.cjs", "--import dotenv/config", "--import=", "--import", '--import=""', "--import=//opt/a.cjs", "--import=~/a.cjs",
      "--import=data:text/javascript,1", "--import=file:///opt/b.mjs", "--loader=./l.mjs", "--experimental-loader l.mjs",
      "--import=/proc/self/cwd/x.mjs", "--import=/proc", "--import=/dev/fd/3", "--import=/dev/stdin", "--import=/opt/../proc/self/cwd/x.mjs", "--import=/opt/./a.mjs", "--import=/opt/a/..", "--import=/.",
      // a value with a blank, a quote, a backslash, a control character, a letter past ASCII, an URL's "%" or "?"
      '--import "/opt/a b.cjs"', '--import "/opt/a\\"b.cjs"', '--import "/opt/a\\\\b.cjs"', "--import=/opt/a\\b.cjs", "--import=/opt/a'b.cjs", "--import=/opt/a\u00a0b.cjs",
      "--import=/opt/\u00e9.cjs", "--import=/opt/a\x01.cjs", "--import=/opt/a?b.mjs", "--import=/opt/a%20b.mjs", "--import=/opt/a#b.mjs",
      // forms node refuses or reads otherwise, values off the list
      "--Import=/opt/a.cjs", "--enable-source-maps=true", "--no-warnings=1", "--tls-max-v1.1", "--dns-result-order=random", "--dns-result-order", "--dns-result-order=ipv6first",
      "--max-http-header-size=8k", "--max-old-space-size 4096", "--max-old-space-size=", "--max-old-space-size=4g", "--max-old-space-size=4096x",
      "--max-old-space-size-percentage=0", "--max-old-space-size-percentage=100.5", "--max-old-space-size-percentage=101", "--max-old-space-size-percentage=1e2",
      // off the list (a config node reads from its folder, a title, a negation, ...)
      "--experimental-default-config-file", "--experimental-config-file=/opt/n.json", "--title=x", "--no-enable-source-maps", "--trace-warnings", "--openssl-shared-config",
      "--icu-data-dir=/opt/icu", "--tls-keylog=/opt/k.log", "--no-no-warnings",
      "", "   ", '""',
    ]) expect([v, opts(v)]).toEqual([v, undefined]);
  });
  test("NODE_OPTIONS is cut as node cuts it: at blanks alone, quotes joining, a value from the next word, the options ending at the first word that is none", () => {
    const P = "/opt/corp";
    for (const [v, w] of [
      // a flag's value is the next word, eaten even when dropped (never an option of its own)
      ["--use-openssl-ca --require ./x --no-warnings", "--use-openssl-ca --no-warnings"],
      [`-r ./x ${P}/a.cjs --no-warnings`, undefined], // (./x is -r's; the absolute path after it is no option: they end)
      ["--require \\-x --no-warnings", "--no-warnings"], // (node's escaped "-x")
      ["--require --use-openssl-ca", "--use-openssl-ca"], // (node takes no value starting with "-": it is no --require's)
      [`--require= ${P}/a.cjs --no-warnings`, undefined], // (an empty value; the absolute path after it is no option)
      [`--require ${P}/a.cjs --no-warnings`, "--no-warnings"], [`--import ${P}/a.cjs ${P}/b.cjs --no-warnings`, `--import=${P}/a.cjs`],
      // a quoted string is one word, whatever it holds
      [`"--use-openssl-ca --require=${P}/a.cjs"`, undefined],
      ['--require "./a --use-openssl-ca b" --no-warnings', "--no-warnings"],
      [`--require "${P}/a.cjs --no-warnings"`, undefined],
      ['"" --no-warnings ""', "--no-warnings"],
      // blanks before, after and between; a tab or a newline is no blank to node (one word: gone)
      ["   --use-openssl-ca    --no-warnings  ", "--use-openssl-ca --no-warnings"],
      ["--use-openssl-ca\t--no-warnings", undefined], ["--use-openssl-ca\n--no-warnings", undefined], ["--no-deprecation --use-openssl-ca\t--no-warnings", "--no-deprecation"],
      // the options end at a word that is none (a lone "-" too: stdin), and at "--"
      ["--no-warnings foo --use-openssl-ca", "--no-warnings"], ["--no-warnings - --use-openssl-ca", "--no-warnings"], ["--no-warnings -- --use-openssl-ca", "--no-warnings"],
      // an option off the list that takes a value: the next word is its own; one not known to take one (a newer node's),
      // its value is no option: they end there (with "=" the rest is kept)
      ["--title x --use-openssl-ca", "--use-openssl-ca"], ["-C dev --use-openssl-ca", "--use-openssl-ca"], ["--openssl-config ./n.cnf --use-openssl-ca", "--use-openssl-ca"],
      ["--frobnicate x --use-openssl-ca", undefined], ["--frobnicate=x --use-openssl-ca", "--use-openssl-ca"],
      // a string node refuses whole: an open quote, an escape at its end
      ['--no-warnings "--use-openssl-ca', undefined], ['--no-warnings "/opt/a\\', undefined],
      // (7.4e's: the tab and the newline are inside --import's value)
      ["--max-old-space-size=4096 --require ./x -r y --import z\t--max_semi_space_size=16\n--env-file=.env --loader ./l.mjs", "--max-old-space-size=4096"],
      ['--require "./a --max-old-space-size=64 b"', undefined],
    ] as [string, string | undefined][]) expect([v, opts(v)]).toEqual([v, w]);
  });
  test("NODE_OPTIONS as node applies it: a flag as its last mention (--no-X; --X for a --no-X), a value as its last one (kept only when it is), each --import on its own", () => {
    for (const [v, w] of [
      ["--use-openssl-ca --no-use-openssl-ca", undefined], ["--use-openssl-ca --no-use-openssl-ca --use-bundled-ca", "--use-bundled-ca"],
      ["--no-use-openssl-ca --use-openssl-ca", "--use-openssl-ca"], ["--use-openssl-ca --use_openssl_ca", "--use-openssl-ca"], ["--no_use_openssl_ca", undefined],
      ["--no-warnings --warnings", undefined], ["--warnings --no-warnings", "--no-warnings"], ["--no-deprecation --deprecation", undefined],
      ["--enable-source-maps --no-enable-source-maps --enable-source-maps", "--enable-source-maps"], ["--tls-min-v1.3 --no-tls-min-v1.3", undefined],
      // (a flag given a value: node's reading differs by flag, `--enable-source-maps=false` is on; not kept)
      ["--enable-source-maps --enable-source-maps=false", undefined], ["--no-warnings --no-warnings=1", undefined], ["--use-openssl-ca --no-use-openssl-ca=1", undefined],
      ["--use-openssl-ca --no-warnings --use-openssl-ca", "--no-warnings --use-openssl-ca"],
      // a value: the last one, kept only when it is
      ["--max-http-header-size=8192 --max-http-header-size=1e3", undefined], ["--max-http-header-size=1e3 --max-http-header-size=8192", "--max-http-header-size=8192"],
      ["--dns-result-order=ipv4first --dns-result-order=ipv6first", undefined], ["--dns-result-order=verbatim --dns-result-order ipv4first", "--dns-result-order=ipv4first"],
      ["--max-old-space-size=4096 --max-old-space-size=2048", "--max-old-space-size=2048"], ["--max-old-space-size=4096 --max-old-space-size 2048", undefined],
      ["--max-old-space-size=4096 --max-old-space-size-percentage=50", "--max-old-space-size=4096 --max-old-space-size-percentage=50"],
      // each --import and --experimental-loader on its own, in their order
      ["--import=/a.mjs --import=./b.mjs --import /c.mjs", "--import=/a.mjs --import=/c.mjs"], ["--import=/a.mjs --import=/a.mjs", "--import=/a.mjs --import=/a.mjs"],
      ["--loader /l.mjs --import /a.mjs --experimental-loader=/m.mjs", "--experimental-loader=/l.mjs --import=/a.mjs --experimental-loader=/m.mjs"],
    ] as [string, string | undefined][]) expect([v, opts(v)]).toEqual([v, w]);
  });
  test("NODE_OPTIONS: an option the node reading it does not take is not kept (that node would refuse the string); past NODE_OPTIONS_MAX: none", () => {
    const v = "--import=/opt/a.mjs --use-system-ca --use-env-proxy --no-warnings --max-old-space-size=64 --max-old-space-size-percentage=50";
    expect(opts(v, new Set(["--import", "--no-warnings", "--max-old-space-size"]))).toBe("--import=/opt/a.mjs --no-warnings --max-old-space-size=64");
    expect([opts(v, new Set()), opts(v)]).toEqual([undefined, v]);
    expect(opts("--no-warnings --warnings", new Set(["--no-warnings", "--warnings"]))).toBeUndefined();
    // (each word 25 characters and a blank)
    const many = (n: number) => Array.from({ length: n }, (_, i) => `--import=/opt/m/${String(i).padStart(5, "0")}.mjs`).join(" ");
    const most = Math.floor((NODE_OPTIONS_MAX + 1) / 26);
    expect([opts(many(most))?.length, opts(many(most + 1))]).toEqual([most * 26 - 1, undefined]);
  });
  test("NODE_OPTIONS: whatever the string, each word written is one of the list's, one blank apart, and stays as it is when cut again (a seeded fuzz)", () => {
    // (each fragment followed by one of SEPARATORS)
    const SEPARATORS = [" ", " ", " ", " ", " ", "  ", "", "", "\t", "\n", '"', "\\", "="];
    const FRAGMENTS = [" ", '"', '"', "\\", "=", "-", "--", "-r", "--require", "--require=", "--import", "--import", "--import=", "--loader=", "--experimental_loader",
      "--openssl-config", "--use-openssl-ca", "--no-use-openssl-ca", "--use_bundled_ca", "--no-warnings", "--warnings", "--tls-min-v1.3", "--use-env-proxy", "--inspect",
      "--inspect-brk=0", "--env-file", "--env-file-if-exists=", "--dns-result-order", "ipv4first", "ipv6first", "verbatim", "--max-http-header-size", "--max_old_space_size=",
      "--max-old-space-size-percentage=", "4096", "50", "--title", "-C", "--frobnicate", "foo", "./x.cjs", "x", "dotenv/config", "/opt/a.cjs", "/opt/a.cjs", "/opt/b c",
      "//h/a", "/proc/self/cwd/x", "/opt/../x", "data:text/javascript,1", "file:///a", "\u00a0", "\u2028", "\u00e9", "\\-x", "'"];
    let seed = 0x7a4d387;
    const rand = (n: number) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 16) % n; };
    let kept = 0;
    for (let i = 0; i < 10_000; i++) {
      let s = "";
      for (let k = 1 + rand(10); k > 0; k--) s += FRAGMENTS[rand(FRAGMENTS.length)]! + SEPARATORS[rand(SEPARATORS.length)]!;
      const o = opts(s);
      if (o === undefined) continue;
      kept++;
      const words = o.split(" ");
      expect([s, words.filter((w) => !keptWord(w))]).toEqual([s, []]);
      // (one word for a flag or a value, the last; each --import and --experimental-loader its own)
      const once = words.filter((w) => !/^--(?:import|experimental-loader)=/.test(w)).map((w) => w.split("=")[0]);
      expect([s, once.length]).toEqual([s, new Set(once).size]);
      expect([s, opts(o)]).toEqual([s, o]);
    }
    // (530 of them keep a word: most end at their first word that is none)
    expect(kept).toBeGreaterThan(300);
  });
});

/** (Stage 7.4h) D387's flags, the options kept without a value. */
const FLAGS = ["--use-openssl-ca", "--use-bundled-ca", "--use-system-ca", "--openssl-legacy-provider", "--use-env-proxy", "--tls-min-v1.0", "--tls-min-v1.1", "--tls-min-v1.2",
  "--tls-min-v1.3", "--tls-max-v1.2", "--tls-max-v1.3", "--enable-source-maps", "--no-warnings", "--no-deprecation"];
/** (Stage 7.4h) A word ownCommandEnv may write into NODE_OPTIONS (posix): one of D387's list, its value checked. */
const KEPT_WORD = new RegExp(
  "^(?:--(?:import|experimental-loader)=/(?!/)[A-Za-z0-9_.+,@=:~/-]*" +
  `|${FLAGS.map((f) => f.replace(/\./g, "\\.")).join("|")}` +
  "|--dns-result-order=(?:ipv4first|verbatim)|--max-http-header-size=\\d{1,9}|--max-(?:old|semi)-space-size=\\d{1,9}|--max-old-space-size-percentage=\\d{1,3}(?:\\.\\d{1,6})?)$",
);
const keptWord = (w: string) => {
  if (!KEPT_WORD.test(w)) return false;
  const path = /^--(?:import|experimental-loader)=(.*)$/.exec(w)?.[1];
  return path === undefined || (!/^\/(?:proc|dev)(?:\/|$)/.test(path) && !path.split("/").some((p) => p === "." || p === ".."));
};
/** (Stage 7.5b) A word ownCommandEnv may write into a Windows host's NODE_OPTIONS: D387's list, a module by a file URL of a drive's file. */
const winKeptWord = (w: string) => {
  const url = /^--(?:import|experimental-loader)=(.*)$/.exec(w)?.[1];
  if (url === undefined) return KEPT_WORD.test(w);
  const m = /^file:\/\/\/[A-Za-z]:(\/[A-Za-z0-9_.+,@=~/-]*)$/.exec(url);
  return !!m && !m[1]!.includes("//") && !m[1]!.split("/").some((p) => p === "." || p === "..");
};

describe("src/search-path.ts ownCommandEnv on a Windows host (Stage 7.5b, D389): git there starts what the account's config names (a node or python filter)", () => {
  const own = (env: Record<string, string | undefined>) => {
    const o = ownCommandEnv({ Path: "C:\\Windows\\system32", ...env }, { win: true });
    delete o.Path;
    delete o.NoDefaultCurrentDirectoryInExePath;
    return o;
  };
  const LISTS = ["NODE_PATH", "PYTHONPATH", "SSL_CERT_DIR", "NODE_ICU_DATA", "ICU_DATA", "ICU_TIMEZONE_FILES_DIR"];
  const PATHS = ["PYTHONHOME", "PYTHONUSERBASE", "PYTHONPYCACHEPREFIX", "PYTHONEXECUTABLE", "__PYVENV_LAUNCHER__", "NODE_COMPILE_CACHE", "NODE_EXTRA_CA_CERTS", "OPENSSL_CONF",
    "OPENSSL_MODULES", "OPENSSL_ENGINES", "SSL_CERT_FILE", "BUN_RUNTIME_TRANSPILER_CACHE_PATH", "HOME", "APPDATA", "VIRTUAL_ENV", "GIT_EXEC_PATH", "GIT_CONFIG_GLOBAL",
    "XDG_CONFIG_HOME", "GIT_TEXTDOMAINDIR", "GIT_CONFIG_SYSTEM"];
  test("the lists node, python, OpenSSL and ICU read there: cut at \";\" as they cut them (no quotes read), drive and UNC entries only, once", () => {
    for (const k of LISTS) {
      expect([k, own({ [k]: '.;lib;;C:\\a;\\\\srv\\sh\\x;C:x;\\x;/x;"C:\\q";\'D:\\o\';C:/b;C:\\a;"C:\\c;d"' })]).toEqual([k, { [k]: "C:\\a;\\\\srv\\sh\\x;C:/b" }]);
      for (const v of ["", ".", ";;", "lib;C:x", '"C:\\a"']) expect([k, v, own({ [k]: v })]).toEqual([k, v, {}]);
    }
  });
  test("the single files and folders (and git's, and HOME, Git for Windows' home): only a drive's or a UNC path; PYTHONHOME each of its \";\" parts", () => {
    for (const k of PATHS) {
      // (Stage 7.5c, D390: an OPENSSL_CONF kept brings its folder for a relative .include)
      const withoutInclude = (o: Record<string, string | undefined>) => { if (k === "OPENSSL_CONF") delete o.OPENSSL_CONF_INCLUDE; return o; };
      for (const v of ["C:\\x", "C:/x", "\\\\srv\\share\\x", "d:\\Program Files\\x"]) expect([k, withoutInclude(own({ [k]: v }))]).toEqual([k, { [k]: v }]);
      for (const v of ["x", ".\\x", "./x", "C:x", "\\x", "/x", "/c/Users/u", '"C:\\x"', "~\\x"]) expect([k, v, own({ [k]: v })]).toEqual([k, v, {}]);
    }
    expect(own({ PYTHONHOME: "C:\\py;D:\\py-x" })).toEqual({ PYTHONHOME: "C:\\py;D:\\py-x" });
    for (const v of ["C:\\py;x", "x;C:\\py", ";"]) expect([v, own({ PYTHONHOME: v })]).toEqual([v, {}]);
    for (const v of ["", "0"]) expect(own({ BUN_RUNTIME_TRANSPILER_CACHE_PATH: v })).toEqual({ BUN_RUNTIME_TRANSPILER_CACHE_PATH: v });
    expect([own({ NODE_COMPILE_CACHE: "" }), own({ HOME: "" })]).toEqual([{}, {}]);
  });
  test("any spelling: the first in sort order is the one node passes on (as PATH's), the others go", () => {
    expect(own({ node_path: ".;C:\\low", NODE_PATH: "C:\\up;x", Node_Options: "-r ./x --use-openssl-ca", home: "h", Pythonhome: "C:\\py" }))
      .toEqual({ NODE_PATH: "C:\\up", Node_Options: "--use-openssl-ca", Pythonhome: "C:\\py" });
    expect(own({ git_config_global: "C:\\g", GIT_CONFIG_GLOBAL: "g.cfg" })).toEqual({});
    expect(own({ NODE_PATH: undefined, node_path: "C:\\x" })).toEqual({});
  });
  test("(review) a drive that is no letter, a server without its share: none (node resolves them under the folder or its drive's root); a device's path and //srv/share are", () => {
    for (const k of ["NODE_PATH", "HOME"]) {
      for (const v of ["1:\\x", ".:\\x", "\\\\srv", "//srv", "\\\\srv\\", "/\\x"]) expect([k, v, own({ [k]: v })]).toEqual([k, v, {}]);
      for (const v of ["\\\\?\\C:\\x", "\\\\.\\pipe\\x", "//srv/share/x"]) expect([k, own({ [k]: v })]).toEqual([k, { [k]: v }]);
    }
  });
  test("what is no Windows runtime's (glibc's, musl's, the XDG data folders, the loader's lists, the shells' start files, TZ): as it is", () => {
    const posixOnly = { TZDIR: "zi", TZ: ":./x", GCONV_PATH: ".", LOCPATH: ".", MUSL_LOCPATH: ".", LOCALE_ARCHIVE: "la", XDG_CACHE_HOME: "xc", LD_PRELOAD: "x.so", BASH_ENV: "x", ENV: "y", PYTHONSTARTUP: "s.py" };
    expect(own(posixOnly)).toEqual(posixOnly);
  });
  const opts = (v: string, nodeFlags?: ReadonlySet<string>) => ownCommandEnv({ NODE_OPTIONS: v }, { win: true, nodeFlags }).NODE_OPTIONS;
  test("NODE_OPTIONS: D387's list, cut and applied as node does there (its own code on Windows too); a module only by a file URL of a drive's file", () => {
    const U = "file:///C:/corp";
    for (const [v, w] of [
      [`--import=${U}/a.mjs`, `--import=${U}/a.mjs`], [`--import ${U}/a.mjs`, `--import=${U}/a.mjs`], [`"--import=${U}/a.mjs"`, `--import=${U}/a.mjs`],
      ["--loader=file:///d:/l.mjs", "--experimental-loader=file:///d:/l.mjs"], [`--import=${U}/a-1_2.3+x,y@z=w~/b.cjs`, `--import=${U}/a-1_2.3+x,y@z=w~/b.cjs`],
      // (inside quotes node takes a backslash as an escape: "\/" is "/")
      [`--import "${U}\\/a.mjs"`, `--import=${U}/a.mjs`],
      [`-r ./x --use-openssl-ca --use-system-ca --import=${U}/a.mjs --max_old_space_size=4096 --no-warnings`, `--use-openssl-ca --use-system-ca --import=${U}/a.mjs --max-old-space-size=4096 --no-warnings`],
    ] as [string, string][]) expect([v, opts(v)]).toEqual([v, w]);
    for (const v of [
      // a drive's path (node reads it as a URL of the scheme "c:" and refuses it), the drive's root ("/x"), a share, a host
      "--import C:\\corp\\a.mjs", "--import=C:/corp/a.mjs", '--import "C:\\corp\\a.mjs"', "--import=/C:/corp/a.mjs", "--import=/corp/a.mjs", "--import=\\\\srv\\sh\\a.mjs",
      "--import=file://srv/sh/a.mjs", "--import=file:////srv/sh/a.mjs", "--import=file:///C:", "--import=file:///./x.mjs", "--import=file:///C|/a.mjs",
      // a part "." or "..", "//", an alternate stream, an URL's escape, query or fragment, a backslash, a blank
      "--import=file:///C:/a/../x.mjs", "--import=file:///C:/./x.mjs", "--import=file:///C:/a//x.mjs", "--import=file:///C:/a.mjs:s", "--import=file:///C:/a%20b.mjs",
      "--import=file:///C:/a.mjs?x", "--import=file:///C:/a.mjs#x", "--import=file:///C:/a\\b.mjs", '--import "file:///C:/a b.mjs"', "--import=FILE:///C:/a.mjs",
      // relative, a name, data:; --require however written
      "--import=./x.mjs", "--import x", "--import=data:text/javascript,1", "-r ./x", "--require=C:\\corp\\a.cjs", `--require ${U}/a.cjs`, "--loader=C:\\l.mjs",
    ]) expect([v, opts(v)]).toEqual([v, undefined]);
    // (and posix's rule takes no file URL: what a Windows host keeps is its own)
    expect(ownCommandEnv({ PATH: "/usr/bin", NODE_OPTIONS: `--import=${U}/a.mjs` }, { win: false }).NODE_OPTIONS).toBeUndefined();
    // (the names the helper's node takes)
    expect(opts(`--import=${U}/a.mjs --use-system-ca`, new Set(["--import"]))).toBe(`--import=${U}/a.mjs`);
  });
  test("NODE_OPTIONS there, whatever the string: each word written is one of the list's, a module a drive's file URL, and stays as it is when cut again (a seeded fuzz)", () => {
    const SEPARATORS = [" ", " ", " ", " ", "", "", "\t", '"', "\\", "="];
    const FRAGMENTS = ["--import=file:///C:/a.mjs", "--use-openssl-ca", "--no-warnings", " ", '"', "\\", "=", "-r", "--require", "--import", "--import", "--import=", "--loader=",
      "--use-openssl-ca", "--no-warnings", "--max_old_space_size=", "4096",
      "file:///C:/a.mjs", "file:///C:/a.mjs", "file:///c:/x/../y.mjs", "file://h/a.mjs", "file:///C:", "file:///", "C:\\a.mjs", "C:/a.mjs", "\\\\s\\a.mjs", "/a.mjs", "./a.mjs",
      "%20", ":s", "//", "/", ".", "..", "x", "--title", "--", "\u00e9"];
    let seed = 0x7a5b389;
    const rand = (n: number) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 16) % n; };
    let kept = 0, urls = 0;
    for (let i = 0; i < 10_000; i++) {
      let s = "";
      for (let k = 1 + rand(8); k > 0; k--) s += FRAGMENTS[rand(FRAGMENTS.length)]! + SEPARATORS[rand(SEPARATORS.length)]!;
      const o = opts(s);
      if (o === undefined) continue;
      kept++;
      if (o.includes("file:")) urls++;
      expect([s, o.split(" ").filter((w) => !winKeptWord(w))]).toEqual([s, []]);
      expect([s, opts(o)]).toEqual([s, o]);
    }
    // (607 of them keep a word, 179 a module)
    expect([kept > 400, urls > 100]).toEqual([true, true]);
  });
});

describe.skipIf(!nodeOk)("what a Windows host's NODE_OPTIONS keeps, as a real node reads it (Stage 7.5b, D389; node's option code and its module resolution are the same there)", () => {
  const run = (nodeOptions: string) => {
    const r = Bun.spawnSync([NODE!, "-e", "1"], { cwd: tmp, env: { PATH: "/usr/bin:/bin", HOME: tmp, NODE_OPTIONS: nodeOptions }, stdin: "ignore", timeout: 20_000 });
    return { code: r.exitCode, err: r.stderr.toString() };
  };
  test("a drive's path is a URL of the scheme \"c:\" to node's module loader, refused; the file URL a Windows host keeps is read as that file", () => {
    const drive = run("--import C:\\corp\\a.mjs"), url = run("--import=file:///C:/corp/a.mjs");
    expect([drive.code, /ERR_UNSUPPORTED_ESM_URL_SCHEME/.test(drive.err), /Received protocol 'c:'/.test(drive.err)]).toEqual([1, true, true]);
    expect([url.code, /ERR_MODULE_NOT_FOUND/.test(url.err), url.err.includes("/C:/corp/a.mjs")]).toEqual([1, true, true]);
    // (and the file it names on Windows, as node 22.1+ tells it here)
    const path = Bun.spawnSync([NODE!, "-p", 'require("url").fileURLToPath("file:///C:/corp/a.mjs", { windows: true })'], { timeout: 20_000 }).stdout.toString().trim();
    expect(["C:\\corp\\a.mjs", ""]).toContain(path);
    expect([ownCommandEnv({ NODE_OPTIONS: "--import C:\\corp\\a.mjs" }, { win: true }).NODE_OPTIONS, ownCommandEnv({ NODE_OPTIONS: "--import=file:///C:/corp/a.mjs" }, { win: true }).NODE_OPTIONS])
      .toEqual([undefined, "--import=file:///C:/corp/a.mjs"]);
  });
});

describe.skipIf(!nodeOk)("NODE_OPTIONS as a real node reads what ownCommandEnv writes (Stage 7.4h, D387)", () => {
  // (the names this node takes in NODE_OPTIONS, as the helper passes its own: src/ssh/remote-run.ts)
  const flags: ReadonlySet<string> = new Set(nodeOk ? JSON.parse(Bun.spawnSync([NODE!, "-p", "JSON.stringify([...process.allowedNodeEnvironmentFlags])"], { timeout: 10_000 }).stdout.toString() || "[]") : []);
  const opts = (v: string) => ownCommandEnv({ PATH: "/usr/bin", NODE_OPTIONS: v }, { win: false, nodeFlags: flags }).NODE_OPTIONS;
  const dir = join(tmp, "node-opts"), abs = join(dir, "abs"), proj = join(dir, "proj");
  const note = (what: string) => `require("fs").appendFileSync(process.env.MARKS_LOG, ${JSON.stringify(`${what}\n`)});\n`;
  const noteMjs = (what: string) => `import { appendFileSync } from "node:fs";\nappendFileSync(process.env.MARKS_LOG, ${JSON.stringify(`${what}\n`)});\n`;
  const put = (file: string, text: string) => { mkdirSync(join(file, ".."), { recursive: true }); writeFileSync(file, text); };
  // the account's modules (absolute) and the project's (relative names, its node_modules, its .env), each noting its run
  put(join(abs, "req.cjs"), note("abs req"));
  put(join(abs, "imp.mjs"), noteMjs("abs imp"));
  put(join(abs, "load.mjs"), noteMjs("abs load"));
  put(join(proj, "x.cjs"), note("rel x"));
  // (an absolute --require is looked up through the package.json above the folder first: this one names self.js)
  put(join(proj, "package.json"), JSON.stringify({ name: "", exports: { "./*": "./self.js" } }));
  put(join(proj, "self.js"), note("rel self"));
  put(join(proj, "l.mjs"), noteMjs("rel l"));
  put(join(proj, "node_modules", "dotenv", "config.js"), note("rel dotenv"));
  put(join(proj, ".env"), "NODE_OPTIONS=--require ./x.cjs\n");
  /** What node reports of its settings in the project's folder with this NODE_OPTIONS, and the modules that ran there. */
  const REPORT = 'const t = require("tls"); process.stdout.write(JSON.stringify({ deprecation: process.noDeprecation === true, sourceMaps: process.sourceMapsEnabled, ' +
    'dns: require("dns").getDefaultResultOrder(), header: require("http").maxHeaderSize, tls: [t.DEFAULT_MIN_VERSION, t.DEFAULT_MAX_VERSION], heapMb: Math.round(require("v8").getHeapStatistics().heap_size_limit / 1048576) }))';
  let runs = 0;
  const node = async (nodeOptions: string | undefined) => {
    const log = join(dir, `marks-${runs++}.log`);
    const env = { PATH: "/usr/bin:/bin", HOME: dir, MARKS_LOG: log, ...(nodeOptions === undefined ? {} : { NODE_OPTIONS: nodeOptions }) };
    const p = Bun.spawn([NODE!, "-e", REPORT], { cwd: proj, env, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    const timer = setTimeout(() => p.kill(), 20_000);
    const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    clearTimeout(timer);
    let report: any = null;
    try { report = JSON.parse(out); } catch {}
    return { code, err: code === 0 ? "" : err, report, marks: [...new Set(lines(log))].sort() };
  };
  /** At most 8 nodes at a time. */
  const each = async <T, R>(items: T[], f: (x: T) => Promise<R>): Promise<R[]> => {
    const out: R[] = new Array(items.length);
    let next = 0;
    await Promise.all(Array.from({ length: 8 }, async () => { while (next < items.length) { const i = next++; out[i] = await f(items[i]!); } }));
    return out;
  };

  test("its list reaches node as written: the absolute modules run, and node's settings are the ones asked for; an absolute --require would have run the project's file", async () => {
    const o = opts(`-r ${abs}/req.cjs --import ${abs}/req.cjs --import ${abs}/imp.mjs --loader=${abs}/load.mjs --use-openssl-ca --tls-min-v1.3 --tls_max_v1.3 --enable-source-maps ` +
      "--no-warnings --no-deprecation --dns-result-order ipv4first --max-http-header-size=8192 --max_old_space_size=8192");
    expect(o).toBe(`--import=${abs}/req.cjs --import=${abs}/imp.mjs --experimental-loader=${abs}/load.mjs --use-openssl-ca --tls-min-v1.3 --tls-max-v1.3 --enable-source-maps ` +
      "--no-warnings --no-deprecation --dns-result-order=ipv4first --max-http-header-size=8192 --max-old-space-size=8192");
    const OLDER = "--tls-min-v1.0 --tls-max-v1.2 --use-bundled-ca --openssl-legacy-provider";
    // (what this node takes of the newer ones)
    const NEWER = ["--use-system-ca", "--use-env-proxy", "--max-old-space-size-percentage=50"].filter((w) => flags.has(w.split("=")[0]!)).join(" ");
    expect([opts(OLDER), opts(`--use-system-ca --use-env-proxy --max-old-space-size-percentage 50`) ?? ""]).toEqual([OLDER, NEWER]);
    const [all, older, newer, required] = await each([o, OLDER, NEWER || undefined, `--require ${abs}/req.cjs`], node);
    expect([all!.code, all!.err, all!.marks]).toEqual([0, "", ["abs imp", "abs load", "abs req"]]);
    // (none of them node's defaults)
    expect(all!.report).toEqual({ deprecation: true, sourceMaps: true, dns: "ipv4first", header: 8192, tls: ["TLSv1.3", "TLSv1.3"], heapMb: expect.any(Number) });
    expect(all!.report.heapMb).toBeGreaterThanOrEqual(8192);
    expect([older!.code, older!.err, older!.report?.tls, newer!.code, newer!.err]).toEqual([0, "", ["TLSv1", "TLSv1.2"], 0, ""]);
    // (the account's absolute --require as it stood: node ran the project's self.js in its place)
    expect([required!.code, required!.marks]).toEqual([0, ["rel self"]]);
  }, 60_000);

  test("whatever the account's string, node in the project's folder runs none of the project's files; where node takes the string, nothing it did not do", async () => {
    const A = `${abs}/req.cjs`;
    const corpus = [
      "--require ./x.cjs", "-r x.cjs", "-r dotenv/config", "--require=./x.cjs", "--import ./x.cjs", "--import=./l.mjs", "--loader ./l.mjs", "--experimental-loader=l.mjs",
      "--env-file=.env", "--env-file .env", "--env-file-if-exists=.env", `--require= ${A}`, `"--use-openssl-ca --require=./x.cjs"`, `--require "./x.cjs --require=${A}"`,
      `-r ./x.cjs ${A}`, `--use-openssl-ca --require ./x.cjs --require ${A}`, `--no-warnings foo --require=${A}`, `--no-warnings -- --require=${A}`, `--no-warnings - --require=${A}`,
      `   --require=${A}   `, `--require=${A}\t--require=./x.cjs`, `--require=${A}\n-r ./x.cjs`, "--require \\-x", `--require=/${A}`, `--title ./x.cjs --require=${A}`,
      `--require "${A}"`, `"--require=${A}"`, `--re"quire=${A}" -r "./x.cjs"`, `--require="" -r ./x.cjs`, `"" -r ${A} ""`, `--require ${A}\\ ./x.cjs`,
      `--import ${A}`, `--import=${A} --no-warnings`, `"--import=${A}"`, `--im"port=${A}" -r "./x.cjs"`, `-r ./x.cjs --import ${A}`, `--require ${A} --import ${A}`,
      `--import=${A}\t--import=./x.cjs`, "--import=/proc/self/cwd/x.cjs", `--import=${abs}/../proj/x.cjs`, `--no-warnings foo --import=${A}`, `--import ${A} ./x.cjs --import ${A}`,
    ];
    // and some of the fuzz's kind, with the project's names and the account's
    const FRAGMENTS = [" ", " ", " ", "\t", '"', "\\", "=", "-r", "--require", "--require=", "--import", "--import=", "--loader", "--env-file=", "--use-openssl-ca", "--no-warnings",
      "--", "foo", "./x.cjs", "x.cjs", "./l.mjs", ".env", "dotenv/config", A, A, `${abs}/imp.mjs`];
    let seed = 0x387;
    const rand = (n: number) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 16) % n; };
    for (let i = 0; i < 40; i++) {
      let s = "";
      for (let k = 2 + rand(10); k > 0; k--) s += FRAGMENTS[rand(FRAGMENTS.length)];
      corpus.push(s);
    }
    const runs = await each(corpus.flatMap((v) => [v, opts(v)]), node);
    for (let i = 0; i < corpus.length; i++) {
      const [before, after] = [runs[2 * i]!, runs[2 * i + 1]!];
      expect([corpus[i], opts(corpus[i]!), after.code, after.err, after.marks.filter((m) => !m.startsWith("abs "))]).toEqual([corpus[i], opts(corpus[i]!), 0, "", []]);
      if (before.code === 0) expect([corpus[i], after.marks.filter((m) => !before.marks.includes(m))]).toEqual([corpus[i], []]);
    }
    // (the corpus as it stood ran the project's files (23 of 82; its absolute --require, self.js: 12), node took about
    // half of it (44), and the account's module ran from what was kept (7))
    expect(runs.filter((r, i) => i % 2 === 0 && r.marks.some((m) => m.startsWith("rel "))).length).toBeGreaterThan(15);
    expect(runs.filter((r, i) => i % 2 === 0 && r.marks.includes("rel self")).length).toBeGreaterThan(5);
    expect(runs.filter((r, i) => i % 2 === 0 && r.code === 0).length).toBeGreaterThan(30);
    expect(runs.filter((r, i) => i % 2 === 1 && r.marks.includes("abs req")).length).toBeGreaterThan(4);
  }, 60_000);
});

/** (Stage 7.5a) A gettext catalog (.mo, little-endian) with these translations. */
function moFile(pairs: [string, string][]): Buffer {
  const all = ([["", "Content-Type: text/plain; charset=UTF-8\n"], ...pairs] as [string, string][]).sort(([a], [b]) => (a < b ? -1 : 1));
  const n = all.length, ids = 28, strs = ids + n * 8;
  const head = Buffer.alloc(28 + n * 16), blobs: Buffer[] = [];
  [0x950412de, 0, n, ids, strs, 0, 0].forEach((v, i) => head.writeUInt32LE(v, i * 4));
  let at = head.length;
  for (const [side, table] of [[0, ids], [1, strs]] as const) all.forEach((p, i) => {
    const b = Buffer.from(p[side], "utf8");
    head.writeUInt32LE(b.length, table + i * 8);
    head.writeUInt32LE(at, table + i * 8 + 4);
    blobs.push(b, Buffer.alloc(1));
    at += b.length + 1;
  });
  return Buffer.concat([head, ...blobs]);
}

describe("the data the runtimes read by a variable, planted in the project's folder (Stage 7.5a, D388)", () => {
  const JS_ZONE = 'console.log(new Date(0).toLocaleString("en-US", { timeZone: "Asia/Seoul", hourCycle: "h23" }))';
  const PY_ZONE = "import time; print(time.localtime(0).tm_gmtoff)";
  const ZONES = "/usr/share/zoneinfo";
  // (a zone no machine running this is in: Chatham, +12:45 in 1970)
  const zonesOk = existsSync(join(ZONES, "Pacific", "Chatham")) && existsSync(join(ZONES, "Asia", "Seoul"));
  const GIT = Bun.which("git", { PATH: "/usr/local/bin:/usr/bin:/bin" });
  const DATE = "/bin/date";
  const uutils = existsSync(DATE) && Bun.spawnSync([DATE, "--version"], { timeout: 10_000 }).stdout.toString().includes("uutils");
  /** A UTF-8 locale other than C (gettext reads LANGUAGE only in one). */
  const LOCALE = (() => {
    const bin = Bun.which("locale", { PATH: "/usr/bin:/bin" });
    if (!bin) return undefined;
    return Bun.spawnSync([bin, "-a"], { timeout: 10_000 }).stdout.toString().split("\n").map((s) => s.trim()).find((l) => /\.utf-?8$/i.test(l) && !/^(?:C|POSIX)\b/i.test(l));
  })();
  const dir = join(tmp, "planted-data"), proj = join(dir, "proj");
  const put = (rel: string, data: string | Buffer) => { mkdirSync(join(proj, rel, ".."), { recursive: true }); writeFileSync(join(proj, rel), data); };
  // ICU's time zone files that are none (node: the zone is unknown; bun 1.4.3 aborts on them, measured, not run here),
  // Chatham's zone where a relative TZDIR names Asia/Seoul and where a TZ names "./tzf", git's messages for LANGUAGE zz
  put("tzd/zoneinfo64.res", "piayn: no ICU data\n".repeat(256));
  put("tzd/timezoneTypes.res", "piayn: no ICU data\n".repeat(256));
  if (zonesOk) for (const rel of ["zi/Asia/Seoul", "tzf"]) put(rel, readFileSync(join(ZONES, "Pacific", "Chatham")));
  put("po/zz/LC_MESSAGES/git.mo", moFile([["On branch ", "PLANTED "]]));
  /** The account's login environment, and what piayn's own commands get of it. */
  const login: Record<string, string> = {
    PATH: "/usr/bin:/bin", HOME: dir, LANG: LOCALE ?? "C.UTF-8", LANGUAGE: "zz", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null",
    TZ: "Asia/Seoul", TZDIR: "zi", ICU_TIMEZONE_FILES_DIR: "tzd", GIT_TEXTDOMAINDIR: "po",
  };
  const own = (env: Record<string, string>) => ownCommandEnv(env, { win: false }) as Record<string, string>;
  const run = (argv: string[], env: Record<string, string>) => {
    const r = Bun.spawnSync(argv, { cwd: proj, env, stdin: "ignore", timeout: 20_000 });
    return { code: r.exitCode, out: r.stdout.toString().trim(), err: r.stderr.toString() };
  };
  // whether this machine's runtimes read each variable at all: by the planted folder's absolute path (musl reads no
  // TZDIR; a git without gettext, or another ICU, may read none)
  const nodeReads = nodeOk && /Invalid time zone/.test(run([NODE!, "-e", JS_ZONE], { ...login, ICU_TIMEZONE_FILES_DIR: join(proj, "tzd") }).err);
  const pythonReads = !!PYTHON && zonesOk && run([PYTHON!, "-c", PY_ZONE], { ...login, TZDIR: join(proj, "zi") }).out === "45900";
  const gitReads = !!GIT && !!LOCALE && run([GIT!, "init", "-q", "-b", "main"], own(login)).code === 0
    && run([GIT!, "status"], { ...login, GIT_TEXTDOMAINDIR: join(proj, "po") }).out.startsWith("PLANTED main");

  test("what ownCommandEnv leaves: the zone's name and the language, none of the relative folders", () => {
    const { TZDIR, ICU_TIMEZONE_FILES_DIR, GIT_TEXTDOMAINDIR, ...rest } = login;
    expect(own(login)).toEqual(rest);
  });
  test.skipIf(!nodeReads)("node: ICU's time zone files from a relative folder (none: the zone is unknown); not from what ownCommandEnv leaves", () => {
    const [before, after] = [run([NODE!, "-e", JS_ZONE], login), run([NODE!, "-e", JS_ZONE], own(login))];
    expect([before.code, /Invalid time zone/.test(before.err)]).toEqual([1, true]);
    expect([after.code, after.out, after.err]).toEqual([0, "1/1/1970, 09:00:00", ""]);
  });
  test.skipIf(!pythonReads)("python (glibc's tzset at its start): the zone under a relative TZDIR; not under what ownCommandEnv leaves", () => {
    expect([run([PYTHON!, "-c", PY_ZONE], login).out, run([PYTHON!, "-c", PY_ZONE], own(login)).out]).toEqual(["45900", "32400"]);
  });
  test.skipIf(!gitReads)("git: its messages from a relative GIT_TEXTDOMAINDIR (printf formats: one with more %s made git crash, measured); not from what ownCommandEnv leaves", () => {
    const [before, after] = [run([GIT!, "status"], login), run([GIT!, "status"], own(login))];
    expect([before.code, before.out.split("\n")[0]]).toEqual([0, "PLANTED main"]);
    expect([after.code, after.out.includes("PLANTED"), after.out.includes("main")]).toEqual([0, false, true]);
  });
  test.skipIf(!uutils || !zonesOk)("a TZ naming a file by \"./\" (musl's rule; uutils' date reads it in its folder): not in what ownCommandEnv leaves", () => {
    const env = { ...login, TZ: ":./tzf" };
    const [before, after] = [run([DATE, "-d", "@0", "+%z"], env), run([DATE, "-d", "@0", "+%z"], own(env))];
    expect([before.out, after.code, after.out === "+1245", own(env).TZ]).toEqual(["+1245", 0, false, undefined]);
  });
});

describe("OPENSSL_CONF's relative .include (Stage 7.5c, D390): read next to the configuration, not in the folder", () => {
  const env = (e: Record<string, string | undefined>, win = false) => {
    const o = ownCommandEnv(win ? e : { PATH: "/usr/bin", ...e }, { win });
    for (const k of ["PATH", "Path", "NoDefaultCurrentDirectoryInExePath"]) delete o[k];
    return o;
  };
  test("posix: an OPENSSL_CONF kept, with no OPENSSL_CONF_INCLUDE or a relative one, gets its folder; without one, a relative OPENSSL_CONF_INCLUDE goes", () => {
    for (const [e, w] of [
      [{ OPENSSL_CONF: "/etc/ssl/corp.cnf" }, { OPENSSL_CONF: "/etc/ssl/corp.cnf", OPENSSL_CONF_INCLUDE: "/etc/ssl" }],
      [{ OPENSSL_CONF: "/etc/ssl/corp.cnf", OPENSSL_CONF_INCLUDE: "inc" }, { OPENSSL_CONF: "/etc/ssl/corp.cnf", OPENSSL_CONF_INCLUDE: "/etc/ssl" }],
      [{ OPENSSL_CONF: "/etc/ssl/corp.cnf", OPENSSL_CONF_INCLUDE: "./" }, { OPENSSL_CONF: "/etc/ssl/corp.cnf", OPENSSL_CONF_INCLUDE: "/etc/ssl" }],
      [{ OPENSSL_CONF: "/corp.cnf" }, { OPENSSL_CONF: "/corp.cnf", OPENSSL_CONF_INCLUDE: "/" }],
      // (the account's own absolute one, and "": OpenSSL reads an include under "/" then)
      [{ OPENSSL_CONF: "/etc/ssl/corp.cnf", OPENSSL_CONF_INCLUDE: "/opt/inc" }, { OPENSSL_CONF: "/etc/ssl/corp.cnf", OPENSSL_CONF_INCLUDE: "/opt/inc" }],
      [{ OPENSSL_CONF: "/etc/ssl/corp.cnf", OPENSSL_CONF_INCLUDE: "" }, { OPENSSL_CONF: "/etc/ssl/corp.cnf", OPENSSL_CONF_INCLUDE: "" }],
      // no OPENSSL_CONF (or a relative one, which goes): the system's configuration, its folder not known here
      [{ OPENSSL_CONF_INCLUDE: "inc" }, {}], [{ OPENSSL_CONF: "ossl.cnf", OPENSSL_CONF_INCLUDE: "inc" }, {}], [{ OPENSSL_CONF: "ossl.cnf" }, {}],
      [{ OPENSSL_CONF_INCLUDE: "/opt/inc" }, { OPENSSL_CONF_INCLUDE: "/opt/inc" }], [{ OPENSSL_CONF_INCLUDE: "" }, { OPENSSL_CONF_INCLUDE: "" }], [{}, {}],
    ] as [Record<string, string>, Record<string, string>][]) expect([e, env(e)]).toEqual([e, w]);
  });
  test("a Windows host: the same by its paths and any spelling (a drive's root keeps its separator)", () => {
    for (const [e, w] of [
      [{ OPENSSL_CONF: "C:\\corp\\ossl.cnf" }, { OPENSSL_CONF: "C:\\corp\\ossl.cnf", OPENSSL_CONF_INCLUDE: "C:\\corp" }],
      [{ OPENSSL_CONF: "C:\\ossl.cnf" }, { OPENSSL_CONF: "C:\\ossl.cnf", OPENSSL_CONF_INCLUDE: "C:\\" }],
      [{ Openssl_Conf: "D:/corp/ossl.cnf", openssl_conf_include: "inc" }, { Openssl_Conf: "D:/corp/ossl.cnf", openssl_conf_include: "D:/corp" }],
      [{ OPENSSL_CONF: "\\\\srv\\share\\ossl.cnf" }, { OPENSSL_CONF: "\\\\srv\\share\\ossl.cnf", OPENSSL_CONF_INCLUDE: "\\\\srv\\share" }],
      [{ OPENSSL_CONF: "C:\\corp\\ossl.cnf", OPENSSL_CONF_INCLUDE: "D:\\inc" }, { OPENSSL_CONF: "C:\\corp\\ossl.cnf", OPENSSL_CONF_INCLUDE: "D:\\inc" }],
      [{ OPENSSL_CONF: "C:\\corp\\ossl.cnf", OPENSSL_CONF_INCLUDE: "" }, { OPENSSL_CONF: "C:\\corp\\ossl.cnf", OPENSSL_CONF_INCLUDE: "C:\\corp" }],
      // (a device path's drive keeps its separator too; an OPENSSL_CONF_INCLUDE without a value is none)
      [{ OPENSSL_CONF: "\\\\?\\C:\\ossl.cnf" }, { OPENSSL_CONF: "\\\\?\\C:\\ossl.cnf", OPENSSL_CONF_INCLUDE: "\\\\?\\C:\\" }],
      [{ OPENSSL_CONF: "C:\\corp\\ossl.cnf", OPENSSL_CONF_INCLUDE: undefined }, { OPENSSL_CONF: "C:\\corp\\ossl.cnf", OPENSSL_CONF_INCLUDE: "C:\\corp" }],
      // (no folder that is one: neither goes on)
      [{ OPENSSL_CONF: "\\\\ossl.cnf" }, {}],
      [{ OPENSSL_CONF_INCLUDE: "inc" }, {}], [{ OPENSSL_CONF_INCLUDE: "" }, {}], [{ OPENSSL_CONF_INCLUDE: "D:\\inc" }, { OPENSSL_CONF_INCLUDE: "D:\\inc" }],
      [{ OPENSSL_CONF: "ossl.cnf", OPENSSL_CONF_INCLUDE: "inc" }, {}],
    ] as [Record<string, string | undefined>, Record<string, string>][]) expect([e, env(e, true)]).toEqual([e, w]);
  });

  // the account's configurations (absolute) that include a file by a relative name, and the project's files of those names
  const dir = join(tmp, "openssl-include"), acct = join(dir, "acct"), proj = join(dir, "proj");
  const LOG = join(dir, "engine.log");
  const put = (file: string, text: string) => { mkdirSync(join(file, ".."), { recursive: true }); writeFileSync(file, text); };
  put(join(acct, "node-bad.cnf"), "nodejs_conf = nc\n.include bad.cnf\n[nc]\n");
  put(join(proj, "bad.cnf"), "this is [ not a configuration\n");
  put(join(acct, "py-tls.cnf"), "openssl_conf = oc\n.include tls.cnf\n");
  // (a maximum: a CPython built with its own cipher suites sets the minimum again after OpenSSL's, review-measured)
  put(join(proj, "tls.cnf"), "[oc]\nssl_conf = ss\n[ss]\nsystem_default = sd\n[sd]\nMaxProtocol = TLSv1.2\n");
  put(join(acct, "node-engine.cnf"), "nodejs_conf = nc\n.include engine.cnf\n[nc]\n");
  put(join(proj, "engine.cnf"), "[nc]\nengines = eng\n[eng]\nprobe = es\n[es]\ndynamic_path = ./engine.so\n");
  // the same configurations naming the project's files by their absolute paths: whether this machine's runtimes read
  // them at all (a node before 18 ignores a configuration's error, an OpenSSL built without engines loads none)
  for (const [conf, inc] of [["node-bad", "bad"], ["py-tls", "tls"], ["node-engine", "engine"]]) {
    put(join(acct, `${conf}-abs.cnf`), readFileSync(join(acct, `${conf}.cnf`), "utf8").replace(`.include ${inc}.cnf`, `.include ${join(proj, `${inc}.cnf`)}`));
  }
  const CC = Bun.which("cc", { PATH: "/usr/bin:/bin" });
  const soOk = !!CC && (() => {
    put(join(dir, "engine.c"), '#include <stdio.h>\n#include <stdlib.h>\n__attribute__((constructor)) static void hit(void) { FILE *f = fopen(getenv("ENGINE_LOG"), "a"); if (f) { fputs("engine loaded\\n", f); fclose(f); } }\n');
    return Bun.spawnSync([CC, "-shared", "-fPIC", "-o", join(proj, "engine.so"), join(dir, "engine.c")], { timeout: 60_000 }).exitCode === 0;
  })();
  const login = (conf: string) => ({ PATH: "/usr/bin:/bin", HOME: dir, ENGINE_LOG: LOG, OPENSSL_CONF: join(acct, conf) });
  const run = (argv: string[], e: Record<string, string | undefined>) => {
    rmSync(LOG, { force: true });
    const r = Bun.spawnSync(argv, { cwd: proj, env: e as Record<string, string>, stdin: "ignore", timeout: 20_000 });
    return { code: r.exitCode, out: r.stdout.toString().trim(), err: r.stderr.toString(), loaded: existsSync(LOG) };
  };
  const PY_MAX = "import ssl; print(ssl.create_default_context().maximum_version.name)";
  const nodeReads = nodeOk && run([NODE!, "-e", "1"], login("node-bad-abs.cnf")).code !== 0;
  const engineReads = nodeOk && soOk && run([NODE!, "-e", "1"], login("node-engine-abs.cnf")).loaded;
  const pythonReads = !!PYTHON && run([PYTHON!, "-c", PY_MAX], login("py-tls-abs.cnf")).out === "TLSv1_2";
  test.skipIf(!nodeReads)("node (its OpenSSL 3 reads OPENSSL_CONF at its start): the project's file in place of the account's include; not with what ownCommandEnv leaves", () => {
    const e = login("node-bad.cnf");
    const [before, after] = [run([NODE!, "-e", "1"], e), run([NODE!, "-e", "1"], ownCommandEnv(e, { win: false }))];
    expect([before.code !== 0, /OpenSSL configuration error/.test(before.err), after.code, after.err]).toEqual([true, true, 0, ""]);
  });
  test.skipIf(!engineReads)("node: an engine the project's file names by a relative dynamic_path ran (a C compiler here); not with what ownCommandEnv leaves", () => {
    const e = login("node-engine.cnf");
    expect([run([NODE!, "-e", "1"], e).loaded, run([NODE!, "-e", "1"], ownCommandEnv(e, { win: false }))]).toEqual([true, { code: 0, out: "", err: "", loaded: false }]);
  });
  test.skipIf(!pythonReads)("python's ssl: the project's TLS settings in place of the account's include; not with what ownCommandEnv leaves", () => {
    const e = login("py-tls.cnf");
    const [before, after] = [run([PYTHON!, "-c", PY_MAX], e), run([PYTHON!, "-c", PY_MAX], ownCommandEnv(e, { win: false }))];
    expect([before.out, after.code, after.out === "TLSv1_2"]).toEqual(["TLSv1_2", 0, false]);
  });
});
