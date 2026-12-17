/**
 * Agent definitions' routes (Stage 3.9l, D174; src/agent-defs.ts). Settings > Agent definitions (public/app.d/agent-defs.js)
 * lists, adds, edits and deletes them; the composer's @ list asks which a session may call.
 *
 * - GET /api/agents?scope=global | <projectId> -> 200 {scope, where, limits, levels, defs: [AgentDef], broken: [{file,
 *   error}], truncated, inherited?: [AgentDef & {shadowed}]} (a project's view: the global ones under its own, shadowed
 *   by one of its name). `where`: the folder as the tab shows it ("~/.piayn/agents", "<project path>/.piayn/agents").
 * - PUT /api/agents?scope=... {def, was?} -> 200 {ok, def}: saved (`was`: its name before, a rename removes that file).
 * - DELETE /api/agents?scope=...&name=... -> 200 {ok, removed}.
 * 400 bad_agent_def {field} / bad_agent_scope, 404 no_such_project, 409 agent_def_exists {name} / agent_def_io /
 * project_unavailable, 500 agent_def_io. A save or delete pushes `event: agents {scope}` to every open stream.
 * - GET /api/sessions/<id>/agents -> 200 {agents: [{name, description, scope}]}: the definitions a person may call with
 *   "@<name>" in that session (not a linked session nor PiP: those for subagents while that switch is on, and those for
 *   team members while this session can lead a team, Stage 12.7d); [] otherwise (callableDefs; the messages route asks
 *   the model to call the ones a message names, Stage 12.7a, D658).
 * Definitions' texts are never logged (only the scope and names).
 */
import { DEF_LEVELS, DEF_LIMITS, AgentDefError, type AgentDefs, type FoundDef } from "../agent-defs.ts";
import { context, sessionProject, SessionMeta, type Agent } from "../agent.ts";
import { maskDeep } from "../mask.ts";
import { PROJECT_ID, ProjectError, type ProjectStore } from "../projects.ts";
import { SUBAGENTS_EXTENSION } from "../subagents.ts";
import { canLead, TEAMS_EXTENSION } from "../teams.ts";
import type { CodedError, Json, Log, RouteFn, SessionRouteFn } from "./route.ts";
import { refusalReply, refuse } from "../refusal.ts";

export type AgentDefRouteDeps = {
  route: RouteFn; sessionRoute: SessionRouteFn; json: Json; log: Log; codedError: CodedError;
  agent: Agent; defs: AgentDefs;
  projects: Pick<ProjectStore, "get">;
  extensions: { isEnabled: (id: string) => boolean };
  /** "~/.piayn/agents" (the global folder as shown). */
  globalWhere: string;
  /** Pushes `event: <name>` with `data` to every open stream (src/server.ts streams). */
  notify: (data: string, event: string) => void;
};

export function registerAgentDefRoutes({ route, sessionRoute, json, log, codedError, agent, defs, projects, extensions, globalWhere, notify }: AgentDefRouteDeps): void {
  const scopeOf = (url: URL): string => {
    const s = url.searchParams.get("scope") ?? "";
    if (s === "global") return s;
    if (!PROJECT_ID.test(s)) throw refuse(AgentDefError, "bad_agent_scope", "scope is global or a project id");
    if (!projects.get(s)) throw refuse(AgentDefError, "no_such_project", "no such project", { status: 404 });
    return s;
  };
  const whereOf = (scope: string) => {
    if (scope === "global") return globalWhere;
    const p = projects.get(scope)!;
    return `${p.host ? `${p.host}:` : ""}${p.path}/.piayn/agents`;
  };
  const fail = (e: unknown): Response => {
    if (e instanceof AgentDefError) return json(...refusalReply(e));
    if (e instanceof ProjectError) return codedError(e);
    throw e;
  };
  route("/api/agents", {}, async ({ req, url, smallJson }) => {
    try {
      const scope = scopeOf(url);
      if (req.method === "GET") {
        const own = await defs.read(scope, true);
        const body: Record<string, unknown> = { scope, where: whereOf(scope), limits: DEF_LIMITS, levels: DEF_LEVELS, ...own };
        if (scope !== "global") {
          const names = new Set(own.defs.map((d) => d.name));
          body.inherited = (await defs.read("global", true)).defs.map((d) => ({ ...d, shadowed: names.has(d.name) }));
        }
        return json(200, maskDeep(body));
      }
      if (req.method === "PUT") {
        const { body, error } = await smallJson(DEF_LIMITS.instructions * 4 + 8192);
        if (error) return error;
        const was = typeof body?.was === "string" && body.was ? body.was : undefined;
        const def = await defs.save(scope, body?.def, was);
        log(`agent definition ${def.name} saved (${scope === "global" ? "global" : `project ${scope}`})${was && was !== def.name ? `, was ${was}` : ""}`);
        notify(JSON.stringify({ scope }), "agents");
        return json(200, { ok: true, def });
      }
      if (req.method === "DELETE") {
        const name = url.searchParams.get("name") ?? "";
        const removed = await defs.remove(scope, name);
        if (removed) log(`agent definition ${name} removed (${scope === "global" ? "global" : `project ${scope}`})`);
        notify(JSON.stringify({ scope }), "agents");
        return json(200, { ok: true, removed });
      }
      return json(405, { error: "method not allowed" });
    } catch (e) { return fail(e); }
  });

  // the composer's @ list: what a person may call in this session
  sessionRoute("agents", {}, async ({ req, conv, gone }) => {
    if (req.method !== "GET") return;
    const list = await callableDefs({ agent, defs, extensions }, conv);
    if (!list) return gone();
    return json(200, maskDeep({ agents: list.map((d) => ({ name: d.name, description: d.description, scope: d.scope })) }));
  });
}

/**
 * The definitions a person may call with "@<name>" in session `conv` (the @ list's, and the messages route's, Stage
 * 12.7a, D658), each with the calls this session can make with it (Stage 12.7c, 12.7d): `subagent` — the subagents
 * switch on and its use has subagent; `team` — the teams switch on, the session can lead (src/teams.ts canLead, as the
 * team_lead section: not in plan mode nor read-only, in a project, ...) and its use has team. A definition with neither
 * is left out; a linked session or PiP gets []. The @ list does not show the flags (GET .../agents keeps its fields).
 * undefined: no such session. (The team-lead switch only shows the team_lead section: the team tool's start does not
 * need it, so it is not asked here.)
 */
export async function callableDefs({ agent, defs, extensions }: Pick<AgentDefRouteDeps, "agent" | "extensions"> & { defs: Pick<AgentDefs, "effective"> }, conv: any): Promise<(FoundDef & { subagent: boolean; team: boolean })[] | undefined> {
  const meta: any = await agent.harness.snapshot(SessionMeta, conv.id, context).catch(() => undefined);
  if (!meta?.createdAt || meta.deletedAt) return undefined;
  if (meta.parent || meta.pip) return [];
  const sub = extensions.isEnabled(SUBAGENTS_EXTENSION);
  const teams = extensions.isEnabled(TEAMS_EXTENSION);
  if (!sub && !teams) return [];
  const pid = await sessionProject(agent, conv).catch(() => "");
  const lead = teams && canLead(meta, pid);
  return (await defs.effective(pid || undefined).catch(() => []))
    .map((d) => ({ ...d, subagent: sub && d.use.includes("subagent"), team: lead && d.use.includes("team") }))
    .filter((d) => d.subagent || d.team);
}
