// What a new worktree session costs (Stage 6.8a, D364): the calls POST /api/sessions {worktree: true} makes to the
// project's backend (src/server.ts newSession: checkWorktreeSupport, then createWorktree with that check), counted and
// timed by createWorktree's stats (src/worktrees.ts) — on a local project, and on an SSH remote project over the private
// sshd (tests/helpers/sshd.ts) behind a relay that adds network delay (tests/helpers/lag-relay.ts): there each command
// is a new channel and a new helper process on the host, each file call one message to the resident file helper. The
// remote case prints its times (a file call, a command, the whole worktree with each call) for the log of the wave.
// Times are never asserted (parallel runs); the calls are. (Stage 6.8d) An SSH project's worktree after the check is one
// call to the host's file helper (worktreeAdd, src/ssh/remote-worktree.ts): its answers, table, are the steps one by
// one's (the same backend without worktreeAdd) — the worktree, a taken branch and folder, git worktree add failing,
// stash create failing (folder and branch removed).
// Run:
//   bun test tests/worktree-calls.test.ts
//   PIAYN_BENCH=1 bun test tests/worktree-calls.test.ts -t 'times'   (the host 2 x 25 ms away, Stage 7.9e)
import { afterAll, describe, expect, test } from "bun:test";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ProjectBackend } from "../src/backend.ts";
import { buildFsHelper } from "../src/fs-pool.ts";
import { hostToolEnv } from "../src/host-shell.ts";
import { ProjectRunners } from "../src/project-runner.ts";
import type { Project } from "../src/projects.ts";
import { SshHosts } from "../src/ssh/hosts.ts";
import { createSshRemote, type SshRemote } from "../src/ssh/remote.ts";
import { createSshTransport, type SshTransport } from "../src/ssh/transport.ts";
import { SSH_PATHS } from "../src/ssh/types.ts";
import { projectBranches } from "../src/branches.ts";
import { checkWorktreeSupport, createWorktree, planWorktree, previewCopy, statsText, WORKTREES_DIR, WorktreeError, type WorktreeStats } from "../src/worktrees.ts";
import { cleanEnv, TAG, tmpHome } from "./helpers/env.ts";
import { hostGitFor } from "./helpers/git.ts";
import { copyRepo, NO_AUTO_GC, withGitPath } from "./helpers/git-remote.ts";
import { lagRelay, type LagRelay } from "./helpers/lag-relay.ts";
import { poll } from "./helpers/poll.ts";
import { SSH_CONFIG_MARK, sshEnv } from "./helpers/ssh.ts";
import { privateSshd, sshdAvailable, type PrivateSshd } from "./helpers/sshd.ts";

cleanEnv();
const tmp = tmpHome("piayn-wt-calls-");
const ownGit = hostGitFor(join(tmp, "fake-home"));
/** (Stage 10.6ax) The test's git with git's own program first in PATH (macOS: not /usr/bin/git, the xcrun shim). */
const hostGit = (cwd: string, args: string[], env: Record<string, string> = {}) => ownGit(cwd, args, { PATH: withGitPath(), ...env });
mkdirSync(join(tmp, "fake-home"), { recursive: true });

/** (Stage 10.6ax) The first commit every repo() starts from, made once (three git runs a repository before). */
let template: string | undefined;
/** A project's repository: a commit, a changed tracked file, a new file, an ignored one. */
function repo(dir: string): string {
  if (!template) {
    template = join(tmp, "template");
    mkdirSync(template, { recursive: true });
    hostGit(template, ["init", "-q"]);
    writeFileSync(join(template, "a.txt"), "one\n");
    writeFileSync(join(template, ".gitignore"), "ignored.txt\n");
    hostGit(template, ["add", "-A"]);
    hostGit(template, [...NO_AUTO_GC, "commit", "-q", "-m", "first"]);
  }
  copyRepo(template, dir);
  writeFileSync(join(dir, "a.txt"), "one\ntwo\n");
  writeFileSync(join(dir, "new.txt"), "new\n");
  writeFileSync(join(dir, "ignored.txt"), "ignored\n");
  return realpathSync(dir);
}
/** What POST /api/sessions {worktree: true} does with the project's backend (src/server.ts newSession). */
async function newWorktree(b: ProjectBackend, root: string, sid: string) {
  const checked = await checkWorktreeSupport(b, root);
  return createWorktree(b, root, sid, root, { checked });
}
/** The worktree has the source's state: the changed file, the new file, not the ignored one. */
function carried(path: string) {
  expect([readFileSync(join(path, "a.txt"), "utf8"), readFileSync(join(path, "new.txt"), "utf8"), existsSync(join(path, "ignored.txt"))]).toEqual(["one\ntwo\n", "new\n", false]);
}
const names = (s: WorktreeStats) => s.calls.map((c) => c.what).sort();

