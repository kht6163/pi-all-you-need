// What a new worktree gets beyond git worktree add (Stage 10.3b, D486, D488; design .wt/notes/10.3/design/02-settings-api.md
// §4): the ignored files to copy (the project's copy setting, turned on or off by the request) and the branch's name
// (the project's prefix, or a name asked for), shared by a new session (src/server.ts newSession) and a fork
// (src/features/fork.ts). The rename runs once the session has the worktree, under the same lock: the make itself
// keeps piayn/<name> (its claim's, D368; an SSH host's helper's).
import type { ProjectBackend } from "./backend.ts";
import { BranchError, checkBranchName } from "./branches.ts";
import { maskAll } from "./mask.ts";
import { git } from "./project-runner.ts";
import { setWorktreeBranch } from "./session-folder.ts";
import type { FullWorktreeSettings } from "./worktree-settings.ts";
import { renameWorktreeBranch, WorktreeError, type WorktreeCopyPlan, type WorktreeMade } from "./worktrees.ts";

/** The copy a make does: the project's (off unless set), `asked` true (auto when the project's is off) or false (none). */
export function copyPlan(set: FullWorktreeSettings, asked?: boolean): WorktreeCopyPlan | undefined {
  if (asked === false) return undefined;
  if (set.copy.use === "off") return asked ? { use: "auto", patterns: [] } : undefined;
  return { use: set.copy.use, patterns: [...set.copy.patterns] };
}

/**
 * A branch name asked for (POST /api/sessions {branch}), checked before any session exists: one git takes
 * (WorktreeError 400 bad_branch) and no branch has (409 branch_exists).
 */
export async function checkNewBranch(b: ProjectBackend, root: string, name: unknown): Promise<string> {
  // (as WorktreeError: the new session's refusals, codedError answers them)
  const ok = await checkBranchName(b, root, name).catch((e) => { throw e instanceof BranchError ? new WorktreeError(e.status, e.code, e.message) : e; });
  const r = await git(b, root, ["show-ref", "--verify", "--quiet", `refs/heads/${ok}`]);
  if (r.code === 0) throw new WorktreeError(409, "branch_exists", "a branch with that name exists already");
  if (r.code !== 1) throw new WorktreeError(400, "bad_branch", "could not look up that branch name");
  return ok;
}

/**
 * The made worktree's branch renamed when the project's prefix is not piayn/ or a name was asked for (`asked`): the
 * session's meta and `made` follow. A rename git refuses (a branch of that name came meanwhile) keeps piayn/<name>:
 * logged, the answer's `branchKept`. The caller holds the session lock and the session has the worktree.
 */
export async function nameBranch(b: ProjectBackend, root: string, conv: any, made: WorktreeMade, set: FullWorktreeSettings, asked: string | undefined, log: (l: string) => void): Promise<string | undefined> {
  const name = made.worktree.branch.slice("piayn/".length);
  const to = asked ?? (set.branchPrefix === "piayn/" ? undefined : `${set.branchPrefix}${name}`);
  if (!to || to === made.worktree.branch) return undefined;
  const failed = await checkBranchName(b, root, to).then(() => renameWorktreeBranch(b, root, made.worktree, to), () => "not a branch name git takes");
  if (failed) {
    log(`session ${conv.id}: its branch stays ${maskAll(made.worktree.branch)} (renaming it to ${maskAll(to)} failed: ${failed})`);
    return "rename_failed";
  }
  await setWorktreeBranch(conv, to);
  made.worktree.branch = to;
  return undefined;
}
