// Settings > Models' state and saves (Stage 2.4–3.8k; React since Stage 8.7h — was app.js's settings > models
// sections). The model rows, the starred models and the default are app.js's (GET /api/models through its loadModels,
// the chip's cache; /api/me): read through legacy and the me store when drawn. What GET /api/models says of this tab —
// code mode {mode, pinned} and session titles (autoTitles) — comes here (modelsTaken, called by loadModels with each
// answer), with a count that draws the pane again after every answer (new rows). In the first chunk (app.js calls it).
import { createStore } from "zustand/vanilla";
import { api } from "../../core/api.ts";
import { i18nApi, legacy, loggedOut, pageLib, type ApiError } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";

export type Msg = { fn: () => string; kind: string } | null;
export type MtState = {
  /** {mode, pinned} from GET /api/models; null until known */
  codeMode: { mode: string; pinned: boolean } | null;
  /** the mode being saved (the select shows it meanwhile) */
  codeBusy: string | null;
  /** true / false from GET /api/models (Stage 2.5r); null: not loaded */
  autoTitles: boolean | null;
  /** a session titles save in flight (an answer of GET /api/models meanwhile does not undo the choice on screen) */
  titlesBusy: boolean;
  /** the default model's save in flight (the rows stay enabled: disabling would drop the keyboard focus) */
  smBusy: boolean;
  smMsg: Msg; codeMsg: Msg; titlesMsg: Msg;
  /** the default model's list unfolded (until the page reloads) */
  smOpen: boolean;
  rev: number;
};
export const mt = createStore<MtState>(() => ({
  codeMode: null, codeBusy: null, autoTitles: null, titlesBusy: false, smBusy: false, smMsg: null, codeMsg: null, titlesMsg: null, smOpen: false, rev: 0,
}));
const set = (p: Partial<MtState>) => mt.setState(p);
const get = () => mt.getState();
type Lent = { loadModels?: (force?: boolean) => Promise<unknown>; renderChip?: () => void; refreshMe?: () => Promise<void> };
const lent = () => legacy() as Lent;
const errText = (e: ApiError) => pageLib().errText(e.code, e.message, e.params);

/** An answer of GET /api/models (app.js loadModels). */
export function modelsTaken(r: { codeMode?: unknown; codeModePinned?: unknown; autoTitles?: unknown } | null | undefined): void {
  const s = get(), p: Partial<MtState> = { rev: s.rev + 1 };
  if (r && typeof r.codeMode === "string") p.codeMode = { mode: r.codeMode, pinned: !!r.codeModePinned };
  if (r && typeof r.autoTitles === "boolean" && !s.titlesBusy) p.autoTitles = r.autoTitles;
  set(p);
}

/** The tab shows: /api/me again and the rows (the chip follows). */
export function loadModelsTab(): void {
  void lent().refreshMe?.();
  const load = lent().loadModels;
  if (!load) return;
  load(true).then(() => { lent().renderChip?.(); set({ rev: get().rev + 1 }); })
    .catch((err: ApiError) => { if (!loggedOut(err)) set({ smMsg: { fn: () => t("model.load_failed", { error: pageLib().errText(err.code, err.message) }), kind: "error" } }); });
}

/** The default model or its thinking level: saved; okText(d) says so. */
export async function saveDefault(body: Record<string, unknown>, okText: (d: any) => string): Promise<void> {
  if (get().smBusy) return;
  set({ smBusy: true });
  try {
    const r: any = await api("/api/models/default", { method: "POST", body: JSON.stringify(body) });
    const d = r.default || body;
    set({ smBusy: false, smMsg: { fn: () => okText(d), kind: "ok" } });
    await lent().refreshMe?.(); // footer, chip, composer (the me store draws this tab again)
  } catch (err) {
    set({ smBusy: false });
    if (loggedOut(err)) return;
    set({ smMsg: { fn: () => t("model.change_failed", { error: errText(err as ApiError) }), kind: "error" } });
  }
}

export async function saveCodeMode(mode: string): Promise<void> {
  const s = get(), prev = s.codeMode ? s.codeMode.mode : "off";
  if (s.codeBusy || mode === prev) return;
  set({ codeBusy: mode });
  try {
    const r: any = await api("/api/settings/codemode", { method: "POST", body: JSON.stringify({ mode }) });
    const saved = typeof r.codeMode === "string" ? r.codeMode : mode;
    set({ codeMode: { ...(get().codeMode || { pinned: false }), mode: saved }, codeMsg: { fn: () => t("settings.codeMode.saved", { mode: t(`settings.codeMode.${saved}`) }), kind: "ok" } });
  } catch (err) {
    set({ codeMode: { ...(get().codeMode || { pinned: false }), mode: prev } });
    const e = err as ApiError, has = (k: string) => !!(i18nApi() as { has?: (k: string) => boolean } | undefined)?.has?.(k);
    if (!loggedOut(err)) set({ codeMsg: { fn: () => (e.code && has(`err.${e.code}`) ? errText(e) : t("settings.codeMode.error")), kind: "error" } });
  }
  set({ codeBusy: null });
}

export async function saveAutoTitles(on: boolean): Promise<void> {
  const s = get();
  if (s.titlesBusy || s.autoTitles === null || on === s.autoTitles) return;
  const prev = s.autoTitles;
  set({ titlesBusy: true, autoTitles: on });
  try {
    const r: any = await api("/api/settings/titles", { method: "POST", body: JSON.stringify({ on }) });
    const saved = r.autoTitles === true;
    set({ autoTitles: saved, titlesMsg: { fn: () => t(saved ? "settings.autoTitles.savedOn" : "settings.autoTitles.savedOff"), kind: "ok" } });
  } catch (err) {
    set({ autoTitles: prev });
    if (!loggedOut(err)) set({ titlesMsg: { fn: () => t("settings.autoTitles.error"), kind: "error" } });
  }
  set({ titlesBusy: false });
}
