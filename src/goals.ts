/**
 * "Done when" goals (Stage 2.5j): a session's goal is a check command, such as `bun test`. After each of the agent's
 * final answers (pi-durable's onYield, agent.ts) the server runs the check through the project's backend, in the session's
 * folder (server.ts runGoalCheck: project-runner.ts run()). Exit 0: the goal is met and cleared. Otherwise the agent is
 * told so, with the end of the output, and keeps going, up to MAX_CHECKS checks; then the goal is cleared with a note.
 *
 * The goal lives in the session's meta (agent.ts SessionMeta.goal). Adapted from pi-pocket (MIT) src/server/goals.ts
 * and extensions/goals.ts: MAX_CHECKS, the timeout, the output tail, the "[goal] " message and the restart memos are
 * taken over; Lancet Guard, spend limits, collaboration (by, activity) and the met / gave-up states that stay until
 * dismissed are left out (piayn clears the goal and writes a transcript note instead).
 */
import { checkSecrets, clipMasked, maskExec, maskingOn } from "./mask.ts";
import { Refusal, refuse } from "./refusal.ts";

/** How many checks a goal gets before the agent stops trying (pi-pocket's MAX_CHECKS). */
export const MAX_CHECKS = 5;
/** How long a check may run (pi-pocket: 600 s). */
export const CHECK_TIMEOUT_MS = 600_000;
/** How much of a failing check's output the agent gets: its end, where the failures usually are. */
export const TAIL_CHARS = 3000;
/** Bytes of output kept while a check runs (its end; project-runner.ts run() keepTail). */
export const CHECK_MAX_BYTES = 256 * 1024;
/** Longest check command. */
export const MAX_GOAL_COMMAND = 2000;
/** How a message about a check starts: the transcript shows these user messages as check notes (goalCheckNote). */
export const GOAL_PREFIX = "[goal] ";
/** The transcript entry of a goal set, dropped, met or given up (src/transcript.ts registers its entry view: a note). */
export const GOAL_ENTRY_KIND = "piayn.goal";

/**
 * A session's goal as its meta stores it: the command (as typed: it runs as it is), checks so far (`tries`) of `max`,
 * when it was set, the generation tasks whose answers were checked (`counted`: a restart that runs the hook again
 * counts nothing twice), and `checking`: when the running check started (absent while none runs).
 */
export type GoalState = { command: string; tries: number; max: number; at: number; counted?: string[]; checking?: number };
/** The browser's view of it: the command display-masked, no task ids. */
export type GoalView = { command: string; tries: number; max: number; at: number; checking?: number };

/** Answers remembered as checked (pi-pocket's COUNTED): enough for any run that is still going. */
export const COUNTED = 50;

/** The state's goal field ({goal} while there is one, nothing otherwise), from the stored meta value. */
export function goalField(goal: unknown, mask: (s: string) => string): { goal?: GoalView } {
  const g = goal as any;
  if (!g || typeof g.command !== "string" || g.command === "") return {};
  return { goal: { command: mask(g.command), tries: Number(g.tries) || 0, max: Number(g.max) || MAX_CHECKS, at: Number(g.at) || 0, ...(typeof g.checking === "number" ? { checking: g.checking } : {}) } };
}

/**
 * (Stage 5.6h, D292) How the last goal ended, kept in the meta after it is gone (met: the check passed; gave_up: MAX_CHECKS
 * failed) so the header's work chip still shows it: when, after how many checks of how many. Cleared by a new goal, a
 * clear ({clear: true}, Stop) and the person's next message, as a finished progress list is.
 */
export type GoalEnd = { event: "met" | "gave_up"; at: number; tries: number; max: number };
/** The state's goalEnd field ({goalEnd} while there is one), from the stored meta value. */
export function goalEndField(end: unknown): { goalEnd?: GoalEnd } {
  const e = end as any;
  if (!e || (e.event !== "met" && e.event !== "gave_up")) return {};
  return { goalEnd: { event: e.event, at: Number(e.at) || 0, tries: Number(e.tries) || 0, max: Number(e.max) || MAX_CHECKS } };
}

/** A goal command the server refuses (POST /goal): {error, code, params?} with this status. */
export class GoalRefused extends Refusal {
  static override mask = "none" as const;
}
/**
 * The command of POST /goal {command}, trimmed. Refused: not text or empty (400 bad_goal), longer than MAX_GOAL_COMMAND
 * (413 text_too_long), not fully scannable (400 input_unscannable) or holding a known secret value (400 goal_secret: it
 * would run after every answer, as a tool call holding one is refused).
 */
export function goalCommand(raw: unknown): string {
  if (typeof raw !== "string" || raw.trim() === "") throw refuse(GoalRefused, "bad_goal", "say which command has to pass, such as bun test", { status: 400 });
  const t = raw.trim();
  if (t.length > MAX_GOAL_COMMAND) throw refuse(GoalRefused, "text_too_long", `check commands are limited to ${MAX_GOAL_COMMAND} characters`, { status: 413, params: { max: MAX_GOAL_COMMAND } });
  if (t.includes("\0")) throw refuse(GoalRefused, "bad_goal", "the command holds a NUL character", { status: 400 });
  const s = checkSecrets(t);
  if (s === "unscannable") throw refuse(GoalRefused, "input_unscannable", "the command cannot be scanned for secrets", { status: 400 });
  if (s === "secret") throw refuse(GoalRefused, "goal_secret", "the command holds a secret value", { status: 400 });
  return t;
}

