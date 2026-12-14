// related: whole-tree src/ bin/
// What piayn starts in a project's folder for itself finds its programs in PATH's absolute entries only (Stage 7.1m,
// D380): the server's git and /bin/sh scripts, the language servers, and what THEY start by name (git's filter
// drivers such as git-lfs, git-<sub>, a script's tar / mkdir, rust-analyzer's cargo). A login PATH with an empty entry,
// "." or a relative one ("bin") would otherwise name the project folder those run in, and a repository's own git-lfs or
// tar would run as soon as piayn showed the project (its Changes, a worktree session, a language server's install).
// - an SSH host (the fake ssh, the account's login PATH ":.:bin:..."): the Changes view (git status / diff: the lfs
//   clean filter), a worktree session made by the host's helper (git worktree add: the smudge filter; stash create),
//   a language server's install (/bin/sh: mkdir, tar) and the server's PATH — none of the repository's programs runs;
//   the user's own commands (!cmd, the bash tool) keep the login PATH as it is (D351);
// - a local project (the server's own PATH ":.:bin:..."): its commands have HOST_PATH, as before (a regression guard);
// - the private sshd on 127.0.0.1 (its account's ~/.profile puts "." first): the server's git and sh against a user
//   command, through the transport and the remote backend;
// - the helper's run mode under bun and node (src/ssh/remote-run.ts runCommand: the one place every remote command
//   is started, the worktree steps too): the server's command against the user's (`user`), no PATH or none absolute,
//   LD_LIBRARY_PATH's empty entry (glibc's loader reads it as the folder too);
// - src/search-path.ts ownCommandEnv (posix and a Windows host's rules); the local commands' fixed PATHs; and the
//   lint: only the user's own commands are marked userCommand.
// Run: bun test tests/child-path.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import ts from "typescript";
import { ghEnv } from "../src/github.ts";
import { gitSha } from "../src/version.ts";
import { HELPER_ENV } from "../src/fs-pool.ts";
import { HOST_PATH, hostToolEnv, toolEnv } from "../src/host-shell.ts";
import { git as serverGit, type RunResult } from "../src/project-runner.ts";
import { FALLBACK_PATH, ownCommandEnv } from "../src/search-path.ts";
import { buildRemoteHelper, ensureHelper, remoteRun, type HelperHost } from "../src/ssh/helper-client.ts";
import { SshHosts } from "../src/ssh/hosts.ts";
import { checkRunParams } from "../src/ssh/remote-run.ts";
import { createSshRemote, type SshRemote } from "../src/ssh/remote.ts";
import { createSshTransport, type SshTransport } from "../src/ssh/transport.ts";
import { SSH_PATHS } from "../src/ssh/types.ts";
import type { Project } from "../src/projects.ts";
import { mayName, parsed } from "./helpers/ast-cache.ts";
import { cleanEnv, ROOT, tmpHome, TREE_LINT_MS } from "./helpers/env.ts";
import { hostGitFor } from "./helpers/git.ts";
import { client, runTools, type Client } from "./helpers/http.ts";
import { lspEnv, lspFixture } from "./helpers/lsp.ts";
import { poll } from "./helpers/poll.ts";
import { startServer, TEST_PROJECT, waitLog, type Srv } from "./helpers/server.ts";
import { fakeSsh, helperRuntime, keepLoginPath, sshEnv, type FakeSsh } from "./helpers/ssh.ts";
import { localChannels, type LocalChannels } from "./helpers/ssh-helper.ts";
import { privateSshd, sshdAvailable, type PrivateSshd } from "./helpers/sshd.ts";

