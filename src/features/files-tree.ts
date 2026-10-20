/**
 * The Files tile's session route (Stage 3.1d, src/tree.ts): GET /api/sessions/<id>/tree?path=<folder>[&all=1], and its
 * change marks GET /api/sessions/<id>/tree/status (Stage 3.2d), registered by registerFilesTreeRoutes with src/server.ts
 * sessionRoute.
 */
import { SessionGone, sessionProject, sessionWorktree, type Agent } from "../agent.ts";
import { maskAll, maskDeep } from "../mask.ts";
import type { ProjectSandboxes } from "../project-sandbox.ts";
import type { ProjectStore } from "../projects.ts";
import { changedPaths, ChangesError } from "../changes.ts";
import { listTree, TreeError, treeMarks } from "../tree.ts";
import type { CodedError, Json, SessionRouteFn } from "./route.ts";

export type FilesTreeRouteDeps = {
  sessionRoute: SessionRouteFn; json: Json; codedError: CodedError; agent: Agent;
  projects: ProjectStore; sandboxes: ProjectSandboxes;
};

export function registerFilesTreeRoutes({ sessionRoute, json, codedError, agent, projects, sandboxes }: FilesTreeRouteDeps): void {
  // One folder of the session's folder (its worktree if any) for the Files tree: GET /tree?path= (relative; "" or none
  // for the top) [&all=1: the hidden entries too, marked ignored] -> {path, entries: [{name, dir, link, ignored?,
  // masked?}], truncated, hidden, git} (masked). 400 bad_path (absolute, too long) / not_a_folder, 403 outside_project
  // (".." or a link out of the session's folder), 404 no_such_file. Read-only, nothing logged.
  // GET /tree/status (Stage 3.2d): the tree's change marks, src/tree.ts TreeMarks {git, files: [{path, status: M|A|R|??}],
  // dirs, deleted, more} (masked) from ONE git status of the session's folder (changes.ts changedPaths: the Changes
  // view's status, no +/- counts); the browser asks once per tree load, not per folder. 500 git_failed. Every request
  // runs its own status (nothing shared or kept): an answer always starts after its request arrived, so a request made
  // when a run has ended never gets marks taken before the run's last write (the browser already merges its own asks).
  sessionRoute("tree", { sub: /^status$/ }, async ({ req, url, conv, sub, gone }) => {
    if (req.method !== "GET") return;
    try {
      const p = projects.resolveFor({ conversationId: conv.id, projectId: (await sessionProject(agent, conv)) || null });
      const target = { sb: sandboxes.get(p), root: p.path, cwd: (await sessionWorktree(agent, conv))?.path };
      if (sub === "status") {
        const c = await changedPaths(target);
        return json(200, maskDeep(treeMarks(c.git, c.changes)));
      }
      return json(200, maskDeep(await listTree(target, url.searchParams.get("path") ?? "", url.searchParams.get("all") === "1")));
    } catch (e) {
      if (e instanceof TreeError) return json(e.status, { error: e.message, code: e.code });
      if (e instanceof ChangesError) return json(e.status, { error: maskAll(e.message), code: e.code });
      if (e instanceof SessionGone) return gone();
      return codedError(e);
    }
  });
}
