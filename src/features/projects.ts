/**
 * Projects and the folder picker (/api/projects*, /api/fs*: src/projects.ts). Moved out of src/server.ts in Stage 3.0v,
 * unchanged; registered by registerProjectRoutes with src/server.ts route (global route table, src/features/route.ts).
 */
import { checkModelChoice, countByProject, type Agent } from "../agent.ts";
import type { HostModes } from "../host-mode.ts";
import { maskDeep } from "../mask.ts";
import { browseDirs, makeDir, PROJECT_COLORS, PROJECT_ID, ProjectError, type Project, type ProjectRow, type ProjectStore } from "../projects.ts";
import { commandRows, type createCommandSources } from "../prompts.ts";
import { ProviderError } from "../provider.ts";
import type { ProviderDirectory } from "../registry.ts";
import { SshError } from "../ssh/errors.ts";
import type { SshRemote } from "../ssh/remote.ts";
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
  /** (Stage 3.9e1) the remote projects' pools (released with the project) and the SSH feature's remote side (the picker on a host) */
  backends?: { release(id: string): unknown };
  ssh?: () => Pick<SshRemote, "browse" | "prompt"> | undefined;
  /** (Stage 4.7c, D220) the host-mode decision: rows show each local project's sandbox, POST .../sandbox changes it, a project added while the switch is on starts set off (4.7d) */
  hostModes?: HostModes;
};

const str = (v: unknown): v is string => typeof v === "string" && v.length <= 4096 && !v.includes("\0");
/**
 * The folder picker's answer from a host's helper, rebuilt field by field (nothing it sends is trusted, §6.3), with the
 * folders that already are projects on that host marked (byPath: the stored paths of the host's projects).
 */
export function remoteBrowseResult(v: any, byPath: ReadonlyMap<string, string>, host: string) {
  if (!v || typeof v !== "object" || !str(v.path) || !str(v.display) || !str(v.home) || !(v.parent === null || str(v.parent)) || !Array.isArray(v.dirs)) {
    throw new SshError("ssh_helper_failed", "remote helper: a browse answer of the wrong shape");
  }
  const dirs = v.dirs.slice(0, 1000).filter((d: any) => d && str(d.name) && str(d.path)).map((d: any) => {
    const pid = byPath.get(d.path);
    return { name: d.name, path: d.path, ...(d.link === true ? { link: true as const } : {}), writable: d.writable === true, ...(pid ? { projectId: pid } : {}) };
  });
  const pid = byPath.get(v.path);
  return { path: v.path, display: v.display, parent: v.parent, home: v.home, writable: v.writable === true, ...(pid ? { projectId: pid } : {}), dirs, ...(v.truncated === true ? { truncated: true as const } : {}), host };
}

