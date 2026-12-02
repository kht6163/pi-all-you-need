// The SSH remote helper's worktreeAdd (Stage 6.8d, D364; src/ssh/remote-worktree.ts): a session's worktree made on the
// host in one fs-mode call, driven here over test channels into a fake remote home (tests/helpers/ssh-helper.ts: the
// real helper bundle run by bun, this machine's git):
// - every git step with the server's argv and environment for an SSH host's git (GIT_REMOTE_ARGS + GIT_SAFE_ARGS before
//   the step's arguments; the login environment the call carries under GIT_REMOTE_ENV + GIT_SAFE_ENV, the stash's
//   identity), seen by a git on that environment's PATH that records them; the steps' limits are the server's;
// - git worktree add failing (nothing removed, as the steps one by one) and stash create failing (folder and branch
//   removed): the failing step and git's result in the answer, each stream's start only (a long stderr cut, marked);
// - the call's budget: a step past it times out, the call answers (a worktree made removed) before the server's deadline;
// - the inputs checked (session id, source folder confined to the root, environment, server id), nothing made;
// - a helper that ends kills the step that runs (its process group) and removes a worktree it made but did not answer;
//   one killed outright leaves the step's pidfile to the reaper;
// - the answer's shape check (fsAnswerCheck).
// tests/worktree-calls.test.ts compares its answers with the steps one by one over the private sshd.
// Run: bun test tests/ssh-worktree.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { GIT_REMOTE_ARGS, GIT_SAFE_ARGS, WORKTREE_SLOW_MS } from "../src/git-safe.ts";
import { RUN_MAX_BYTES, RUN_TIMEOUT_MS } from "../src/project-runner.ts";
import { buildRemoteHelper, ensureHelper, fsAnswerCheck, reapRemote, remoteFsPool, remoteFsSpawn, type HelperBundle, type HelperHost } from "../src/ssh/helper-client.ts";
import { WORKTREE_CALL_MS } from "../src/ssh/remote.ts";
import { STEP_DEFAULTS, WORKTREES_SUBDIR } from "../src/ssh/remote-worktree.ts";
import { WORKTREES_DIR } from "../src/worktrees.ts";
import { cleanEnv, TAG, tmpHome } from "./helpers/env.ts";
import { hostGitFor } from "./helpers/git.ts";
import { poll } from "./helpers/poll.ts";
import { localChannels, type LocalChannels } from "./helpers/ssh-helper.ts";
import { helperRuntime } from "./helpers/ssh.ts";

cleanEnv();
const tmp = tmpHome("piayn-ssh-wt-");
const BUN = "/usr/local/bin/bun";
const hostGit = hostGitFor(join(tmp, "fake-home"));
mkdirSync(join(tmp, "fake-home"), { recursive: true });
const chans: LocalChannels[] = [];
const pidsOf = (pattern: string) => Bun.spawnSync(["pgrep", "-xf", pattern]).stdout.toString().split("\n").filter(Boolean).map(Number);
afterAll(() => {
  for (const c of chans) for (const p of c.procs) try { p.kill(9); } catch {}
  for (const pid of pidsOf(`sleep 7[6-9]\\.${TAG}`)) try { process.kill(pid, "SIGKILL"); } catch {}
});
/** a bound for a test that starts `n` helper processes (as tests/ssh-helper.test.ts) */
const helpers = (n: number) => 5_000 + n * 2_500;
let bundle: HelperBundle;
beforeAll(async () => { bundle = await buildRemoteHelper(true); });
const hostOf = (c: LocalChannels): HelperHost => ({ open: c.open, family: "posix", runtime: helperRuntime(BUN), bundle, serverId: "srv-wt" });
async function host(name: string) {
  const home = join(tmp, name);
  mkdirSync(home, { recursive: true });
  const c = localChannels(home);
  chans.push(c);
  await ensureHelper(hostOf(c));
  return { home: realpathSync(home), c };
}
const pool = (c: LocalChannels, root: string) => remoteFsPool(remoteFsSpawn(hostOf(c), root), root);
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
const branches = (root: string) => hostGit(root, ["branch", "--list", "piayn/*", "--format=%(refname:short)"]).split("\n").filter(Boolean);
const folders = (root: string) => (existsSync(join(root, WORKTREES_DIR)) ? readdirSync(join(root, WORKTREES_DIR)).sort() : []);
const loginEnv = (home: string, more: Record<string, string> = {}) => ({ HOME: home, PATH: "/usr/local/bin:/usr/bin:/bin", LANG: "C.UTF-8", ...more });

