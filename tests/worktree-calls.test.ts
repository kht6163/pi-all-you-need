// What a new worktree session costs (Stage 6.8a, D364): the calls POST /api/sessions {worktree: true} makes to the
// project's backend (src/server.ts newSession: checkWorktreeSupport, then createWorktree with that check), counted and
// timed by createWorktree's stats (src/worktrees.ts) — on a local project, and on an SSH remote project over the private
// sshd (tests/helpers/sshd.ts) behind a relay that adds network delay (tests/helpers/lag-relay.ts): there each command
// is a new channel and a new helper process on the host, each file call one message to the resident file helper. The
// remote case prints its times (a file call, a command, the whole worktree with each call) for the log of the wave.
// Times are never asserted (parallel runs); the calls are.
// Run:
//   bun test tests/worktree-calls.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ProjectBackend } from "../src/backend.ts";
import { buildFsHelper } from "../src/fs-pool.ts";
import { ProjectRunners } from "../src/project-runner.ts";
import type { Project } from "../src/projects.ts";
import { SshHosts } from "../src/ssh/hosts.ts";
import { createSshRemote, type SshRemote } from "../src/ssh/remote.ts";
import { createSshTransport, type SshTransport } from "../src/ssh/transport.ts";
import { SSH_PATHS } from "../src/ssh/types.ts";
import { checkWorktreeSupport, createWorktree, statsText, WorktreeError, type WorktreeStats } from "../src/worktrees.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { hostGitFor } from "./helpers/git.ts";
import { lagRelay, type LagRelay } from "./helpers/lag-relay.ts";
import { SSH_CONFIG_MARK, sshEnv } from "./helpers/ssh.ts";
import { privateSshd, sshdAvailable, type PrivateSshd } from "./helpers/sshd.ts";

cleanEnv();
const tmp = tmpHome("piayn-wt-calls-");
const hostGit = hostGitFor(join(tmp, "fake-home"));
mkdirSync(join(tmp, "fake-home"), { recursive: true });

