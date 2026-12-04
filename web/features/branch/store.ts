// The branch picker's state and requests (Stage 3.1e, 3.2c, 3.2i; adapted from pi-pocket (MIT) web/sheets/branch.js;
// React since Stage 8.3g): in the first chunk, the picker's frame state, its opening and closing and the state's
// changes; its requests and steps (./actions.ts) and its inside (./Body.tsx) are lazy chunks.
import { createStore } from "zustand/vanilla";
import { legacy } from "../../core/globals.ts";
import { closeSheet, openSheet, sheetClosed, type SheetState } from "../../core/sheet.tsx";

export type Row = { kind: "branch" | "create"; name?: string; branch?: any; block?: { key: string; params?: Record<string, unknown> } };
export type Bp = SheetState & {
  sid: string; list: any; error: string | null; rows: Row[]; i: number; seq: number; working: boolean; busy: boolean; branch: unknown; q: string;
};
export const bp = createStore<Bp>(() => ({ ...sheetClosed(), sid: "", list: null, error: null, rows: [], i: -1, seq: 0, working: false, busy: false, branch: undefined, q: "" }));

type Lent = {
  currentSession?: () => string; currentProjectId?: () => string; lastState?: () => any;
  branchPickable?: () => boolean; openInWorktree?: () => boolean; branchSwitched?: (sid: string, res: any) => void; sessionBusy?: () => boolean;
};
export const L = () => legacy() as Lent;
export const pickable = (): boolean => !!L().branchPickable?.();

export function openBranchPicker(): void {
  const sid = L().currentSession?.() || "";
  if (bp.getState().open || !sid || !pickable()) return;
  const last = L().lastState?.();
  if (!openSheet(bp, { sid, list: null, error: null, rows: [], i: -1, working: false, busy: !!L().sessionBusy?.(), branch: last ? last.branch : undefined, q: "" })) return;
  void import("./actions.ts").then((m) => m.loadBranches());
}
/** Closes it; refocus: the focus goes back to where it was opened from (the registry's close is the quiet one). */
export function closeBranchPicker(refocus = false): void { closeSheet(bp, refocus, { list: null, rows: [] }); }
/** The open session's state (app.d/branch.js syncBranchPicker): the busy line, and the list again when the branch changed. */
export function branchState(state: any, busy: boolean): void {
  const s = bp.getState();
  if (!s.open || s.sid !== (L().currentSession?.() || "")) return;
  const branch = state ? state.branch : undefined;
  if (branch !== s.branch) { bp.setState({ branch }); if (!s.working) void import("./actions.ts").then((m) => m.loadBranches()); }
  if (!s.working && busy !== s.busy) bp.setState({ busy }); // (not on every streamed state)
}

