// Settings > Agent definitions' state (Stage 8.8g2, D432: split from ./store.ts like providers' state.ts) — in the first
// chunk: the store the tab draws (the e2e's __piayn.agScope reads it) and `event: agents`'s reload, which asks the
// requests' chunk (./store.ts, with the pane) only while the tab shows — when that chunk is already there.
import { createStore } from "zustand/vanilla";
import { chunk } from "../../core/chunk.ts";
import { stores } from "../../core/store.ts";

export const TAB = "agent-defs";

export type Draft = { name: string; description: string; model: string; thinking: string; toolset: string; use: string[]; lock: string[]; instructions: string };
export type Edit = { was: string; d: Draft; msg: (() => string) | null; fresh: boolean; fileOpen: boolean };
export type AgentsState = {
  /** "global" or a project id (null: not chosen yet; e2e: __piayn.agScope). */
  scope: string | null;
  /** agentDefsView of the last answer (null: none yet). */
  data: any;
  loadFailed: boolean;
  edit: Edit | null;
  busy: boolean;
  msg: { fn: () => string; kind: string } | null;
  /** The owner's allowed models (GET /api/settings/subagent-models), null before the first load. */
  allowed: string[] | null;
  /** data-ui-key of the control to focus once drawn. */
  focus: string | null;
  /** Bumped when app.js's model rows came (the editor's levels and labels follow). */
  models: number;
};
export const agentsInitial = (): AgentsState => ({ scope: null, data: null, loadFailed: false, edit: null, busy: false, msg: null, allowed: null, focus: null, models: 0 });
export const agStore = createStore<AgentsState>(() => agentsInitial());

/** The vanilla side (`event: agents`: a save or delete anywhere): the open view reloads, not under an open editor. */
export function reload(): void {
  const u = stores().ui.getState();
  if (u.page === "settings" && u.settingsTab === TAB && !agStore.getState().edit) void chunk(import("./store.ts")).then((m) => m.agFetch());
}
