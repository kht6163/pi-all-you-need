// Design mode's read-only folders in the sandboxes (Stage 4.0e, D189; spec §11, §12). A leaf module (src/sandbox.ts
// imports it; nothing here imports the agent or the routes).
//
//  - the self-check runner (src/design/runner/check-runner.mjs) at DESIGN_RUNNER_MOUNT, never asked for by the model
//    (the server's own check runs its host copy since Stage 6.3h: src/design/check.ts, designRunEnv);
//  - the built-in skill /skill:design (src/design/skill/SKILL.md) at DESIGN_SKILL_MOUNT, so the "References are relative
//    to" line of its <skill> block names a folder the model's bash can read (and its file tools: src/confined-env.ts
//    builtinPath answers that folder from the host copy, Stage 6.3h);
//  - Chrome and /etc/fonts as Archify binds them (src/archify.ts archifyBinds), when Archify's package is not there to
//    bind them already.
// Every command sandbox gets these binds (as Archify's: read-only piayn files; a switch change needs no sandbox
// restart). The switch "design" only decides whether a session is offered the skill (designSkills) and the tool.
import { existsSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { archifyReal, chromeDir } from "../archify.ts";
import type { BuiltinSkill } from "../prompts.ts";
import { DESIGN_EXTENSION } from "./limits.ts";

export const DESIGN_RUNNER_MOUNT = "/run/piayn/design";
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

/** bwrap arguments of a command sandbox (after /run's tmpfs; see the head of this file). */
export function designBinds(): string[] {
  const runner = designRunnerDir(), skill = designSkillDir(), chrome = chromeDir();
  return [
    ...(runner ? ["--ro-bind", runner, DESIGN_RUNNER_MOUNT] : []),
    ...(skill ? ["--ro-bind", skill, DESIGN_SKILL_MOUNT] : []),
    ...(runner && chrome && !archifyReal() ? ["--ro-bind", chrome, chrome, "--ro-bind-try", "/etc/fonts", "/etc/fonts"] : []),
  ];
}

/**
 * The whole environment of the server's check (Stage 6.3h, D349: on the host, src/design/check.ts): the tool
 * environment with `home` as HOME and `tmp` as TMPDIR, the Chrome it drives (src/host-chrome.ts's wrapper: no network),
 * DESIGN_CHROME_NO_SANDBOX only when Chrome's own sandbox did not start here.
 */
export function designRunEnv(home: string, tmp: string, chrome: { path: string; sandbox: boolean }): Record<string, string> {
  return {
    PATH: "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin", HOME: home, LANG: "C.UTF-8", TERM: "dumb", TZ: process.env.TZ ?? "Asia/Seoul", TMPDIR: tmp,
    DESIGN_CHROME: chrome.path, ...(chrome.sandbox ? {} : { DESIGN_CHROME_NO_SANDBOX: "1" }),
  };
}
