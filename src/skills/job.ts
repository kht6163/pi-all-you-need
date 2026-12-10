/**
 * Skill install jobs (Stage 11.1c, D560): the coded error every skill install route answers with, and the one lock that
 * keeps them one at a time — a git preview, install, check, update, roll back and remove here, and the npx skills CLI's
 * runs (Stage 11.1d) through the same lock. A second job while one runs: 409 skill_busy (nothing waits).
 */
import { Refusal } from "../refusal.ts";

/** A refusal of a skill route: {error, code, params?} with its status (fixed English texts). */
export class SkillError extends Refusal {}

export const skillError = (code: string, status: number, message: string, params?: Record<string, unknown>) => new SkillError(code, status, message, params);

let running: string | undefined;

/** What runs now ("git preview", "npx update", ...), or undefined. */
export const skillJobRunning = (): string | undefined => running;

/** Runs `fn` as the one skill job; another running: SkillError 409 skill_busy {running}. */
export async function skillJob<T>(what: string, fn: () => Promise<T>): Promise<T> {
  if (running !== undefined) throw skillError("skill_busy", 409, "another skill job is running", { running });
  running = what;
  try { return await fn(); } finally { running = undefined; }
}
