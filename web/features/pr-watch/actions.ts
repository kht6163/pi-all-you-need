// PR watch's requests (Stage 3.3j, 3.4k; React since Stage 8.3g; a lazy chunk): GET /api/sessions/<id>/watch (the
// switch, the limits, a subagent's refusal, the watches), POST {pr?} (start; "" the branch's PR), DELETE /watch/<id>
// (stop or dismiss one), and /watch.
import { api } from "../../core/api.ts";
import { type ApiError } from "../../core/globals.ts";
import { page } from "../../core/page-ref.ts";
import { openExtension } from "../extensions/shared.ts";
import { t } from "../../core/i18n.ts";
import { closePrWatch, cur, field, focus, openPrWatch, prw, type Dlg, type View } from "./store.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { prWatchArg, prWatchViews } from "../../lib/pr-watch.ts";

const prwPath = (sid: string) => `/api/sessions/${encodeURIComponent(sid)}/watch`;
const fieldEl = () => document.getElementById("prw-pr") as HTMLInputElement | null;

const setDlg = (d: Dlg, patch: Partial<Dlg>): void => { const now = prw.getState().dlg; if (now && now.n === d.n) prw.setState({ dlg: { ...now, ...patch } }); };
const live = (d: Dlg): Dlg | null => { const now = prw.getState().dlg; return now && now.n === d.n ? now : null; };

export async function prwLoad(d: Dlg): Promise<void> {
  try {
    const r = (await api(prwPath(d.sid))) as any;
    if (!live(d)) return;
    const patch: Partial<Dlg> = { enabled: r.enabled === true, refused: r.prWatchRefused === "prw_subagent" ? "prw_subagent" : "", failed: false, loading: false };
    if (Number.isSafeInteger(r.maxSent) && r.maxSent > 0) patch.maxSent = r.maxSent;
    if (Number.isSafeInteger(r.maxPerSession) && r.maxPerSession > 0) patch.maxPerSession = r.maxPerSession;
    if (d.sid === cur()) prw.setState({ ws: prWatchViews(r) });
    setDlg(d, patch);
  } catch (err) {
    if ((err as Error).message === "unauthorized" || !live(d)) return;
    setDlg(d, { failed: true, loading: false });
  }
  const a = document.activeElement, box = document.getElementById("prw-dialog");
  if (a === document.getElementById("prw-close") || !box || !box.contains(a)) focus.next = "first";
}
/** Start (`pr`: "" for the branch's PR), stop or dismiss (`id`: that watch) one of session `sid`'s watches; the answer's watches taken at once. */
export async function prwRequest(sid: string, method: string, body: object | null, id?: number): Promise<any> {
  const r = (await api(`${prwPath(sid)}${id ? `/${encodeURIComponent(String(id))}` : ""}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) })) as any;
  if (sid === cur()) prw.setState({ ws: prWatchViews(r) });
  return r;
}
const q = (s: string) => `#prw-body ${s}`;
/** What the dialog's button `act` does, on watch `id` (stop / keep / stop-yes / dismiss) or none (start, extensions). */
export async function prwDo(act: string, id = 0): Promise<void> {
  const d = prw.getState().dlg;
  if (!d || d.busy) return;
  if (act === "extensions") { closePrWatch(false); openExtension("pr-watch"); return; } // (Stage 3.7w: its card in view)
  if (act === "stop" || act === "keep") {
    focus.next = q(`[data-prw-act="${act === "stop" ? "keep" : "stop"}"][data-prw-id="${CSS.escape(String(id))}"]`);
    setDlg(d, { asking: act === "stop" ? id : 0, msg: null });
    return;
  }
  setDlg(d, { asking: 0, busy: true, msg: null });
  let msg: Dlg["msg"] = null;
  try {
    if (act === "start") {
      const pr = (fieldEl()?.value ?? field.typed).trim();
      const r = await prwRequest(d.sid, "POST", pr ? { pr } : {});
      const w = (prWatchViews(r) as View[]).find((v) => v.id === r.id);
      if (live(d) && w) {
        msg = { fn: () => t("prw.started", { number: w.number }) };
        field.typed = "";
        const f = fieldEl();
        if (f) f.value = ""; // (ready for another)
      }
    } else {
      const was = prw.getState().ws.find((v) => v.id === id), n = was ? was.number : 0;
      const r = await prwRequest(d.sid, "DELETE", null, id);
      msg = { fn: () => t(r.stopped ? "prw.stopped" : "prw.dismissed", { number: n }) };
    }
  } catch (err) {
    const e = err as ApiError;
    if (e.message === "unauthorized") return;
    msg = { fn: () => requestErrorText(e.code, e.message, e.params), kind: "error" };
  }
  if (!live(d)) return;
  const a = document.activeElement, box = document.getElementById("prw-dialog");
  if (!box || !box.contains(a) || a === document.body) focus.next = "first";
  setDlg(d, { busy: false, msg });
}

/**
 * Which of the open session's watches `/watch stop [pr]` names (Stage 3.4k; `a`: prWatchArg's answer): {w} (that one,
 * or null: none), or {which: "#7, #8"} (several: say which).
 */
export function prwFind(ws: View[], a: { number?: number; repo?: string; host?: string }): { w?: View | null; which?: string } {
  const same = (x: unknown, y: unknown) => String(x).toLowerCase() === String(y).toLowerCase();
  const hits = a.number ? ws.filter((w) => w.number === a.number && (!a.repo || same(w.repo, a.repo)) && (!a.host || same(w.host || "github.com", a.host))) : ws;
  if (hits.length > 1) return { which: hits.map((w) => `#${w.number}`).join(", ") };
  return { w: hits[0] || null };
}
/**
 * "/watch": with nothing after it, watch the PR of the folder's branch; "/watch 12", "/watch o/n#12" or "/watch
 * <address>": that PR; "/watch stop": stop (or dismiss an ended one) the only watch; "/watch stop 12": that one; "/watch
 * list": the dialog. Nothing to stop: an info notice. /watch stop with a number nothing matches while others are
 * watched says prw.notWatched (prw.none would claim no PR is watched at all).
 */
export async function watchCommand(arg: unknown, sid: string): Promise<unknown> {
  const a: any = prWatchArg(arg);
  if (a.usage) return () => t("prw.cmdUsage");
  if (a.list) { openPrWatch(); return; }
  const ws = prw.getState().ws;
  if (a.stop !== undefined) {
    const f = prwFind(ws, a);
    if (f.which) return () => t("err.prw_which", { numbers: f.which });
    if (!f.w) return a.number && ws.length ? () => t("prw.notWatched", { number: a.number }) : () => t("prw.none");
    const n = f.w.number;
    const r = await prwRequest(sid, "DELETE", null, f.w.id);
    page.notice(() => t(r.stopped ? "prw.stopped" : "prw.dismissed", { number: n }), "info");
    return;
  }
  const r = await prwRequest(sid, "POST", a.start ? { pr: a.start } : {});
  const w = (prWatchViews(r) as View[]).find((v) => v.id === r.id);
  if (w) page.notice(() => t("prw.started", { number: w.number }), "info");
}