describe("worktreeAdd on the host's helper", () => {
  test("one call: the worktree with the source's state; every git step with the server's options and the call's environment", async () => {
    const a = await host("add");
    const root = repo(join(a.home, "proj"));
    // a git on the call's PATH that records its arguments and the variables the server sets (one write a line), then runs this machine's
    const bin = join(a.home, "bin"), log = join(a.home, "git.log");
    mkdirSync(bin);
    writeFileSync(join(bin, "git"), `#!/bin/sh\nprintf '%s\\n' "$*|$GIT_NO_LAZY_FETCH $GIT_TERMINAL_PROMPT $GIT_CONFIG_NOSYSTEM $GIT_OPTIONAL_LOCKS $GIT_LITERAL_PATHSPECS|\${GIT_AUTHOR_NAME:-}|$MARK" >> '${log}'\nexec '${Bun.which("git")}' "$@"\n`, { mode: 0o755 });
    const fs = pool(a.c, root);
    try {
      const r = await fs.call("worktreeAdd", [{ source: root, sessionId: "5", max: 1000, env: loginEnv(a.home, { PATH: `${bin}:/usr/bin:/bin`, MARK: "login" }), serverId: "srv-wt" }], [root]);
      const path = join(root, WORKTREES_DIR, "5");
      expect(r).toMatchObject({ ok: true, value: { made: { path, branch: "piayn/5", skipped: [], source: root } } });
      expect(r.value.steps.map((s: any) => s.what).sort()).toEqual(["appendExclude", "copyNew", "git ls-files --others", "git show-ref --verify", "git stash apply", "git stash create", "git worktree add", "git worktree prune", "kind"]);
      expect([readFileSync(join(path, "a.txt"), "utf8"), readFileSync(join(path, "new.txt"), "utf8"), existsSync(join(path, "ignored.txt"))]).toEqual(["one\ntwo\n", "new\n", false]);
      expect([branches(root), readFileSync(join(root, ".git", "info", "exclude"), "utf8").includes("/.piayn/\n")]).toEqual([["piayn/5"], true]);
      const prefix = `${[...GIT_REMOTE_ARGS, ...GIT_SAFE_ARGS].join(" ")} `;
      const lines = readFileSync(log, "utf8").trim().split("\n").map((l) => l.split("|"));
      expect(lines.every(([args]) => args!.startsWith(prefix))).toBe(true);
      const runs = lines.map(([args, safe, who, mark]) => [args!.slice(prefix.length).replace(/[0-9a-f]{40}/, "<stash>"), safe, who, mark]).sort((x, y) => x[0]!.localeCompare(y[0]!));
      expect(runs).toEqual([
        ["ls-files --others --exclude-standard -z", "1 0 1 0 1", "", "login"],
        ["show-ref --verify --quiet refs/heads/piayn/5", "1 0 1 0 1", "", "login"],
        ["stash apply -q <stash>", "1 0 1 0 1", "piayn", "login"],
        ["stash create", "1 0 1 0 1", "piayn", "login"],
        [`worktree add -q -b piayn/5 ${path} HEAD`, "1 0 1 0 1", "", "login"],
        ["worktree prune", "1 0 1 0 1", "", "login"],
      ]);
    } finally { fs.stop(); }
  }, helpers(3));

  test("a failing step: git worktree add's leaves what git left (as the steps one by one); stash create's removes the folder and the branch", async () => {
    const a = await host("fail");
    const fs1 = repo(join(a.home, "add-fails")), fs2 = repo(join(a.home, "stash-fails"));
    // a filter the repository requires: without its smudge the checkout fails, with a failing clean the stash does
    for (const r of [fs1, fs2]) {
      writeFileSync(join(r, ".gitattributes"), "*.txt filter=x\n");
      hostGit(r, ["add", ".gitattributes"]);
      hostGit(r, ["commit", "-q", "-m", "attributes"]);
      hostGit(r, ["config", "filter.x.required", "true"]);
      hostGit(r, ["config", "filter.x.clean", "false"]);
    }
    hostGit(fs2, ["config", "filter.x.smudge", "cat"]);
    // (the failing clean says much on stderr first: the answer keeps its start)
    hostGit(fs2, ["config", "filter.x.clean", "head -c 100000 /dev/zero | tr '\\0' x >&2; false"]);
    const call = async (root: string) => {
      const fs = pool(a.c, root);
      try { return await fs.call("worktreeAdd", [{ source: root, sessionId: "6", max: 1000, env: loginEnv(a.home), serverId: "srv-wt" }], [root]); } finally { fs.stop(); }
    };
    const add = await call(fs1);
    expect(add).toMatchObject({ ok: true, value: { failed: "add", r: { code: 128, timedOut: false } } });
    expect(add.value.r.stderr).toContain("smudge filter x failed");
    expect([branches(fs1), folders(fs1)]).toEqual([["piayn/6"], []]); // (git made the branch before its checkout failed)
    const stash = await call(fs2);
    expect(stash).toMatchObject({ ok: true, value: { failed: "stash", r: { code: 1, truncated: true } } });
    expect([stash.value.r.stderr.length, stash.value.r.stderr.startsWith("x".repeat(1000))]).toEqual([16_384, true]);
    expect(stash.value.steps.map((s: any) => s.what)).toContain("discard");
    expect([branches(fs2), folders(fs2)]).toEqual([[], []]);
  }, helpers(3));

  test("(Stage 6.8e) worktreeCheck: the .git's kind, git's whole rev-parse, a .git above; a fork's source asked first in worktreeAdd", async () => {
    const a = await host("check");
    const root = repo(join(a.home, "proj")), plain = join(a.home, "plain");
    mkdirSync(plain);
    const fs = pool(a.c, root), fp = pool(a.c, plain);
    try {
      const env = loginEnv(a.home);
      const head = hostGit(root, ["rev-parse", "HEAD"]);
      expect(await fs.call("worktreeCheck", [{ env, serverId: "srv-wt" }], [root])).toEqual({ ok: true, value: { dotGit: "dir", above: false, r: { code: 0, stdout: `${root}\n${join(root, ".git")}\n${head}`, stderr: "", truncated: false, timedOut: false } } });
      expect(await fp.call("worktreeCheck", [{ env, serverId: "srv-wt" }], [plain])).toMatchObject({ ok: true, value: { dotGit: "missing", above: false, r: { code: 128, stdout: "" } } });
      expect((await fs.call("worktreeCheck", [{ env: { "A-B": "x" }, serverId: "srv-wt" }], [root]))?.error?.code).toBe("invalid");
      // a fork: the top level of the folder it is made from is the source
      const first = await fs.call("worktreeAdd", [{ source: root, sessionId: "13", max: 1000, env, serverId: "srv-wt" }], [root]);
      const from = join(first.value.made.path, "sub");
      mkdirSync(from);
      const fork = await fs.call("worktreeAdd", [{ from, sessionId: "14", max: 1000, env, serverId: "srv-wt" }], [root]);
      expect(fork).toMatchObject({ ok: true, value: { made: { path: join(root, WORKTREES_DIR, "14"), branch: "piayn/14", source: first.value.made.path } } });
      expect(fork.value.steps[0].what).toBe("git rev-parse --show-toplevel");
      expect(readFileSync(join(root, WORKTREES_DIR, "14", "new.txt"), "utf8")).toBe("new\n");
      const nowhere = await fs.call("worktreeAdd", [{ from: join(root, "nowhere"), sessionId: "15", max: 1000, env, serverId: "srv-wt" }], [root]);
      expect(nowhere).toMatchObject({ ok: true, value: { failed: "source", refused: { code: "bad_cwd" } } });
      expect((await fs.call("worktreeAdd", [{ from, source: root, sessionId: "16", max: 0, env, serverId: "srv-wt" }], [root]))?.error?.code).toBe("invalid");
      expect([branches(root), folders(root)]).toEqual([["piayn/13", "piayn/14"], ["13", "14"]]);
    } finally { fs.stop(); fp.stop(); }
  }, helpers(3));

  test("the inputs are checked: nothing is made for a bad session id, a source outside the root or not a folder, a bad environment or server id", async () => {
    const a = await host("inputs");
    const root = repo(join(a.home, "proj"));
    const fs = pool(a.c, root);
    try {
      const good = { source: root, sessionId: "7", max: 0, env: loginEnv(a.home), serverId: "srv-wt" };
      const code = async (o: Record<string, unknown>) => (await fs.call("worktreeAdd", [o], [root]))?.error?.code;
      expect(await Promise.all([
        code({ ...good, sessionId: "7/../8" }), code({ ...good, sessionId: 7 }), code({ ...good, source: a.home }), code({ ...good, source: join(root, "a.txt") }),
        code({ ...good, env: { "A-B": "x" } }), code({ ...good, env: { X: "a\0b" } }), code({ ...good, env: undefined }), code({ ...good, serverId: "../srv" }),
      ])).toEqual(["invalid", "invalid", "permission_denied", "not_directory", "invalid", "invalid", "invalid", "invalid"]);
      expect([branches(root), folders(root), readFileSync(join(root, ".git", "info", "exclude"), "utf8").includes("/.piayn/")]).toEqual([[], [], false]);
    } finally { fs.stop(); }
  }, helpers(2));

  /** A repository whose checkout (smudge) or stash (clean) waits: the filter sleeps, in git's process group. */
  function slow(root: string, which: "smudge" | "clean", n: number) {
    writeFileSync(join(root, ".gitattributes"), "*.txt filter=slow\n");
    hostGit(root, ["add", ".gitattributes"]);
    hostGit(root, ["commit", "-q", "-m", "attributes"]);
    hostGit(root, ["config", `filter.slow.${which}`, `sleep ${n}.${TAG}`]);
    if (which === "clean") hostGit(root, ["config", "filter.slow.smudge", "cat"]);
    return root;
  }
  const dirnameOf = (p: string) => p.slice(0, p.lastIndexOf("/"));
  const start = (fs: ReturnType<typeof pool>, root: string, sid: string, more: Record<string, unknown> = {}) =>
    fs.call("worktreeAdd", [{ source: root, sessionId: sid, max: 0, env: loginEnv(dirnameOf(root)), serverId: "srv-wt", ...more }], [root]);

  test("the call's budget: a step past it times out and the call answers, a worktree it made removed", async () => {
    const a = await host("budget");
    const add = slow(repo(join(a.home, "add")), "smudge", 76), carry = slow(repo(join(a.home, "carry")), "clean", 77);
    const fs = pool(a.c, add), fc = pool(a.c, carry);
    try {
      const [x, y] = await Promise.all([start(fs, add, "10", { __budgetMs: 1500 }), start(fc, carry, "11", { __budgetMs: 1500 })]);
      expect([x.value?.failed, x.value?.r?.timedOut, y.value?.failed, y.value?.r?.timedOut]).toEqual(["add", true, "stash", true]);
      expect([folders(carry), branches(carry)]).toEqual([[], []]); // (the carry's failure removed what was made)
      await poll("the timed-out steps killed", () => pidsOf(`sleep 7[67]\\.${TAG}`).length === 0, { ms: 5000 });
    } finally { fs.stop(); fc.stop(); }
  }, helpers(4));

  test("a helper that ends kills the step that runs and removes a worktree it made; one killed outright leaves the step's pidfile to the reaper", async () => {
    const a = await host("kill");
    const root = slow(repo(join(a.home, "proj")), "smudge", 79);
    const fs1 = pool(a.c, root);
    const one = start(fs1, root, "8");
    await poll("the slow checkout", () => pidsOf(`sleep 79\\.${TAG}`).length === 1, { ms: 10_000 });
    fs1.stop(); // the channel closed: the helper sees its stdin end and exits
    expect(await one).toMatchObject({ ok: false });
    await poll("the step killed with its helper", () => pidsOf(`sleep 79\\.${TAG}`).length === 0, { ms: 5000 });

    // made, then the stash waits: the helper that ends removes the worktree (the server will never hear of it)
    const later = slow(repo(join(a.home, "later")), "clean", 78);
    const fl = pool(a.c, later);
    const made = start(fl, later, "12");
    await poll("the slow stash", () => pidsOf(`sleep 78\\.${TAG}`).length === 1, { ms: 10_000 });
    expect([folders(later), branches(later)]).toEqual([["12"], ["piayn/12"]]);
    fl.stop();
    expect(await made).toMatchObject({ ok: false });
    await poll("the worktree removed by the ending helper", () => folders(later).length === 0 && branches(later).length === 0, { ms: 10_000 });
    expect(pidsOf(`sleep 78\\.${TAG}`).length).toBe(0);

    const fs2 = pool(a.c, root);
    const two = start(fs2, root, "9");
    await poll("the slow checkout", () => pidsOf(`sleep 79\\.${TAG}`).length === 1, { ms: 10_000 });
    // the step's group leader is git, whose parent is the helper (its command line checked: never another one)
    const fields = (pid: number) => { const s = readFileSync(`/proc/${pid}/stat`, "utf8"); return s.slice(s.lastIndexOf(")") + 2).split(" "); };
    const gitPid = Number(fields(pidsOf(`sleep 79\\.${TAG}`)[0]!)[2]);
    const helper = Number(fields(gitPid)[1]);
    expect(readFileSync(`/proc/${helper}/cmdline`, "utf8").split("\0").filter(Boolean)).toEqual([BUN, "--no-env-file", `.cache/piayn/helper/${bundle.sha12}.mjs`, "fs"]);
    process.kill(helper, "SIGKILL");
    expect(await two).toMatchObject({ ok: false });
    expect(pidsOf(`sleep 79\\.${TAG}`).length).toBe(1);
    expect((await reapRemote(hostOf(a.c))).killed).toBe(1);
    await poll("the reaped step", () => pidsOf(`sleep 79\\.${TAG}`).length === 0, { ms: 5000 });
    fs2.stop();
  }, helpers(5));
});