cleanEnv();
// the server stops before the temp folder goes (tests/ssh-remote.test.ts: its teardown runs the fake ssh)
afterAll(async () => {
  await srv?.stop(); r?.stop(); await t?.close(); await d?.stop();
  for (const ch of chans) for (const p of ch.procs) try { p.kill(9); } catch {}
});
const chans: LocalChannels[] = [];
const tmp = tmpHome("piayn-child-path-");
const home = join(tmp, "home");
const MARKS = join(tmp, "marks.log");
/**
 * (Stage 10.6b) The machine's own git-lfs, in the absolute entries: a pass-through filter of the test's (`cat`, noting
 * nothing). A real git-lfs in /usr/bin (GitHub's runner has one) turned the changed file into a pointer (numstat 3 1)
 * and failed the worktree's smudge of a file that is not one; without any, git went on without the filter.
 */
const OUTSIDE = join(tmp, "outside-bin");
mkdirSync(OUTSIDE, { recursive: true });
writeFileSync(join(OUTSIDE, "git-lfs"), "#!/bin/sh\nexec cat\n");
chmodSync(join(OUTSIDE, "git-lfs"), 0o755);
/** A login PATH with the three kinds of entry that name the folder a command runs in: empty, "." and a relative one. */
const LOGIN_PATH = `:.:bin:${OUTSIDE}:/usr/local/bin:/usr/bin:/bin`;
const RELATIVE = ["", ".", "bin"];
const hostGit = hostGitFor(join(tmp, "git-home"));
mkdirSync(join(tmp, "git-home"), { recursive: true });
const which = (name: string) => Bun.which(name, { PATH: "/usr/bin:/bin" })!;

let srv: Srv, c: Client, f: FakeSsh;
let hostId = "", pid = "", rhome = "", root = "";
let d: PrivateSshd | undefined, t: SshTransport | undefined, r: SshRemote | undefined;

/** The planted programs that ran since the last fresh(): "<name> <folder>" lines. */
const fresh = () => rmSync(MARKS, { force: true });
const marks = () => (existsSync(MARKS) ? readFileSync(MARKS, "utf8").split("\n").filter(Boolean) : []);
/** A program `name` in `dir` that notes its run in MARKS, then does the real one's work (exec `real`) or a filter's (cat). */
function plant(dir: string, name: string, real?: string) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), `#!/bin/sh\necho "${name} $PWD" >> '${MARKS}'\n${real ? `exec '${real}' "$@"` : "exec cat"}\n`);
  chmodSync(join(dir, name), 0o755);
}
/** A repository whose *.dat files go through the lfs filter, a changed one, and the planted programs at its top and in bin/. */
function repo(dir: string): string {
  mkdirSync(dir, { recursive: true });
  hostGit(dir, ["init", "-q"]);
  writeFileSync(join(dir, ".gitattributes"), "*.dat filter=lfs\n");
  writeFileSync(join(dir, "data.dat"), "one\n");
  for (const at of [dir, join(dir, "bin")]) { plant(at, "git-lfs"); plant(at, "tar", which("tar")); plant(at, "mkdir", which("mkdir")); }
  hostGit(dir, ["add", "-A"]);
  hostGit(dir, ["commit", "-q", "-m", "first"]);
  writeFileSync(join(dir, "data.dat"), "two\n"); // changed: status and diff run the clean filter on it
  return dir;
}
/** git-lfs's own config (what `git lfs install` writes, without its filter-process and required): in a ~/.gitconfig. */
const LFS_CONFIG = '[filter "lfs"]\n\tclean = git-lfs clean -- %f\n\tsmudge = git-lfs smudge -- %f\n';
const absoluteOnly = (path: string) => path.split(":").every((e) => e.startsWith("/"));

