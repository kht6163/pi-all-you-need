// The "New worktree session" sheet's state (Stage 10.3e; design .wt/notes/10.3/design/01-choice-ui.md §3): its frame
// (open, opener, refocus), the project it makes the session in and what its button does — "make" (a session now: the
// project menu's, the head menu's and the launcher's "New worktree session…", New session in a project that asks each
// time) or "apply" (the home's "Worktree settings…": this tab's next session in that project, ui.homeEnv). The sheet
// itself is a lazy chunk (./Sheet.tsx): this file is what the first screen keeps of it.
import { createStore } from "zustand/vanilla";
import { closeSheet, openSheet, sheetClosed, type SheetState } from "../../core/sheet.tsx";
/** What a new worktree's request may say over its project's settings (POST /api/sessions; none: the project's); its base
 *  as the request names it: "head", "default" or {ref}. */
export type WtOpts = { base?: "head" | "default" | { ref: string }; fetch?: boolean; carry?: boolean; copy?: boolean; setup?: boolean; branch?: string };
export type WtSheetState = SheetState & { pid: string | null; mode: "make" | "apply"; run: number };

export const wtSheet = createStore<WtSheetState>(() => ({ ...sheetClosed(), pid: null, mode: "make", run: 0 }));

/** Opens it for project `pid` (none: nothing). */
export function openWorktreeSheet(pid: string | null | undefined, mode: "make" | "apply" = "make"): void {
  if (pid) openSheet(wtSheet, { pid, mode, run: wtSheet.getState().run + 1 });
}
export function closeWorktreeSheet(refocus = false): void { closeSheet(wtSheet, refocus); }
