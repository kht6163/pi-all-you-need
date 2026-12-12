// (Stage 11.6f, RV3 #3) A project's git older than piayn's own (a Debian 11 or Ubuntu 20.04 SSH host: git 2.30, 2.25;
// older still): what piayn runs in the project works the same. A fake git first in the commands' PATH plays one from
// before 2.23 in front of this computer's: no `switch` or `restore`, no %(worktreepath), and the options it does not
// know — rev-parse prints them back as it does any unknown flag, every other command exits 129 "unknown option"
// (--path-format 2.31, --no-write-fetch-head and --no-auto-maintenance 2.29, --show-scope 2.26, --end-of-options
// 2.24; Stage 11.6z: --no-auto-gc 2.23, rev-list's --no-object-names 2.24). `--version` says 2.22.0. It writes what it
// refused to a log: each fallback is seen taken.
import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { switchBranch, fetchFolder, localRefs } from "../src/branches.ts";
import { revertFile } from "../src/changes.ts";
import { commitInfo } from "../src/commit.ts";
import { buildFsHelper } from "../src/fs-pool.ts";
import { createGhChecks, createGhRunner, ghEnv } from "../src/github.ts";
import { createGitHost, gitRemote, mirrorState, PushError } from "../src/git-host.ts";
import { hostToolEnv } from "../src/host-shell.ts";
import { POSIX_PATHS } from "../src/path-flavor.ts";
import { ProjectRunners } from "../src/project-runner.ts";
import { createPush } from "../src/push.ts";
import { createSkillGit } from "../src/skills/git.ts";
import { createUpdater, fetchArgs } from "../src/update-apply.ts";
import { baseByName, checkWorktreeSupport, claimPath, dropClaim, newClaim, removeWorktree } from "../src/worktrees.ts";
import { cleanEnv, ROOT, tmpHome } from "./helpers/env.ts";
import { hostGitFor } from "./helpers/git.ts";
import { commitSkillRepo, GIT_PATH, gitHttpRemote, gitIn, HTTP_BACKEND, withGitPath } from "./helpers/git-remote.ts";

cleanEnv();
const tmp = tmpHome("piayn-old-git-");
mkdirSync(join(tmp, "fake-home"), { recursive: true });
const ownGit = hostGitFor(join(tmp, "fake-home"));
const hostGit = (cwd: string, args: string[]) => ownGit(cwd, args, { PATH: withGitPath() });
const real = Bun.which("git", { PATH: withGitPath() })!;
const fake = join(tmp, "old-git"), log = join(tmp, "refused.log");
mkdirSync(fake);
writeFileSync(join(fake, "git"), `#!/bin/bash
# a git before 2.23 (tests/old-git.test.ts)
[ "$1" = --version ] && { echo "git version 2.22.0"; exit 0; }
a=("$@"); i=0
while [ $i -lt $# ]; do case \${a[$i]} in -c|-C) i=$((i+2));; -*) i=$((i+1));; *) break;; esac; done
[ $i -ge $# ] && exec '${real}' "$@"
sub=\${a[$i]}; rest=("\${a[@]:$((i+1))}")
case $sub in switch|restore) echo "$sub" >> '${log}'; echo "git: '$sub' is not a git command. See 'git --help'." >&2; exit 1;; esac
keep=()
for x in "\${rest[@]}"; do
  case $x in
    --path-format=*|--end-of-options|--no-write-fetch-head|--no-auto-maintenance|--show-scope|--no-auto-gc|--no-object-names)
      echo "$sub $x" >> '${log}'
      if [ "$sub" = rev-parse ]; then printf '%s\\n' "$x"; else echo "error: unknown option \\\`\${x#--}'" >&2; exit 129; fi;;
    --format=*worktreepath*) echo "$sub worktreepath" >> '${log}'; echo "fatal: unknown field name: worktreepath" >&2; exit 128;;
    -z) if [ "$sub" = worktree ]; then echo "worktree -z" >> '${log}'; echo "error: unknown switch \\\`z'" >&2; exit 129; fi; keep+=("$x");; # (worktree list -z: 2.36)
    *) keep+=("$x");;
  esac
done
exec '${real}' "\${a[@]:0:$i}" "$sub" "\${keep[@]}"
`, { mode: 0o755 });