beforeAll(async () => {
  f = fakeSsh(tmp, { path: LOGIN_PATH, config: `Host devbox\n  HostName 192.0.2.91\n  IdentityFile ${join(tmp, "no-such-key")}\n  UserKnownHostsFile ${join(tmp, "no-such-kh")}\n` });
  rhome = f.remoteHome("192.0.2.91");
  keepLoginPath(rhome, LOGIN_PATH); // (Stage 10.6e: macOS' /etc/profile would put /etc/paths first, a real git-lfs before OUTSIDE's)
  writeFileSync(join(rhome, ".gitconfig"), LFS_CONFIG);
  root = repo(join(rhome, "proj"));
  // the local project: the same repository, its filter in its own config (a local git reads no global one)
  const ws = repo(join(home, "workspace"));
  hostGit(ws, ["config", "filter.lfs.clean", "git-lfs clean -- %f"]);
  hostGit(ws, ["config", "filter.lfs.smudge", "git-lfs smudge -- %f"]);
  // code mode off: the stub model calls lsp directly; the server's own PATH has the relative entries too
  srv = await startServer({ home, env: { ...sshEnv(f), ...lspEnv(lspFixture(tmp)), PATH: LOGIN_PATH }, seedProject: true, args: ["--code-mode", "off"] });
  c = client(srv.base);
  expect((await c.post("/api/extensions", { id: "ssh", on: true })).status).toBe(200);
  const res = await c.post("/api/ssh/resolve", { dest: "devbox" });
  const add = await c.post("/api/ssh/hosts", { dest: "devbox", expect: res.j.hash });
  expect(add.status).toBe(201);
  hostId = add.j.id;
  await poll("the host ready", async () => (await c.get("/api/ssh")).j.hosts.find((h: any) => h.id === hostId)?.state === "ready", { ms: 30_000 });
  const p = await c.post("/api/projects", { host: hostId, path: root });
  expect(p.status).toBe(201);
  pid = p.j.id;
}, 60_000);

describe("an SSH host whose login PATH has empty, \".\" and relative entries", () => {
  let sid = "";
  test("the Changes view: git's lfs filter is not the repository's git-lfs", async () => {
    fresh();
    sid = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    const ch = await c.get(`/api/sessions/${sid}/changes`);
    expect([ch.status, ch.j.files?.map((x: any) => [x.path, x.status])]).toEqual([200, [["data.dat", "M"]]]);
    const diff = await c.get(`/api/sessions/${sid}/changes/diff?path=data.dat`);
    expect(diff.status).toBe(200);
    expect(marks()).toEqual([]);
  }, 30_000);

  test("a worktree session made by the host's helper: git worktree add and stash create run no planted program", async () => {
    fresh();
    const w = await c.post("/api/sessions", { projectId: pid, worktree: true });
    expect(w.status).toBe(201);
    const wsid = String(w.j.id);
    await waitLog(srv, new RegExp(`session ${wsid} created in a worktree on branch piayn/${wsid}`));
    expect(existsSync(join(root, ".piayn", "worktrees", wsid, "data.dat"))).toBe(true);
    expect(marks()).toEqual([]);
    expect((await c.post(`/api/sessions/${wsid}/delete`, {})).status).toBe(200);
  }, 60_000);

  test("a language server: its install's /bin/sh finds mkdir and tar outside the project; the server's PATH has absolute entries only", async () => {
    fresh();
    writeFileSync(join(root, "r.ts"), "export function hello() {}\n");
    const [s] = await runTools(c, sid, `STUB_TOOL:lsp ${JSON.stringify({ action: "symbols", path: "r.ts" })}`);
    expect([s.status, s.output]).toEqual(["done", "function hello  (line 1)"]);
    expect(marks()).toEqual([]);
    const st = JSON.parse(readFileSync(join(root, ".fake-lsp-state.json"), "utf8"));
    expect([st.cwd, absoluteOnly(st.env.PATH), st.env.PATH.split(":").filter((e: string) => RELATIVE.includes(e))]).toEqual([root, true, []]);
  }, 60_000);

  // (a background task on an SSH host (Stage 12.3m) gets the login environment as given: tests/ssh-remote.test.ts; its userCommand is the lint's)
  test("the user's own commands keep the login PATH as it is (D351): !cmd and the bash tool", async () => {
    const sh = await c.post(`/api/sessions/${sid}/shell`, { command: 'printf "%s" "$PATH"' });
    expect(sh.status).toBe(202);
    const done = await poll("the ! command", async () => ((await c.get(`/api/sessions/${sid}/state`)).j.items ?? []).find((x: any) => x.type === "shell" && x.status !== "running"), { ms: 15_000 });
    expect(String(done.output).startsWith(LOGIN_PATH)).toBe(true);
    const [b] = await runTools(c, sid, 'STUB_BASH:printf "%s" "$PATH"');
    expect([b.status, String(b.output).startsWith(LOGIN_PATH)]).toEqual(["done", true]);
  }, 30_000);
});