export function registerProjectRoutes({ route, json, log, codedError, agent, directory, projects, commands, refState, purgeSessions, uploadsCache, sandboxes, backends, ssh, hostModes }: ProjectRouteDeps): void {
  /** The SSH feature's remote side for a request naming a host (none: SSH is off). */
  const remoteFor = (host: unknown) => {
    if (typeof host !== "string" || !/^h[a-z0-9]{10}$/.test(host)) throw new SshError("no_such_host", "no such host");
    const r = ssh?.();
    if (!r) throw new SshError("ssh_off", "SSH is off (Settings > Extensions)");
    return r;
  };
  /** Session counts per project (one scan); undefined when the scan hit its cap (remove then refuses). */
  const sessionCounts = async () => { const r = await countByProject(agent); return r; };
  /**
   * A project row with defaultModelState when it has a default model: refState of it ("ok", or the send gate's code;
   * model_unavailable: the registry does not know it, so its sessions follow the global default, agent.ts projectRef).
   */
  const withModelState = async (row: ProjectRow): Promise<ProjectRow & { defaultModelState?: string }> => row.defaultModel ? { ...row, defaultModelState: await refState(row.defaultModel) } : row;
  /** A project's row with its sandbox state (Stage 4.7c: a local project's; a remote one has none here). */
  const rowOf = (x: Project, sessions?: { active: number; archived: number }): ProjectRow => {
    const row = projects.row(x, sessions);
    return x.host || !hostModes ? row : { ...row, sandbox: hostModes.state(x) };
  };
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
        const counts = withCounts ? await sessionCounts() : undefined;
        const rows = await Promise.all(projects.listAll().map((x) => withModelState(rowOf(x, counts ? (counts.counts.get(x.id) ?? { active: 0, archived: 0 }) : undefined))));
        return json(200, maskDeep({ projects: rows, colors: PROJECT_COLORS, unreadable: projects.unreadable, ...(counts ? { countsComplete: counts.complete } : {}) }));
      }
      if (method !== "POST") return json(405, { error: "method not allowed" });
      const { body: b, error } = await body(8192);
      if (error) return error;
      if (b.host !== undefined) {
        // a folder on an SSH host (Stage 3.9e1, §4.4): normalized there (its real path, "~" its account's home), then stored
        const r = remoteFor(b.host);
        const n = await r.browse(b.host, "normalize", b.path);
        if (!n || !str(n.path)) throw new SshError("ssh_helper_failed", "remote helper: a normalize answer of the wrong shape");
        const added = await projects.addRemote({ host: b.host, path: n.path, name: b.name, color: b.color });
        log(`project ${added.id} added: ${b.host}:${added.path}`);
        return json(201, maskDeep(projects.row(added)));
      }
      // (Stage 4.7d, D221) while the host-projects switch is on, a local project starts with its sandbox off (the owner's
      // decision: the switch means "the projects I add run on this computer"; Settings > Projects turns one back on)
      const off = hostModes?.enabled() === true;
      const added = await projects.add({ path: b.path, name: b.name, color: b.color, sandboxOff: off });
      log(off ? `project ${added.id} added without the sandbox (host-projects is on): its tools run on this computer as the server's user (${added.path}; from ${peer ?? "?"})` : `project ${added.id} added: ${added.path}`);
      // (Stage 4.7c) a folder that keeps a project set off in its sandbox from now on (it holds piayn's data folder, the
      // HOME of host commands or that project's folder, or lies inside one): what runs on this computer for it now
      // stops too (its pool and commands; they start again sandboxed)
      if (hostModes) for (const x of projects.list()) if (x.sandboxOff && !hostModes.active(x)) sandboxes.release(x.id);
      return json(201, maskDeep(rowOf(added)));
    }
    // A project's prompt templates and skills (Stage 2.5e, prompts.ts), for the slash popup before a session exists (a
    // first message in the project): those of its root, as GET /api/sessions/:id/commands has them (display-masked).
    const cmds = /^\/api\/projects\/([^/]+)\/commands$/.exec(p);
    if (cmds) {
      if (!PROJECT_ID.test(cmds[1])) return json(404, { error: "no such project", code: "no_such_project" });
      if (method !== "GET") return json(405, { error: "method not allowed" });
      const proj = projects.resolveChecked(cmds[1]);
      // (an SSH remote project: its host's and the global ones, never this machine's folder of the same path; Stage 3.9e)
      const r = proj.host ? ssh?.() : undefined;
      return json(200, maskDeep({ commands: commandRows(proj.host ? (r ? await r.prompt(proj).commands(proj.path, proj.path) : commands.findGlobal()) : commands.find(proj.path, proj.path)) }));
    }
    const act = /^\/api\/projects\/([^/]+)\/(rename|recolor|model|sandbox|remove)$/.exec(p);
    if (act) {
      if (!PROJECT_ID.test(act[1])) return json(404, { error: "no such project", code: "no_such_project" });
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
        if (!("color" in b)) throw new ProjectError(400, "bad_color", "color is required");
        return json(200, maskDeep(rowOf(projects.recolor(id, b.color))));
      }
      // The project's sandbox (Stage 4.7c, D220, src/host-mode.ts): {sandbox: false, path} turns it off — only while the
      // host-projects switch is on (409 host_projects_off), for a local project (400 host_remote_project), with `path` the
      // project's folder as the dialog showed it (400 sandbox_confirm: a confirmation of another folder never applies),
      // and while no guard of src/host-mode.ts would keep it sandboxed (409 host_unsafe_project {project}: a project
      // holds or lies inside $PIAYN_HOME/data, or holds the HOME of host commands; 409 host_overlap {project}: a
      // sandboxed project holds this one or lies inside it); {sandbox: true} turns it on again, always. Applies from the
      // project's next command (a change stops what runs for it now); logged with the peer's address.
      if (act[2] === "sandbox") {
        const { body: b, error } = await body(8192);
        if (error) return error;
        const cur = projects.get(id);
        if (!cur) throw new ProjectError(404, "no_such_project", "no such project");
        if (typeof b.sandbox !== "boolean") throw new ProjectError(400, "bad_sandbox", "send {sandbox: true} or {sandbox: false, path}");
        if (cur.host) throw new ProjectError(400, "host_remote_project", "an SSH remote project has no sandbox on this computer");
        if (!b.sandbox) {
          if (!hostModes) throw new ProjectError(409, "host_projects_off", "projects without a sandbox are off");
          if (b.path !== cur.path) throw new ProjectError(400, "sandbox_confirm", "the confirmation is not for this project's folder");
          const why = hostModes.blockedFor(cur);
          if (why?.reason === "switch_off") throw new ProjectError(409, "host_projects_off", "projects without a sandbox are off (Settings > Extensions)");
          if (why?.reason === "unsafe_project") throw new ProjectError(409, "host_unsafe_project", "a project holds piayn's data folder or the HOME of host commands (or lies inside the data folder): no project may run without the sandbox", { project: why.project ?? "?" });
          if (why) throw new ProjectError(409, "host_overlap", "a sandboxed project holds this project's folder or lies inside it", { project: why.project ?? "?" });
        }
        const next = projects.setSandboxOff(id, !b.sandbox);
        log(b.sandbox ? `project ${id}: sandbox on again (from ${peer ?? "?"})` : `project ${id}: sandbox OFF — its tools run on this computer as the server's user (${next.path}; from ${peer ?? "?"})`);
        if (!b.sandbox !== !!cur.sandboxOff) sandboxes.release(id); // (its next command starts in the new mode; the pool's commands in flight are killed)
        return json(200, maskDeep(await withModelState(rowOf(next))));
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
        const row = await withModelState(rowOf(projects.setDefaultModel(id, next)));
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
      backends?.release(id);
      log(`project ${id} removed from the list${deleted?.length ? ` with ${deleted.length} session(s)` : ""} (its folder is kept)`);
      return json(200, { ok: true, deleted: deleted ?? [] });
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
    try { return await projectRoutes(c); } catch (e) { return codedError(e); }
  });
}
