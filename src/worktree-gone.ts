// Where a session's worktree is, and what its tools say when its folder is gone (Stage 11.9p, D597; the design
// .wt/notes/11.8/design-worktree-life.md §4.10, decision 1 A). A leaf (path-flavor.ts only): the tools' envs
// (src/confined-env.ts, src/ssh/env.ts), the project runners (src/project-runner.ts localLocate, src/ssh/remote.ts locate)
// and the "!" command, goal check and background task read it before src/worktrees.ts could be imported there.
// A session's worktree folder removed outside piayn (rm -rf, git worktree prune, a cleanup by hand) used to send its
// tools to the project root ("its tools fall back to the root instead of failing every call", Stage 2.3b): the agent's
// bash and edits then changed the main checkout, where other sessions and the user work (X4 (5)). Now each of them
// ends with worktreeGoneText and nothing runs. The banner with [Make it again] / [Continue without a worktree] is wave
// 11.8's (W4); until then the user's way on is Remove worktree (the folder gone: git's record pruned, the session in
// the root again), said in the sentence.
import { join } from "node:path";
import { POSIX_PATHS, type PathFlavor } from "./path-flavor.ts";

/** Where the worktrees of a project live, relative to its root; "/.piayn/" goes into .git/info/exclude. */
export const WORKTREES_DIR = ".piayn/worktrees";

/** Whether `cwd` is a session worktree folder of the project at `root` (or inside one): its top folder, else undefined. */
export function worktreeRootOf(root: string, cwd: string, P: PathFlavor = POSIX_PATHS): string | undefined {
  if (P !== POSIX_PATHS) {
    // (an SSH remote project's Windows paths, Stage 3.9e2: the same rule, without case)
    const b = P.join(root, WORKTREES_DIR);
    if (!P.within(cwd, b) || P.same(cwd, b)) return undefined;
    const n = P.relative(b, cwd).split(/[\\/]/)[0];
    return n ? P.join(b, n) : undefined;
  }
  const base = join(root, WORKTREES_DIR) + "/";
  if (!cwd.startsWith(base)) return undefined;
  const name = cwd.slice(base.length).split("/")[0];
  return name ? base + name : undefined;
}

/** The error code of a call refused for it (an SSH host's helper; the routes have none yet). */
export const WORKTREE_GONE = "worktree_gone";

/** The one sentence every tool, "!" command, goal check and background task of such a session ends with. */
export const worktreeGoneText = (top: string): string =>
  `This session's worktree folder ${top} is gone (removed outside piayn). Nothing runs until it is back: piayn does not run anything in the project root instead. Tell the user; they can make it again with git, or remove the session's worktree (session menu > Remove worktree) to go on in the project root.`;
