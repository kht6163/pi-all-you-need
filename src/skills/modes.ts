// The owner's skill load modes (Stage 11.1b, D559): overrides by skill name, global and per project, kept in
// $PIAYN_HOME/data/skill-modes.json (600, written atomically: home.ts writeFileAtomic). A skill's mode is decided by
// prompts.ts modeFor, first that applies: the project's override, the global one, the skill's front matter, its source.
// The file's shape: {"global": {name: mode}, "projects": {projectId: {name: mode}}} (src/shared/skills.ts
// SkillModesFile). A file that cannot be read or parsed counts as empty (one log line) and is replaced on the next change;
// entries that are not a skill name and a mode are dropped when read.
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { writeFileAtomic } from "../home.ts";
import { Refusal } from "../refusal.ts";
import { SKILL_MODES, type SkillMode, type SkillModesFile } from "../shared/skills.ts";

export const SKILL_MODES_FILE = "skill-modes.json";
/** A skill's name as prompts.ts takes it (NAME_RE). */
export const SKILL_NAME = /^[A-Za-z0-9_][\w.-]{0,63}$/;
/** A project id (projects.ts PROJECT_ID). */
const PROJECT_KEY = /^p[a-z0-9]{10}$/;
/** Overrides kept at most (all scopes together): the file stays small. */
export const SKILL_MODES_MAX = 2000;

/** The overrides that apply to a session of `project` (none: this server's own list). */
export type SkillOverrides = { global?: Readonly<Record<string, SkillMode>>; project?: Readonly<Record<string, SkillMode>> };

/** A refused change: 400 bad_skill_mode {field}, 409 skill_modes_full. */
export class SkillModeError extends Refusal {
  constructor(message: string, code = "bad_skill_mode", status = 400, params?: Record<string, unknown>) { super(code, status, message, params); }
}

const isMode = (v: unknown): v is SkillMode => typeof v === "string" && (SKILL_MODES as readonly string[]).includes(v);
const plain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
/** The valid entries of one scope (a fresh object without a prototype's keys). */
const entriesOf = (v: unknown): Record<string, SkillMode> => {
  const out: Record<string, SkillMode> = Object.create(null);
  if (!plain(v)) return out;
  for (const [k, m] of Object.entries(v)) if (SKILL_NAME.test(k) && isMode(m)) out[k] = m;
  return out;
};
const count = (f: SkillModesFile) => Object.keys(f.global).length + Object.values(f.projects).reduce((n, p) => n + Object.keys(p).length, 0);

/** The store of one server: `dataDir` is $PIAYN_HOME/data. */
export function createSkillModes(dataDir: string, log: (line: string) => void = () => {}) {
  const file = join(dataDir, SKILL_MODES_FILE);
  let cached: SkillModesFile | undefined;
  const load = (): SkillModesFile => {
    if (cached) return cached;
    const f: SkillModesFile = { global: Object.create(null), projects: Object.create(null) };
    let text: string | undefined;
    try { text = readFileSync(file, "utf8"); } catch (e: any) { if (e?.code !== "ENOENT") log(`skill modes: ${SKILL_MODES_FILE} could not be read (${e?.code ?? "error"}): none used`); }
    if (text !== undefined) {
      try {
        const j = JSON.parse(text);
        f.global = entriesOf(j?.global);
        if (plain(j?.projects)) for (const [id, v] of Object.entries(j.projects)) { if (PROJECT_KEY.test(id)) { const e = entriesOf(v); if (Object.keys(e).length) f.projects[id] = e; } }
      } catch { log(`skill modes: ${SKILL_MODES_FILE} is not JSON: none used`); }
    }
    return (cached = f);
  };
  const save = (f: SkillModesFile) => {
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    writeFileAtomic(file, `${JSON.stringify({ global: f.global, projects: f.projects }, null, 2)}\n`);
  };
  return {
    file,
    /** The overrides a session of `project` gets (project's, then global). */
    overrides(project?: string): SkillOverrides {
      const f = load();
      const p = project ? f.projects[project] : undefined;
      return { global: f.global, ...(p ? { project: p } : {}) };
    },
    /** Every override (a copy). */
    all(): SkillModesFile {
      const f = load();
      // (copies without a prototype: a skill named __proto__ is a key like any other)
      return { global: entriesOf(f.global), projects: Object.fromEntries(Object.entries(f.projects).map(([k, v]) => [k, entriesOf(v)])) };
    },
    /**
     * Sets (or with null removes) the override of `name`, the project's when `project` is given, else the global one.
     * Returns whether anything changed (written only then). SkillModeError for a bad name, mode or project id.
     */
    set(name: unknown, mode: unknown, project?: unknown): boolean {
      if (typeof name !== "string" || !SKILL_NAME.test(name)) throw new SkillModeError("name is a skill name", "bad_skill_mode", 400, { field: "name" });
      if (mode !== null && !isMode(mode)) throw new SkillModeError("mode is auto, manual, off or null", "bad_skill_mode", 400, { field: "mode" });
      if (project !== undefined && (typeof project !== "string" || !PROJECT_KEY.test(project))) throw new SkillModeError("project is a project id", "bad_skill_mode", 400, { field: "project" });
      const f = load();
      const scope = project === undefined ? f.global : (f.projects[project as string] ?? Object.create(null));
      if ((scope[name] ?? null) === mode) return false;
      const next: SkillModesFile = this.all();
      const into = project === undefined ? next.global : (next.projects[project as string] ??= Object.create(null) as Record<string, SkillMode>);
      if (mode === null) delete into[name];
      else into[name] = mode;
      if (project !== undefined && !Object.keys(into).length) delete next.projects[project as string];
      if (mode !== null && count(next) > SKILL_MODES_MAX) throw new SkillModeError(`at most ${SKILL_MODES_MAX} skill modes`, "skill_modes_full", 409);
      save(next);
      cached = next;
      return true;
    },
    /** A removed project's overrides go too (true when there were some). */
    forgetProject(project: string): boolean {
      const f = load();
      if (!f.projects[project]) return false;
      const next = this.all();
      delete next.projects[project];
      save(next);
      cached = next;
      return true;
    },
  };
}
export type SkillModes = ReturnType<typeof createSkillModes>;