/**
 * The check's table (Stage 6.8c): real repositories under `T` and the reason each gets (undefined: supported) — the
 * root, a folder inside, a plain folder, an empty .git, no commits, a linked worktree, .git a link, core.worktree
 * elsewhere, blanks and a tab in the path, a newline in it (git's answers are lines).
 */
function checkTable(T: string): [string, string | undefined][] {
  const ok = repo(join(T, "ok"));
  mkdirSync(join(ok, "sub"));
  const plain = join(T, "plain");
  mkdirSync(plain, { recursive: true });
  const empty = join(T, "empty");
  mkdirSync(join(empty, ".git"), { recursive: true }); // a .git folder git does not take for a repository
  const fresh = join(T, "fresh");
  mkdirSync(fresh, { recursive: true });
  hostGit(fresh, ["init", "-q"]);
  const linked = join(T, "linked");
  hostGit(ok, ["worktree", "add", "-q", linked]);
  const link = join(T, "link");
  mkdirSync(link, { recursive: true });
  hostGit(link, ["init", "-q", "--separate-git-dir", join(T, "link-git")]);
  rmSync(join(link, ".git"));
  symlinkSync(join(T, "link-git"), join(link, ".git")); // .git a link to a real git folder
  const moved = repo(join(T, "moved"));
  hostGit(moved, ["config", "core.worktree", plain]); // git's top level is elsewhere
  const spaced = repo(join(T, "a b\tc"));
  const lines = repo(join(T, "two\nlines")); // (git's answers are lines: a path of two)
  return [
    [ok, undefined], [join(ok, "sub"), "not_toplevel"], [plain, "not_git"], [empty, "not_git"], [fresh, "no_commits"],
    [linked, "not_main"], [link, "not_main"], [moved, "not_toplevel"], [spaced, undefined], [lines, undefined],
  ];
}
/** A check's answer in the table's words: undefined (supported, its top the folder), the reason, or what else happened. */
const answer = (c: Promise<{ top: string }>, dir: string) => c.then((x) => (x.top === dir ? undefined : `top ${x.top}`), (e) => (e instanceof WorktreeError ? String(e.params?.reason) : `threw ${e}`));

// (Stage 6.8c) one rev-parse for what three answered (--show-toplevel; --path-format=absolute --git-common-dir;
// --verify --quiet HEAD), beside the .git check
const CHECK = ["pathKind", "git rev-parse --show-toplevel --path-format=absolute --git-common-dir --verify --quiet HEAD"];
// (Stage 6.8b) the caller's check is not made again, and its top level is the source's: before, a second CHECK and a
// git rev-parse --show-toplevel of the root
const MAKE = ["git worktree prune", "git show-ref --verify", "pathKind", "git worktree add", "git stash create", "git stash apply"];
/**
 * A local project's calls: the server's bash script writes the exclude; git lists the new files and the file helper
 * copies them (Stage 10.5c, D514: before, one bash script "piayn-copy" sized them with GNU stat).
 */
const LOCAL = [...CHECK, ...MAKE, "bash piayn-exclude", "git ls-files --others", "copyInto"];
/**
 * An SSH project's: the host's file helper checks the repository in one call (Stage 6.8e; before, CHECK) and makes the
 * worktree in one (6.8d; before, MAKE, "appendExclude", "git ls-files --others", "copyNew").
 */
const REMOTE = ["worktreeCheck", "worktreeAdd"];
const count = (list: string[]) => ({ commands: list.filter((x) => x.startsWith("git ") || x.startsWith("bash ")).length, fileCalls: list.filter((x) => !x.startsWith("git ") && !x.startsWith("bash ")).length });