describe("a local project (the server's own PATH has the relative entries)", () => {
  test("its Changes view and its !cmd: HOST_PATH, none of the repository's programs", async () => {
    fresh();
    const sid = String((await c.post("/api/sessions", { projectId: TEST_PROJECT })).j.id);
    const ch = await c.get(`/api/sessions/${sid}/changes`);
    expect([ch.status, ch.j.files?.map((x: any) => [x.path, x.status])]).toEqual([200, [["data.dat", "M"]]]);
    const sh = await c.post(`/api/sessions/${sid}/shell`, { command: 'printf "%s" "$PATH"' });
    expect(sh.status).toBe(202);
    const done = await poll("the ! command", async () => ((await c.get(`/api/sessions/${sid}/state`)).j.items ?? []).find((x: any) => x.type === "shell" && x.status !== "running"), { ms: 15_000 });
    expect(absoluteOnly(String(done.output))).toBe(true);
    expect(marks()).toEqual([]);
  }, 30_000);
});

(sshdAvailable ? describe : describe.skip)("the private sshd on 127.0.0.1 (the account's ~/.profile puts \".\" first)", () => {
  const list: Project[] = [];
  test("the server's git and /bin/sh: absolute entries only; a user command: the login PATH", async () => {
    fresh();
    d = await privateSshd(tmp);
    writeFileSync(join(d.home, ".profile"), `PATH=".:${OUTSIDE}:$PATH"; export PATH\n`);
    writeFileSync(join(d.home, ".gitconfig"), LFS_CONFIG);
    const proot = repo(join(d.home, "proj"));
    const shome = join(tmp, "home-sshd");
    mkdirSync(join(shome, "spill"), { recursive: true, mode: 0o700 });
    const hosts = new SshHosts({ file: join(shome, SSH_PATHS.hosts) });
    hosts.load();
    const env = sshEnv(d);
    t = createSshTransport({ home: shome, hosts, enabled: () => true, log: () => {}, env });
    r = createSshRemote({ transport: t, hosts, projects: { get: (id) => list.find((p) => p.id === id), listAll: () => list }, enabled: () => true, log: () => {}, spillDir: join(shome, "spill"), env });
    const res = await t.resolve({ dest: d.alias });
    const id = (await hosts.add({ dest: d.alias }, { approved: res.hash, addedBy: "t" })).id;
    expect((await t.connect(id)).state).toBe("ready");
    const p: Project = { id: "pchildpath01", path: proot, name: "", color: null, createdAt: 0, lastUsed: 0, defaultModel: null, host: id };
    list.push(p);
    const b = r.get(p);
    const diff: RunResult = await serverGit(b, proot, ["diff", "HEAD", "--numstat"]);
    expect([diff.code, diff.stdout, marks()]).toEqual([0, "1\t1\tdata.dat\n", []]);
    const own = await b.run(["/bin/sh", "-c", 'printf "%s" "$PATH"']);
    expect([own.code, absoluteOnly(own.stdout)]).toEqual([0, true]);
    const user = await b.run(["/bin/sh", "-c", 'printf "%s" "$PATH"'], { userCommand: true });
    expect(user.stdout.startsWith(".:")).toBe(true);
    expect(marks()).toEqual([]);
  }, 60_000);
});

