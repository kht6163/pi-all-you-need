/**
 * Projects and the folder picker (/api/projects*, /api/fs*: src/projects.ts). Moved out of src/server.ts in Stage 3.0v,
 * unchanged; registered by registerProjectRoutes with src/server.ts route (global route table, src/features/route.ts).
 */
import { checkModelChoice, countByProject, type Agent } from "../agent.ts";
import { maskDeep } from "../mask.ts";
import { browseDirs, makeDir, PROJECT_COLORS, PROJECT_ID, ProjectError, type ProjectRow, type ProjectStore } from "../projects.ts";
import { commandRows, type createCommandSources } from "../prompts.ts";
import { ProviderError } from "../provider.ts";
import type { ProviderDirectory } from "../registry.ts";
import type { CodedError, Json, Log, RouteContext, RouteFn } from "./route.ts";

export type ProjectRouteDeps = {
  route: RouteFn; json: Json; log: Log; codedError: CodedError;
  agent: Agent; directory: ProviderDirectory; projects: ProjectStore; commands: ReturnType<typeof createCommandSources>;
  /** src/server.ts refState: whether a default reference can be sent ("ok" or the send gate's code; /api/me uses it too). */
  refState: (ref: { provider: string; modelId: string } | undefined) => Promise<string>;
  /** src/server.ts purgeSessions: deletes every session of a project (remove {sessions: "delete"}); returns their ids. */
  purgeSessions: (pid: string, expect?: { active: number; archived: number }) => Promise<string[]>;
  /** The removed project's cached Uploads and its sandbox helpers (src/server.ts uploadsCache, sandboxes). */
  uploadsCache: { delete(id: string): unknown };
  sandboxes: { release(id: string): unknown };
};