describe("a local project", async () => {
  const runDir = join(tmp, "run");
  mkdirSync(join(runDir, "pgids"), { recursive: true });
  const helperJs = join(runDir, "fs-helper.js");
  await buildFsHelper(helperJs, true);
  const hostHome = join(tmp, "host-home"); // (Stage 7.1l) the commands' HOME: not the real one
  mkdirSync(hostHome, { recursive: true, mode: 0o700 });
  // (Stage 10.6ax) the project's commands with git's own program first in PATH (macOS: HOST_PATH's git is the xcrun
  // shim unless Homebrew's comes first; the same git otherwise)
  const runners = new ProjectRunners({ runDir, pgids: join(runDir, "pgids"), helperJs, hostHome, hostEnv: (h) => { const e = hostToolEnv(h, {}); return { ...e, PATH: withGitPath(e.PATH) }; } });
  afterAll(() => runners.stop());

  test("a new worktree session's calls, each phase timed; the log line's text", async () => {
    const root = repo(join(tmp, "local"));
    const made = await newWorktree(runners.get({ id: "pwtcalls001", path: root }), root, "7");
    carried(made.worktree.path);
    expect(names(made.stats)).toEqual([...LOCAL].sort());
    expect([made.stats.commands, made.stats.fileCalls]).toEqual([count(LOCAL).commands, count(LOCAL).fileCalls]);
    expect(statsText(made.stats)).toMatch(new RegExp(`^checks \\d+ ms, worktree add \\d+ ms, carry \\d+ ms; ${LOCAL.length} calls: ${count(LOCAL).commands} commands, ${count(LOCAL).fileCalls} file calls$`));
  }, 30_000);

  test("the check's answers, table (Stage 6.8c: one rev-parse beside the .git check gives what three in a row gave)", async () => {
    const cases = checkTable(join(tmp, "table"));
    const got: [string, string | undefined][] = [];
    for (const [dir] of cases) got.push([dir, await answer(checkWorktreeSupport(runners.get({ id: `ptable${String(got.length).padStart(5, "0")}`, path: dir }), dir), dir)]);
    expect(got).toEqual(cases);
  }, 30_000);

  test("(Stage 6.8b) without a check passed in (a fork) it checks itself; from a session's worktree it asks git for that folder's top", async () => {
    const root = repo(join(tmp, "local-fork"));
    const b = runners.get({ id: "pwtcalls003", path: root });
    const own = await createWorktree(b, root, "9");
    expect(names(own.stats)).toEqual([...LOCAL].sort());
    const fork = await createWorktree(b, root, "10", own.worktree.path);
    carried(fork.worktree.path);
    expect([fork.worktree.source, names(fork.stats)]).toEqual([own.worktree.path, [...LOCAL, "git rev-parse --show-toplevel"].sort()]);
    // a check of another root is neither taken for this one nor counted
    const other = await checkWorktreeSupport(runners.get({ id: "pwtcalls001", path: join(tmp, "local") }), join(tmp, "local"));
    expect(names((await createWorktree(b, root, "11", root, { checked: other })).stats)).toEqual([...LOCAL].sort());
  }, 30_000);
});

/** One way of the relay's delay: a host 50 ms away with PIAYN_BENCH=1 (the times printed for a wave's log); else 2 x 5 ms
 * (Stage 7.9e: the calls and answers asserted are the same at any delay; times are never asserted). */
const LAG_MS = process.env.PIAYN_BENCH === "1" ? 25 : 5;

