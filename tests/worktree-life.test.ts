// A removed worktree's branch (Stage 11.9t, D601·D602; design .wt/notes/11.8/design-worktree-life.md §2·§4.2–4.4,
// design-fix.md §4.3–4.5). Until 11.9t every branch stayed when its worktree went (Remove worktree, a deleted session's
// finish): empty piayn/<id> branches piled up. Now src/worktree-life.ts settleBranch deletes a branch only when none of
// its commits is its own: `git rev-list --count <tip> --not --exclude=<short name> --branches --remotes --tags` is 0
// (the short name: with refs/heads/<b> nothing is excluded, the branch holds its own tip and the count is always 0 —
// a branch with commits would go, X4 (2) edge d), it is checked out in no worktree, it is not a symbolic ref, and its
// tip has not moved meanwhile (update-ref -d <ref> <tip>). refs/stash and the like do not hold it. The candidates: the
// worktrees removed inside the outer one (their branches, any name) and the outer one's `made` branch (the one piayn
// made, followed by a rename only: a branch the agent switched the worktree to stays). discardNested (the person saw
// what the inner ones lose) removes them forced, deepest first. Over:
// - settleBranch / branchVerdict on a real repository on this computer (testHostRunner);
// - removeWorktree with a made branch, the agent's own branch, inner ones clean, at depth 2, dirty with discardNested;
// - dropClaim's branch: a commit only refs/stash holds is the branch's own (D368 narrowed);
// - the routes, a local project and an SSH remote project (the fake ssh): DELETE /worktree's branchGone and nested,
//   {nested: "discard"}, an asked branch name followed by `made`, the trash's finish and its `br`.
// Before 11.9t: settleBranch, branchVerdict and the discard did not exist, every branch stayed. Run:
//   bun run t tests/worktree-life.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { POSIX_PATHS } from "../src/path-flavor.ts";
import { claimPath, discardWorktree, dropClaim, newClaim, removeWorktree } from "../src/worktrees.ts";
import { branchVerdict, settleBranch, TODO_MAX } from "../src/worktree-life.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { hostGitFor } from "./helpers/git.ts";
import { client, type Client } from "./helpers/http.ts";
import { poll } from "./helpers/poll.ts";
import { startServer, waitLog, type Srv } from "./helpers/server.ts";
import { fakeSsh, sshEnv, type FakeSsh } from "./helpers/ssh.ts";
import { testHostRunner } from "./helpers/runner.ts";

cleanEnv();
const tmp = tmpHome("piayn-wt-life-");
mkdirSync(join(tmp, "fake-home"), { recursive: true });
const hostGit = hostGitFor(join(tmp, "fake-home"));
const gitOut = hostGitFor(join(tmp, "fake-home"), { trim: true });
const host = await testHostRunner(join(tmp, "runner"));

function repo(dir: string): string {
  mkdirSync(dir, { recursive: true });
  hostGit(dir, ["init", "-q"]);
  writeFileSync(join(dir, "a.txt"), "one\n");
  writeFileSync(join(dir, ".gitignore"), ".worktrees/\n.env\n");
  hostGit(dir, ["add", "-A"]);
  hostGit(dir, ["commit", "-q", "-m", "first"]);
  return realpathSync(dir);
}
const branches = (root: string) => hostGit(root, ["branch", "--format=%(refname:short)"]).split("\n").filter(Boolean).sort();
const listed = (root: string) => hostGit(root, ["worktree", "list", "--porcelain"]).split("\n").filter((l) => l.startsWith("worktree ")).map((l) => l.slice(9));
/** A branch `b` off main with `n` commits of its own (made with a worktree-less commit-tree). */
function branchWith(root: string, b: string, n: number, from = "main"): string {
  let at = gitOut(root, ["rev-parse", from]);
  for (let i = 0; i < n; i++) at = gitOut(root, ["commit-tree", `${at}^{tree}`, "-p", at, "-m", `${b} ${i}`]);
  hostGit(root, ["update-ref", `refs/heads/${b}`, at]);
  return at;
}

