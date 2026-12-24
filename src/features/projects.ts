/**
 * Projects and the folder picker (/api/projects*, /api/fs*: src/projects.ts). Moved out of src/server.ts in Stage 3.0v,
 * unchanged; registered by registerProjectRoutes with src/server.ts route (global route table, src/features/route.ts).
 */
import { checkModelChoice, countByProject, trashByProject, type Agent } from "../agent.ts";
import { maskDeep } from "../mask.ts";
import { browseDirs, makeDir, PROJECT_COLORS, PROJECT_ID, ProjectError, type Project, type ProjectRow, type ProjectStore } from "../projects.ts";
import { commandRows, type createCommandSources } from "../prompts.ts";
import { ProviderError } from "../provider.ts";
import type { ProviderDirectory } from "../registry.ts";
import { SshError } from "../ssh/errors.ts";
import type { SshRemote } from "../ssh/remote.ts";
import type { CodedError, Json, Log, RouteContext, RouteFn } from "./route.ts";
import { Refusal, refusalReply, refuse } from "../refusal.ts";
import type { WorktreeCapable } from "../worktree-capable.ts";

export type ProjectRouteDeps = {
  route: RouteFn; json: Json; log: Log; codedError: CodedError;
  agent: Agent; directory: ProviderDirectory; projects: ProjectStore; commands: ReturnType<typeof createCommandSources>;
  /** src/server.ts refState: whether a default reference can be sent ("ok" or the send gate's code; /api/me uses it too). */
  refState: (ref: { provider: string; modelId: string } | undefined) => Promise<string>;
  /** src/server.ts purgeSessions: deletes every session of a project (remove {sessions: "delete"}); returns their ids and how many may have left something on the disk. */
  purgeSessions: (pid: string, expect?: { active: number; archived: number; trash?: number }) => Promise<{ deleted: string[]; left: number }>;
  /** The removed project's cached Uploads and its runner (src/server.ts uploadsCache, runners). */
  uploadsCache: { delete(id: string): unknown };
  runners: { release(id: string): Promise<unknown> };
  /** (Stage 3.9e1) the remote projects' pools (released with the project) and the SSH feature's remote side (the picker on a host) */
  backends?: { release(id: string): unknown };
  ssh?: () => Pick<SshRemote, "browse" | "prompt"> | undefined;
  /** (Stage 10.3a) the project's worktree settings and branches (src/features/worktree-settings.ts): asked first */
  worktree?: (c: RouteContext) => Promise<Response | undefined>;
  /** (Stage 12.4m, D638) whether each project can have a worktree (src/worktree-capable.ts): a row's env when none was picked */
  capable?: WorktreeCapable;
};

const str = (v: unknown): v is string => typeof v === "string" && v.length <= 4096 && !v.includes("\0");
/**
 * The folder picker's answer from a host's helper, rebuilt field by field (nothing it sends is trusted, §6.3), with the
 * folders that already are projects on that host marked (byPath: the stored paths of the host's projects).
 */
export function remoteBrowseResult(v: any, byPath: ReadonlyMap<string, string>, host: string) {
  if (!v || typeof v !== "object" || !str(v.path) || !str(v.display) || !str(v.home) || !(v.parent === null || str(v.parent)) || !Array.isArray(v.dirs)) {
    throw refuse(SshError, "ssh_helper_failed", "remote helper: a browse answer of the wrong shape");
  }
  const dirs = v.dirs.slice(0, 1000).filter((d: any) => d && str(d.name) && str(d.path)).map((d: any) => {
    const pid = byPath.get(d.path);
    return { name: d.name, path: d.path, ...(d.link === true ? { link: true as const } : {}), writable: d.writable === true, ...(pid ? { projectId: pid } : {}) };
  });
  const pid = byPath.get(v.path);
  return { path: v.path, display: v.display, parent: v.parent, home: v.home, writable: v.writable === true, ...(pid ? { projectId: pid } : {}), dirs, ...(v.truncated === true ? { truncated: true as const } : {}), host };
}

