// Skills as the server lists them (Stage 11.1b, D558, D559): where each comes from and how it loads. Types and
// constants only (src/shared/ is imported by the web bundle: no node: or Bun API here).

/**
 * Where a skill was found, in the search order (src/prompts.ts createCommandSources): the project's (.pi/skills and
 * .agents/skills from the session folder up to the root; an SSH project's on its host), piayn's built-in ones,
 * $PIAYN_HOME/skills ("global"), the server account's ~/.pi/agent/skills (PI_CODING_AGENT_DIR's when set) and
 * ~/.agents/skills, and an SSH host's ~/.agents/skills ("remote-agents", read by its helper).
 */
export const SKILL_SOURCES = ["project", "builtin", "global", "pi-agent", "agents", "remote-agents"] as const;
export type SkillSource = (typeof SKILL_SOURCES)[number];
/**
 * How a skill loads: auto — in the system prompt's list (the model reads it when a task matches); manual — only by
 * /skill:<name> (or when the person names it); off — nowhere (not listed, not offered, /skill:<name> refused).
 */
export const SKILL_MODES = ["auto", "manual", "off"] as const;
export type SkillMode = (typeof SKILL_MODES)[number];
/**
 * What decided a skill's mode, first that applies: the project's override, the global override, its front matter
 * (`disable-model-invocation: true`: manual, else auto), or its source (an SSH session cannot auto-load this server's
 * $PIAYN_HOME/skills, ~/.pi/agent/skills or ~/.agents/skills: its tools cannot read them; manual at most).
 */
export type SkillModeFrom = "project" | "global" | "frontmatter" | "source";

/** One row of GET /api/skills. `managed` and `npx` belong to the install tracks (Stage 11.1c, 11.1d): absent here. */
export type SkillRow = {
  name: string;
  description: string;
  source: SkillSource;
  /** SKILL.md as the server names it (a built-in one: its mount; an SSH project's: the host's path) */
  path: string;
  mode: SkillMode;
  modeFrom: SkillModeFrom;
  /** (Stage 11.1c, D561) installed by piayn (git, or npx Stage 11.1d): src/skills/managers.ts ManagedSkill's fields */
  /** (Stage 11.1g) rollback: whether its manager can go back to an earlier version (git true, npx false) */
  managed?: { kind?: string; id: string; ref?: string; short?: string; modified?: boolean; update?: unknown; rollback?: boolean };
  npx?: unknown;
};
/**
 * (Stage 11.1g, D562) The npx skills CLI's state: off (the switch), ready (its version; "stub" in tests), missing (not
 * installed), changed (its files are not the pinned ones), no_git (no git on the server's PATH).
 */
export type SkillsCliState = { state: "off" | "missing" | "changed" | "no_git" } | { state: "ready"; version: string };
/** GET /api/skills?project=<id> (no project: this server's own, as an SSH project's session sees them). */
export type SkillsAnswer = { skills: SkillRow[]; project?: string; install?: { on: boolean }; check?: unknown; cli?: SkillsCliState };
/** POST /api/skills/mode: `mode` null removes the override (of the project when `project` is given, else the global one). */
export type SkillModeBody = { name: string; mode: SkillMode | null; project?: string };
/** The `skills` SSE event's data (list and session streams): what changed — a project's overrides, or the global ones. */
export type SkillsEvent = { project?: string };
/** $PIAYN_HOME/data/skill-modes.json: the overrides by skill name, global and per project id. */
export type SkillModesFile = { global: Record<string, SkillMode>; projects: Record<string, Record<string, SkillMode>> };