const runDir = join(tmp, "run");
mkdirSync(join(runDir, "pgids"), { recursive: true });
const helperJs = join(runDir, "fs-helper.js");
await buildFsHelper(helperJs, true);
const hostHome = join(tmp, "host-home");
mkdirSync(hostHome, { recursive: true, mode: 0o700 });
const runners = new ProjectRunners({ runDir, pgids: join(runDir, "pgids"), helperJs, hostHome, hostEnv: (h) => { const e = hostToolEnv(h, {}); return { ...e, PATH: `${fake}:${withGitPath(e.PATH)}` }; } });
afterAll(() => runners.stop());

/** A repository on main with a commit, its author in its own config, an origin (a bare one beside it) fetched from. */
function repo(name: string): string {
  const root = join(tmp, name), origin = join(tmp, `${name}-origin.git`);
  mkdirSync(root);
  hostGit(root, ["init", "-q", "-b", "main"]);
  hostGit(root, ["config", "user.name", "Old Git"]);
  hostGit(root, ["config", "user.email", "old@example.com"]);
  writeFileSync(join(root, "a.txt"), "one\n");
  hostGit(root, ["add", "-A"]);
  hostGit(root, ["commit", "-q", "-m", "first"]);
  hostGit(tmp, ["init", "-q", "--bare", origin]);
  hostGit(root, ["remote", "add", "origin", origin]);
  hostGit(root, ["push", "-q", "origin", "main", "main:rb"]);
  return realpathSync(root);
}
const refused = () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : []);
const branch = (root: string) => hostGit(root, ["symbolic-ref", "--short", "HEAD"]).trim();

describe("a project's git from before 2.23", () => {
  const root = repo("p");
  const b = runners.get({ id: "poldgit0001", path: root });

  test("worktrees: the check (the common folder as git says it), a claim's drop (folder and branch), a base by name", async () => {
    expect((await checkWorktreeSupport(b, root)).top).toBe(root);
    const wt = join(root, ".piayn", "worktrees", "21");
    hostGit(root, ["worktree", "add", "-q", "-b", "piayn/21", wt, "HEAD"]);
    const nonce = newClaim();
    writeFileSync(claimPath(POSIX_PATHS, root, "21"), `${JSON.stringify({ session: "21", nonce, path: wt, branch: "piayn/21" })}\n`);
    const d: any = await dropClaim(b, root, "21", nonce);
    expect([d.removed, d.kept, existsSync(wt)]).toEqual([["the folder", "the branch piayn/21"], [], false]);
    expect(await baseByName(b, root, "main")).toEqual({ kind: "ref", ref: "refs/heads/main" });
    // (Stage 11.9p, D596) removing one with worktrees inside: the list without -z (2.36); a dirty one inside refuses, a clean one goes first
    const outer = join(root, ".piayn", "worktrees", "22"), inner = join(outer, "in");
    hostGit(root, ["worktree", "add", "-q", "-b", "piayn/22", outer, "HEAD"]);
    hostGit(root, ["worktree", "add", "-q", "-b", "inner-22", inner, "HEAD"]);
    writeFileSync(join(inner, "a.txt"), "changed\n");
    expect(await removeWorktree(b, root, { path: outer }).then(() => "removed", (e) => e.code)).toBe("nested_worktrees");
    hostGit(inner, ["checkout", "--", "a.txt"]);
    await removeWorktree(b, root, { path: outer });
    expect([existsSync(outer), refused().includes("worktree -z")]).toEqual([false, true]);
  }, 30_000);

  test("branches: made, switched to, one from a remote fetched and tracked; where each is checked out", async () => {
    expect(await fetchFolder("old-git", b, root)).toEqual({ remotes: ["origin"], skipped: 0 });
    expect(hostGit(root, ["rev-parse", "--verify", "-q", "refs/remotes/origin/main"]).trim()).toMatch(/^[0-9a-f]{40,64}$/);
    expect(await switchBranch(b, root, root, { name: "feat", create: true })).toMatchObject({ to: "feat", created: true });
    expect((await switchBranch(b, root, root, { name: "main" })).to).toBe("main");
    expect(await switchBranch(b, root, root, { track: "origin/rb" })).toMatchObject({ to: "rb", created: true });
    expect([hostGit(root, ["config", "branch.rb.merge"]).trim(), (await switchBranch(b, root, root, { name: "main" })).to]).toEqual(["refs/heads/rb", "main"]);
    hostGit(root, ["worktree", "add", "-q", join(tmp, "side"), "feat"]);
    expect((await localRefs(b, root)).map((r) => [r.name, r.worktree])).toEqual(expect.arrayContaining([["main", root], ["feat", realpathSync(join(tmp, "side"))]]));
    expect(branch(root)).toBe("main");
  }, 30_000);

  test("changes and commits: a changed file put back, the author from the repository's config", async () => {
    writeFileSync(join(root, "a.txt"), "one\ntwo\n");
    expect(await revertFile({ runner: b, root }, "a.txt")).toBe("restored");
    expect(readFileSync(join(root, "a.txt"), "utf8")).toBe("one\n");
    expect((await commitInfo({ runner: b, root, globalFiles: [], systemFile: join(tmp, "no-system") }, { worktree: false })).identity).toEqual({ name: "Old Git", email: "old@example.com", from: "repo" });
  }, 30_000);

  test("the fake refused what an old git would (each fallback taken), and nothing asked for switch or restore", () => {
    const seen = new Set(refused());
    expect(["fetch --no-write-fetch-head", "config --show-scope", "for-each-ref worktreepath"].filter((x) => !seen.has(x))).toEqual([]);
    expect([...seen].filter((x) => x === "switch" || x === "restore" || x.startsWith("rev-parse "))).toEqual([]);
  });
});