const NODE = Bun.which("node") ?? undefined;
const RUNTIMES = ["/usr/local/bin/bun", ...(NODE && /^\/[A-Za-z0-9/._+-]+$/.test(NODE) ? [NODE] : [])];
describe("the helper's run mode (src/ssh/remote-run.ts runCommand): the server's command against the user's", () => {
  let bundle: Awaited<ReturnType<typeof buildRemoteHelper>>;
  beforeAll(async () => { bundle = await buildRemoteHelper(true); });
  for (const rt of RUNTIMES) {
    const name = rt.includes("bun") ? "bun" : "node";
    test(`(${name}) PATH's absolute entries only, for the command and what it starts by name; \`user\`: as it is`, async () => {
      fresh();
      const hhome = join(tmp, `helper-${name}`);
      mkdirSync(hhome, { recursive: true });
      const ch = localChannels(hhome);
      chans.push(ch);
      const h: HelperHost = { open: ch.open, family: "posix", runtime: helperRuntime(rt), bundle, serverId: "srv-childpath", host: "h0123456789" };
      await ensureHelper(h);
      const dir = join(hhome, "proj");
      plant(dir, "tar", which("tar"));
      const sh = (script: string, env: Record<string, string>, more: { userCommand?: boolean } = {}) => remoteRun(h, dir, ["/bin/sh", "-c", script], { env, ...more });
      const path = 'printf "%s" "$PATH"';
      expect((await sh(path, { PATH: LOGIN_PATH })).stdout).toBe(`${OUTSIDE}:/usr/local/bin:/usr/bin:/bin`);
      expect((await sh(path, { PATH: LOGIN_PATH }, { userCommand: true })).stdout).toBe(LOGIN_PATH);
      // none absolute, or no PATH at all: /usr/bin:/bin (an empty PATH is the folder; bash's own default ends in ".")
      expect((await sh(path, { PATH: ".:bin:" })).stdout).toBe(FALLBACK_PATH);
      expect((await remoteRun(h, dir, ["/bin/bash", "-c", path], { env: { LANG: "C" } })).stdout).toBe(FALLBACK_PATH);
      // a script's program by name: the host's, not the folder's; the loader's library list: no empty entry
      expect((await sh("tar --version >/dev/null && echo ok", { PATH: LOGIN_PATH })).stdout).toBe("ok\n");
      expect((await sh('printf "%s" "${LD_LIBRARY_PATH-unset}"', { PATH: LOGIN_PATH, LD_LIBRARY_PATH: ":/opt/x/lib" })).stdout).toBe("/opt/x/lib");
      expect((await sh('printf "%s" "${LD_LIBRARY_PATH-unset}"', { PATH: LOGIN_PATH, LD_LIBRARY_PATH: ":/opt/x/lib" }, { userCommand: true })).stdout).toBe(":/opt/x/lib");
      expect(marks()).toEqual([]);
      // the user's: the folder's, as the account's own shell would find it
      expect((await sh("tar --version >/dev/null && echo ok", { PATH: LOGIN_PATH }, { userCommand: true })).stdout).toBe("ok\n");
      expect(marks()).toEqual([`tar ${dir}`]);
    }, 30_000);
  }
  test("the params: `user` a boolean (the server sets it from RunOptions.userCommand only)", () => {
    const p = { argv: ["true"], cwd: [], root: "/r", stdin: false, timeoutMs: 1000, maxBytes: 10, keepTail: false, nonce: "0123456789abcdef", serverId: "s", host: "h0123456789" };
    expect([checkRunParams(p), checkRunParams({ ...p, user: false }), checkRunParams({ ...p, user: true }), checkRunParams({ ...p, user: "yes" })].map((x: any) => (x.ok ? x.value.user ?? "none" : x.message)))
      .toEqual(["none", "none", true, "bad parameters"]);
  });
});

