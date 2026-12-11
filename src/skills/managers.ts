/**
 * Skill managers (Stage 11.1c, D560-D561; design 11.1 §10): who installed a skill in $PIAYN_HOME/skills, and how it is
 * checked, updated, rolled back and removed. A manager registers itself next to its own code (git: src/features/
 * skills-install.ts; npx: src/features/skills-npx.ts over src/skills/npx.ts, Stage 11.1g) with registerSkillManager(kind, m); the routes of
 * src/features/skills-install.ts take an id "<kind>:<name>" and call the manager of its kind. Every method runs inside
 * the caller's skill job (src/skills/job.ts): a manager does not take the lock itself.
 */
import { refuse } from "../refusal.ts";
import { SkillError } from "./job.ts";

/** A managed skill as the list shows it. */
export type ManagedSkill = {
  kind: string;
  /** "<kind>:<name>" */
  id: string;
  name: string;
  /** Where it came from (a URL, a source string). */
  source: string;
  /** The ref asked for (a branch, a tag, a commit), if any. */
  ref?: string;
  /** The installed commit (full). */
  commit?: string;
  /** Its first 12 characters. */
  short?: string;
  /** The folder's files differ from what was installed. */
  modified?: boolean;
  /** The last check's finding (newer: the commit it would move to). */
  update?: { commit?: string; newerTag?: string; at: number };
  /** Commits it can go back to (newest first). */
  history?: { commit: string; at: number }[];
  installedAt?: number;
  updatedAt?: number;
  /** (Stage 11.1g) Whether its manager can roll back (managedSkills sets it: git true, npx false). */
  rollback?: boolean;
};

export type CheckFinding = { id: string; update?: { commit?: string; newerTag?: string }; error?: string };
export type UpdateDone = { id: string; from?: string; to?: string; changed: boolean };

export interface SkillManager {
  /** The skills it installed. */
  list(): ManagedSkill[];
  /** Looks for updates of every skill it installed (the network); remembers what it found. */
  check(): Promise<CheckFinding[]>;
  /** Updates one; a changed folder without force: SkillError 409 skill_modified {files}. */
  update(name: string, o: { force?: boolean }): Promise<UpdateDone>;
  /** Removes one (its folder and its record). */
  remove(name: string): Promise<void>;
  /** (Stage 11.5d) Lets go of one's record only, its folder left: another manager's add wrote a new one there (git only). */
  forget?(name: string): Promise<void>;
  /** Back to an earlier commit (git only; none: 409 skill_no_rollback). */
  rollback?(name: string, commit: string, o: { force?: boolean }): Promise<UpdateDone>;
}

const managers = new Map<string, SkillManager>();

/** Registers the manager of `kind` (a second one of a kind replaces the first: a test's fresh server). */
export function registerSkillManager(kind: string, m: SkillManager): void {
  if (!/^[a-z][a-z0-9-]{0,15}$/.test(kind)) throw new Error(`skill manager kind ${kind}: invalid`);
  managers.set(kind, m);
}
export const skillManager = (kind: string): SkillManager | undefined => managers.get(kind);
export const skillManagers = (): [string, SkillManager][] => [...managers];

/** "<kind>:<name>" -> its manager and name; else SkillError 404 no_such_skill. */
export function managerFor(id: unknown): { kind: string; name: string; m: SkillManager } {
  const m = typeof id === "string" ? /^([a-z][a-z0-9-]{0,15}):([A-Za-z0-9_][\w.-]{0,63})$/.exec(id) : null;
  const mgr = m ? managers.get(m[1]!) : undefined;
  if (!m || !mgr) throw refuse(SkillError, "no_such_skill", "no such managed skill", { status: 404 });
  return { kind: m[1]!, name: m[2]!, m: mgr };
}
/** Every manager's skills, each with `rollback` (whether its manager has one; a manager whose list throws: left out). */
export function managedSkills(): ManagedSkill[] {
  return [...managers.values()].flatMap((m) => { try { return m.list().map((s) => ({ ...s, rollback: typeof m.rollback === "function" })); } catch { return []; } });
}

/**
 * GET /api/skills's answer completed by the install tracks (src/features/skills.ts calls decorateSkillsAnswer; the hooks
 * are src/features/skills-install.ts's — each $PIAYN_HOME/skills row's `managed`, the switch, the check's settings — and
 * src/features/skills-npx.ts's — the CLI's state `cli`, Stage 11.1g). One hook a part (a second of a part replaces it).
 */
export type SkillsAnswerLike = { skills: { name: string; source: string; managed?: unknown }[]; install?: { on: boolean }; check?: unknown; cli?: unknown };
const answerHooks = new Map<string, (body: SkillsAnswerLike) => void>();
export function setSkillsAnswerHook(fn: ((body: SkillsAnswerLike) => void) | undefined, part = "install"): void {
  if (fn) answerHooks.set(part, fn);
  else answerHooks.delete(part);
}
export function decorateSkillsAnswer<T extends SkillsAnswerLike>(body: T): T {
  for (const fn of answerHooks.values()) { try { fn(body); } catch {} }
  return body;
}

/** Which manager installed the skill folder `name` (undefined: none — a hand-placed one). */
export function managedBy(name: string): string | undefined {
  for (const [kind, m] of managers) { try { if (m.list().some((s) => s.name === name)) return kind; } catch {} }
  return undefined;
}