describe("settleBranch: a branch goes only when none of its commits is its own", () => {
  let n = 0;
  const fresh = () => repo(join(host.ws, `b${++n}`));

  test("none of its own: deleted; one of its own: kept with unique 1 (the full ref name would have said 0); a prefix name is not excluded", async () => {
    const root = fresh();
    branchWith(root, "piayn/1", 0);
    branchWith(root, "piayn/2", 1);
    // piayn/3's tip is held by piayn/30 only (one commit more): `--exclude=piayn/3` must not take piayn/30 out too
    const t3 = branchWith(root, "piayn/3", 1);
    branchWith(root, "piayn/30", 1, t3);
    expect(await settleBranch(host.runner, root, "piayn/1")).toEqual({ name: "piayn/1", gone: true });
    expect(await settleBranch(host.runner, root, "piayn/2")).toEqual({ name: "piayn/2", gone: false, why: "commits", unique: 1 });
    expect(await settleBranch(host.runner, root, "piayn/3")).toEqual({ name: "piayn/3", gone: true });
    expect(branches(root)).toEqual(["main", "piayn/2", "piayn/30"]);
    expect(await branchVerdict(host.runner, root, "no/such")).toEqual({ why: "missing" });
  });

  test("held by a remote-tracking ref or a tag only: deleted; by refs/stash only: kept", async () => {
    const root = fresh();
    hostGit(root, ["update-ref", "refs/remotes/origin/r", branchWith(root, "r", 2)]);
    hostGit(root, ["tag", "v1", branchWith(root, "t", 1)]);
    hostGit(root, ["update-ref", "refs/stash", branchWith(root, "s", 1)]);
    expect(await Promise.all(["r", "t", "s"].map((b) => settleBranch(host.runner, root, b)))).toEqual([
      { name: "r", gone: true }, { name: "t", gone: true }, { name: "s", gone: false, why: "commits", unique: 1 },
    ]);
  });

  test("checked out in a worktree or a symbolic ref: kept", async () => {
    const root = fresh();
    hostGit(root, ["worktree", "add", "-q", "-b", "used", join(root, ".worktrees", "u"), "HEAD"]);
    hostGit(root, ["symbolic-ref", "refs/heads/sym", "refs/heads/main"]);
    expect(await settleBranch(host.runner, root, "used")).toEqual({ name: "used", gone: false, why: "checked_out" });
    expect(await settleBranch(host.runner, root, "sym")).toEqual({ name: "sym", gone: false, why: "symbolic" });
    expect(branches(root)).toEqual(["main", "sym", "used"]);
  });

  test("its tip moved after the look (a commit meanwhile): the delete at the tip looked at fails, it stays", async () => {
    const root = fresh();
    branchWith(root, "m", 0);
    const r = { ...host.runner, run: (argv: any, o: any) => { if (argv.includes("update-ref")) branchWith(root, "m", 1, "m"); return host.runner.run(argv, o); } };
    expect(await settleBranch(r as any, root, "m")).toEqual({ name: "m", gone: false, why: "moved" });
    expect(branches(root)).toEqual(["m", "main"]);
  });
});