/** The goal prompt section while a session has one (agent.ts prompt.register("goal", …), order 30, see src/features/sections.ts; pi-pocket's wording). */
export function goalSection(goal: Pick<GoalState, "command" | "max">): string {
  return `This session has a goal: \`${maskExec(goal.command)}\` must pass. It runs in the working directory after each of your final answers; while it fails, you get the end of its output and keep going, for ${goal.max} checks at most.`;
}

/** What one check gave: passed (exit 0), the exit code (-1: killed or not run), the end of its output (exec-masked). */
export type GoalCheck = { command: string; passed: boolean; code: number; tail: string; cutOff?: true; gone?: true };
/** A check cut off by a restart: it may have done part of its work, so like any interrupted call it is not repeated. */
export const CUT_OFF_TAIL = "The check was cut off by a server restart and did not run again.";

/**
 * The end of a check's output for the agent: exact known secrets masked first (then cut: a cut must never split one
 * so that it no longer matches), at most TAIL_CHARS characters. A cut start also drops the base64url run it lands in
 * (a token's end shown alone could not be recognized as one any more; not with masking off).
 */
export function checkTail(output: string, extra = ""): string {
  let t = maskExec(output).trim();
  // (Stage 6.2n, D345: the cut leaves a marker or a surrogate pair out whole; "]" of a split [REDACTED] stayed)
  if (t.length > TAIL_CHARS) {
    t = clipMasked(t, TAIL_CHARS, { end: true });
    if (maskingOn()) t = t.replace(/^[A-Za-z0-9_-]+/, "");
    t = t.replace(/^\s+/, "");
  }
  return `${t}${extra ? `${t ? "\n" : ""}${extra}` : ""}`;
}

/** The message that keeps the agent going after a failed (or cut-off) check: the run's next user message. */
export function goalContinue(check: GoalCheck, tries: number, max: number): string {
  const cmd = maskExec(check.command);
  if (check.cutOff) return `${GOAL_PREFIX}\`${cmd}\` was cut off by a server restart (check ${tries} of ${max}). Whether it passes is not known; it runs again after your next answer.`;
  const output = check.tail === "" ? "It printed nothing." : `The end of its output:\n\n\`\`\`\n${check.tail}\n\`\`\``;
  return `${GOAL_PREFIX}\`${cmd}\` still fails (exit code ${check.code}, check ${tries} of ${max}). ${output}\n\nKeep working until it passes.`;
}

/** The transcript note of a goal entry (GOAL_ENTRY_KIND data), and the model's message for met / gave_up. */
// (Stage 11.9w, D605; design-fix §4.6) paused_gone: the session's worktree folder is gone — the check did not run, is not
// counted and does not ask the agent to go on; the goal stays (checked again once the folder is made again)
export type GoalEvent = "set" | "dropped" | "met" | "gave_up" | "paused_gone";
/** The events a goal entry records (agent.ts shows each as note goal_<event>; another one reads as "set"). */
export const GOAL_EVENTS: readonly GoalEvent[] = ["set", "dropped", "met", "gave_up", "paused_gone"];
export function goalEntryText(event: GoalEvent, command: string, tries: number, max: number, code?: number): string {
  const cmd = maskExec(command);
  if (event === "met") return `${GOAL_PREFIX}\`${cmd}\` passes (check ${tries} of ${max}): the goal is met.`;
  if (event === "gave_up") return `${GOAL_PREFIX}\`${cmd}\` still fails after ${max} checks (exit code ${code ?? -1}): stopped checking. The goal is dropped.`;
  if (event === "dropped") return `The goal \`${cmd}\` was dropped.`;
  if (event === "paused_gone") return `${GOAL_PREFIX}\`${cmd}\` was not checked: the worktree folder is gone. It is checked again once the folder is made again.`;
  return `Goal set: keep going until \`${cmd}\` passes, checked after each answer (${max} checks at most).`;
}

// what goalContinue writes, read back (pi-pocket web/transcript.js's pattern, with piayn's two kinds)
const CHECK_TEXT = /^\[goal\] `([\s\S]*?)` (still fails|was cut off by a server restart) \((?:exit code (-?\d+), )?check (\d+) of (\d+)\)\. ([\s\S]*)$/;
/** The note codes goalCheckNote gives (src/transcript.ts declares them on the pi.user entry view): the page's note.*. */
export const GOAL_CHECK_NOTES = ["goal_failed", "goal_cut_off"] as const;
/**
 * A check's user message as a transcript note: {code: goal_failed | goal_cut_off, params, output?} (output: the end of
 * the check's output, shown folded), or undefined for any other text.
 */
export function goalCheckNote(text: string): { code: string; params: Record<string, unknown>; text: string; output?: string } | undefined {
  const m = CHECK_TEXT.exec(text);
  if (!m) return undefined;
  const [, command, how, code, tries, max, rest] = m;
  if (how !== "still fails") return { code: "goal_cut_off", params: { command, tries: Number(tries), max: Number(max) }, text: `\`${command}\` was cut off by a server restart (check ${tries} of ${max}).` };
  const out = /^The end of its output:\n\n```\n([\s\S]*)\n```\n\nKeep working until it passes\.$/.exec(rest);
  return { code: "goal_failed", params: { command, code: Number(code), tries: Number(tries), max: Number(max) }, text: `\`${command}\` failed (exit code ${code}, check ${tries} of ${max}).`, ...(out ? { output: out[1] } : {}) };
}
