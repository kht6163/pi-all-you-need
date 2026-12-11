/**
 * Skills' list and load modes (Stage 11.1b, D558, D559; src/prompts.ts, src/skills/modes.ts). Settings > Skills
 * (Stage 11.1e) reads and changes them; the install routes are src/features/skills-install.ts's (Stage 11.1c).
 *
 * - GET /api/skills?project=<id> -> 200 {project?, skills: [{name, description, source, path, mode, modeFrom}]}
 *   (src/shared/skills.ts SkillsAnswer): every skill a session of that project at its root finds, in the search order,
 *   off ones too (an SSH project's: its host's and this server's, the last ones read while the host is down). Without a
 *   project: this server's own (built-in, $PIAYN_HOME/skills, the account's) as a local session sees them. Masked.
 * - POST /api/skills/mode {name, mode: auto | manual | off | null, project?} -> 200 {ok, changed, name, mode,
 *   project?}: the override of that skill (the project's when given, else the global one; null removes it). A change
 *   pushes `event: skills` {project?} to every open stream (list and session; the page's handler: order 149); the
 *   sessions get it in their next turn's skills section (rebuilt per request).
 * 400 bad_skill_mode {field} / bad_skill_scope, 404 no_such_project, 409 skill_modes_full, 405 for other methods.
 */
import { maskDeep } from "../mask.ts";
import { skillRows, type CommandSet } from "../prompts.ts";
import { PROJECT_ID, type Project } from "../projects.ts";
import { Refusal, refuse, refusalReply } from "../refusal.ts";
import type { SkillsAnswer, SkillsEvent } from "../shared/skills.ts";
import { decorateSkillsAnswer } from "../skills/managers.ts";
import { SkillModeError, type SkillModes } from "../skills/modes.ts";
import type { Json, Log, RouteFn } from "./route.ts";

export type SkillRouteDeps = {
  route: RouteFn; json: Json; log: Log;
  modes: SkillModes;
  projects: { get(id: string): Project | undefined };
  /** the skills a session of `p` at its root finds (src/server.ts: prompts.ts find, or the SSH remote's commands) */
  skillsOf: (p: Project) => Promise<CommandSet>;
  /** this server's own (prompts.ts findGlobal(undefined, false)) */
  own: () => CommandSet;
  /** Pushes `event: <name>` with `data` to every open stream (src/server.ts streams). */
  notify: (data: string, event: string) => void;
};

export function registerSkillRoutes({ route, json, log, modes, projects, skillsOf, own, notify }: SkillRouteDeps): void {
  const projectOf = (v: unknown): Project | undefined | Response => {
    if (v === undefined || v === null || v === "") return undefined;
    if (typeof v !== "string" || !PROJECT_ID.test(v)) return json(...refusalReply(refuse(Refusal, "bad_skill_scope", "project is a project id", { status: 400 }), "none"));
    return projects.get(v) ?? json(...refusalReply(refuse(Refusal, "no_such_project", "no such project", { status: 404 }), "none"));
  };
  route("/api/skills", {}, async ({ req, url }) => {
    if (req.method !== "GET") return json(405, { error: "method not allowed" });
    const p = projectOf(url.searchParams.get("project") ?? undefined);
    if (p instanceof Response) return p;
    const set = p ? await skillsOf(p) : own();
    const body: SkillsAnswer = { ...(p ? { project: p.id } : {}), skills: skillRows(set) };
    return json(200, maskDeep(decorateSkillsAnswer(body))); // (Stage 11.1c) managed rows, the install switch
  });
  route("/api/skills/mode", {}, async ({ req, smallJson }) => {
    if (req.method !== "POST") return json(405, { error: "method not allowed" });
    const { body, error } = await smallJson(4096);
    if (error) return error;
    const p = projectOf(body?.project);
    if (p instanceof Response) return p;
    try {
      const changed = modes.set(body?.name, body?.mode === undefined ? Symbol("missing") : body.mode, p?.id);
      if (changed) {
        log(`skill mode: ${String(body.name)} ${body.mode ?? "default"} (${p ? `project ${p.id}` : "global"})`);
        const ev: SkillsEvent = p ? { project: p.id } : {};
        notify(JSON.stringify(ev), "skills");
      }
      return json(200, { ok: true, changed, name: body.name, mode: body.mode, ...(p ? { project: p.id } : {}) });
    } catch (e) {
      if (e instanceof SkillModeError) return json(...refusalReply(e));
      throw e;
    }
  });
}
