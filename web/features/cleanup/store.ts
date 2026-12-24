// The archived sessions' cleanup sheet's state (Stage 6.0l, D334; React since Stage 8.2j, D418): its frame (open,
// opener, refocus) and what it shows: the age, the plan (undefined: asking, null: failed), the step ("list" | "ask" |
// "run"), the way asked about ("worktrees" | "sessions"), the run's progress and its result. (Stage 11.2d, D568) Its
// kind: the archived sessions, or the sessions left without their parent (GET /api/cleanup/orphans; the way "orphans").
// (Stage 11.9z, D604) Or one project's worktrees and branches no session uses (GET /api/cleanup/git?project=; the way
// "git"): the project picked and the rows picked (`picks`: "w:<key>" / "b:<name>", the clean and safe ones at each look).
import { createStore } from "zustand/vanilla";
import { closeSheet, openSheet, sheetClosed, type SheetState } from "../../core/sheet.tsx";

/** The age the sheet starts on (days not used; ./plan.ts CLEANUP_AGES has the others). */
export const CLEANUP_AGE_FIRST = 30;
/** (Stage 13.1n) The most lines ./plan.ts cleanupSessionLines gives: the slots a delete confirmation keeps for them. */
export const DELETE_LINES = 5;

export type Mode = "worktrees" | "sessions" | "orphans" | "git" | "tmp";
/** (Stage 11.2d) What the sheet cleans up: the archived sessions, or the sessions left without their parent. */
/** (Stage 12.1v, D624) or the sessions' temporary folders (GET /api/cleanup/tmp; the way "tmp", picks "t:<project>:<id>"). */
export type Kind = "archived" | "orphans" | "git" | "tmp";
export type Result = { mode: Mode; done: string[]; stayed: unknown[]; err: (Error & { code?: string; params?: Record<string, unknown> }) | null; /** (Stage 11.9z) the git kind's records only */ prune?: boolean };
export type CleanupState = SheetState & {
  /** Each opening's number: an answer for an older one is dropped. */
  run: number;
  kind: Kind;
  /** (Stage 11.9z) the git kind's project ("" none) and its picked rows */
  project: string;
  picks: Record<string, true>;
  days: number;
  plan: unknown;
  err: (Error & { code?: string; params?: Record<string, unknown> }) | null;
  step: "list" | "ask" | "run";
  mode: Mode | null;
  progress: { done: number; total: number } | null;
  result: Result | null;
};

const fresh = (): Omit<CleanupState, keyof SheetState | "run"> => ({ kind: "archived", project: "", picks: {}, days: CLEANUP_AGE_FIRST, plan: undefined, err: null, step: "list", mode: null, progress: null, result: null });
export const cleanup = createStore<CleanupState>(() => ({ ...sheetClosed(), run: 0, ...fresh() }));

/** The sheet opens on CLEANUP_AGE_FIRST days (the body asks for its plan when it shows); `kind` (Stage 11.2d): on that one;
 *  (Stage 11.9z) the git kind on `project` (none: the body picks the open session's, else the first). */
export function openCleanup(kind: Kind = "archived", project = ""): void {
  openSheet(cleanup, { ...fresh(), kind, project, run: cleanup.getState().run + 1 });
}
/** It closes; `refocus`: the focus back to where it was opened from. */
export function closeCleanup(refocus = false): void { closeSheet(cleanup, refocus); }

/** Where the focus goes after the next draw of the body (a selector in the sheet; none found: the panel). */
export const focus = { next: null as string | null };
/** The list or the question about a way; the focus on the question's Cancel, or back on the way's button. */
export function cuStep(step: CleanupState["step"], mode?: Mode): void {
  const s = cleanup.getState();
  if (!s.open) return;
  const m = mode ?? s.mode;
  focus.next = step === "ask" ? "#cu-no" : `#cu-body [data-cu="${m || ""}"]`;
  cleanup.setState({ step, mode: m });
}
