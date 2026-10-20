/**
 * The Files tile's session route (Stage 3.1d, src/tree.ts): GET /api/sessions/<id>/tree?path=<folder>[&all=1], registered
 * by registerFilesTreeRoutes with src/server.ts sessionRoute.
 */
import { SessionGone, sessionProject, sessionWorktree, type Agent } from "../agent.ts";
import { maskDeep } from "../mask.ts";
import type { ProjectSandboxes } from "../project-sandbox.ts";
import type { ProjectStore } from "../projects.ts";
import { listTree, TreeError } from "../tree.ts";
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
  sessionRoute("tree", {}, async ({ req, url, conv, gone }) => {
    if (req.method !== "GET") return;
    try {
      const p = projects.resolveFor({ conversationId: conv.id, projectId: (await sessionProject(agent, conv)) || null });
      const target = { sb: sandboxes.get(p), root: p.path, cwd: (await sessionWorktree(agent, conv))?.path };
      return json(200, maskDeep(await listTree(target, url.searchParams.get("path") ?? "", url.searchParams.get("all") === "1")));
    } catch (e) {
      if (e instanceof TreeError) return json(e.status, { error: e.message, code: e.code });
      if (e instanceof SessionGone) return gone();
      return codedError(e);
    }
  });
}
