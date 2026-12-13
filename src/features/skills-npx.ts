/**
 * Skills added with the npx skills CLI (Stage 11.1g, D562; design 11.1 §4, §6, §7): the routes Settings > Skills' npx
 * tab uses, and the CLI's manager registered under the kind "npx" (src/skills/managers.ts) so the install track's check,
 * update and remove routes (src/features/skills-install.ts: /api/skills/check, /api/skills/managed/npx:<name>[/update])
 * reach it. The work is src/skills/npx.ts's, every CLI run src/skills/npx-run.ts runNpx's. Behind the switch
 * "skills-install" (src/features/skills-install.ts, off by default) — every CLI run, a remove too (it runs the CLI) —
 * and the one skill job (src/skills/job.ts: 409 skill_busy while a git or npx job runs).
 *
 * - POST /api/skills/npx/preview {source} -> 200 {previewId, source, skill?, skills: [{name, description}], raw?}
 *   (`add <source> -l`; `source` the https URL or shorthand the CLI got, `skill` the one named after @, `raw` the
 *   output's tail when no list could be read — then any skill name may be picked).
 * - POST /api/skills/npx/install {previewId, pick: [name], replace?} -> 200 {ok, installed: [{id: "npx:<name>", name,
 *   path}], failed?: [name], strays?: [path]}; `event: skills` {} to every stream.
 * - GET /api/skills (src/features/skills.ts) gets `cli` {state: off | ready (version) | missing | changed | no_git}, and
 *   each npx row's `managed` {kind: "npx", id, ref?, short?, modified, update?: {at}, rollback: false}.
 * - Through the install track's routes: POST /api/skills/check (the CLI's `check -g` with git's check), POST
 *   /api/skills/managed/npx:<name>/update {force?} -> {ok, id, from?, to?, changed}, DELETE /api/skills/managed/npx:<name>
 *   -> {ok, id}; /rollback -> 409 skill_no_rollback (the CLI has none).
 * Refusals {error, code, params?}: 409 skills_install_off, skill_busy {running}, skill_exists {name, by: npx | git |
 * local}, skill_modified {name, files}, skill_no_rollback, skills_cli_missing / skills_cli_changed {detail}, skills_no_git,
 * skills_npx_home_refused {what}, skills_npx_lock {why}; 400 skill_source_refused {reason}, bad_skill_pick {name?},
 * bad_skill_request; 404 skill_preview_gone, no_such_skill; 413 skill_too_large {what, name?}; 502 skill_cli_failed {tail,
 * code? | capped?}, 504 skill_cli_failed {timeout, tail}. English and fixed; the CLI's words only in `tail` (masked).
 * Both auth modes (as the git installs): with --auth off anyone who can reach the server can run these while the switch
 * is on; each is logged with the peer. The answers are maskDeep'd.
 */
import { maskDeep } from "../mask.ts";
import { isJsonObject, Refusal, refuse, refusalReply } from "../refusal.ts";
import type { RunMark } from "../run-mark.ts";
import { skillJob } from "../skills/job.ts";
import { registerSkillManager, setSkillsAnswerHook } from "../skills/managers.ts";
import { createNpxSkills } from "../skills/npx.ts";
import type { NpxLimits } from "../skills/npx-run.ts";
import type { ExtensionSettings } from "./extensions.ts";
import type { Json, Log, RouteFn } from "./route.ts";
import { SKILLS_INSTALL_EXTENSION } from "./skills-install.ts";

/** The manager's kind: ids "npx:<name>". */
export const NPX_KIND = "npx";

export type SkillNpxRouteDeps = {
  route: RouteFn; json: Json; log: Log;
  extensions: Pick<ExtensionSettings, "isEnabled">;
  /** $PIAYN_HOME */
  home: string;
  /** The server's environment (PATH for git; PIAYN_STUB, PIAYN_SKILLS_CLI for tests): none of it reaches the CLI. */
  env: Readonly<Record<string, string | undefined>>;
  /** The server's run marker (PIAYN_RUN of every CLI run, src/run-mark.ts). */
  mark: RunMark;
  /** Pushes `event: <name>` to every open stream. */
  notify: (data: string, event: string) => void;
  /** Tests: shorter limits. */
  limits?: Partial<NpxLimits>;
};

export function registerSkillNpxRoutes(d: SkillNpxRouteDeps) {
  const { route, json, log, extensions } = d;
  const on = () => extensions.isEnabled(SKILLS_INSTALL_EXTENSION);
  const npx = createNpxSkills({ home: d.home, env: d.env, mark: d.mark, kind: NPX_KIND, on, log: (l) => log(l), limits: d.limits });
  registerSkillManager(NPX_KIND, npx.manager);
  setSkillsAnswerHook((body) => { body.cli = npx.cliState(); }, NPX_KIND);
  const changed = () => d.notify(JSON.stringify({}), "skills");

  /** A POST with a JSON object body of at most `max` bytes, the switch on, run as the one skill job. */
  const post = (what: string, max: number, fn: (body: Record<string, any>, peer: string) => Promise<unknown>) => async ({ req, smallJson, peer }: { req: Request; smallJson: (m: number) => Promise<{ body?: any; error?: Response }>; peer?: string }): Promise<Response> => {
    if (req.method !== "POST") return json(405, { error: "method not allowed" });
    if (!on()) return json(...refusalReply(refuse(Refusal, "skills_install_off", "skill installs are off (Settings > Extensions)", { status: 409 }), "none"));
    const { body, error } = await smallJson(max);
    if (error) return error;
    if (!isJsonObject(body)) return json(...refusalReply(refuse(Refusal, "bad_skill_request", "a JSON object is required", { status: 400 }), "none"));
    try { return json(200, maskDeep(await skillJob(what, () => fn(body, peer ?? "?")))); } catch (e) {
      if (e instanceof Refusal) return json(...refusalReply(e, "all"));
      throw e;
    }
  };

  route("/api/skills/npx/preview", {}, post("npx preview", 4096, async (body, peer) => {
    log(`skills: npx preview asked by ${peer}`);
    return npx.preview(body.source);
  }));
  route("/api/skills/npx/install", {}, post("npx install", 8192, async (body, peer) => {
    log(`skills: npx install asked by ${peer}`);
    try {
      const r = await npx.install(body.previewId, body.pick, body.replace === true);
      return { ok: true, ...r };
    } finally { changed(); } // (a failed add may have installed some of the picks)
  }));
  return npx;
}
