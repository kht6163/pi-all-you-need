// Whether each project can have a worktree (Stage 12.4m, D638): what a project whose owner never picked what its new
// sessions start in shows (src/worktree-settings.ts envOf: ask where one can be made, here elsewhere). Found by
// src/worktrees.ts checkWorktreeSupport (a real .git folder at the root, git's top level, a commit; an SSH remote
// project's through its backend, on its host) and kept in ProjectStore.capable for CAPABLE_FRESH_MS: GET /api/projects
// looks again at the projects past that (only those with no env picked and available — never a host that is down),
// at most CAPABLE_CHECK_MS each (one still going after that notes its answer when it comes; the row says here
// meanwhile). An answer that is neither (an error) is not known: here, looked at again after CAPABLE_FRESH_MS. GET
// /api/projects/:id/worktree notes what its own check found.
import type { ProjectBackend } from "./backend.ts";
import type { Project, ProjectStore } from "./projects.ts";
import { checkWorktreeSupport, WorktreeError } from "./worktrees.ts";

export const CAPABLE_FRESH_MS = 30_000;
export const CAPABLE_CHECK_MS = 3_000;

export type WorktreeCapable = {
  /** Looks again at the projects in `ps` whose last look is older than CAPABLE_FRESH_MS (never picked an env). */
  fresh(ps: Project[]): Promise<void>;
  /** What a check elsewhere found (undefined: not known). */
  note(id: string, ok: boolean | undefined): void;
};

export function worktreeCapable(projects: ProjectStore, backends: { get(p: Project): ProjectBackend }): WorktreeCapable {
  const at = new Map<string, number>(), going = new Map<string, Promise<void>>();
  const note = (id: string, ok: boolean | undefined) => {
    if (ok === undefined) projects.capable.delete(id); else projects.capable.set(id, ok);
    at.set(id, Date.now());
  };
  const look = (p: Project): Promise<void> => {
    const was = going.get(p.id);
    if (was) return was;
    const check = Promise.resolve().then(() => checkWorktreeSupport(backends.get(p) as any, p.path)).then(() => true, (e) => (e instanceof WorktreeError && e.code === "worktree_unavailable" ? false : undefined))
      .then((ok) => note(p.id, ok)).finally(() => going.delete(p.id));
    going.set(p.id, check);
    let timer: ReturnType<typeof setTimeout> | undefined;
    return Promise.race([check, new Promise<void>((r) => { timer = setTimeout(r, CAPABLE_CHECK_MS); })]).finally(() => clearTimeout(timer));
  };
  return {
    note,
    async fresh(ps) {
      const now = Date.now();
      await Promise.all(ps.filter((p) => p.worktree?.env === undefined && !(now - (at.get(p.id) ?? -Infinity) < CAPABLE_FRESH_MS)).map(look));
    },
  };
}