describe("src/search-path.ts ownCommandEnv: the environment of what piayn starts for itself", () => {
  test("posix: PATH's absolute entries once, in their order; none, or no PATH: /usr/bin:/bin; the rest as it is", () => {
    const env = { PATH: ":.:bin:/a:/b::/a:x/y", HOME: "/h", X: undefined };
    expect(ownCommandEnv(env, { win: false })).toEqual({ PATH: "/a:/b", HOME: "/h", X: undefined });
    expect(env.PATH).toBe(":.:bin:/a:/b::/a:x/y"); // (a copy)
    for (const PATH of ["", ".", "::", "bin:x"]) expect(ownCommandEnv({ PATH }, { win: false })).toEqual({ PATH: FALLBACK_PATH });
    expect(ownCommandEnv({ LANG: "C" }, { win: false })).toEqual({ LANG: "C", PATH: FALLBACK_PATH });
  });
  test("posix: the loader's lists keep their absolute entries; git's paths only when absolute; no shell start file", () => {
    // (glibc reads an empty LD_LIBRARY_PATH entry as the folder; LD_PRELOAD's entries may be blank-separated)
    expect(ownCommandEnv({
      PATH: "/a", LD_LIBRARY_PATH: ":/opt/x/lib:lib", LD_PRELOAD: "libx.so ./y.so:/z.so", LD_AUDIT: "a.so", DYLD_LIBRARY_PATH: ".", DYLD_FALLBACK_LIBRARY_PATH: "/f",
      DYLD_INSERT_LIBRARIES: "i.dylib:/i.dylib", GIT_EXEC_PATH: "libexec/git-core", GIT_CONFIG_GLOBAL: "/g", XDG_CONFIG_HOME: ".config", BASH_ENV: "/home/u/.bashrc", ENV: "/home/u/.shrc",
    }, { win: false })).toEqual({ PATH: "/a", LD_LIBRARY_PATH: "/opt/x/lib", LD_PRELOAD: "/z.so", DYLD_FALLBACK_LIBRARY_PATH: "/f", DYLD_INSERT_LIBRARIES: "/i.dylib", GIT_CONFIG_GLOBAL: "/g" });
    expect(ownCommandEnv({ PATH: "/a", GIT_EXEC_PATH: "/usr/lib/git-core", XDG_CONFIG_HOME: "/h/.config" }, { win: false })).toEqual({ PATH: "/a", GIT_EXEC_PATH: "/usr/lib/git-core", XDG_CONFIG_HOME: "/h/.config" });
  });
  test("a Windows host: libuv's cut of PATH, drive and UNC folders only, the spelling node passes on; never the folder first", () => {
    const NO_CWD = { NoDefaultCurrentDirectoryInExePath: "1" };
    // (an entry holding ";" or a quote goes: Git for Windows and MSYS2 split PATH at ";" without reading quotes)
    const raw = 'C:\\Windows\\system32;.;bin;;C:x;\\x;"C:\\a;b";\'D:\\q\';D:/tools;\\\\srv\\share\\bin;"C:\\a"b;c"';
    expect(ownCommandEnv({ Path: raw, X: "1" }, { win: true })).toEqual({ Path: "C:\\Windows\\system32;D:\\q;D:/tools;\\\\srv\\share\\bin", X: "1", ...NO_CWD });
    // two spellings: node passes the first in sort order on (remote-run.ts pathOf); the other goes
    expect(ownCommandEnv({ Path: "C:\\one", PATH: ".;C:\\two" }, { win: true })).toEqual({ PATH: "C:\\two", ...NO_CWD });
    expect(ownCommandEnv({ Path: ".;bin" }, { win: true })).toEqual({ Path: "", ...NO_CWD });
    // none: the helper's own (libuv would copy it in as it is), cut the same way
    expect(ownCommandEnv({ X: "1" }, { win: true, parentPath: ".;C:\\p" })).toEqual({ X: "1", PATH: "C:\\p", ...NO_CWD });
    expect(ownCommandEnv({ X: "1" }, { win: true })).toEqual({ X: "1", PATH: "", ...NO_CWD });
  });
  test("a local project's commands, file helpers and tool environment: fixed PATHs of absolute entries", () => {
    for (const p of [HOST_PATH, hostToolEnv("/h", { PATH: LOGIN_PATH }).PATH!, toolEnv("/h").PATH!, HELPER_ENV.PATH!]) expect(p.split(":").every((e) => e.startsWith("/"))).toBe(true);
    expect(hostToolEnv("/h", { PATH: LOGIN_PATH }).PATH).toBe(HOST_PATH);
  });
});

