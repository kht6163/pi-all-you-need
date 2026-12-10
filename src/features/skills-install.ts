/**
 * Skill installs from git (Stage 11.1c, D560; design 11.1 §5, §7): the switch "skills-install" (order 59, off by
 * default) and the routes Settings > Skills (Stage 11.1e) uses. The list and load modes are src/features/skills.ts's
 * (Stage 11.1b); the npx skills CLI's routes src/features/skills-npx.ts's (Stage 11.1d), through the same job lock.
 *
 * - POST /api/skills/preview {source, ref?, path?} -> 200 src/skills/install.ts PreviewAnswer: the repository's skills
 *   (network: ls-remote and a depth-1 fetch of the one ref, into the server's bare repository for that URL).
 * - POST /api/skills/install {previewId, pick: [name], replace?} -> 200 {ok, installed: [{id, name, path}]}: written
 *   into $PIAYN_HOME/skills/<name> from the previewed commit (no network); `event: skills` {} to every stream.
 * Refusals {error, code, params?}: 409 skills_install_off (the switch: nothing run), skill_busy {running}, skill_exists
 * {name, by: git | npx | local}, skills_no_git; 400 skill_source_refused {reason: url | scheme | credentials | ref |
 * path | address | dns}, bad_skill_pick {name?}; 404 skill_ref_missing {ref?}, skill_none, skill_preview_gone; 413
 * skill_too_large {what}; 502 / 504 skill_git_failed {step, timeout?}. English and fixed; git's words only in the log.
 * Both auth modes (as push): with --auth off anyone who can reach the server can install a skill when the switch is on;
 * each preview and install is logged with the peer. The answers are maskDeep'd.
 * At registration (each start): src/skills/extract.ts tidySkillsFolder (a write that did not finish).
 */
import { join } from "node:path";
import type { LookupFn } from "../addresses.ts";
import { maskDeep } from "../mask.ts";
import { isJsonObject, refusalBody } from "../refusal.ts";
import { tidySkillsFolder } from "../skills/extract.ts";
import type { SkillGitLimits } from "../skills/git.ts";
import { createGitSkills } from "../skills/install.ts";
import { SkillError, skillJob } from "../skills/job.ts";
import { registerExtension, type ExtensionSettings } from "./extensions.ts";
import type { Json, Log, RouteFn } from "./route.ts";

/** The switch (Settings > Extensions, order 59): off until the owner turns it on. */
export const SKILLS_INSTALL_EXTENSION = "skills-install";
registerExtension(SKILLS_INSTALL_EXTENSION, { order: 59, default: false });

export type SkillInstallRouteDeps = {
  route: RouteFn; json: Json; log: Log;
  extensions: Pick<ExtensionSettings, "isEnabled">;
  /** $PIAYN_HOME */
  home: string;
  env: Readonly<Record<string, string | undefined>>;
  /** The server's run nonce (PIAYN_RUN of every git). */
  nonce?: string;
  /** Pushes `event: <name>` to every open stream. */
  notify: (data: string, event: string) => void;
  /** Tests: DNS, shorter limits, each git's pid. */
  lookup?: LookupFn;
  limits?: Partial<SkillGitLimits>;
  onSpawn?: (pid: number, args: string[]) => void;
};

export function registerSkillInstallRoutes(d: SkillInstallRouteDeps) {
  const { route, json, log, extensions } = d;
  try { for (const l of tidySkillsFolder(join(d.home, "skills"))) log(`skills: start tidy: ${l}`); } catch (e: any) { log(`skills: start tidy failed: ${e?.message ?? e}`); }
  const gs = createGitSkills({ home: d.home, env: d.env, nonce: d.nonce, log: (l) => log(l), lookup: d.lookup, limits: d.limits, onSpawn: d.onSpawn });
  const on = () => extensions.isEnabled(SKILLS_INSTALL_EXTENSION);
  const off = () => json(409, { error: "skill installs are off (Settings > Extensions)", code: "skills_install_off" });
  const answer = async (fn: () => Promise<unknown>): Promise<Response> => {
    try { return json(200, maskDeep(await fn())); } catch (e) {
      if (e instanceof SkillError) return json(e.status, refusalBody(e, "all"));
      throw e;
    }
  };
  /** A POST with a JSON object body of at most `max` bytes, the switch on. */
  const post = (max: number, fn: (body: Record<string, any>, peer: string) => Promise<unknown>) => async ({ req, smallJson, peer }: { req: Request; smallJson: (m: number) => Promise<{ body?: any; error?: Response }>; peer?: string }): Promise<Response> => {
    if (req.method !== "POST") return json(405, { error: "method not allowed" });
    if (!on()) return off();
    const { body, error } = await smallJson(max);
    if (error) return error;
    if (!isJsonObject(body)) return json(400, { error: "a JSON object is required", code: "bad_skill_request" });
    return answer(() => fn(body, peer ?? "?"));
  };

  route("/api/skills/preview", {}, post(4096, (body, peer) => skillJob("git preview", async () => {
    log(`skills: preview asked by ${peer}`);
    return gs.preview({ source: body.source, ref: body.ref, path: body.path });
  })));
  route("/api/skills/install", {}, post(8192, (body, peer) => skillJob("git install", async () => {
    log(`skills: install asked by ${peer}`);
    const r = await gs.install(body.previewId, body.pick, body.replace === true);
    d.notify(JSON.stringify({}), "skills");
    return { ok: true, ...r };
  })));
  return gs;
}
