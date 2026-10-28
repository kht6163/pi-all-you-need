// Archify as a built-in skill (Stage 3.8n, D154): Archify (https://github.com/tt-a1i/archify, MIT) turns a description,
// a question or a repository into a checked standalone HTML diagram or one-page explainer. piayn ships the skill
// package in vendor/archify (imported and adapted by scripts/vendor-archify.ts: commands run as
// `bun /run/piayn/archify/bin/archify.mjs …`, no update awareness) and offers it to every session:
//
//  - every command sandbox (sandbox.ts commandBwrapArgs) binds the package read-only at ARCHIFY_MOUNT, and Chrome
//    (/opt/google/chrome, when the host has it) read-only with /etc/fonts, for the real-browser `browser-check` gate;
//    archifyEnv names that Chrome, runs it without its own sandbox (bwrap already confines it, and the setuid
//    chrome-sandbox cannot work in a user namespace) and turns Archify's update check off;
//  - the file tools read (never write) the package under ARCHIFY_MOUNT from the host copy (sandbox.ts
//    createConfinedEnv: readOnlyMount), so the skill's own instructions name paths the model can read;
//  - the skill is /skill:archify (prompts.ts, source "builtin", after the project's skills: a project skill named
//    archify wins), while the switch is on. Explicit only (Stage 3.9h, D170): its SKILL.md says
//    disable-model-invocation, so the system prompt's skill list leaves it out, and the archify tool runs only in a
//    session that has sent /skill:archify (src/archify-tool.ts).
//
// The binds and the environment are always there (read-only piayn files; a switch change needs no sandbox restart);
// the switch only decides whether sessions are offered the skill. Switch: archify, order 48, on by default.
import { existsSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { registerExtension } from "./features/extensions.ts";
import type { BuiltinSkill } from "./prompts.ts";

export const ARCHIFY_ID = "archify";
registerExtension(ARCHIFY_ID, { order: 48, default: true });

/** Where every sandbox sees the package (read-only). */
export const ARCHIFY_MOUNT = "/run/piayn/archify";
/** The package on the host (PIAYN_ARCHIFY_DIR: another copy, tests). */
export const archifyDir = (): string => resolve(process.env.PIAYN_ARCHIFY_DIR ?? join(import.meta.dir, "..", "vendor", "archify"));
/**
 * The host's Chrome, bound at the same path in the sandbox; PIAYN_ARCHIFY_CHROME: another folder ("" for none). Design
 * mode's self-check (Stage 4.0e, src/design/check.ts) uses the same one.
 */
export const chromeDir = (): string | undefined => {
  const d = process.env.PIAYN_ARCHIFY_CHROME ?? "/opt/google/chrome";
  return d && existsSync(join(d, "chrome")) ? d : undefined;
};

/** The package's real path, when it is there (a checkout without vendor/ offers nothing). */
export function archifyReal(): string | undefined {
  try { const d = realpathSync(archifyDir()); return existsSync(join(d, "SKILL.md")) ? d : undefined; } catch { return undefined; }
}

/** The built-in skill folders (prompts.ts createCommandSources) while the switch is on: `isEnabled` the server's. */
export function archifySkills(isEnabled: (id: string) => boolean): BuiltinSkill[] {
  return isEnabled(ARCHIFY_ID) && archifyReal() ? [{ dir: archifyDir(), mount: ARCHIFY_MOUNT }] : [];
}

/** bwrap arguments of a command sandbox: the package and Chrome, read-only (after /run's tmpfs). */
export function archifyBinds(): string[] {
  const pkg = archifyReal(), chrome = chromeDir();
  return [
    ...(pkg ? ["--ro-bind", pkg, ARCHIFY_MOUNT] : []),
    ...(pkg && chrome ? ["--ro-bind", chrome, chrome, "--ro-bind-try", "/etc/fonts", "/etc/fonts"] : []),
  ];
}

/** The command sandbox's Archify variables (see the header). */
export function archifyEnv(): Record<string, string> {
  const chrome = archifyReal() ? chromeDir() : undefined;
  return {
    ARCHIFY_UPDATE_CHECK_DISABLED: "1",
    ...(chrome ? { ARCHIFY_CHROME: join(chrome, "chrome"), ARCHIFY_CHROME_NO_SANDBOX: "1" } : {}),
  };
}