// (Stage 7.1n) What the server runs on this computer outside a project: its own checkout's git (src/version.ts gitSha,
// with the server's PATH: a systemd unit's is the shell's that installed it) and gh (src/github.ts ghEnv, in
// data/run/gh, its own git children too) take PATH's absolute entries as everything else here.
describe("the server's own git and gh on this computer (Stage 7.1n)", () => {
  test("version's git rev-parse in piayn's checkout: git from PATH's absolute entries, never the checkout's own", () => {
    fresh();
    const co = join(tmp, "checkout");
    mkdirSync(co, { recursive: true });
    hostGit(co, ["init", "-q"]);
    writeFileSync(join(co, "f"), "x\n");
    hostGit(co, ["add", "-A"]);
    hostGit(co, ["commit", "-q", "-m", "c"]);
    const real = hostGit(co, ["rev-parse", "--short", "HEAD"]).trim();
    writeFileSync(join(co, "git"), `#!/bin/sh\necho "git $PWD" >> '${MARKS}'\necho abcdef1\n`);
    chmodSync(join(co, "git"), 0o755);
    const was = process.env.PATH;
    let sha: string | undefined;
    try { process.env.PATH = `.:${dirname(which("git"))}`; sha = gitSha(co); } finally { process.env.PATH = was; }
    expect([sha, marks()]).toEqual([real, []]);
  });
  test("gh's environment: PATH's absolute entries (none: /usr/bin:/bin)", () => {
    expect([ghEnv({ PATH: ":.:bin:/usr/bin:/bin" }).PATH, ghEnv({ HOME: "/h" }).PATH]).toEqual(["/usr/bin:/bin", FALLBACK_PATH]);
  });
});

// (Stage 10.6bb) The two lints below read src/ (and bin/) through tests/helpers/ast-cache.ts: one parse per file for
// both, and none for a file whose text holds none of the names a lint looks for (the cut is sound: mayName).
/** The spawns in `root`'s src/ and bin/ that name a program without a folder, as "<file>:<line>". */
function bareSpawns(root: string): string[] {
  const SPAWNS = new Set(["spawn", "spawnSync", "execFile", "execFileSync"]);
  const bare = (n: ts.Node | undefined) => !!n && (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) && !n.text.startsWith("/");
  const found: string[] = [];
  for (const dir of ["src", "bin"]) for (const f of new Bun.Glob("**/*.{ts,mjs,js}").scanSync({ cwd: join(root, dir) })) {
    const text = readFileSync(join(root, dir, f), "utf8");
    if (!mayName(text, ["spawn", "execFile"])) continue; // (spawnSync and execFileSync hold them)
    const src = parsed(`${dir}/${f}`, text);
    const walk = (n: ts.Node) => {
      if (ts.isCallExpression(n)) {
        const callee = n.expression, name = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : "";
        const a = n.arguments[0];
        if (SPAWNS.has(name) && (bare(a) || (a && ts.isArrayLiteralExpression(a) && bare(a.elements[0])))) found.push(`${dir}/${f}:${src.getLineAndCharacterOfPosition(n.getStart()).line + 1}`);
      }
      ts.forEachChild(n, walk);
    };
    walk(src);
  }
  return found.sort();
}

