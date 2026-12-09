// The Usage dialog's requests (Stage 9.1f, D442; were in the first chunk with ./dialog.ts since Stage 8.7f): its load
// (GET /api/sessions/<id>/spend), the limit's Set / No limit and "/spend <limit>" (POST), the way to Settings > Spend. A
// lazy chunk, asked for when the dialog opens or loads again (./dialog.ts) and drawn with its inside (./UsageBody.tsx).
// The dialog's state, opening, closing, the chip's limit and the switch are ./dialog.ts's (re-exported here).
import { api } from "../../core/api.ts";
import { page } from "../../core/page-ref.ts";
import { t } from "../../core/i18n.ts";
import { editing, usage, type Dlg, type SpendMsg } from "./store.ts";
import { closeSpendDialog, focus, resetDialog } from "./dialog.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { parseTokenLimit } from "../../lib/spend-first.ts";
import { spendSessionView } from "../../lib/spend.ts"; // (Stage 10.9c: the view is spend.ts's, out of the first chunk as this module is)

export * from "./dialog.ts";

const path = (sid: string) => `/api/sessions/${encodeURIComponent(sid)}/spend`;
const loggedOut = (err: any) => err?.message === "unauthorized" && !err?.code;
/** A failed request's line: its code's text, else the `fallback` key's (app.js errLine). */
const errLine = (err: any, fallback: string) => () => (err?.code ? requestErrorText(err.code, err.message, err.params) : t(fallback));

let loadSeq = 0;
const live = (d: Dlg): Dlg | null => { const now = usage.getState().dlg; return now && now.n === d.n ? now : null; };
const setDlg = (d: Dlg, patch: Partial<Dlg>): void => { const now = live(d); if (now) usage.setState({ dlg: { ...now, ...patch } }); };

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

/** "/spend <arg>" with an argument (./dialog.ts spendCommand): "2m" sets the session's limit, "off" removes it; anything else says how. */
export async function spendLimitCommand(arg: unknown, sid: string): Promise<unknown> {
  const a = String(arg || "").trim();
  const off = /^(off|none)$/i.test(a), n = off ? null : parseTokenLimit(a);
  if (!off && n === null) return () => t("spend.cmdUsage");
  await api(path(sid), { method: "POST", body: JSON.stringify({ limit: n }) });
  page.notice(() => (n === null ? t("spend.limit.removed") : t("spend.limit.saved", { limit: n })), "info");
  const d = usage.getState().dlg;
  if (d && d.sid === sid) void spdLoad();
}

/** Test only. */
export function resetUsage(): void { resetDialog(); loadSeq = 0; }
