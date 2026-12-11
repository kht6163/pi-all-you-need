// (Stage 11.6f, RV3 #3) A project's git older than piayn's own (a Debian 11 or Ubuntu 20.04 SSH host: git 2.30, 2.25;
// older still): what piayn runs in the project works the same. A fake git first in the commands' PATH plays one from
// before 2.23 in front of this computer's: no `switch` or `restore`, no %(worktreepath), and the options it does not
// know — rev-parse prints them back as it does any unknown flag, every other command exits 129 "unknown option"
// (--path-format 2.31, --no-write-fetch-head and --no-auto-maintenance 2.29, --show-scope 2.26, --end-of-options
// 2.24). It writes what it refused to a log: each fallback is seen taken.
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { switchBranch, fetchFolder, localRefs } from "../src/branches.ts";
import { revertFile } from "../src/changes.ts";
import { commitInfo } from "../src/commit.ts";
import { buildFsHelper } from "../src/fs-pool.ts";
import { hostToolEnv } from "../src/host-shell.ts";
import { POSIX_PATHS } from "../src/path-flavor.ts";
import { ProjectRunners } from "../src/project-runner.ts";
import { createSkillGit } from "../src/skills/git.ts";
import { createUpdater, fetchArgs } from "../src/update-apply.ts";
import { baseByName, checkWorktreeSupport, claimPath, dropClaim, newClaim } from "../src/worktrees.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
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
a=("$@"); i=0
while [ $i -lt $# ]; do case \${a[$i]} in -c|-C) i=$((i+2));; -*) i=$((i+1));; *) break;; esac; done
sub=\${a[$i]}; rest=("\${a[@]:$((i+1))}")
case $sub in switch|restore) echo "$sub" >> '${log}'; echo "git: '$sub' is not a git command. See 'git --help'." >&2; exit 1;; esac
keep=()
for x in "\${rest[@]}"; do
  case $x in
    --path-format=*|--end-of-options|--no-write-fetch-head|--no-auto-maintenance|--show-scope)
      echo "$sub $x" >> '${log}'
      if [ "$sub" = rev-parse ]; then printf '%s\\n' "$x"; else echo "error: unknown option \\\`\${x#--}'" >&2; exit 129; fi;;
    --format=*worktreepath*) echo "$sub worktreepath" >> '${log}'; echo "fatal: unknown field name: worktreepath" >&2; exit 128;;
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
