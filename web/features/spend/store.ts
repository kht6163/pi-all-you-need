// Settings > Spend's state and its server calls (Stage 3.4h–3.4i; React since Stage 8.2h). GET /api/spend (the range
// and grouping), GET /api/prices (the price list: on the tab's first load of a showing and after a refresh), POST
// /api/prices (the switch), POST /api/prices/refresh, POST /api/spend/settings (the daily limit, cache reads: the answer
// is the tab's numbers). Also the `usage` store (Stage 8.7f, was app.d/spend.js's variables): the "spend" switch as last
// seen, the open session's limit as the header chip shows it, and the Usage dialog (./usage.ts opens, loads and closes
// it; it calls reload() when the open session's usage grows or the switch changes, its rows read the tab's prices).
import { createStore } from "zustand/vanilla";
import { api } from "../../core/api.ts";
import { pageLib } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";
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

let seq = 0, pseq = 0;
/** Test only. */
export function resetSpend(): void { seq = 0; pseq = 0; spendStore.setState(spendInitial(), true); usage.setState(usageInitial(), true); }

const set = (p: Partial<SpendState>) => spendStore.setState(p);
const get = () => spendStore.getState();
const loggedOut = (err: any) => err?.message === "unauthorized" && !err?.code;
/** A failed request's line: its code's text, else the `fallback` key's (app.js errLine). */
const errLine = (err: any, fallback: string) => () => (err?.code ? pageLib().requestErrorText(err.code, err.message, err.params) : t(fallback));
/** The switch from an answer (the chip, the menu entry and the launcher follow it). */
const setSwitch = (on: boolean) => usage.setState({ on });

/** The tab shows (the settings dialog on it). */
export const tabShown = () => { const u = stores().ui.getState(); return u.page === "settings" && u.settingsTab === TAB; };
/** A limit field (the dialog's or the tab's) has the focus: what loads on focus or on new usage waits. */
export const editing = () => { const a = typeof document !== "undefined" ? document.activeElement : null; return !!a && (a.id === "spd-limit" || a.id === "ssp-daily"); };

/** The tab's numbers (and the price list, `prices`: on the tab's load and after a refresh). */
export async function loadSpend(prices = true): Promise<void> {
  const my = ++seq;
  const pmy = prices ? ++pseq : 0;
  const L = pageLib();
  try {
    const { days, by } = get();
    const [s, p] = await Promise.all([
      api(`/api/spend?days=${days}&by=${encodeURIComponent(by)}`),
      prices ? api("/api/prices").catch((e: any) => { if (e?.message === "unauthorized") throw e; return null; }) : null,
    ]);
    if (p && pmy === pseq) { const pl = L.priceList(p); set({ prices: pl, status: pl.status }); }
    if (my !== seq) return;
    const view = L.spendView(s);
    // (the answer's own view: a later pick shows its choice until its answer comes)
    set({ view, days: view.days, by: view.by, failed: false, ...(!p && view.prices ? { status: view.prices } : {}) });
    setSwitch(view.enabled);
  } catch (err: any) {
    if (err?.message === "unauthorized" || my !== seq) return;
    set({ failed: !get().view });
  }
}

/** Another range or grouping: shown chosen at once, its numbers when they come. */
export function pickSpend(change: { days?: number; by?: string }): void {
  const L = pageLib(), s = get();
  const days = change.days !== undefined && L.SPEND_RANGES.includes(change.days) ? change.days : s.days;
  const by = change.by !== undefined && L.SPEND_GROUPS.includes(change.by) ? change.by : s.by;
  set({ days, by, view: s.view ? { ...s.view, days, by } : s.view });
  void loadSpend();
}

/** The tab again (./usage.ts): new usage (`quiet`: not over a save or a field being typed in) or the switch. */
export function reload(prices: boolean, quiet: boolean): void {
  if (!tabShown()) return;
  if (quiet && (get().busy || editing())) return;
  void loadSpend(prices);
}

export async function setPricesOn(on: boolean): Promise<void> {
  if (get().busy) return;
  set({ busy: true, msg: null });
  try {
    const r = await api("/api/prices", { method: "POST", body: JSON.stringify({ on }) }) as any;
    if (r && r.status) set({ status: r.status });
    set({ msg: { fn: () => t(on ? "spend.prices.savedOn" : "spend.prices.savedOff"), kind: "ok" } });
  } catch (err) {
    if (loggedOut(err)) { set({ busy: false }); return; }
    set({ msg: { fn: errLine(err, "spend.saveFailed"), kind: "error" } });
  }
  set({ busy: false, focus: "price-checked" }); // (the checked one: the new choice, or the old one back after a failure)
}

export async function refreshPrices(): Promise<boolean> {
  if (get().busy) return false;
  set({ busy: true, status: { ...(get().status || {}), refreshing: true }, msg: null });
  let ok = false;
  try {
    const r = await api("/api/prices/refresh", { method: "POST" }) as any;
    if (r && r.status) set({ status: r.status });
    ok = true;
    set({ msg: { fn: () => t("spend.prices.refreshed", { count: (get().status && get().status.count) || 0 }), kind: "ok" } });
  } catch (err: any) {
    if (loggedOut(err)) { set({ busy: false }); return false; }
    const code = err?.code;
    set({ msg: { fn: () => (code && code.startsWith("prices_") ? pageLib().requestErrorText(code, err.message, err.params) : t("spend.prices.refreshFailed", { reason: pageLib().priceErrorText(code || "unreachable") })), kind: "error" } });
  }
  const st = get().status;
  set({ busy: false, focus: "refresh", ...(st ? { status: { ...st, refreshing: false } } : {}) });
  // the new list (its matches) and the status as the server has it now
  void loadSpend(true);
  return ok;
}

/** POST /api/spend/settings: the answer is the tab's numbers; `focus`: what has the focus after. */
export async function postSpendSettings(body: object, okText: () => string, focus: string, clearDraft = false): Promise<void> {
  if (get().busy) return;
  set({ busy: true, msg: null });
  try {
    const { days, by } = get();
    const r = await api(`/api/spend/settings?days=${days}&by=${encodeURIComponent(by)}`, { method: "POST", body: JSON.stringify(body) });
    seq++; // (a load running meanwhile is older than this answer)
    const view = pageLib().spendView(r);
    set({ view, msg: { fn: okText, kind: "ok" }, ...(clearDraft ? { dailyDraft: null } : {}) });
    setSwitch(view.enabled);
  } catch (err) {
    if (loggedOut(err)) { set({ busy: false }); return; }
    set({ msg: { fn: errLine(err, "spend.saveFailed"), kind: "error" } });
  }
  set({ busy: false, focus });
}

/** Set (the field's number) or remove ("none") the daily limit. */
export function setDailyLimit(how: "set" | "none", typed: string): Promise<void> | void {
  const n = how === "none" ? null : pageLib().parseTokenLimit(typed);
  if (how !== "none" && n === null) { set({ msg: { fn: () => t("spend.limit.bad"), kind: "error" }, focus: "ssp-daily" }); return; }
  return postSpendSettings({ daily: n }, () => (n === null ? t("spend.daily.removed") : t("spend.daily.saved", { limit: n })), "ssp-daily", true);
}