describe("removeWorktree: the branches of what it removes", () => {
  let n = 0;
  const fresh = () => repo(join(host.ws, `w${++n}`));
  const outerAt = (root: string, id: string) => {
    const outer = join(root, ".piayn", "worktrees", id);
    hostGit(root, ["worktree", "add", "-q", "-b", `piayn/${id}`, outer, "HEAD"]);
    return outer;
  };

  test("its made branch without commits and a clean inner one's (any name, depth 2 too): deleted, deepest first, no record left", async () => {
    const root = fresh();
    const outer = outerAt(root, "10"), a = join(outer, ".worktrees", "a"), deep = join(a, ".worktrees", "deep");
    hostGit(root, ["worktree", "add", "-q", "-b", "feat/a", a, "HEAD"]);
    hostGit(root, ["worktree", "add", "-q", "-b", "feat/deep", deep, "HEAD"]);
    const out = await removeWorktree(host.runner, root, { path: outer, made: "piayn/10" });
    expect(out).toEqual({ removed: true, nested: [{ path: deep, branch: "feat/deep", branchGone: true }, { path: a, branch: "feat/a", branchGone: true }], branch: { name: "piayn/10", gone: true } });
    expect([existsSync(outer), listed(root), branches(root)]).toEqual([false, [root], ["main"]]);
  });

  test("its made branch with a commit stays (unique 1); without `made` the branch is not looked at", async () => {
    const root = fresh();
    const outer = outerAt(root, "11");
    hostGit(outer, ["commit", "-q", "--allow-empty", "-m", "work"]);
    expect((await removeWorktree(host.runner, root, { path: outer, made: "piayn/11" })).branch).toEqual({ name: "piayn/11", gone: false, why: "commits", unique: 1 });
    const o2 = outerAt(root, "12");
    expect((await removeWorktree(host.runner, root, { path: o2 })).branch).toBeUndefined();
    expect(branches(root)).toEqual(["main", "piayn/11", "piayn/12"]);
  });

  test("the agent switched the worktree to a branch of its own: piayn's made branch goes, the agent's stays", async () => {
    const root = fresh();
    const outer = outerAt(root, "13");
    hostGit(outer, ["checkout", "-q", "-b", "fe-case"]);
    hostGit(outer, ["commit", "-q", "--allow-empty", "-m", "the agent's"]);
    expect((await removeWorktree(host.runner, root, { path: outer, made: "piayn/13" })).branch).toEqual({ name: "piayn/13", gone: true });
    expect(branches(root)).toEqual(["fe-case", "main"]);
  });

  test("discardNested: dirty and locked inner ones go too, forced (their branches by the same rule)", async () => {
    const root = fresh();
    const outer = outerAt(root, "14"), d = join(outer, ".worktrees", "dirty"), l = join(outer, ".worktrees", "locked");
    hostGit(root, ["worktree", "add", "-q", "-b", "feat/dirty", d, "HEAD"]);
    hostGit(root, ["worktree", "add", "-q", "-b", "feat/locked", l, "HEAD"]);
    hostGit(l, ["commit", "-q", "--allow-empty", "-m", "kept work"]);
    hostGit(root, ["worktree", "lock", l]);
    writeFileSync(join(d, "a.txt"), "changed\n");
    writeFileSync(join(d, ".env"), "K=v\n");
    await expect(removeWorktree(host.runner, root, { path: outer, made: "piayn/14" })).rejects.toMatchObject({ code: "nested_worktrees" });
    const out = await removeWorktree(host.runner, root, { path: outer, made: "piayn/14" }, { discardNested: true });
    expect(out.removed).toBe(true);
    expect(out.nested.map((x) => [x.branch, x.branchGone]).sort()).toEqual([["feat/dirty", true], ["feat/locked", false]]);
    expect([existsSync(outer), listed(root), branches(root)]).toEqual([false, [root], ["feat/locked", "main"]]);
  });

  // (Stage 13.1c, D671) before: the folder went and nothing named the commits any more
  test("(D671) a detached HEAD's commits on no branch get a branch piayn/kept-<hash> before the folder goes, inner and outer, forced too; none of its own: no branch", async () => {
    const root = fresh();
    const outer = outerAt(root, "20"), a = join(outer, ".worktrees", "a"), b = join(outer, ".worktrees", "b"), same = join(outer, ".worktrees", "same");
    for (const p of [a, b, same]) hostGit(root, ["worktree", "add", "-q", "--detach", p, "HEAD"]);
    hostGit(outer, ["checkout", "-q", "--detach"]);
    const tips = [outer, a, b].map((p) => { hostGit(p, ["commit", "-q", "--allow-empty", "-m", `only in ${p}`]); return gitOut(p, ["rev-parse", "HEAD"]); });
    writeFileSync(join(b, "a.txt"), "changed\n");
    const out = await removeWorktree(host.runner, root, { path: outer, made: "piayn/20" }, { discardNested: true });
    const names = tips.map((t) => `piayn/kept-${t.slice(0, 12)}`);
    expect([...(out.kept ?? [])].sort()).toEqual([...names].sort());
    expect([existsSync(outer), listed(root), branches(root)]).toEqual([false, [root], ["main", ...names].sort()]);
    expect(names.map((n) => gitOut(root, ["rev-parse", n]))).toEqual(tips);
    // (its commit on a tag: nothing to keep)
    const o2 = outerAt(root, "21");
    hostGit(o2, ["checkout", "-q", "--detach"]);
    hostGit(o2, ["commit", "-q", "--allow-empty", "-m", "tagged"]);
    hostGit(o2, ["tag", "t21"]);
    expect((await removeWorktree(host.runner, root, { path: o2, made: "piayn/21" })).kept).toBeUndefined();
    expect(branches(root)).toEqual(["main", ...names].sort());
  });

  test("(D671) the look or the branch failing: the folder and its commit stay", async () => {
    const root = fresh();
    const outer = outerAt(root, "22"), a = join(outer, ".worktrees", "a");
    hostGit(root, ["worktree", "add", "-q", "--detach", a, "HEAD"]);
    hostGit(a, ["commit", "-q", "--allow-empty", "-m", "only here"]);
    const tip = gitOut(a, ["rev-parse", "HEAD"]);
    for (const bad of ["symbolic-ref", "rev-parse", "rev-list"]) {
      const failing: any = Object.create(host.runner);
      failing.run = (argv: string[], o: any) => (argv.includes(bad) ? Promise.resolve({ stdout: "", stderr: `no ${bad}`, code: 128 }) : host.runner.run(argv, o));
      await expect(removeWorktree(failing, root, { path: outer, made: "piayn/22" })).rejects.toThrow(`no ${bad}`);
      expect([bad, existsSync(a), existsSync(outer)]).toEqual([bad, true, true]);
    }
    hostGit(root, ["branch", `piayn/kept-${tip.slice(0, 12)}/x`]); // (the name cannot be made)
    await expect(removeWorktree(host.runner, root, { path: outer, made: "piayn/22" })).rejects.toThrow("making the branch");
    expect([gitOut(a, ["rev-parse", "HEAD"]), existsSync(outer)]).toEqual([tip, true]);
  });

  // (Stage 13.2j) before: only the commits up to the HEAD (c2, or what the rebase had made) were kept
  const five = (at: string) => { hostGit(at, ["checkout", "-q", "--detach"]); return [1, 2, 3, 4, 5].map((i) => { writeFileSync(join(at, `c${i}.txt`), `${i}\n`); hostGit(at, ["add", "-A"]); hostGit(at, ["commit", "-q", "-m", `c${i}`]); return gitOut(at, ["rev-parse", "HEAD"]); }); };
  const held = (root: string, sha: string) => gitOut(root, ["for-each-ref", "--contains", sha, "--format=%(refname:short)", "refs/heads"]).split("\n").filter(Boolean);
  for (const how of ["bisect", "bisect past its start", "bisect with a bad one before its start", "rebase --merge", "rebase --apply", "merge"] as const) {
    test(`(D671) a detached HEAD in the middle of a ${how}: the commits it points to are kept too`, async () => {
      const root = fresh(), outer = outerAt(root, "30"), c = five(outer), tip = c[4]!;
      const fails = (args: string[]) => expect(() => hostGit(outer, args)).toThrow();
      if (how === "bisect") hostGit(outer, ["bisect", "start", tip, "main"]);
      else if (how === "bisect past its start") { hostGit(outer, ["checkout", "-q", c[0]!]); hostGit(outer, ["bisect", "start", tip, "main"]); }
      else if (how === "bisect with a bad one before its start") hostGit(outer, ["bisect", "start", c[2]!, "main"]);
      else {
        writeFileSync(join(root, "c3.txt"), "other\n"); hostGit(root, ["add", "-A"]); hostGit(root, ["commit", "-q", "-m", "conflict"]);
        if (how === "merge") hostGit(outer, ["checkout", "-q", "--detach", "main"]);
        fails(how === "merge" ? ["merge", tip] : ["rebase", how.slice(7), "main"]);
      }
      expect(gitOut(outer, ["rev-parse", "HEAD"])).not.toBe(tip);
      const out = await removeWorktree(host.runner, root, { path: outer, made: "piayn/30" });
      expect(out.kept).toContain(`piayn/kept-${tip.slice(0, 12)}`);
      expect([existsSync(outer), gitOut(root, ["rev-parse", `piayn/kept-${tip.slice(0, 12)}`])]).toEqual([false, tip]);
      if (how.startsWith("bisect")) expect(out.kept).toHaveLength(1); // (the HEAD's, and (13.2t) the bad one's, are among them)
      if (how.startsWith("rebase")) expect(out.kept).toHaveLength(2); // (what the rebase made is in no other tip)
    });
  }

  test("(D671) what an operation points to cannot be read: the folder stays", async () => {
    const root = fresh(), outer = outerAt(root, "31"), c = five(outer);
    hostGit(outer, ["bisect", "start", c[4]!, "main"]);
    for (const bad of ["--git-path", "for-each-ref", "--no-index"]) {
      const failing: any = Object.create(host.runner);
      failing.run = (argv: string[], o: any) => (argv.includes(bad) ? Promise.resolve({ stdout: "", stderr: `no ${bad}`, code: 128 }) : host.runner.run(argv, o));
      await expect(removeWorktree(failing, root, { path: outer, made: "piayn/31" })).rejects.toThrow(`no ${bad}`);
      expect([bad, existsSync(outer)]).toEqual([bad, true]);
    }
  });

  // (Stage 13.2t) before: look_failed at every try, the folder could not be removed in the app
  test("(D671) an operation's file that is empty names no commit; one that cannot be read keeps the folder", async () => {
    const root = fresh(), outer = outerAt(root, "34"), tip = five(outer)[4]!;
    const at = (f: string) => gitOut(outer, ["rev-parse", "--path-format=absolute", "--git-path", f]);
    for (const f of ["BISECT_START", "MERGE_HEAD", "CHERRY_PICK_HEAD"]) writeFileSync(at(f), "");
    chmodSync(at("MERGE_HEAD"), 0o000);
    await expect(removeWorktree(host.runner, root, { path: outer, made: "piayn/34" })).rejects.toThrow("the read of MERGE_HEAD");
    expect(existsSync(outer)).toBe(true);
    chmodSync(at("MERGE_HEAD"), 0o644);
    expect((await removeWorktree(host.runner, root, { path: outer, made: "piayn/34" })).kept).toEqual([`piayn/kept-${tip.slice(0, 12)}`]);
    expect(existsSync(outer)).toBe(false);
  });
  // (Stage 13.3d) before: look_failed at every try here too
  const emptied = (at: string, how: string) => writeFileSync(gitOut(at, ["rev-parse", "--path-format=absolute", "--git-path", `rebase-${how}/orig-head`]), "");
  for (const how of ["merge", "apply"]) test(`(D671) a rebase --${how} whose orig-head is empty: the commit before its start in the HEAD's reflog is kept; not known for certain: the folder stays`, async () => {
    const root = fresh(), outer = outerAt(root, "36"), c = five(outer), tip = c[4]!;
    writeFileSync(join(root, "c3.txt"), "other\n"); hostGit(root, ["add", "-A"]); hostGit(root, ["commit", "-q", "-m", "conflict"]);
    const stays = async (why: string) => {
      await expect(removeWorktree(host.runner, root, { path: outer, made: "piayn/36" })).rejects.toThrow(`the read of rebase-${how}/orig-head`);
      expect([why, existsSync(outer), branches(root).filter((b) => b.startsWith("piayn/kept-"))]).toEqual([why, true, []]);
    };
    // (the rebase of a commit named to it, from another one: the reflog has only where the HEAD was)
    hostGit(outer, ["checkout", "-q", "--detach", c[0]!]);
    expect(() => hostGit(outer, ["rebase", `--${how}`, "main", tip])).toThrow();
    const file = gitOut(outer, ["rev-parse", "--path-format=absolute", "--git-path", `rebase-${how}/orig-head`]), was = readFileSync(file);
    writeFileSync(file, "");
    await stays("a commit named");
    writeFileSync(file, was);
    hostGit(outer, ["rebase", "--abort"]);
    hostGit(outer, ["checkout", "-q", "--detach", tip]);
    expect(() => hostGit(outer, ["rebase", `--${how}`, "main"])).toThrow();
    emptied(outer, how);
    const log = gitOut(outer, ["rev-parse", "--path-format=absolute", "--git-path", "logs/HEAD"]), lines = readFileSync(log);
    writeFileSync(log, "");
    await stays("no reflog");
    writeFileSync(log, lines);
    const orig = gitOut(outer, ["rev-parse", "ORIG_HEAD"]);
    hostGit(outer, ["update-ref", "ORIG_HEAD", "HEAD"]);
    await stays("another ORIG_HEAD");
    hostGit(outer, ["update-ref", "ORIG_HEAD", orig]);
    const out = await removeWorktree(host.runner, root, { path: outer, made: "piayn/36" });
    expect([existsSync(outer), held(root, tip), out.kept?.length]).toEqual([false, [`piayn/kept-${tip.slice(0, 12)}`], 2]); // (and what the rebase made)
  });

  // (Stage 13.3d) before: a HEAD on a branch was not looked past, and of several commits only the one it stopped at was seen
  for (const on of ["a branch", "a detached HEAD"]) for (const how of ["merge", "cherry-pick", "cherry-pick of several", "revert", "revert of several"]) {
    test(`(D671) ${on} in the middle of a ${how}: the commits it names are kept, one branch for the line`, async () => {
      const root = fresh(), outer = outerAt(root, "40"), c = five(outer);
      hostGit(outer, ["checkout", "-q", "piayn/40"]);
      writeFileSync(join(outer, "c3.txt"), "other\n"); writeFileSync(join(outer, "c4.txt"), "other\n"); hostGit(outer, ["add", "-A"]); hostGit(outer, ["commit", "-q", "-m", "conflict"]);
      if (on !== "a branch") hostGit(outer, ["checkout", "-q", "--detach"]);
      const several = how.endsWith("several"), last = several || how === "merge" ? c[4]! : c[3]!;
      expect(() => hostGit(outer, how === "merge" ? ["merge", last] : [how.split(" ")[0]!, ...(several ? [c[2]!, c[3]!, last] : [last])])).toThrow();
      const out = await removeWorktree(host.runner, root, { path: outer, made: "piayn/40" });
      expect([existsSync(outer), out.kept, held(root, last)]).toEqual([false, [`piayn/kept-${last.slice(0, 12)}`], [`piayn/kept-${last.slice(0, 12)}`]]);
      expect(branches(root)).toContain("piayn/40"); // (its own commit)
    });
  }

  test("(D671) what a rebase was given beside its own commits, and what it has made on another line, are kept", async () => {
    const root = fresh(), extra = outerAt(root, "41"), outer = outerAt(root, "42"), c = five(extra);
    const one = (name: string, text: string) => { writeFileSync(join(outer, name), text); hostGit(outer, ["add", "-A"]); hostGit(outer, ["commit", "-q", "-m", name]); return gitOut(outer, ["rev-parse", "HEAD"]); };
    hostGit(root, ["worktree", "remove", "--force", extra]);
    // picks added to a rebase -i: it stops at the first, the second is only in its todo
    hostGit(outer, ["checkout", "-q", "--detach"]); one("c1.txt", "mine\n");
    const other = gitOut(root, ["commit-tree", "main^{tree}", "-p", "main", "-m", "another line"]);
    const add = `sh -c 'printf "pick %s\n" ${c[0]} ${other} >> "$1"' x`;
    expect(() => hostGit(outer, ["rebase", "-i", "HEAD~1"], { GIT_SEQUENCE_EDITOR: add })).toThrow();
    await removeWorktree(host.runner, root, { path: outer, made: "piayn/42" });
    expect([c[0]!, other].map((x) => held(root, x))).toEqual([c[0]!, other].map((x) => [`piayn/kept-${x.slice(0, 12)}`]));
    // (rebase --quit leaves REBASE_HEAD behind: a finished one's, nothing to keep)
    const r3 = fresh(), o3 = outerAt(r3, "45"); five(o3);
    writeFileSync(join(r3, "c3.txt"), "other\n"); hostGit(r3, ["add", "-A"]); hostGit(r3, ["commit", "-q", "-m", "conflict"]);
    expect(() => hostGit(o3, ["rebase", "main"])).toThrow();
    hostGit(o3, ["rebase", "--quit"]); hostGit(o3, ["checkout", "-q", "-f", "piayn/45"]);
    expect(gitOut(o3, ["rev-parse", "REBASE_HEAD"])).toMatch(/^[0-9a-f]{40}$/);
    expect((await removeWorktree(host.runner, r3, { path: o3, made: "piayn/45" })).kept).toBeUndefined();
    // rebase --rebase-merges: the side line's new commits are its label's (refs/rewritten/)
    const r2 = fresh(), o2 = outerAt(r2, "43"), at = (args: string[]) => gitOut(o2, args);
    const make = (name: string, text: string) => { writeFileSync(join(o2, name), text); hostGit(o2, ["add", "-A"]); hostGit(o2, ["commit", "-q", "-m", name]); };
    hostGit(o2, ["checkout", "-q", "--detach"]); make("side.txt", "s\n"); const side = at(["rev-parse", "HEAD"]);
    hostGit(o2, ["checkout", "-q", "--detach", "main"]); make("c3.txt", "mine\n");
    hostGit(o2, ["merge", "-q", "--no-ff", "-m", "both", side]);
    writeFileSync(join(r2, "c3.txt"), "other\n"); hostGit(r2, ["add", "-A"]); hostGit(r2, ["commit", "-q", "-m", "conflict"]);
    expect(() => hostGit(o2, ["rebase", "--rebase-merges", "main"])).toThrow();
    const made = at(["for-each-ref", "--format=%(objectname) %(contents:subject)", "refs/rewritten"]).split("\n").find((l) => l.endsWith(" side.txt"))!.split(" ")[0]!;
    expect(made).not.toBe(side);
    await removeWorktree(host.runner, r2, { path: o2, made: "piayn/43" });
    expect(held(r2, made)).toEqual([`piayn/kept-${made.slice(0, 12)}`]);
  });

  // (Stage 13.3l) before: the changes were in no status and went with the folder
  for (const [how, name] of [["rebase --merge", "rebase-merge/autostash"], ["rebase --apply", "rebase-apply/autostash"], ["merge", "MERGE_AUTOSTASH"]] as const) {
    test(`(D671) the changes a ${how} --autostash put away are kept on a branch git stash apply takes, with the commits under them; not read: the folder stays`, async () => {
      const root = fresh(), outer = outerAt(root, "46"), tip = five(outer)[4]!;
      writeFileSync(join(root, "c3.txt"), "other\n"); hostGit(root, ["add", "-A"]); hostGit(root, ["commit", "-q", "-m", "conflict"]);
      if (how === "merge") hostGit(outer, ["checkout", "-q", "-B", "piayn/46"]); // (the HEAD on a branch)
      writeFileSync(join(outer, "a.txt"), "mine\n"); writeFileSync(join(outer, "added.txt"), "added\n"); hostGit(outer, ["add", "added.txt"]);
      expect(() => hostGit(outer, [...how.split(" "), "--autostash", "main"])).toThrow();
      expect([readFileSync(join(outer, "a.txt"), "utf8"), existsSync(join(outer, "added.txt"))]).toEqual(["one\n", false]);
      const file = gitOut(outer, ["rev-parse", "--path-format=absolute", "--git-path", name]), was = readFileSync(file, "utf8"), stash = was.trim();
      const stays = async (why: string) => {
        await expect(removeWorktree(host.runner, root, { path: outer, made: "piayn/46" })).rejects.toThrow(`the read of ${name}`);
        expect([why, existsSync(outer), branches(root).filter((b) => b.startsWith("piayn/kept-"))]).toEqual([why, true, []]);
      };
      for (const bad of ["", "no hash\n"]) { writeFileSync(file, bad); await stays(bad); }
      writeFileSync(file, was); chmodSync(file, 0o000); await stays("not readable"); chmodSync(file, 0o644);
      const out = await removeWorktree(host.runner, root, { path: outer, made: "piayn/46" }), on = `piayn/kept-${stash.slice(0, 12)}`;
      // (the stash's parent is the tip: it has no branch of its own, and is held by the stash's)
      expect([existsSync(outer), held(root, stash), out.kept?.includes(`piayn/kept-${tip.slice(0, 12)}`), held(root, tip).includes(on)]).toEqual([false, [on], false, true]);
      const back = outerAt(root, "47");
      hostGit(back, ["checkout", "-q", "--detach", tip]); hostGit(back, ["stash", "apply", on]);
      expect(["a.txt", "added.txt"].map((f) => readFileSync(join(back, f), "utf8"))).toEqual(["mine\n", "added\n"]);
    });
  }

  test("(D671) a todo that is not read, or is too long, keeps the folder; a commit that is gone holds nothing back", async () => {
    const root = fresh(), outer = outerAt(root, "44"), c = five(outer);
    hostGit(outer, ["checkout", "-q", "piayn/44"]);
    writeFileSync(join(outer, "c3.txt"), "other\n"); hostGit(outer, ["add", "-A"]); hostGit(outer, ["commit", "-q", "-m", "conflict"]);
    expect(() => hostGit(outer, ["cherry-pick", c[2]!, c[4]!])).toThrow();
    const todo = gitOut(outer, ["rev-parse", "--path-format=absolute", "--git-path", "sequencer/todo"]), was = readFileSync(todo, "utf8");
    const failing: any = Object.create(host.runner);
    failing.run = (argv: string[], o: any) => (argv.includes("cat-file") ? Promise.resolve({ stdout: "", stderr: "no cat-file", code: 128 }) : host.runner.run(argv, o));
    await expect(removeWorktree(failing, root, { path: outer, made: "piayn/44" })).rejects.toThrow("no cat-file");
    for (const [text, why] of [["", "sequencer/todo"], [`${was}\0\0\0\n`, "a line piayn does not read"], [`${was}pick\n`, "a line piayn does not read"], [was.repeat(TODO_MAX), `more than ${TODO_MAX} lines`]] as const) {
      writeFileSync(todo, text);
      await expect(removeWorktree(host.runner, root, { path: outer, made: "piayn/44" })).rejects.toThrow(why);
      expect([why, existsSync(outer), branches(root)]).toEqual([why, true, ["main", "piayn/44"]]);
    }
    writeFileSync(todo, `${was}pick ${"1".repeat(40)} gone\n`);
    writeFileSync(join(todo, "..", "..", "CHERRY_PICK_HEAD"), `${"2".repeat(40)}\n`);
    const out = await removeWorktree(host.runner, root, { path: outer, made: "piayn/44" });
    expect([existsSync(outer), out.kept]).toEqual([false, [`piayn/kept-${c[4]!.slice(0, 12)}`]]);
  });
  for (const attr of ["* binary", "* -diff"]) test(`(D671) a repository whose .gitattributes say "${attr}": the operation's files are read all the same`, async () => {
    const root = fresh();
    writeFileSync(join(root, ".gitattributes"), `${attr}\n`); hostGit(root, ["add", "-A"]); hostGit(root, ["commit", "-q", "-m", "attributes"]);
    const outer = outerAt(root, "35"), tip = five(outer)[4]!;
    hostGit(outer, ["bisect", "start", tip, "main"]);
    expect((await removeWorktree(host.runner, root, { path: outer, made: "piayn/35" })).kept).toEqual([`piayn/kept-${tip.slice(0, 12)}`]);
  });

  test("(Stage 13.2j) discardWorktree: a branch with a commit of its own (a setup command's) stays, one without goes", async () => {
    const root = fresh(), a = outerAt(root, "32"), b = outerAt(root, "33");
    hostGit(a, ["commit", "-q", "--allow-empty", "-m", "by the setup command"]);
    const tip = gitOut(a, ["rev-parse", "HEAD"]);
    await discardWorktree(host.runner, root, { path: a, branch: "piayn/32", source: root });
    await discardWorktree(host.runner, root, { path: b, branch: "piayn/33", source: root });
    expect([existsSync(a), existsSync(b), branches(root), held(root, tip)]).toEqual([false, false, ["main", "piayn/32"], ["piayn/32"]]);
  });

  test("dropClaim (D368): a commit only refs/stash holds is the branch's own, the branch stays", async () => {
    const root = fresh();
    const tip = branchWith(root, "piayn/15", 1);
    hostGit(root, ["update-ref", "refs/stash", tip]);
    mkdirSync(join(root, ".piayn", "worktrees"), { recursive: true });
    const nonce = newClaim();
    writeFileSync(claimPath(POSIX_PATHS, root, "15"), `${JSON.stringify({ session: "15", nonce, path: join(root, ".piayn", "worktrees", "15"), branch: "piayn/15" })}\n`);
    const d: any = await dropClaim(host.runner, root, "15", nonce);
    expect([d.removed, d.kept]).toEqual([[], ["the branch piayn/15 (commits of its own)"]]);
  });
});

