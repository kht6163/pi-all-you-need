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
import { ownNamespace, type FullWorktreeSettings } from "./worktree-settings.ts";
import { renameWorktreeBranch, WorktreeError, type WorktreeCopyPlan, type WorktreeMade } from "./worktrees.ts";
import { refuse } from "./refusal.ts";

/** The copy a make does: the project's (off unless set), `asked` true (auto when the project's is off) or false (none). */
export function copyPlan(set: FullWorktreeSettings, asked?: boolean): WorktreeCopyPlan | undefined {
  if (asked === false) return undefined;
  if (set.copy.use === "off") return asked ? { use: "auto", patterns: [] } : undefined;
  return { use: set.copy.use, patterns: [...set.copy.patterns] };
}

/**
 * (Stage 10.3b, D487; a fork's too, Stage 10.3f) The setup command a make runs: the project's, unless `asked` is false;
 * true without one is 400 bad_worktree {reason: no_setup}, anything but a boolean 400 {reason: bad_setup} (a request
 * never carries a command's text).
 */
export function setupChoice(set: FullWorktreeSettings, asked: unknown): { command: string; timeoutS: number } | undefined {
  if (asked !== undefined && typeof asked !== "boolean") throw refuse(WorktreeError, "bad_worktree", "setup must be true or false", { status: 400, params: { reason: "bad_setup" } });
  if (asked === true && !set.setup) throw refuse(WorktreeError, "bad_worktree", "the project has no setup command", { status: 400, params: { reason: "no_setup" } });
  return asked !== false && set.setup ? set.setup : undefined;
}

/** (Stage 10.3f) A value the setup command's env takes: no control character (a path or a branch never has one), 4096 characters at most. */
const envValue = (v: string) => v.length <= 4096 && !/[\x00-\x1f\x7f]/.test(v);
/**
 * (Stage 10.3f; design 03 §2) The setup command's env (Conductor's way: where it runs, fixed names, the server's values):
 * PIAYN_ROOT_PATH the project's root, PIAYN_WORKTREE_PATH the new worktree, PIAYN_SESSION_ID the session, PIAYN_BRANCH
 * its branch (as renamed). A value that is not one (above) is left out.
 */
export function setupEnv(root: string, made: WorktreeMade, sessionId: string): Record<string, string> {
  const all: Record<string, string> = { PIAYN_ROOT_PATH: root, PIAYN_WORKTREE_PATH: made.worktree.path, PIAYN_SESSION_ID: sessionId, PIAYN_BRANCH: made.worktree.branch };
  return Object.fromEntries(Object.entries(all).filter(([, v]) => typeof v === "string" && envValue(v)));
}

/**
 * A branch name asked for (POST /api/sessions {branch}), checked before any session exists: one git takes
 * (WorktreeError 400 bad_branch) and no branch has (409 branch_exists).
 */
export async function checkNewBranch(b: ProjectBackend, root: string, name: unknown): Promise<string> {
  // (as WorktreeError: the new session's refusals, codedError answers them)
  const ok = await checkBranchName(b, root, name).catch((e) => { throw e instanceof BranchError ? refuse(WorktreeError, e.code, e.message, { status: e.status }) : e; });
  // (Stage 10.3s, SR3 O6) piayn/<id> are the sessions' own: one asked for would take a later session's name
  if (ownNamespace(ok)) throw refuse(WorktreeError, "bad_branch", "piayn/ names are the sessions' own: choose another name", { status: 400 });
  const r = await git(b, root, ["show-ref", "--verify", "--quiet", `refs/heads/${ok}`]);
  if (r.code === 0) throw refuse(WorktreeError, "branch_exists", "a branch with that name exists already", { status: 409 });
  if (r.code !== 1) throw refuse(WorktreeError, "bad_branch", "could not look up that branch name", { status: 400 });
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
  await setWorktreeBranch(conv, to, { made: true }); // (Stage 11.9t, D601: the branch piayn made, renamed)
  made.worktree.branch = to;
  return undefined;
}