/** The src/ files of `root` that mark a command userCommand (`marked`) and those that name userCommand at all (`named`). */
function userCommandFiles(root: string): { marked: string[]; named: string[] } {
  // (the code's own: TypeScript's parser, so a comment that names it is not a use)
  const marked = new Set<string>(), named = new Set<string>();
  for (const f of new Bun.Glob("**/*.ts").scanSync({ cwd: join(root, "src") })) {
    const text = readFileSync(join(root, "src", f), "utf8");
    if (!mayName(text, ["userCommand"])) continue;
    const walk = (n: ts.Node) => {
      if (ts.isIdentifier(n) && n.text === "userCommand") named.add(`src/${f}`);
      if (ts.isPropertyAssignment(n) && ts.isIdentifier(n.name) && n.name.text === "userCommand" && n.initializer.kind !== ts.SyntaxKind.FalseKeyword) marked.add(`src/${f}`);
      if (ts.isShorthandPropertyAssignment(n) && n.name.text === "userCommand") marked.add(`src/${f}`);
      ts.forEachChild(n, walk);
    };
    walk(parsed(`src/${f}`, text));
  }
  return { marked: [...marked].sort(), named: [...named].sort() };
}

test("(Stage 10.6bb) over a tree the two lints still find what the cut before parsing must not skip (a \\u escape too)", () => {
  const root = join(tmp, "lint-tree");
  mkdirSync(join(root, "src", "sub"), { recursive: true });
  mkdirSync(join(root, "bin"), { recursive: true });
  writeFileSync(join(root, "src", "a.ts"), 'import { spawnSync } from "node:child_process";\nspawnSync("git", ["status"]);\n');
  writeFileSync(join(root, "src", "sub", "b.ts"), 'cp.execFile(`ls`, []);\nBun.spawn(["/bin/sh", "-c", "x"]);\nchild.spawn(["git"]);\n');
  writeFileSync(join(root, "src", "c.ts"), '// a comment\nsp\\u0061wn("git");\nrun({ cmd, userComm\\u0061nd: true });\n');
  writeFileSync(join(root, "src", "d.ts"), "const o = { userCommand: false };\nrun({ userCommand });\n// userCommand: true\n");
  writeFileSync(join(root, "src", "e.ts"), "type O = { userCommand?: boolean };\n");
  writeFileSync(join(root, "src", "none.ts"), 'run("git");\n');
  writeFileSync(join(root, "bin", "p.ts"), 'execFileSync("node", ["-v"]);\n');
  expect(bareSpawns(root)).toEqual(["bin/p.ts:1", "src/a.ts:2", "src/c.ts:2", "src/sub/b.ts:1", "src/sub/b.ts:3"]);
  expect(userCommandFiles(root)).toEqual({ marked: ["src/c.ts", "src/d.ts"], named: ["src/c.ts", "src/d.ts", "src/e.ts"] });
}, TREE_LINT_MS);

test("lint: piayn's own spawns in src/ and bin/ never name a program without a folder (an absolute path, or one found in PATH's absolute entries)", () => {
  expect(bareSpawns(ROOT)).toEqual([]);
}, TREE_LINT_MS);

// A new place that marks a command the user's must be one (D351): a server's own command left unmarked is the safe side.
test("lint: only the user's own commands keep the login PATH (userCommand: !cmd, a goal's check, a background task, the bash tool)", () => {
  const { marked, named } = userCommandFiles(ROOT);
  // (src/worktrees.ts, Stage 10.3a, D485: the owner's fetch before a new worktree, a user command's git)
  expect(marked).toEqual(["src/features/background.ts", "src/features/shell.ts", "src/server.ts", "src/ssh/remote.ts", "src/worktrees.ts"]);
  // and the plumbing alone besides them: the options' types and the run params (src/ssh/helper-client.ts runParams)
  expect(named).toEqual(["src/backend.ts", "src/features/background.ts", "src/features/shell.ts", "src/project-runner.ts", "src/server.ts", "src/ssh/helper-client.ts", "src/ssh/remote.ts", "src/worktrees.ts"]);
}, TREE_LINT_MS);
