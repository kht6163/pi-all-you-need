/**
 * What deleting sessions would lose with their worktrees, added up (Stage 6.0k, D333): GET /api/cleanup/worktrees
 * ?project=<id> for a project delete's confirmation (every session of the project goes, src/server.ts purgeSessions).
 * Each look is src/worktree-loss.ts worktreeLoss, through the project's backend (git in its sandbox or on its SSH host).
 */
import { getSession, projectSessions, sessionProject, sessionWorktree, type Agent } from "../agent.ts";
import type { Backends } from "../backend.ts";
import { PROJECT_ID, ProjectError, type ProjectStore } from "../projects.ts";
import { addLosses, lossesWithin, worktreeLoss, type WorktreeLoss } from "../worktree-loss.ts";
import type { CodedError, Json, RouteFn } from "./route.ts";

/** A look at several worktrees: at most this many at once, and none started after LOOK_BUDGET_MS (those: not known). */
export const LOOK_PARALLEL = 3;
export const LOOK_BUDGET_MS = 6_000;

export type CleanupRouteDeps = {
  route: RouteFn; json: Json; codedError: CodedError; agent: Agent;
  projects: Pick<ProjectStore, "get" | "resolveFor">; backends: Pick<Backends, "get">;
};

export function registerCleanupRoutes({ route, json, codedError, agent, projects, backends }: CleanupRouteDeps): void {
  /** The worktrees of these sessions' own (a linked session's in its parent's is the parent's), each looked at. */
  const losses = async (ids: readonly string[]): Promise<(WorktreeLoss | undefined)[]> => {
    const jobs: (() => Promise<WorktreeLoss>)[] = [];
    for (const id of ids) {
      const conv = await getSession(agent, id);
      const wt = conv ? await sessionWorktree(agent, conv) : undefined;
      if (!conv || !wt || wt.shared) continue;
      jobs.push(async () => {
        const p = projects.resolveFor({ conversationId: conv.id, projectId: (await sessionProject(agent, conv)) || null });
        return worktreeLoss(backends.get(p), wt.path);
      });
    }
    return lossesWithin(jobs, { budgetMs: LOOK_BUDGET_MS, parallel: LOOK_PARALLEL });
  };
  // GET /api/cleanup/worktrees?project=<id>: what deleting every session of the project loses with their worktrees,
  // added up -> {worktrees, changes, changesMore?, env, unknown} (src/worktree-loss.ts addLosses); 404 no_such_project.
  route("/api/cleanup", { tree: true }, async ({ req, url }) => {
    try {
      if (url.pathname === "/api/cleanup/worktrees") {
        if (req.method !== "GET") return json(405, { error: "method not allowed" });
        const pid = url.searchParams.get("project") ?? "";
        if (!PROJECT_ID.test(pid) || !projects.get(pid)) throw new ProjectError(404, "no_such_project", "no such project");
        const ids = (await projectSessions(agent, pid)).map((s) => s.id);
        return json(200, addLosses(await losses(ids)));
      }
      return json(404, { error: "not found" });
    } catch (e) { return codedError(e); }
  });
}