describe("the server's side of worktreeAdd", () => {
  test("the answer's shape: the worktree inside the root, or a failed step with git's result or a refusal", () => {
    const check = fsAnswerCheck("/p");
    const steps = [{ what: "git worktree add", ms: 12 }];
    const r = { code: 128, stdout: "", stderr: "fatal: x", truncated: false, timedOut: false };
    const ok = (value: unknown) => check("worktreeAdd", { ok: true, value });
    expect([
      ok({ made: { path: "/p/.piayn/worktrees/5", branch: "piayn/5", skipped: ["big"], source: "/p" }, steps, carryMs: 3 }),
      ok({ failed: "add", r, steps, carryMs: 0 }),
      ok({ failed: "source", refused: { code: "bad_cwd", message: "not a folder in the project: /p/x" }, steps, carryMs: 0 }),
      ok({ failed: "stash", refused: { code: "project_missing", message: "gone" }, steps, carryMs: 4 }),
      ok({ failed: "exclude", message: "EACCES", steps, carryMs: 0 }),
      check("worktreeAdd", { ok: false, error: { code: "not_supported", message: "posix only" } }),
      check("worktreeCheck", { ok: true, value: { dotGit: "dir", above: false, r: { ...r, stdout: "x".repeat(100_000) } } }),
      check("worktreeCheck", { ok: true, value: { dotGit: "missing", above: true, refused: { code: "project_missing", message: "gone" } } }),
    ]).toEqual([true, true, true, true, true, true, true, true]);
    expect([
      ok({ made: { path: "/elsewhere/5", branch: "piayn/5", skipped: [], source: "/p" }, steps, carryMs: 3 }),
      ok({ made: { path: "/p/.piayn/worktrees/5", branch: "piayn/5", skipped: [], source: "/p" }, steps, carryMs: 3, extra: 1 }),
      ok({ made: { path: "/p/.piayn/worktrees/5", branch: "piayn/5", skipped: [{ __b64: "" }], source: "/p" }, steps, carryMs: 3 }),
      ok({ made: { path: "/p/.piayn/worktrees/5", branch: "piayn/5", skipped: [], source: "/elsewhere" }, steps, carryMs: 3 }),
      ok({ made: { path: "/p/.piayn/worktrees/5", branch: "piayn/5", skipped: [] }, steps, carryMs: 3 }),
      ok({ failed: "add", r: { ...r, stderr: "x".repeat(16_385) }, steps, carryMs: 0 }),
      ok({ failed: "add", message: "x".repeat(65_537), steps, carryMs: 0 }),
      check("worktreeCheck", { ok: true, value: { dotGit: "dir", above: false } }),
      check("worktreeCheck", { ok: true, value: { dotGit: "tree", above: false, r } }),
      check("worktreeCheck", { ok: true, value: { dotGit: "dir", above: false, r, refused: { code: "bad_cwd", message: "x" } } }),
      ok({ failed: "push", r, steps, carryMs: 0 }),
      ok({ failed: "add", r: { ...r, code: "128" }, steps, carryMs: 0 }),
      ok({ failed: "add", r: { ...r, more: 1 }, steps, carryMs: 0 }),
      ok({ failed: "add", refused: { code: "Bad Code", message: "x" }, steps, carryMs: 0 }),
      ok({ failed: "add", r, steps: [{ what: "x", ms: "1" }], carryMs: 0 }),
      ok({ failed: "add", r, steps, carryMs: 0, path: "/p" }),
    ].filter((x) => x !== false)).toEqual([]);
  });

  test("the steps' limits are the server's; the call's deadline is longer than the slow steps in a row", () => {
    expect([STEP_DEFAULTS.timeoutMs, STEP_DEFAULTS.maxBytes, WORKTREES_SUBDIR]).toEqual([RUN_TIMEOUT_MS, RUN_MAX_BYTES, WORKTREES_DIR]);
    expect(WORKTREE_CALL_MS).toBeGreaterThan(4 * WORKTREE_SLOW_MS + 10 * RUN_TIMEOUT_MS);
  });
});