// (Stage 11.6t) The server's own git, the same fake first in its PATH: a skill install from git and piayn's update fetch.
describe.skipIf(!HTTP_BACKEND)("piayn's own git from before 2.23 (a skill install, the update's fetch)", () => {
  const PATH = `${fake}:${GIT_PATH}`;
  const remote = HTTP_BACKEND ? gitHttpRemote(join(tmp, "remote"), null) : undefined;
  afterAll(() => remote?.stop());

  test("a skill install's git: init, ls-remote and fetch of a bare repository", async () => {
    const commit = commitSkillRepo(remote!, "o/s", { "SKILL.md": "x" });
    const g = createSkillGit({ dataDir: join(tmp, "skills-data"), env: { PATH } });
    const src = { url: `${remote!.base}o/s.git`, host: "127.0.0.1", port: remote!.port, loopback: true, path: "" };
    const dir = await g.repo(src.url);
    const r = await g.resolve(dir, src, undefined);
    expect([r.sha, await g.fetchCommit(dir, src, undefined, r.want)]).toEqual([commit, commit]);
  }, 30_000);

  test("the update's fetch of one release tag", async () => {
    commitSkillRepo(remote!, "o/p", { "package.json": "{}" }, { tag: "v2026.1.2" });
    const root = join(tmp, "checkout");
    mkdirSync(root);
    gitIn(root, ["init", "-q", "-b", "main"]);
    const source = { repo: "o/p", api: `${remote!.base}repos/o/p`, git: `${remote!.base}o/p.git`, loopback: true };
    const u = createUpdater({ root, source, env: { PATH }, gitHome: join(tmp, "update-home"), getJson: async () => ({}), prepare: async () => ({ ok: true, installed: false }), ensureDeps: async () => ({ ok: true, installed: false, check: { ok: true, checked: 0 } }) });
    const f = await u.git(fetchArgs(source, "v2026.1.2"));
    expect([f.code, gitIn(root, ["tag", "--list"]).trim()]).toEqual([0, "v2026.1.2"]);
  }, 30_000);

  test("only --no-write-fetch-head was refused (no older option left to refuse)", () => {
    const own = refused().filter((x) => /^(init|ls-remote|fetch) /.test(x));
    expect(own.filter((x) => x !== "fetch --no-write-fetch-head")).toEqual([]);
  });
});

