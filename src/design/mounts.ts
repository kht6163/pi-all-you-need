// Design mode's built-in folder (Stage 4.0e, D189; spec §11, §12). A leaf module (nothing here imports the agent or the
// routes): the built-in skill /skill:design (src/design/skill/SKILL.md), named at DESIGN_SKILL_MOUNT in its <skill>
// block's "References are relative to" line; the file tools read that folder from the host copy (src/confined-env.ts
// builtinPath, Stage 6.3h). (The self-check's runner and its Chrome went in Stage 10.5h, D521: the user's tab checks.)
// The switch "design" only decides whether a session is offered the skill (designSkills) and the tool.
import { existsSync, realpathSync } from "node:fs";
import { join } from "node:path";
import type { BuiltinSkill } from "../prompts.ts";
import { DESIGN_EXTENSION } from "./limits.ts";

export const DESIGN_SKILL_MOUNT = "/run/piayn/design-skill";
const real = (p: string) => { try { return realpathSync(p); } catch { return undefined; } };
/** The skill's folder on the host (holding SKILL.md). */
export const designSkillDir = () => { const d = real(join(import.meta.dir, "skill")); return d && existsSync(join(d, "SKILL.md")) ? d : undefined; };

/** The built-in skill folder (prompts.ts createCommandSources) while the switch is on: `isEnabled` the server's. */
export function designSkills(isEnabled: (id: string) => boolean): BuiltinSkill[] {
  const d = isEnabled(DESIGN_EXTENSION) ? designSkillDir() : undefined;
  return d ? [{ dir: d, mount: DESIGN_SKILL_MOUNT }] : [];
}