/** A project's repository: a commit, a changed tracked file, a new file, an ignored one. */
function repo(dir: string): string {
  mkdirSync(dir, { recursive: true });
  hostGit(dir, ["init", "-q"]);
  writeFileSync(join(dir, "a.txt"), "one\n");
  writeFileSync(join(dir, ".gitignore"), "ignored.txt\n");
  hostGit(dir, ["add", "-A"]);
  hostGit(dir, ["commit", "-q", "-m", "first"]);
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

// (Stage 6.8c) one rev-parse for what three answered (--show-toplevel; --path-format=absolute --git-common-dir;
// --verify --quiet HEAD), beside the .git check
const CHECK = ["pathKind", "git rev-parse --show-toplevel --path-format=absolute --git-common-dir --verify --quiet HEAD"];
// (Stage 6.8b) the caller's check is not made again, and its top level is the source's: before, a second CHECK and a
// git rev-parse --show-toplevel of the root
const MAKE = ["git worktree prune", "git show-ref --verify", "pathKind", "git worktree add", "git stash create", "git stash apply"];
/** A local project's calls: the server's bash scripts write the exclude and copy the new files. */
const LOCAL = [...CHECK, ...MAKE, "bash piayn-exclude", "bash piayn-copy"];
/** An SSH project's: the host's file helper writes the exclude and copies the new files git lists. */
const REMOTE = [...CHECK, ...MAKE, "appendExclude", "git ls-files --others", "copyNew"];
const count = (list: string[]) => ({ commands: list.filter((x) => x.startsWith("git ") || x.startsWith("bash ")).length, fileCalls: list.filter((x) => !x.startsWith("git ") && !x.startsWith("bash ")).length });

describe("a local project", async () => {
  const runDir = join(tmp, "run");
  mkdirSync(join(runDir, "pgids"), { recursive: true });
  const helperJs = join(runDir, "fs-helper.js");
  await buildFsHelper(helperJs, true);
  const sbs = new ProjectRunners({ runDir, pgids: join(runDir, "pgids"), helperJs, net: "off", homesDir: join(tmp, "homes") });
  afterAll(() => sbs.stop());

  test("a new worktree session's calls, each phase timed; the log line's text", async () => {
    const root = repo(join(tmp, "local"));
    const made = await newWorktree(sbs.get({ id: "pwtcalls001", path: root }), root, "7");
    carried(made.worktree.path);
    expect(names(made.stats)).toEqual([...LOCAL].sort());
    expect([made.stats.commands, made.stats.fileCalls]).toEqual([count(LOCAL).commands, count(LOCAL).fileCalls]);
    expect(statsText(made.stats)).toMatch(new RegExp(`^checks \\d+ ms, worktree add \\d+ ms, carry \\d+ ms; ${LOCAL.length} calls: ${count(LOCAL).commands} commands, ${count(LOCAL).fileCalls} file calls$`));
  }, 30_000);

  test("the check's answers, table (Stage 6.8c: one rev-parse beside the .git check gives what three in a row gave)", async () => {
    const T = join(tmp, "table");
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
    const cases: [string, string | undefined][] = [
      [ok, undefined], [join(ok, "sub"), "not_toplevel"], [plain, "not_git"], [empty, "not_git"], [fresh, "no_commits"],
      [linked, "not_main"], [link, "not_main"], [moved, "not_toplevel"], [spaced, undefined], [lines, undefined],
    ];
    const got: [string, string | undefined][] = [];
    for (const [dir] of cases) {
      const r = await checkWorktreeSupport(sbs.get({ id: `ptable${String(got.length).padStart(5, "0")}`, path: dir }), dir).then((c) => (c.top === dir ? undefined : `top ${c.top}`), (e) => (e instanceof WorktreeError ? String(e.params?.reason) : `threw ${e}`));
      got.push([dir, r]);
    }
    expect(got).toEqual(cases);
  }, 30_000);

  test("(Stage 6.8b) without a check passed in (a fork) it checks itself; from a session's worktree it asks git for that folder's top", async () => {
    const root = repo(join(tmp, "local-fork"));
    const b = sbs.get({ id: "pwtcalls003", path: root });
    const own = await createWorktree(b, root, "9");
    expect(names(own.stats)).toEqual([...LOCAL].sort());
    const fork = await createWorktree(b, root, "10", own.worktree.path);
    carried(fork.worktree.path);
    expect([fork.worktree.source, names(fork.stats)]).toEqual([own.worktree.path, [...LOCAL, "git rev-parse --show-toplevel"].sort()]);
    // a check of another root is neither taken for this one nor counted
    const other = await checkWorktreeSupport(sbs.get({ id: "pwtcalls001", path: join(tmp, "local") }), join(tmp, "local"));
    expect(names((await createWorktree(b, root, "11", root, { checked: other })).stats)).toEqual([...LOCAL].sort());
  }, 30_000);
});

/** One way of the relay's delay: a host 50 ms away. */
const LAG_MS = 25;

(sshdAvailable ? describe : describe.skip)("an SSH remote project 2 x 25 ms away (the private sshd behind a lag relay)", () => {
  let d: PrivateSshd, relay: LagRelay, t: SshTransport, r: SshRemote;
  const list: Project[] = [];
  afterAll(async () => { r?.stop(); await t?.close(); await relay?.close(); await d?.stop(); });

  test("a new worktree session's calls and times (printed for the wave's log)", async () => {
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
    const root = repo(join(d.home, "proj"));
    const p: Project = { id: "pwtcalls002", path: root, name: "", color: null, createdAt: 0, lastUsed: 0, defaultModel: null, host: id };
    list.push(p);
    const b = r.get(p);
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
    console.log(`[worktree-calls] a host ${2 * LAG_MS} ms away: a file call ${file} ms, a command ${command} ms; a new worktree session ${total} ms (${statsText(made.stats)})\n  ${made.stats.calls.map((c) => `${c.what} ${c.ms} ms`).join("\n  ")}`);
  }, 120_000);
});
