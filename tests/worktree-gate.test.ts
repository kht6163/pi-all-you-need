// Stage 10.9i (D545, after pi-pocket (MIT) #523): one repository's worktree git steps from several sessions at once
// (src/worktrees.ts repoGate). MAKES makes from the same source with its changes carried (worktree add, git stash
// create, stash apply, ls-files), another worktree discarded (worktree remove, prune, branch -D) and another's branch
// renamed (branch -m), all in one Promise.all, ROUNDS times over one repository. Counted: a throw, a *.lock left, a
// worktree without the source's changes or new file, the source changed, a branch or folder left or not renamed.
// Before the gate (03573130): every failure was a stash create's "Unable to create .../.git/index.lock: File exists"
// (two makes refreshing the source's index at once) — 2 makes: 4 of 30 rounds; 4 makes: 9–16 of 16, 19 of 40.
// WT_GATE_ROUNDS / WT_GATE_MAKES / WT_GATE_FILES change the load for a measurement.
// Run: bun run t tests/worktree-gate.test.ts
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createWorktree, discardWorktree, newClaim, releaseClaim, renameWorktreeBranch, type Worktree } from "../src/worktrees.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { hostGitFor } from "./helpers/git.ts";
import { NO_AUTO_GC, withGitPath } from "./helpers/git-remote.ts";
import { testHostRunner } from "./helpers/runner.ts";

cleanEnv();
const tmp = tmpHome("piayn-wt-gate-");
mkdirSync(join(tmp, "fake-home"), { recursive: true });
const ownGit = hostGitFor(join(tmp, "fake-home"));
const hostGit = (cwd: string, args: string[]) => ownGit(cwd, args, { PATH: withGitPath() });
const host = await testHostRunner(join(tmp, "runner"));
const ROUNDS = Number(process.env.WT_GATE_ROUNDS) || 8;
const MAKES = Number(process.env.WT_GATE_MAKES) || 4;
const FILES = Number(process.env.WT_GATE_FILES) || 200;

/** Every *.lock under the repository's .git (index.lock, config.lock, a worktree's index.lock, a ref's lock). */
function locks(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== "objects") locks(p, out); }
    else if (e.name.endsWith(".lock")) out.push(p);
  }
  return out;
}

describe("one repository's worktree git steps at once (Stage 10.9i)", () => {
  test(`${MAKES} carried makes from one source, a discard and a rename together, ${ROUNDS} rounds: none fails`, async () => {
    const root = host.ws;
    hostGit(root, ["init", "-q"]);
    for (let i = 0; i < FILES; i++) writeFileSync(join(root, `f${i}.txt`), `line ${i}\n`);
    hostGit(root, ["add", "-A"]);
    hostGit(root, [...NO_AUTO_GC, "commit", "-q", "-m", "first"]);
    hostGit(root, ["config", "gc.auto", "0"]);
    const wtPath = (n: string) => join(root, ".piayn", "worktrees", n);
    const fails: string[] = [];
    const branchList = () => hostGit(root, ["branch", "--list", "piayn/*", "--format=%(refname:short)"]).split("\n").filter(Boolean);
    let sid = 1000;
    for (let round = 0; round < ROUNDS; round++) {
      const say = (s: string) => fails.push(`round ${round}: ${s}`);
      // the source's uncommitted changes (tracked files) and a new file, different each round
      for (let i = 0; i < FILES; i += 10) writeFileSync(join(root, `f${i}.txt`), `line ${i}\nround ${round}\n`);
      writeFileSync(join(root, `new-${round}.txt`), `new ${round}\n`);
      const diff = hostGit(root, ["diff"]);
      // a worktree to discard and one to rename, made before
      const gone: Worktree = { path: wtPath(`g${round}`), branch: `piayn/${sid++}`, source: root };
      const ren: Worktree = { path: wtPath(`r${round}`), branch: `piayn/${sid++}`, source: root };
      for (const w of [gone, ren]) hostGit(root, ["worktree", "add", "-q", "-b", w.branch, w.path, "HEAD"]);
      const to = `done/r${round}`;
      const ids = Array.from({ length: MAKES }, () => String(sid++));
      const r = await Promise.allSettled([
        ...ids.map((id) => createWorktree(host.runner, root, id, root, { claim: newClaim() })),
        discardWorktree(host.runner, root, gone),
        renameWorktreeBranch(host.runner, root, ren, to),
      ]);
      r.forEach((x, i) => { if (x.status === "rejected") say(`step ${i} threw: ${String((x.reason as any)?.message ?? x.reason).split("\n")[0]}`); });
      const rn = r[MAKES + 1]!;
      if (rn.status === "fulfilled" && rn.value !== undefined) say(`rename failed: ${rn.value}`);
      for (let i = 0; i < MAKES; i++) {
        const m = r[i];
        if (m.status !== "fulfilled") continue;
        const w = m.value.worktree;
        await releaseClaim(host.runner, root, ids[i], w);
        if (hostGit(w.path, ["diff"]) !== diff) say(`make ${i}: the changes carried differ`);
        if (!existsSync(join(w.path, `new-${round}.txt`))) say(`make ${i}: the new file not carried`);
      }
      if (hostGit(root, ["diff"]) !== diff) say("the source's changes changed");
      if (hostGit(root, ["stash", "list"]).trim()) say("a stash entry left");
      const bl = branchList();
      if (bl.includes(gone.branch) || existsSync(gone.path)) say(`discard left ${bl.includes(gone.branch) ? "the branch" : "the folder"}`);
      if (bl.includes(ren.branch) || !hostGit(root, ["branch", "--list", to]).trim()) say("not renamed");
      const left = locks(join(root, ".git"));
      if (left.length) say(`locks left: ${left.map((p) => p.slice(root.length)).join(", ")}`);
      // the worktrees go for the next round (not part of what is measured)
      for (const w of [...r.slice(0, MAKES).flatMap((m) => (m.status === "fulfilled" ? [m.value.worktree] : [])), ren]) {
        try { hostGit(root, ["worktree", "remove", "--force", "--force", w.path]); } catch {}
      }
      hostGit(root, ["checkout", "-q", "--", "."]);
    }
    console.log(`worktree gate race: ${ROUNDS} rounds, ${fails.length} failures${fails.length ? `\n${fails.join("\n")}` : ""}`);
    expect(fails).toEqual([]);
  }, 600_000);
});