export function registerProjectRoutes({ route, json, log, codedError, agent, directory, projects, commands, refState, purgeSessions, uploadsCache, sandboxes }: ProjectRouteDeps): void {
  /** Session counts per project (one scan); undefined when the scan hit its cap (remove then refuses). */
  const sessionCounts = async () => { const r = await countByProject(agent); return r; };
  /**
   * A project row with defaultModelState when it has a default model: refState of it ("ok", or the send gate's code;
   * model_unavailable: the registry does not know it, so its sessions follow the global default, agent.ts projectRef).
   */
  const withModelState = async (row: ProjectRow): Promise<ProjectRow & { defaultModelState?: string }> => row.defaultModel ? { ...row, defaultModelState: await refState(row.defaultModel) } : row;
  async function projectRoutes({ req, url, smallJson }: RouteContext): Promise<Response> {
    const p = url.pathname, method = req.method;
    const body = async (max: number) => {
      const r = await smallJson(max);
      if (r.error) return { error: r.error };
      return { body: r.body && typeof r.body === "object" && !Array.isArray(r.body) ? r.body : {} };
    };
    if (p === "/api/projects") {
      if (method === "GET") {
        const withCounts = url.searchParams.get("counts") === "1";
        const counts = withCounts ? await sessionCounts() : undefined;
        const rows = await Promise.all(projects.listAll().map((x) => withModelState(projects.row(x, counts ? (counts.counts.get(x.id) ?? { active: 0, archived: 0 }) : undefined))));
        return json(200, maskDeep({ projects: rows, colors: PROJECT_COLORS, unreadable: projects.unreadable, ...(counts ? { countsComplete: counts.complete } : {}) }));
      }
      if (method !== "POST") return json(405, { error: "method not allowed" });
      const { body: b, error } = await body(8192);
      if (error) return error;
      const added = await projects.add({ path: b.path, name: b.name, color: b.color });
      log(`project ${added.id} added: ${added.path}`);
      return json(201, maskDeep(projects.row(added)));
    }
    // A project's prompt templates and skills (Stage 2.5e, prompts.ts), for the slash popup before a session exists (a
    // first message in the project): those of its root, as GET /api/sessions/:id/commands has them (display-masked).
    const cmds = /^\/api\/projects\/([^/]+)\/commands$/.exec(p);
    if (cmds) {
      if (!PROJECT_ID.test(cmds[1])) return json(404, { error: "no such project", code: "no_such_project" });
      if (method !== "GET") return json(405, { error: "method not allowed" });
      const proj = projects.resolveChecked(cmds[1]);
      return json(200, maskDeep({ commands: commandRows(commands.find(proj.path, proj.path)) }));
    }
    const act = /^\/api\/projects\/([^/]+)\/(rename|recolor|model|remove)$/.exec(p);
    if (act) {
      if (!PROJECT_ID.test(act[1])) return json(404, { error: "no such project", code: "no_such_project" });
      if (method !== "POST") return json(405, { error: "method not allowed" });
      const id = act[1];
      if (act[2] === "rename") {
        const { body: b, error } = await body(4096);
        if (error) return error;
        return json(200, maskDeep(projects.row(projects.rename(id, b.name))));
      }
      if (act[2] === "recolor") {
        const { body: b, error } = await body(1024);
        if (error) return error;
        if (!("color" in b)) throw new ProjectError(400, "bad_color", "color is required");
        return json(200, maskDeep(projects.row(projects.recolor(id, b.color))));
      }
      // The project's default model (Stage 2.4d): {provider, modelId, thinkingLevel?} checked like a session's own pick
      // (checkModelChoice: model_pinned 409 under --model, unknown_model 400, bad_thinking 400, provider_unconfigured /
      // needs_sign_in 409), the level clamped to the model and stored only when given; {model: null} clears it (back to
      // the global default). Applies from each following session's next message.
      if (act[2] === "model") {
        const { body: b, error } = await body(1024);
        if (error) return error;
        if (!projects.get(id)) throw new ProjectError(404, "no_such_project", "no such project");
        let next: { provider: string; modelId: string; thinkingLevel?: string } | null = null;
        if (!("model" in b && b.model === null)) {
          const { ref, thinkingLevel } = await checkModelChoice(agent, { provider: b.provider, modelId: b.modelId, thinkingLevel: b.thinkingLevel }, directory);
          next = { ...ref, ...(typeof b.thinkingLevel === "string" ? { thinkingLevel } : {}) };
        } else if (agent.pinnedRef()) throw new ProviderError("model_pinned", 409, "the model is pinned with --model / PIAYN_MODEL");
        const row = await withModelState(projects.row(projects.setDefaultModel(id, next)));
        log(`project ${id}: default model ${next ? `${next.provider}/${next.modelId}${next.thinkingLevel ? ` (thinking ${next.thinkingLevel})` : ""}` : "cleared (global default)"}`);
        return json(200, maskDeep(row));
      }
      // {} : only a project without sessions (409 project_in_use); {sessions: "delete"}: together with its sessions;
      // + expect {active, archived} (optional): only when the project still has exactly those (409 project_changed)
      const { body: b, error } = await body(1024);
      if (error) return error;
      if (b.sessions !== undefined && b.sessions !== "delete") throw new ProjectError(400, "bad_remove_mode", 'sessions must be "delete" or absent');
      const n = (v: unknown) => Number.isSafeInteger(v) && (v as number) >= 0;
      const ex = b.expect;
      if (ex !== undefined && (b.sessions !== "delete" || !ex || typeof ex !== "object" || !n(ex.active) || !n(ex.archived))) throw new ProjectError(400, "bad_remove_mode", 'expect must be {active, archived} (non-negative integers) with sessions "delete"');
      const deleted = await projects.remove(id, async () => { const r = await sessionCounts(); return r.complete ? (r.counts.get(id) ?? { active: 0, archived: 0 }) : undefined; },
        b.sessions === "delete" ? (pid) => purgeSessions(pid, ex === undefined ? undefined : { active: ex.active, archived: ex.archived }) : undefined);
      uploadsCache.delete(id);
      sandboxes.release(id);
      log(`project ${id} removed from the list${deleted?.length ? ` with ${deleted.length} session(s)` : ""} (its folder is kept)`);
      return json(200, { ok: true, deleted: deleted ?? [] });
    }
    if (/^\/api\/projects\/[^/]+$/.test(p)) return json(404, { error: "not found" });
    if (p === "/api/fs") {
      if (method !== "GET") return json(405, { error: "method not allowed" });
      const path = url.searchParams.get("path");
      return json(200, maskDeep(browseDirs(path ?? undefined, url.searchParams.get("hidden") === "1", projects.byPath())));
    }
    if (p === "/api/fs/mkdir") {
      if (method !== "POST") return json(405, { error: "method not allowed" });
      const { body: b, error } = await body(8192);
      if (error) return error;
      const r = makeDir(b.path, projects.byPath());
      log(`folder created: ${r.path}`);
      return json(201, maskDeep(r));
    }
    return json(404, { error: "not found" });
  }
  // /api/projects*, /api/fs* (GUIDE.md "HTTP"): the project list, add / rename / recolor / remove, and the folder picker's
  // browse and mkdir (host-side). Behind every global check; small bodies; responses display-masked.
  route(["/api/projects", "/api/fs"], { tree: true }, async (c) => {
    try { return await projectRoutes(c); } catch (e) { return codedError(e); }
  });
}