export function registerProjectRoutes({ route, json, log, codedError, agent, directory, projects, commands, refState, purgeSessions, uploadsCache, runners, backends, ssh, worktree, capable }: ProjectRouteDeps): void {
  /** (Stage 12.4m, D638) the projects with no env picked, available, looked at again when their last look is old */
  const freshCapable = async (ps: Project[]) => { await capable?.fresh(ps.filter((x) => x.worktree?.env === undefined && projects.row(x).available)); };
  /** The SSH feature's remote side for a request naming a host (none: SSH is off). */
  const remoteFor = (host: unknown) => {
    if (typeof host !== "string" || !/^h[a-z0-9]{10}$/.test(host)) throw refuse(SshError, "no_such_host", "no such host");
    const r = ssh?.();
    if (!r) throw refuse(SshError, "ssh_off", "SSH is off (Settings > Extensions)");
    return r;
  };
  /**
   * A project row with defaultModelState when it has a default model: refState of it ("ok", or the send gate's code;
   * model_unavailable: the registry does not know it, so its sessions follow the global default, agent.ts projectRef).
   */
  const withModelState = async (row: ProjectRow): Promise<ProjectRow & { defaultModelState?: string }> => row.defaultModel ? { ...row, defaultModelState: await refState(row.defaultModel) } : row;
  /** A project's row (Stage 6.5a, D353: no `sandbox` any more; the host mode's state was added here since Stage 4.7c). */
  const rowOf = (x: Project, sessions?: { active: number; archived: number; trash?: number; left?: number }): ProjectRow => projects.row(x, sessions);
  async function projectRoutes({ req, url, smallJson, peer }: RouteContext): Promise<Response> {
    const p = url.pathname, method = req.method;
    const body = async (max: number) => {
      const r = await smallJson(max);
      if (r.error) return { error: r.error };
      return { body: r.body && typeof r.body === "object" && !Array.isArray(r.body) ? r.body : {} };
    };
    if (p === "/api/projects") {
      if (method === "GET") {
        await projects.freshen(); // (Stage 3.9o: a remote row whose folder came back is listed available)
        const withCounts = url.searchParams.get("counts") === "1";
        // (Stage 13.1e: sessions.trash, how many of its sessions are in the trash, when some are: they go with the project;
        // Stage 13.2a: sessions.left, the deleted ones before it whose finishing did not end: the project's delete goes on with them)
        const [counts, trash] = await Promise.all([withCounts ? countByProject(agent) : undefined, withCounts ? trashByProject(agent) : undefined, freshCapable(projects.listAll())]);
        const countsOf = (id: string) => { const x = trash?.get(id), n = x?.trash.length ?? 0, left = (x?.open.length ?? 0) - n; return counts ? { ...(counts.get(id) ?? { active: 0, archived: 0 }), ...(n ? { trash: n } : {}), ...(left ? { left } : {}) } : undefined; };
        const rows = await Promise.all(projects.listAll().map((x) => withModelState(rowOf(x, countsOf(x.id)))));
        return json(200, maskDeep({ projects: rows, colors: PROJECT_COLORS, unreadable: projects.unreadable }));
      }
      if (method !== "POST") return json(405, { error: "method not allowed" });
      const { body: b, error } = await body(8192);
      if (error) return error;
      if (b.host !== undefined) {
        // a folder on an SSH host (Stage 3.9e1, §4.4): normalized there (its real path, "~" its account's home), then stored
        const r = remoteFor(b.host);
        const n = await r.browse(b.host, "normalize", b.path);
        if (!n || !str(n.path)) throw refuse(SshError, "ssh_helper_failed", "remote helper: a normalize answer of the wrong shape");
        const added = await projects.addRemote({ host: b.host, path: n.path, name: b.name, color: b.color });
        log(`project ${added.id} added: ${b.host}:${added.path}`);
        await freshCapable([added]);
        return json(201, maskDeep(projects.row(added)));
      }
      // (Stage 6.5i, D354) holdsHome: true — the owner saw the picker's warning that the folder holds $PIAYN_HOME
      const added = await projects.add({ path: b.path, name: b.name, color: b.color, holdsHome: b.holdsHome === true });
      log(`project ${added.id} added: ${added.path}`);
      await freshCapable([added]);
      if (projects.nearHome(added.path) === "holds") log(`project ${added.id}: it holds piayn's data folder (confirmed; from ${peer ?? "?"})`);
      return json(201, maskDeep(rowOf(added)));
    }
    // A project's prompt templates and skills (Stage 2.5e, prompts.ts), for the slash popup before a session exists (a
    // first message in the project): those of its root, as GET /api/sessions/:id/commands has them (display-masked).
    const cmds = /^\/api\/projects\/([^/]+)\/commands$/.exec(p);
    if (cmds) {
      if (!PROJECT_ID.test(cmds[1])) return json(...refusalReply(refuse(Refusal, "no_such_project", "no such project", { status: 404 }), "none"));
      if (method !== "GET") return json(405, { error: "method not allowed" });
      const proj = projects.resolveChecked(cmds[1]);
      // (an SSH remote project: its host's and the global ones, never this machine's folder of the same path; Stage 3.9e)
      const r = proj.host ? ssh?.() : undefined;
      return json(200, maskDeep({ commands: commandRows(proj.host ? (r ? await r.prompt(proj).commands(proj.path, proj.path) : commands.findGlobal(proj.id)) : commands.find(proj.path, proj.path, undefined, proj.id)) }));
    }
    // (Stage 6.5a, D353: POST .../sandbox, the host mode's setting since Stage 4.7c, is gone: 404 as any other path)
    const act = /^\/api\/projects\/([^/]+)\/(rename|recolor|model|remove)$/.exec(p);
    if (act) {
      if (!PROJECT_ID.test(act[1])) return json(...refusalReply(refuse(Refusal, "no_such_project", "no such project", { status: 404 }), "none"));
      if (method !== "POST") return json(405, { error: "method not allowed" });
      const id = act[1];
      if (act[2] === "rename") {
        const { body: b, error } = await body(4096);
        if (error) return error;
        return json(200, maskDeep(rowOf(projects.rename(id, b.name))));
      }
      if (act[2] === "recolor") {
        const { body: b, error } = await body(1024);
        if (error) return error;
        if (!("color" in b)) throw refuse(ProjectError, "bad_color", "color is required", { status: 400 });
        return json(200, maskDeep(rowOf(projects.recolor(id, b.color))));
      }
      // The project's default model (Stage 2.4d): {provider, modelId, thinkingLevel?} checked like a session's own pick
      // (checkModelChoice: model_pinned 409 under --model, unknown_model 400, bad_thinking 400, provider_unconfigured /
      // needs_sign_in 409), the level clamped to the model and stored only when given; {model: null} clears it (back to
      // the global default). Applies from each following session's next message.
      if (act[2] === "model") {
        const { body: b, error } = await body(1024);
        if (error) return error;
        if (!projects.get(id)) throw refuse(ProjectError, "no_such_project", "no such project", { status: 404 });
        let next: { provider: string; modelId: string; thinkingLevel?: string } | null = null;
        if (!("model" in b && b.model === null)) {
          const { ref, thinkingLevel } = await checkModelChoice(agent, { provider: b.provider, modelId: b.modelId, thinkingLevel: b.thinkingLevel }, directory);
          next = { ...ref, ...(typeof b.thinkingLevel === "string" ? { thinkingLevel } : {}) };
        } else if (agent.pinnedRef()) throw refuse(ProviderError, "model_pinned", "the model is pinned with --model / PIAYN_MODEL", { status: 409 });
        const row = await withModelState(rowOf(projects.setDefaultModel(id, next)));
        log(`project ${id}: default model ${next ? `${next.provider}/${next.modelId}${next.thinkingLevel ? ` (thinking ${next.thinkingLevel})` : ""}` : "cleared (global default)"}`);
        return json(200, maskDeep(row));
      }
      // {} : only a project without sessions (409 project_in_use); {sessions: "delete"}: together with its sessions;
      // + expect {active, archived, trash?} (optional): only when the project still has exactly those (409 project_changed).
      // (Stage 13.1e, D672) Its sessions in the trash are deleted for good first either way: no restore without the project
      const { body: b, error } = await body(1024);
      if (error) return error;
      if (b.sessions !== undefined && b.sessions !== "delete") throw refuse(ProjectError, "bad_remove_mode", 'sessions must be "delete" or absent', { status: 400 });
      const n = (v: unknown) => Number.isSafeInteger(v) && (v as number) >= 0;
      const ex = b.expect;
      if (ex !== undefined && (b.sessions !== "delete" || !ex || typeof ex !== "object" || !n(ex.active) || !n(ex.archived) || (ex.trash !== undefined && !n(ex.trash)))) throw refuse(ProjectError, "bad_remove_mode", 'expect must be {active, archived, trash?} (non-negative integers) with sessions "delete"', { status: 400 });
      const count = async () => (await countByProject(agent)).get(id) ?? { active: 0, archived: 0 };
      const { deleted, left } = (await projects.remove(id, count, async (pid) => {
        if (b.sessions === "delete") return purgeSessions(pid, ex === undefined ? undefined : { active: ex.active, archived: ex.archived, ...(ex.trash !== undefined ? { trash: ex.trash } : {}) });
        const c = await count(); // (some: refused by the store's own count, right after)
        return c.active || c.archived ? { deleted: [], left: 0 } : purgeSessions(pid, { ...c, trash: (await trashByProject(agent)).get(pid)?.trash.length ?? 0 });
      }))!;
      uploadsCache.delete(id);
      await runners.release(id); // (Stage 10.5l: its reap off the event loop; the answer after it)
      backends?.release(id);
      log(`project ${id} removed from the list${deleted.length ? ` with ${deleted.length} session(s)` : ""} (its folder is kept)`);
      return json(200, { ok: true, deleted, ...(left ? { left } : {}) });
    }
    if (/^\/api\/projects\/[^/]+$/.test(p)) return json(404, { error: "not found" });
    if (p === "/api/fs") {
      if (method !== "GET") return json(405, { error: "method not allowed" });
      const path = url.searchParams.get("path");
      const host = url.searchParams.get("host");
      if (host !== null) {
        const v = await remoteFor(host).browse(host, "list", path ?? undefined, url.searchParams.get("hidden") === "1");
        return json(200, maskDeep(remoteBrowseResult(v, projects.byPath(host), host)));
      }
      return json(200, maskDeep(browseDirs(path ?? undefined, url.searchParams.get("hidden") === "1", projects.byPath())));
    }
    if (p === "/api/fs/mkdir") {
      if (method !== "POST") return json(405, { error: "method not allowed" });
      const { body: b, error } = await body(8192);
      if (error) return error;
      if (b.host !== undefined) {
        const v = await remoteFor(b.host).browse(b.host, "mkdir", b.path);
        const out = remoteBrowseResult(v, projects.byPath(b.host), b.host);
        log(`folder created: ${b.host}:${out.path}`);
        return json(201, maskDeep(out));
      }
      const r = makeDir(b.path, projects.byPath());
      log(`folder created: ${r.path}`);
      return json(201, maskDeep(r));
    }
    return json(404, { error: "not found" });
  }
  // /api/projects*, /api/fs* (GUIDE.md "HTTP"): the project list, add / rename / recolor / remove, and the folder picker's
  // browse and mkdir (host-side). Behind every global check; small bodies; responses display-masked.
  route(["/api/projects", "/api/fs"], { tree: true }, async (c) => {
    try { return (await worktree?.(c)) ?? await projectRoutes(c); } catch (e) { return codedError(e); }
  });
}