describe("the routes, a local project and an SSH remote project (the fake ssh)", () => {
  const home = join(tmp, "home");
  let srv: Srv, c: Client, f: FakeSsh, hostId = "";
  beforeAll(async () => {
    f = fakeSsh(tmp, { config: `Host devbox\n  HostName 192.0.2.92\n  IdentityFile ${join(tmp, "no-such-key")}\n  UserKnownHostsFile ${join(tmp, "no-such-kh")}\n` });
    srv = await startServer({ home, env: sshEnv(f) });
    c = client(srv.base);
    expect((await c.post("/api/extensions", { id: "ssh", on: true })).status).toBe(200);
    const r = await c.post("/api/ssh/resolve", { dest: "devbox" });
    const add = await c.post("/api/ssh/hosts", { dest: "devbox", expect: r.j.hash });
    expect(add.status).toBe(201);
    hostId = add.j.id;
    await poll("the host ready", async () => (await c.get("/api/ssh")).j.hosts.find((h: any) => h.id === hostId)?.state === "ready", { ms: 30_000 });
  }, 60_000);
  afterAll(async () => { await srv?.stop(); });

  for (const where of ["local", "ssh"] as const) {
    test(`${where}: Remove worktree deletes an empty made branch (an asked name too) and keeps one with a commit; {nested: "discard"}; the trash's finish records its branch`, async () => {
      const root = where === "local" ? repo(join(tmp, "local-proj")) : repo(join(f.remoteHome("192.0.2.92"), "proj"));
      const p = where === "local" ? await c.post("/api/projects", { path: root }) : await c.post("/api/projects", { host: hostId, path: root });
      expect(p.status).toBe(201);
      const pid = String(p.j.id);
      const make = async (o: Record<string, unknown> = {}) => {
        const r = await c.post("/api/sessions", { projectId: pid, worktree: true, ...o });
        expect(r.status).toBe(201);
        return { id: String(r.j.id), outer: join(root, ".piayn", "worktrees", String(r.j.id)) };
      };
      // an empty made branch, under an asked name (made follows the rename)
      const a = await make({ branch: `asked-${where}` });
      const da = await c.del(`/api/sessions/${a.id}/worktree`);
      expect([da.status, da.j.branch, da.j.branchGone, da.j.nested]).toEqual([200, `asked-${where}`, true, 0]);
      expect(branches(root)).not.toContain(`asked-${where}`);
      const notes = (await c.get(`/api/sessions/${a.id}/state`)).j.items.filter((i: any) => i.type === "note").map((i: any) => [i.code, i.params]);
      expect(notes.at(-1)).toEqual(["worktree_removed_gone", { branch: `asked-${where}` }]);
      // a made branch with a commit stays
      const b = await make();
      hostGit(b.outer, ["commit", "-q", "--allow-empty", "-m", "kept"]);
      const db = await c.del(`/api/sessions/${b.id}/worktree`);
      expect([db.status, db.j.branchGone]).toEqual([200, false]);
      expect(branches(root)).toContain(`piayn/${b.id}`);
      // (Stage 13.1c, D671) its own HEAD detached with a commit: kept on a branch, the log names it
      const h = await make();
      hostGit(h.outer, ["checkout", "-q", "--detach"]);
      hostGit(h.outer, ["commit", "-q", "--allow-empty", "-m", "on no branch"]);
      const tip = gitOut(h.outer, ["rev-parse", "HEAD"]), keptOn = `piayn/kept-${tip.slice(0, 12)}`;
      expect((await c.del(`/api/sessions/${h.id}/worktree`)).status).toBe(200);
      expect([existsSync(h.outer), branches(root).includes(keptOn) && gitOut(root, ["rev-parse", keptOn])]).toEqual([false, tip]);
      await waitLog(srv, `its commits on no branch kept on ${keptOn}`);
      // (Stage 13.2j) in the middle of a rebase: the commits it has not taken yet too
      const g = await make();
      hostGit(g.outer, ["checkout", "-q", "--detach"]);
      for (const t of ["g1", "g2"]) { writeFileSync(join(g.outer, "g.txt"), `${t}\n`); hostGit(g.outer, ["add", "-A"]); hostGit(g.outer, ["commit", "-q", "-m", t]); }
      const last = gitOut(g.outer, ["rev-parse", "HEAD"]);
      expect(() => hostGit(g.outer, ["rebase", "--onto", "main", "HEAD~1"])).toThrow();
      expect((await c.del(`/api/sessions/${g.id}/worktree`)).status).toBe(200);
      expect([existsSync(g.outer), gitOut(root, ["rev-parse", `piayn/kept-${last.slice(0, 12)}`])]).toEqual([false, last]);
      // (Stage 13.3d) on its branch, a cherry-pick of two stopped at the first: the second is only in its todo
      const q = await make();
      hostGit(q.outer, ["checkout", "-q", "--detach"]);
      const two = ["q1", "q2"].map((t) => { writeFileSync(join(q.outer, `${t}.txt`), `${t}\n`); hostGit(q.outer, ["add", "-A"]); hostGit(q.outer, ["commit", "-q", "-m", t]); return gitOut(q.outer, ["rev-parse", "HEAD"]); });
      hostGit(q.outer, ["checkout", "-q", `piayn/${q.id}`]);
      writeFileSync(join(q.outer, "q1.txt"), "other\n"); hostGit(q.outer, ["add", "-A"]); hostGit(q.outer, ["commit", "-q", "-m", "conflict"]);
      expect(() => hostGit(q.outer, ["cherry-pick", ...two])).toThrow();
      expect((await c.del(`/api/sessions/${q.id}/worktree`)).status).toBe(200);
      expect([existsSync(q.outer), gitOut(root, ["rev-parse", `piayn/kept-${two[1]!.slice(0, 12)}`])]).toEqual([false, two[1]]);
      // a dirty inner one: 409, then {nested: "discard"} removes it all
      const d = await make();
      const inner = join(d.outer, ".worktrees", "x");
      hostGit(d.outer, ["worktree", "add", "-q", "-b", `feat/x-${d.id}`, inner, "HEAD"]);
      writeFileSync(join(inner, "a.txt"), "inner change\n");
      expect((await c.del(`/api/sessions/${d.id}/worktree`)).status).toBe(409);
      const delBody = (body: unknown) => c.call(`/api/sessions/${d.id}/worktree`, { method: "DELETE", headers: { origin: srv.base, "content-type": "application/json" }, body: JSON.stringify(body) });
      expect((await delBody({ nested: "bad" })).status).toBe(400);
      const dd = await delBody({ nested: "discard" });
      expect([dd.status, dd.j.branchGone, dd.j.nested]).toEqual([200, true, 1]);
      expect([existsSync(d.outer), listed(root), branches(root).filter((x) => [`piayn/${d.id}`, `feat/x-${d.id}`].includes(x))]).toEqual([false, [root], []]);
      // the trash's finish: the folder and its empty branch go, the record says so
      const t = await make();
      expect((await c.post(`/api/sessions/${t.id}/delete`, {})).status).toBe(200);
      expect((await c.post(`/api/trash/${t.id}/purge`, {})).status).toBe(200);
      await waitLog(srv, new RegExp(`session ${t.id}: removed its worktree \\(branch piayn/${t.id} deleted: its commits are all in other branches\\)`), 20_000);
      expect([existsSync(t.outer), branches(root).includes(`piayn/${t.id}`), readFileSync(join(root, "a.txt"), "utf8")]).toEqual([false, false, "one\n"]);
    }, 90_000);
  }
});
