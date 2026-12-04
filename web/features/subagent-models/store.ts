// Settings > Subagents & team's state and its server calls (Stage 3.8k, D153; React since Stage 8.2g): the owner's
// list of models a subagent or a team member may run on (GET / POST /api/settings/subagent-models,
// src/features/subagent-models.ts). A load never runs while a change is being saved (it would put back what the server
// had before); a change shows at once and is saved one model at a time ({model, on}: two tabs never undo each other's
// changes), the answers of a burst merged as the favorites' are (lib mergeFavorites), a failure puts that one back.
import { createStore } from "zustand/vanilla";
import { api } from "../../core/api.ts";
import { page } from "../../core/page-ref.ts";
import { stores } from "../../core/store.ts";
import { errText as libErrText, mergeFavorites } from "../../lib/core-models.ts";

export const TAB = "agent-models";

export type SmlList = { list: string[]; max: number; pinned: boolean; loaded: boolean };
/** A failed load or save: its text key and the error's text (drawn in the current language). */
export type SmlMsg = { key: "sml.failed" | "sml.saveFailed"; error: string; kind: "error" };
export type SmlState = {
  /** The server's list as last known, changes shown at once (e2e: __piayn.smlState). */
  state: SmlList;
  /** GET /api/models' rows (app.js modelRows) as the last load saw them. */
  rows: unknown[];
  msg: SmlMsg | null;
};

export const smlInitial = (): SmlState => ({ state: { list: [], max: 50, pinned: false, loaded: false }, rows: [], msg: null });
export const smlStore = createStore<SmlState>(() => smlInitial());

/** The page's model list (GET /api/models; the me store) and its load under way. */
const me = () => stores().me.getState() as { models?: unknown[] | null; modelsLoading?: Promise<unknown> | null };
const rowsNow = () => (Array.isArray(me().models) ? (me().models as unknown[]) : []);

let pending = 0, seq = 0, loadSeq = 0;
let last: { seq: number; list: unknown[] } | null = null;
const done = new Map<string, { on: boolean; seq: number }>();

/** Test only: the module's counters back to the start (and a fresh store). */
export function resetSml(): void {
  pending = 0; seq = 0; loadSeq = 0; last = null; done.clear();
  smlStore.setState(smlInitial(), true);
}

const loggedOut = (err: any) => err?.message === "unauthorized" && !err?.code;
const errText = (err: any): string => libErrText(err?.code, err?.message, err?.params);

/** Loads the list (and, for the tab itself, the model rows); nothing while a change is being saved. */
export async function smlLoad(withModels: boolean): Promise<void> {
  smlStore.setState({ rows: rowsNow() });
  if (pending) return;
  const my = ++loadSeq;
  try {
    // the Models tab's own load (loadModels(true)) when it is still under way, else the model list's cache
    const models = withModels ? Promise.resolve(me().modelsLoading || page.loadModels()).catch(() => null) : null;
    const [, r] = await Promise.all([models, api("/api/settings/subagent-models")]) as [unknown, any];
    if (my !== loadSeq || pending) return;
    smlStore.setState((s) => ({
      state: {
        list: Array.isArray(r.subagentModels) ? r.subagentModels.filter((k: unknown) => typeof k === "string") : [],
        max: Number.isSafeInteger(r.max) && r.max > 0 ? r.max : 50, pinned: r.pinned === true, loaded: true,
      },
      msg: s.msg && s.msg.kind === "error" ? null : s.msg,
    }));
  } catch (err) {
    if (my !== loadSeq) return;
    if (!loggedOut(err)) smlStore.setState({ msg: { key: "sml.failed", error: errText(err), kind: "error" } });
  }
  smlStore.setState({ rows: rowsNow() });
}

/** Allows / stops allowing one model: shown at once, then POST {model, on}; a failure puts that one back and says so. */
export async function smlToggle(key: string, on: boolean): Promise<void> {
  const flip = (v: boolean) => smlStore.setState((s) => ({ state: { ...s.state, list: v ? [...s.state.list.filter((k) => k !== key), key] : s.state.list.filter((k) => k !== key) } }));
  flip(on);
  pending++;
  const my = ++seq;
  try {
    const r = await api("/api/settings/subagent-models", { method: "POST", body: JSON.stringify({ model: key, on }) }) as any;
    // answers can come back out of order: keep the newest-sent one, applied when the burst is over
    if (Array.isArray(r.subagentModels) && (!last || my > last.seq)) last = { seq: my, list: r.subagentModels };
    if (!done.has(key) || my > done.get(key)!.seq) done.set(key, { on, seq: my });
    if (smlStore.getState().msg) smlStore.setState({ msg: null });
  } catch (err) {
    flip(!on);
    if (!loggedOut(err)) smlStore.setState({ msg: { key: "sml.saveFailed", error: errText(err), kind: "error" } });
  }
  if (--pending === 0) {
    if (last) { const list = mergeFavorites(last.list, done); smlStore.setState((s) => ({ state: { ...s.state, list } })); }
    last = null;
    done.clear();
  }
}