(sshdAvailable ? describe : describe.skip)("an SSH remote project behind a lag relay (the private sshd; 2 x 25 ms with PIAYN_BENCH=1)", () => {
  let d: PrivateSshd, relay: LagRelay, t: SshTransport, r: SshRemote;
  const list: Project[] = [];
  afterAll(async () => { r?.stop(); await t?.close(); await relay?.close(); await d?.stop(); });
  let hostId: string | undefined;
  /** The host behind the relay, connected (once for the file). */
  async function connected(): Promise<string> {
    if (hostId) return hostId;
    d = await privateSshd(tmp);
    relay = await lagRelay(d.port, LAG_MS);
    // the client reaches the sshd through the relay: its port, the host key known there too
    const config = join(d.dir, "relay_config");
    writeFileSync(config, `${SSH_CONFIG_MARK}\n${d.hostBlock.replace(/^ {2}Port \d+$/m, `  Port ${relay.port}`)}`, { mode: 0o600 });
    appendFileSync(d.knownHosts, `[127.0.0.1]:${relay.port} ${d.hostKey}\n`);
    const home = join(tmp, "home-sshd");
    mkdirSync(join(home, "spill"), { recursive: true, mode: 0o700 });
    const hosts = new SshHosts({ file: join(home, SSH_PATHS.hosts) });
    hosts.load();
    const env = sshEnv({ kind: "sshd", bin: d.bin, config });
    t = createSshTransport({ home, hosts, enabled: () => true, log: () => {}, env });
    r = createSshRemote({ transport: t, hosts, projects: { get: (id) => list.find((p) => p.id === id), listAll: () => list }, enabled: () => true, log: () => {}, spillDir: join(home, "spill"), env });
    const res = await t.resolve({ dest: d.alias });
    const id = (await hosts.add({ dest: d.alias }, { approved: res.hash, addedBy: "t" })).id;
    expect((await t.connect(id)).state).toBe("ready");
    return (hostId = id);
  }
  /** A remote project at `root` on the host (its backend). */
  const project = (id: string, root: string, host: string): ProjectBackend => {
    const p: Project = { id, path: root, name: "", color: null, createdAt: 0, lastUsed: 0, defaultModel: null, host };
    list.push(p);
    return r.get(p);
  };

  test("a new worktree session's calls and times (printed for the wave's log)", async () => {
    const id = await connected();
    const root = repo(join(d.home, "proj"));
    const b = project("pwtcalls002", root, id);
    // one of each kind of call first (the file helper started), then the worktree
    const time = async (f: () => Promise<unknown>) => { const t0 = performance.now(); await f(); return Math.round(performance.now() - t0); };
    await b.pathKind(root);
    const file = await time(() => b.pathKind(join(root, ".git")));
    const command = await time(() => b.run(["git", "--version"]));
    let made!: Awaited<ReturnType<typeof newWorktree>>;
    const total = await time(async () => { made = await newWorktree(b, root, "8"); });
    carried(made.worktree.path);
    expect(names(made.stats)).toEqual([...REMOTE].sort());
    expect([made.stats.commands, made.stats.fileCalls]).toEqual([count(REMOTE).commands, count(REMOTE).fileCalls]);
    console.log(`[worktree-calls] a host ${2 * LAG_MS} ms away: a file call ${file} ms, a command ${command} ms; a new worktree session ${total} ms (${statsText(made.stats)})\n  ${made.stats.calls.map((c) => `${c.what} ${c.ms} ms`).join("\n  ")}\n  on the host: ${(made.stats.host ?? []).map((c) => `${c.what} ${c.ms} ms`).join(", ")}`);
    // (Stage 6.8e) a fork from that worktree: its source's top level asked on the host in the same call
    const fork = await createWorktree(b, root, "9", made.worktree.path);
    carried(fork.worktree.path);
    expect([fork.worktree.source, names(fork.stats), fork.stats.host?.[0]?.what]).toEqual([made.worktree.path, [...REMOTE].sort(), "git rev-parse --show-toplevel"]);
    await expect(createWorktree(b, root, "10", join(root, "nowhere"))).rejects.toThrow(/not a folder in the project/);
  }, 120_000);

  test("(Stage 6.8e) the check's answers on the host in one call, table: the same as on this computer", async () => {
    const id = await connected();
    const cases = checkTable(join(d.home, "table"));
    const got: [string, string | undefined][] = [];
    for (const [dir] of cases) {
      const pid = `pwtable${String(got.length).padStart(4, "0")}`;
      const b = project(pid, dir, id);
      const c = checkWorktreeSupport(b, dir);
      got.push([dir, await answer(c, dir)]);
      const ok = await c.catch(() => undefined);
      if (ok) expect(names(ok.stats)).toEqual(["worktreeCheck"]);
      r.release(pid);
    }
    expect(got).toEqual(cases);
  }, 120_000);

  test("(Stage 6.8d) worktreeAdd answers as the steps one by one: the worktree, a taken branch and folder, worktree add failing, stash create failing", async () => {
    const id = await connected();
    /** The same project without worktreeAdd and worktreeCheck: the calls one by one (as before Stage 6.8d). */
    const oneByOne = (b: ProjectBackend): ProjectBackend => ({ ...b, path: b.path, batch: { ...b.batch!, worktreeAdd: undefined, worktreeCheck: undefined } });
    /** A filter the repository requires: without its smudge its checkout fails; with a failing clean its stash does. */
    const filtered = (root: string, smudge: boolean) => {
      writeFileSync(join(root, ".gitattributes"), "*.txt filter=x\n");
      hostGit(root, ["add", ".gitattributes"]);
      hostGit(root, ["commit", "-q", "-m", "attributes"]);
      for (const [k, v] of [["required", "true"], ["clean", "false"], ...(smudge ? [["smudge", "cat"]] : [])]) hostGit(root, ["config", `filter.x.${k}`, v!]);
    };
    const scenarios: [string, (root: string) => void][] = [
      ["carry", () => {}],
      ["taken", (root) => { hostGit(root, ["stash", "-u", "-q"]); hostGit(root, ["branch", "piayn/21"]); mkdirSync(join(root, WORKTREES_DIR, "21"), { recursive: true }); }],
      ["add-fails", (root) => filtered(root, false)],
      ["stash-fails", (root) => filtered(root, true)],
    ];
    const outcome = async (b: ProjectBackend, root: string) => {
      const made = await newWorktree(b, root, "21").then(
        (m) => ({ path: m.worktree.path.slice(root.length), branch: m.worktree.branch, skipped: m.skipped, files: readdirSync(m.worktree.path).sort(), calls: names(m.stats) }),
        (e) => ({ error: [e?.constructor?.name, e?.status, e?.code, String(e?.message)] }),
      );
      const wt = join(root, WORKTREES_DIR);
      return { ...made, branches: hostGit(root, ["branch", "--list", "piayn/*", "--format=%(refname:short)"]), folders: existsSync(wt) ? readdirSync(wt).sort() : [], exclude: readFileSync(join(root, ".git", "info", "exclude"), "utf8").includes("/.piayn/\n") };
    };
    const got: Record<string, unknown>[] = [];
    for (const [name, prepare] of scenarios) {
      const [one, batch] = ["one", "batch"].map((w) => { const root = repo(join(d.home, "same", `${name}-${w}`)); prepare(root); return root; });
      const [before, after] = await Promise.all([outcome(oneByOne(project(`pwtsame${name.slice(0, 4)}1`, one!, id)), one!), outcome(project(`pwtsame${name.slice(0, 4)}2`, batch!, id), batch!)]);
      for (const n of [1, 2]) r.release(`pwtsame${name.slice(0, 4)}${n}`); // (their file helpers: the host's channels are few)
      expect([name, "calls" in after ? after.calls : undefined]).toEqual([name, "calls" in after ? [...REMOTE].sort() : undefined]);
      const { calls: _a, ...b0 } = before as any, { calls: _b, ...a0 } = after as any;
      expect([name, a0]).toEqual([name, b0]);
      got.push({ name, ...a0 });
    }
    // what they were: the worktree with the carried files; the next free branch and folder; git worktree add's error
    // (the branch it made stays, as before); stash create's (folder and branch removed)
    expect(got.map((g: any) => [g.name, g.path ?? g.error?.slice(1, 3), g.branch ?? null, g.branches, g.folders])).toEqual([
      ["carry", "/.piayn/worktrees/21", "piayn/21", "piayn/21\n", ["21"]],
      ["taken", "/.piayn/worktrees/21-2", "piayn/21-2", "piayn/21\npiayn/21-2\n", ["21", "21-2"]],
      ["add-fails", [500, "worktree_failed"], null, "piayn/21\n", []],
      ["stash-fails", [500, "worktree_failed"], null, "", []],
    ]);
    expect((got[2] as any).error[3]).toStartWith("git worktree add failed: ");
    expect((got[3] as any).error[3]).toStartWith("git stash create failed: ");
  }, 120_000);

  test("(Stage 10.3c) a base other than HEAD without the carry: one worktreeAdd too, its answer the steps one by one's; the owner's fetch has the network (net: true), the other steps not", async () => {
    const id = await connected();
    const oneByOne = (b: ProjectBackend): ProjectBackend => ({ ...b, path: b.path, batch: { ...b.batch!, worktreeAdd: undefined, worktreeCheck: undefined } });
    /** a repository with a branch `other` one commit past HEAD (the same files) */
    const based = (dir: string) => {
      const root = repo(dir);
      const at = hostGit(root, ["commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", "other"]).trim();
      hostGit(root, ["update-ref", "refs/heads/other", at]);
      // an ignored env file (Stage 10.3b's copy: auto, the env rule)
      writeFileSync(join(root, ".env"), "KEY=1\n");
      appendFileSync(join(root, ".git", "info", "exclude"), ".env\n");
      return { root, at };
    };
    const got: unknown[] = [];
    for (const [w, n] of [["one", 1], ["batch", 2]] as const) {
      const { root, at } = based(join(d.home, "plan", w));
      const pid = `pwtplan000${n}`;
      const b0 = project(pid, root, id), b = w === "one" ? oneByOne(b0) : b0;
      const plan = { ...await planWorktree(b, root, { base: { kind: "ref", ref: "refs/heads/other" }, fetch: false, carry: false }), copy: { use: "auto" as const, patterns: [] } };
      // (Stage 10.4a, D490) the copy's preview on the host: the same files, by the remote fs (fileInfo, no contents)
      expect([w, await previewCopy(b, root, plan.copy)]).toEqual([w, { use: "auto", count: 1, bytes: 6, files: [{ path: ".env", size: 6 }] }]);
      const m = await createWorktree(b, root, "51", root, { checked: await checkWorktreeSupport(b, root), plan });
      expect([hostGit(m.worktree.path, ["rev-parse", "HEAD"]).trim(), readFileSync(join(m.worktree.path, "a.txt"), "utf8"), existsSync(join(m.worktree.path, "new.txt")), readFileSync(join(m.worktree.path, ".env"), "utf8")]).toEqual([at, "one\n", false, "KEY=1\n"]);
      got.push({ path: m.worktree.path.slice(root.length), branch: m.worktree.branch, skipped: m.skipped, base: m.base, copied: m.copied, files: m.copiedFiles?.map((f) => [f.path, f.size]), calls: w === "batch" ? names(m.stats) : undefined });
      // (Stage 10.8d) the sheet's branches on the host: each with its last commit's time and subject, the session's own
      // branch with the session using it (GET /api/projects/:id/branches, the same for-each-ref as on this computer)
      const bs = await projectBranches(b, root);
      expect([w, bs.local.find((x) => x.name === "piayn/51")]).toEqual([w, expect.objectContaining({ subject: "other", at: expect.any(Number), elsewhere: { where: "session", sessionId: "51" } })]);
      r.release(pid);
    }
    expect(got).toEqual([
      { path: "/.piayn/worktrees/51", branch: "piayn/51", skipped: [], base: "other", copied: { count: 1, skipped: 0 }, files: [[".env", 6]], calls: undefined },
      // (the base's commit asked of git on the server's side first: the sha the helper gets)
      { path: "/.piayn/worktrees/51", branch: "piayn/51", skipped: [], base: "other", copied: { count: 1, skipped: 0 }, files: [[".env", 6]], calls: ["git rev-parse --verify --quiet --end-of-options refs/heads/other^{commit}", ...REMOTE].sort() },
    ]);

    // the fetch: a remote at a local path on the host (no network needed, but protocol.allow=never refuses it: only a
    // run with net: true reaches it)
    const root = repo(join(d.home, "plan", "fetch")), bare = join(d.home, "plan", "origin.git"), other = join(d.home, "plan", "other");
    hostGit(join(d.home, "plan"), ["init", "-q", "--bare", bare]);
    hostGit(root, ["remote", "add", "origin", bare]);
    hostGit(root, ["push", "-q", "origin", "HEAD:refs/heads/main"]);
    hostGit(root, ["fetch", "-q", "origin"]);
    hostGit(join(d.home, "plan"), ["clone", "-q", bare, other]);
    writeFileSync(join(other, "c.txt"), "later\n");
    hostGit(other, ["add", "c.txt"]);
    hostGit(other, ["commit", "-q", "-m", "later"]);
    hostGit(other, ["push", "-q", "origin", "HEAD:refs/heads/main"]);
    const later = hostGit(other, ["rev-parse", "HEAD"]).trim();
    const b = project("pwtplanfetch", root, id);
    const plain = await b.run(["git", "fetch", "origin"], { cwd: root });
    expect([plain.code === 0, plain.stderr]).toEqual([false, expect.stringContaining("not allowed")]);
    const plan = await planWorktree(b, root, { base: { kind: "ref", ref: "refs/remotes/origin/main" }, fetch: true, carry: false });
    const m = await createWorktree(b, root, "52", root, { checked: await checkWorktreeSupport(b, root), plan });
    expect([hostGit(m.worktree.path, ["rev-parse", "HEAD"]).trim(), readFileSync(join(m.worktree.path, "c.txt"), "utf8"), m.fetched, m.base]).toEqual([later, "later\n", undefined, "origin/main"]);
    // ("env": env -u GIT_ALLOW_PROTOCOL git ... fetch, Stage 10.3s SR3 O2a — the host's login value dropped)
    expect(names(m.stats).map((x) => x.split(" ").slice(0, 2).join(" "))).toEqual(["env", "git rev-parse", ...REMOTE].sort());
    r.release("pwtplanfetch");
  }, 120_000);

  test("(Stage 6.8d) a project's worktrees one at a time on its host: a file call meanwhile is not kept waiting", async () => {
    const id = await connected();
    const root = repo(join(d.home, "turns"));
    // the stash's clean filter waits: a worktreeAdd holds one of the project's two file helpers while it runs
    writeFileSync(join(root, ".gitattributes"), "*.txt filter=slow\n");
    hostGit(root, ["add", ".gitattributes"]);
    hostGit(root, ["commit", "-q", "-m", "attributes"]);
    hostGit(root, ["config", "filter.slow.clean", `sleep 60.${TAG}`]);
    hostGit(root, ["config", "filter.slow.smudge", "cat"]);
    hostGit(root, ["config", "filter.slow.required", "true"]);
    const sleeping = () => Bun.spawnSync(["pgrep", "-xf", `sleep 60\\.${TAG}`]).stdout.toString().split("\n").filter(Boolean).map(Number);
    const b = project("pwtturns001", root, id);
    const checked = await checkWorktreeSupport(b, root);
    let settled = 0;
    const both = ["41", "42"].map((sid) => {
      const made = createWorktree(b, root, sid, root, { checked }).finally(() => { settled++; });
      made.catch(() => undefined); // (awaited below)
      return made;
    });
    await poll("a stash waiting", () => sleeping().length > 0, { ms: 10_000 });
    const first = sleeping();
    // answered while the first still waits: the second waits for its turn without a file helper (two at once held both)
    expect(await b.pathKind(root)).toBe("dir");
    expect([settled, first.every((pid) => sleeping().includes(pid)), first.length]).toEqual([0, true, 1]);
    // each filter killed fails its stash: the worktree removed, the next one's turn. (Stage 10.4x) A filter killed is
    // not looked for again: under load a SIGKILLed sleep is still listed until it runs once more, and the next look
    // killed it again while the second stash's waited out its 60 s (the test's timeout)
    const killed = new Set<number>();
    for (let i = 0; i < 2; i++) {
      const next = () => sleeping().filter((pid) => !killed.has(pid));
      await poll("a stash waiting", () => next().length > 0, { ms: 10_000 });
      for (const pid of next()) { killed.add(pid); try { process.kill(pid, "SIGKILL"); } catch {} }
    }
    expect((await Promise.allSettled(both)).map((x) => [x.status, (x as any).reason?.code])).toEqual([["rejected", "worktree_failed"], ["rejected", "worktree_failed"]]);
    expect(existsSync(join(root, WORKTREES_DIR)) ? readdirSync(join(root, WORKTREES_DIR)) : []).toEqual([]);
  }, 60_000);
});
