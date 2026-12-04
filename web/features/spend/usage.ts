// The Usage dialog, the header chip's limit and the "spend" switch (Stage 3.4h, the limits 3.4i; React since Stage 8.7f,
// was app.d/spend.js). React-free, in the first chunk:
// - The dialog (GET /api/sessions/<id>/spend): one session's lifetime usage, its subagents' folded in, per model, its
//   subagents, and its token limit (Set; Raise, prefilled half again, once reached; No limit). Opened by the session
//   menu's "Usage", the launcher (the open session), "/spend" and the chip. An overlay (Esc, Back, the backdrop and Close
//   close it; #app inert behind it).
// - The open session's state: its `spend` (the limit that applies: its own, the one of the session it works for, or the
//   daily one) is the chip's; its `usage` growing loads Settings > Spend (when it shows) and the dialog (when it shows this
//   session) again, at most once a second.
// - The switch (Settings > Extensions): from `event: extensions`, a GET at each stream's open (the GET the switches share,
//   ../extensions/shared.ts) and Settings > Extensions' own list (spendFromExtList). Off: the menu entry, the launcher
//   and the chip hide; the tab and the dialog say so, with a way there; what was counted still shows.
// "/spend 2m" sets the open session's limit, "/spend off" removes it. A limit field being typed in is not redrawn under
// the cursor (its draft is kept; the loads on focus and new usage of the tab wait).
import { api } from "../../core/api.ts";
import { page } from "../../core/page-ref.ts";
import { stores } from "../../core/store.ts";
import { t } from "../../core/i18n.ts";
import { closeSheet, openSheet } from "../../core/sheet.tsx";
import { extEventBody, extSwitches } from "../extensions/shared.ts";
import { editing, reload, usage, type Dlg, type SpendMsg } from "./store.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { parseTokenLimit, spendLimitView, spendSessionView } from "../../lib/spend-first.ts";

const cur = (): string => stores().session.getState().sid || "";
const path = (sid: string) => `/api/sessions/${encodeURIComponent(sid)}/spend`;
const loggedOut = (err: any) => err?.message === "unauthorized" && !err?.code;
/** A failed request's line: its code's text, else the `fallback` key's (app.js errLine). */
const errLine = (err: any, fallback: string) => () => (err?.code ? requestErrorText(err.code, err.message, err.params) : t(fallback));

/** Where the focus goes after the dialog's next draw: an id in it, "limit" (its field, else Close), or null. */
export const focus = { next: null as string | null };

let opened = 0, loadSeq = 0;
const live = (d: Dlg): Dlg | null => { const now = usage.getState().dlg; return now && now.n === d.n ? now : null; };
const setDlg = (d: Dlg, patch: Partial<Dlg>): void => { const now = live(d); if (now) usage.setState({ dlg: { ...now, ...patch } }); };
const fresh = (sid: string): Dlg => ({ n: ++opened, sid, view: null, failed: false, draft: null, busy: false, msg: null });

/** Loads the dialog's session (again); an answer for an older load or dialog is dropped. */
export async function spdLoad(): Promise<void> {
  const d = usage.getState().dlg;
  if (!d) return;
  const my = ++loadSeq;
  try {
    const r = await api(path(d.sid));
    const now = live(d);
    if (!now || my !== loadSeq) return;
    const view = spendSessionView(r);
    usage.setState({ on: view.enabled });
    // (a limit being typed: its text stays as it shows, whatever the new answer prefills)
    const field = editing() && now.draft === null ? (document.getElementById("spd-limit") as HTMLInputElement | null) : null;
    setDlg(d, { view, failed: false, ...(field ? { draft: field.value } : {}) });
  } catch (err: any) {
    const now = live(d);
    if (err?.message === "unauthorized" || !now || my !== loadSeq) return;
    setDlg(d, { failed: !now.view });
  }
}

/** Opens the Usage dialog for session `sid` (the focus goes back to where it was opened from on close). */
export function openSpendDialog(sid: string): void {
  if (!sid) return;
  const s = usage.getState();
  if (s.dlg) {
    if (s.dlg.sid === sid) return;
    // another session's in its place (the dialog's "that session's usage"): its layer and opener kept
    usage.setState({ dlg: fresh(sid) });
  } else if (!openSheet(usage, { dlg: fresh(sid) })) return;
  focus.next = "spd-close";
  void spdLoad();
}
/** Closes it; refocus: the focus goes back to where it was opened from. The registry's close is the quiet one. */
export function closeSpendDialog(refocus = false): void {
  if (!usage.getState().open) return;
  closeSheet(usage, refocus, { dlg: null });
}

/** Set (the field's number) or remove ("none") the dialog's session's limit. */
export async function setSessionLimit(how: "set" | "none"): Promise<void> {
  const d = usage.getState().dlg;
  if (!d || d.busy) return;
  const typed = (document.getElementById("spd-limit") as HTMLInputElement | null)?.value ?? d.draft ?? "";
  const n = how === "none" ? null : parseTokenLimit(typed);
  if (how !== "none" && n === null) { focus.next = "spd-limit"; setDlg(d, { msg: { fn: () => t("spend.limit.bad"), kind: "error" } }); return; }
  setDlg(d, { busy: true, msg: null });
  let patch: Partial<Dlg> = {};
  try {
    const r = await api(path(d.sid), { method: "POST", body: JSON.stringify({ limit: n }) });
    if (!live(d)) return;
    patch = { view: spendSessionView(r), draft: null, msg: { fn: () => (n === null ? t("spend.limit.removed") : t("spend.limit.saved", { limit: n })), kind: "ok" } };
  } catch (err) {
    if (!live(d)) return;
    if (loggedOut(err)) { setDlg(d, { busy: false }); return; }
    patch = { msg: { fn: errLine(err, "spend.saveFailed"), kind: "error" } as SpendMsg };
  }
  focus.next = "limit";
  setDlg(d, { ...patch, busy: false });
}

