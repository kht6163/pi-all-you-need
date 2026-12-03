// Design mode's built-in folders (Stage 4.0e, D189; spec §11, §12). A leaf module (nothing here imports the agent or the
// routes).
//
//  - the self-check runner (src/design/runner/check-runner.mjs): the server's own check runs its host copy (Stage 6.3h:
//    src/design/check.ts, designRunEnv);
//  - the built-in skill /skill:design (src/design/skill/SKILL.md), named at DESIGN_SKILL_MOUNT in its <skill> block's
//    "References are relative to" line; the file tools read that folder from the host copy (src/confined-env.ts
//    builtinPath, Stage 6.3h). (Until Stage 6.4e, D351, every command sandbox bound both, and Chrome, read-only.)
// The switch "design" only decides whether a session is offered the skill (designSkills) and the tool.
import { existsSync, realpathSync } from "node:fs";
import { join } from "node:path";
import type { BuiltinSkill } from "../prompts.ts";
import { DESIGN_EXTENSION } from "./limits.ts";

export const DESIGN_SKILL_MOUNT = "/run/piayn/design-skill";
const real = (p: string) => { try { return realpathSync(p); } catch { return undefined; } };
/** The runner's folder on the host. */
export const designRunnerDir = () => real(join(import.meta.dir, "runner"));
/** The skill's folder on the host (holding SKILL.md). */
export const designSkillDir = () => { const d = real(join(import.meta.dir, "skill")); return d && existsSync(join(d, "SKILL.md")) ? d : undefined; };

/** The built-in skill folder (prompts.ts createCommandSources) while the switch is on: `isEnabled` the server's. */
export function designSkills(isEnabled: (id: string) => boolean): BuiltinSkill[] {
  const d = isEnabled(DESIGN_EXTENSION) ? designSkillDir() : undefined;
  return d ? [{ dir: d, mount: DESIGN_SKILL_MOUNT }] : [];
}

/**
 * The whole environment of the server's check (Stage 6.3h, D349: on the host, src/design/check.ts): the tool
 * environment with `home` as HOME and `tmp` as TMPDIR, the Chrome it drives (src/host-chrome.ts's wrapper: no network),
 * DESIGN_CHROME_NO_SANDBOX only when Chrome's own sandbox did not start here; (Stage 7.9h, D413) bun's transpiler cache
 * `cache`, the server's one shared folder (absolute; home.ts prepareTranspilerCache), as Archify's runs.
 */
export function designRunEnv(home: string, tmp: string, chrome: { path: string; sandbox: boolean }, cache: string): Record<string, string> {
  return {
    PATH: "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin", HOME: home, LANG: "C.UTF-8", TERM: "dumb", TZ: process.env.TZ ?? "Asia/Seoul", TMPDIR: tmp,
    BUN_RUNTIME_TRANSPILER_CACHE_PATH: cache,
    DESIGN_CHROME: chrome.path, ...(chrome.sandbox ? {} : { DESIGN_CHROME_NO_SANDBOX: "1" }),
  };
}
