// Settings > Spend's state and its server calls (Stage 3.4h–3.4i; React since Stage 8.2h). GET /api/spend (the range
// and grouping), GET /api/prices (the price list: on the tab's first load of a showing and after a refresh), POST
// /api/prices (the switch), POST /api/prices/refresh, POST /api/spend/settings (the daily limit, cache reads: the answer
// is the tab's numbers). Also the `usage` store (Stage 8.7f, was app.d/spend.js's variables): the "spend" switch as last
// seen, the open session's limit as the header chip shows it, and the Usage dialog (./dialog.ts opens and closes, ./usage.ts loads
// it; it calls reload() when the open session's usage grows or the switch changes, its rows read the tab's prices).
import { createStore } from "zustand/vanilla";
import { chunk } from "../../core/chunk.ts";
import { sheetClosed, type SheetState } from "../../core/sheet.tsx";
import { stores } from "../../core/store.ts";

export const TAB = "spend";
/** A line under the tab (its text drawn in the current language when shown). */
export type SpendMsg = { fn: () => string; kind: "ok" | "error" };
export type SpendState = {
  days: number;
  by: string;
  /** spendView of the last answer (null: none yet). */
  view: any;
  /** priceList of GET /api/prices (null: none yet). */
  prices: any;
  /** The price list's status as last known. */
  status: any;
  failed: boolean;
  /** A save or refresh under way: the controls that start one are off. */
  busy: boolean;
  msg: SpendMsg | null;
  /** The price list's "without a price" fold open. */
  unmatched: boolean;
  /** The daily limit as typed and not set yet (null: none typed). */
  dailyDraft: string | null;
  /** data-ssp-key of the control to focus once drawn (after a save or refresh). */
  focus: string | null;
};

export const spendInitial = (): SpendState => ({ days: 1, by: "model", view: null, prices: null, status: null, failed: false, busy: false, msg: null, unmatched: false, dailyDraft: null, focus: null });
export const spendStore = createStore<SpendState>(() => spendInitial());

/** The Usage dialog while it shows (one session's lifetime usage; GET /api/sessions/<id>/spend). */
export type Dlg = {
  /** Each opening's number (a session's dialog put in place of another's is a new one): an older one's answers are dropped. */
  n: number; sid: string;
  /** spendSessionView of the last answer (null: none yet); the load failed with none. */
  view: any; failed: boolean;
  /** The session limit as typed and not set yet (null: none typed); a Set or No limit under way; its line. */
  draft: string | null; busy: boolean; msg: SpendMsg | null;
};
export type UsageState = SheetState & {
  dlg: Dlg | null;
  /** The "spend" switch as last seen (null: not known yet). */
  on: boolean | null;
  /** The open session's limit as the header chip shows it (lib spendLimitView of its state's `spend`), or null. */
  limit: any;
};
export const usageInitial = (): UsageState => ({ ...sheetClosed(), dlg: null, on: null, limit: null });
export const usage = createStore<UsageState>(() => usageInitial());

/** The tab's requests' order (./tab.ts): a newer load or save leaves out an older answer. */
export const seqs = { seq: 0, pseq: 0 };
/** Test only. */
export function resetSpend(): void { seqs.seq = 0; seqs.pseq = 0; spendStore.setState(spendInitial(), true); usage.setState(usageInitial(), true); }

const get = () => spendStore.getState();

/** The tab shows (the settings dialog on it). */
export const tabShown = () => { const u = stores().ui.getState(); return u.page === "settings" && u.settingsTab === TAB; };
/** A limit field (the dialog's or the tab's) has the focus: what loads on focus or on new usage waits. */
export const editing = () => { const a = typeof document !== "undefined" ? document.activeElement : null; return !!a && (a.id === "spd-limit" || a.id === "ssp-daily"); };

/** The tab again (./dialog.ts): new usage (`quiet`: not over a save or a field being typed in) or the switch. */
export function reload(prices: boolean, quiet: boolean): void {
  if (!tabShown()) return;
  if (quiet && (get().busy || editing())) return;
  void chunk(import("./tab.ts")).then((m) => m.loadSpend(prices)); // (the tab shows: its chunk is there)
}