/** The dialog's way to Settings > Spend ("All usage"). */
export function openSpendTab(): void {
  closeSpendDialog(false);
  page.openSettings("spend");
}

/**
 * "/spend" (Stage 3.4h): the open session's Usage dialog. Stage 3.4i: "/spend 2m" sets its token limit, "/spend off"
 * removes it (a failed request throws: cmd.failed with the server's reason); anything else says how.
 */
export async function spendCommand(arg: unknown, sid: string): Promise<unknown> {
  const a = String(arg || "").trim();
  if (!a) { openSpendDialog(sid); return; }
  const off = /^(off|none)$/i.test(a), n = off ? null : parseTokenLimit(a);
  if (!off && n === null) return () => t("spend.cmdUsage");
  await api(path(sid), { method: "POST", body: JSON.stringify({ limit: n }) });
  page.notice(() => (n === null ? t("spend.limit.removed") : t("spend.limit.saved", { limit: n })), "info");
  const d = usage.getState().dlg;
  if (d && d.sid === sid) void spdLoad();
}

// ---- the open session's state
let sig = "", limitSig = "", timer: ReturnType<typeof setTimeout> | 0 = 0;
/**
 * The open session's state: the chip's limit (its `spend`; the dialog of this session follows a change), and when its
 * usage grew (a response, a compaction) the tab (when it shows) and the dialog (when it shows this session) load again,
 * at most once a second.
 */
export function syncSpend(state: any): void {
  const sid = cur();
  const sp = sid && state && state.spend ? state.spend : null;
  const lsig = sp ? `${sid}:${JSON.stringify(sp)}` : "";
  if (lsig !== limitSig) {
    const was = limitSig;
    limitSig = lsig;
    usage.setState({ limit: spendLimitView(sp) });
    const d = usage.getState().dlg;
    if (was && d && d.sid === sid && !d.busy) void spdLoad();
  }
  const u = sid && state && state.usage;
  const s = u ? `${sid}:${u.input | 0}:${u.output | 0}:${u.cacheRead | 0}:${u.cacheWrite | 0}` : "";
  const grew = !!s && !!sig && s !== sig && s.split(":")[0] === sig.split(":")[0];
  sig = s;
  if (!grew || timer) return;
  timer = setTimeout(() => {
    timer = 0;
    reload(false, true); // (Settings > Spend: when it shows, not over a save or a field being typed in)
    const d = usage.getState().dlg;
    if (d && d.sid === cur()) void spdLoad();
  }, 1000);
}
/** Another session opens (or the open one closes): its usage and limit are not known until its state comes. */
function forget(): void { sig = ""; limitSig = ""; usage.setState({ limit: null }); }
export function spendOpened(id: string): void { forget(); const d = usage.getState().dlg; if (d && d.sid !== id) closeSpendDialog(false); }
export function spendClosed(id: string): void { forget(); const d = usage.getState().dlg; if (d && d.sid === id) closeSpendDialog(false); }

// ---- the switch
let switchSeq = 0; // (an event, a newer GET or the Extensions tab's list leaves out a GET's late answer)
/**
 * The "spend" switch from a list of switches ({extensions: [{id, on}]}: the event's or GET /api/extensions'): the menu
 * entry, the launcher and the chip follow; the tab and the dialog, when they show, load again (the price list's status
 * follows the switch). Not from the first value known (null): what shows then loaded itself and set it.
 */
function takeSpendSwitch(body: any): void {
  const x = body && Array.isArray(body.extensions) ? body.extensions.find((e: any) => e && e.id === "spend") : null;
  const was = usage.getState().on;
  if (!x || typeof x.on !== "boolean" || x.on === was) return;
  usage.setState({ on: x.on });
  if (was === null) return;
  reload(true, false);
  if (usage.getState().dlg) void spdLoad();
}
/** Settings > Extensions' own list (its GET or a save's answer, extListTaken; Stage 3.5n): the switch follows; a GET of ours in flight is left out. */
export function spendFromExtList(body: unknown): void {
  switchSeq++;
  takeSpendSwitch(body);
}
/** The "spend" switch changed anywhere (`event: extensions` {extensions, rev, boot}, Stage 3.2e). */
export function onSpendSwitch(ev: { data?: unknown }): void {
  const body = extEventBody(ev);
  if (!body) return;
  switchSeq++;
  takeSpendSwitch(body);
}
/**
 * A stream opened (the first one after a load too) or reconnected: the switch is read once, with the GET the other
 * switches and Settings > Extensions share at that moment (extSwitches, Stage 5.3k), so after a reload, or an event
 * missed while the stream was down, the menu entry and the launcher follow the switch, not the default.
 */
export async function loadSpendSwitch(): Promise<void> {
  const my = ++switchSeq;
  let r: unknown;
  try { r = await extSwitches(); } catch { return; }
  if (my === switchSeq) takeSpendSwitch(r);
}

/** Test only. */
export function resetUsage(): void { opened = 0; loadSeq = 0; sig = ""; limitSig = ""; switchSeq = 0; if (timer) clearTimeout(timer); timer = 0; focus.next = null; }