// (Stage 11.6z, D584) Push's host git from before 2.23, the same fake as the host git (createGitHost's `git`: never PATH's,
// which must be root's under /usr): the whole preview (ls-remote, the mirror's fetch, the bundle's checks, the objects
// the push adds) and the push, against git-http-backend on loopback; then a second preview on the same mirror.
describe.skipIf(!HTTP_BACKEND)("push's host git from before 2.23 (preview, the bundle's checks, push)", async () => {
  const data = join(tmp, "push-data"), pushRun = join(data, "run");
  mkdirSync(join(pushRun, "pgids"), { recursive: true });
  const ghBin = join(tmp, "gh");
  copyFileSync(join(ROOT, "tests", "fixtures", "fake-gh"), ghBin);
  chmodSync(ghBin, 0o755);
  const ghDir = join(tmp, "ghconf");
  mkdirSync(join(ghDir, "fake"), { recursive: true });
  const from = { ...process.env, GH_CONFIG_DIR: ghDir };
  const checks = createGhChecks({ path: ghBin, cwd: join(pushRun, "gh"), env: ghEnv(from) });
  const gh = createGhRunner({ path: ghBin, cwd: join(pushRun, "gh"), checks, env: ghEnv(from) });
  const remote = gitHttpRemote(join(tmp, "push-remote"));
  afterAll(() => remote.stop());
  const oldGit = join(fake, "git");
  const gitHost = createGitHost({ dataDir: data, runDir: pushRun, checks, env: from, remote: gitRemote(remote.base), git: { path: oldGit, real: oldGit } });
  const logs: string[] = [];
  const dir = join(tmp, "push-project");
  mkdirSync(dir);
  const entries: unknown[] = [];
  const push = createPush({
    enabled: () => true, gitHost, gh, dataDir: data, log: (l) => logs.push(l), perHour: 10_000,
    session: async () => ({ sub: false, occupied: () => false, conv: { submit: async (x: unknown) => { entries.push(x); } } }),
    folderOf: async () => ({ pid: "poldpush001", runner: runners.get({ id: "poldpush001", path: dir }), cwd: dir }),
  });
  afterAll(() => push.stop());
  const commit = (file: string) => { writeFileSync(join(dir, file), `${file}\n`); gitIn(dir, ["add", "--", file]); gitIn(dir, ["commit", "-qm", `add ${file}`]); return gitIn(dir, ["rev-parse", "HEAD"]).trim(); };
  const code = async (p: Promise<unknown>) => { try { await p; return "ok"; } catch (e: any) { return e instanceof PushError ? `${e.code}: ${e.message}` : `other: ${e?.message ?? e}`; } };

  test("a new branch previewed and pushed, then a fast-forward of it on the same mirror", async () => {
    const bare = remote.repo("acme/old");
    gitIn(dir, ["init", "-q", "-b", "main"]);
    commit("README");
    gitIn(dir, ["push", "-q", bare, "main"]);
    gitIn(dir, ["remote", "add", "origin", "https://github.com/acme/old.git"]);
    gitIn(dir, ["checkout", "-qb", "feat"]);
    const c1 = commit("a.txt");
    let pv: any;
    expect(await code((async () => {
      const t: any = await push.request("1", { action: "preview" });
      pv = ((await push.request("1", { action: "preview", token: t.preview.token, retype: "acme/old" })) as any).preview;
    })())).toBe("ok");
    expect(pv).toMatchObject({ stage: "ready", branch: "feat", sha: c1, newBranch: true, ahead: 1, diffstat: { files: 1, added: 1, removed: 0 }, warnings: [] });
    expect(await push.request("1", { action: "push", token: pv.token, sha: pv.sha, acks: pv.needs.acks })).toMatchObject({ ok: true, pushed: { sha: c1, newBranch: true } });
    expect(gitIn(bare, ["rev-parse", "refs/heads/feat"]).trim()).toBe(c1);
    // the mirror an old fetch wrote FETCH_HEAD into is still the server's: the next preview uses it
    const mirror = join(data, "push", "poldpush001", "acme__old.git");
    expect([existsSync(join(mirror, "FETCH_HEAD")), mirrorState(mirror).problem]).toEqual([true, undefined]);
    const c2 = commit("b.txt");
    const pv2: any = ((await push.request("1", { action: "preview" })) as any).preview;
    expect(pv2).toMatchObject({ stage: "ready", sha: c2, newBranch: false, ahead: 1 });
    expect(await push.request("1", { action: "push", token: pv2.token, sha: pv2.sha, acks: pv2.needs.acks })).toMatchObject({ ok: true });
    expect(gitIn(bare, ["rev-parse", "refs/heads/feat"]).trim()).toBe(c2);
    expect(logs.filter((l) => /made again|refused/.test(l))).toEqual([]);
    // each fallback taken (the remote's fetch, the bundle's, rev-list's names); --no-auto-gc never asked for
    const seen = refused().filter((x) => /^(fetch|rev-list) /.test(x));
    expect([...new Set(seen)].sort()).toEqual(["fetch --no-write-fetch-head", "rev-list --no-object-names"]);
  }, 60_000);
});
