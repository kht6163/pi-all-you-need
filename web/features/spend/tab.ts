// Settings > Spend's requests (Stage 8.8g2, D432: split from ./store.ts) — the tab's lazy chunk with ./SpendPane.tsx:
// its numbers and price list, a range or grouping picked, the price switch and refresh, the daily limit. The stores and
// reload() (new usage or the switch while the tab shows) stay ./store.ts's (first chunk).
import { api } from "../../core/api.ts";
import { t } from "../../core/i18n.ts";
import { seqs, spendStore, usage, type SpendState } from "./store.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { parseTokenLimit, priceErrorText, priceList, SPEND_GROUPS, SPEND_RANGES, spendView } from "../../lib/spend.ts";

const set = (p: Partial<SpendState>) => spendStore.setState(p);
const get = () => spendStore.getState();
const loggedOut = (err: any) => err?.message === "unauthorized" && !err?.code;
/** A failed request's line: its code's text, else the `fallback` key's (app.js errLine). */
const errLine = (err: any, fallback: string) => () => (err?.code ? requestErrorText(err.code, err.message, err.params) : t(fallback));
/** The switch from an answer (the chip, the menu entry and the launcher follow it). */
const setSwitch = (on: boolean) => usage.setState({ on });

/** The tab's numbers (and the price list, `prices`: on the tab's load and after a refresh). */
export async function loadSpend(prices = true): Promise<void> {
  const my = ++seqs.seq;
  const pmy = prices ? ++seqs.pseq : 0;
  try {
    const { days, by } = get();
    const [s, p] = await Promise.all([
      api(`/api/spend?days=${days}&by=${encodeURIComponent(by)}`),
      prices ? api("/api/prices").catch((e: any) => { if (e?.message === "unauthorized") throw e; return null; }) : null,
    ]);
    if (p && pmy === seqs.pseq) { const pl = priceList(p); set({ prices: pl, status: pl.status }); }
    if (my !== seqs.seq) return;
    const view = spendView(s);
    // (the answer's own view: a later pick shows its choice until its answer comes)
    set({ view, days: view.days, by: view.by, failed: false, ...(!p && view.prices ? { status: view.prices } : {}) });
    setSwitch(view.enabled);
  } catch (err: any) {
    if (err?.message === "unauthorized" || my !== seqs.seq) return;
    set({ failed: !get().view });
  }
}

/** Another range or grouping: shown chosen at once, its numbers when they come. */
export function pickSpend(change: { days?: number; by?: string }): void {
  const s = get();
  const days = change.days !== undefined && SPEND_RANGES.includes(change.days) ? change.days : s.days;
  const by = change.by !== undefined && SPEND_GROUPS.includes(change.by) ? change.by : s.by;
  set({ days, by, view: s.view ? { ...s.view, days, by } : s.view });
  void loadSpend();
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
    set({ msg: { fn: () => (code && code.startsWith("prices_") ? requestErrorText(code, err.message, err.params) : t("spend.prices.refreshFailed", { reason: priceErrorText(code || "unreachable") })), kind: "error" } });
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
    seqs.seq++; // (a load running meanwhile is older than this answer)
    const view = spendView(r);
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
  const n = how === "none" ? null : parseTokenLimit(typed);
  if (how !== "none" && n === null) { set({ msg: { fn: () => t("spend.limit.bad"), kind: "error" }, focus: "ssp-daily" }); return; }
  return postSpendSettings({ daily: n }, () => (n === null ? t("spend.daily.removed") : t("spend.daily.saved", { limit: n })), "ssp-daily", true);
}
