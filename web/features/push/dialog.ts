// The push dialog's requests and steps (Stage 3.5e, D116; React since Stage 8.3g; a lazy chunk, loaded when the dialog
// first opens): GET /api/sessions/<id>/push (the switch, a subagent's refusal), then POST {action: "preview", remote?}
// or {action: "preview", token, retype} (the target typed), {action: "push", token, sha, acks, retype?} (exactly what
// was previewed), {action: "cancel", token} (a preview let go of: its mirror refs go). The dialog object `dlg` is
// mutable and replaced on each opening: an answer for an older one is dropped (`dlg !== d`). What it shows is drawn by
// ./Body.tsx on each `draw()`.
import { api } from "../../core/api.ts";
import { loggedOut, type ApiError } from "../../core/globals.ts";
import { page } from "../../core/page-ref.ts";
import { openExtension } from "../extensions/shared.ts";
import { t } from "../../core/i18n.ts";
import { closeSheet, openSheet } from "../../core/sheet.tsx";
import { dlgLink, draw as drawPhase, push } from "./store.ts";
import { pushErrorText, pushPreview, pushResult, pushRetypeOk } from "../../lib/push.ts";

export type Phase = "loading" | "off" | "refused" | "checking" | "target" | "ready" | "pushing" | "done" | "error";
export type Dlg = {
  sid: string; remote: string; phase: Phase; preview: any; typed: string; acks: Set<string>; ctl: AbortController | null;
  err: { code?: string; message?: string; params?: Record<string, unknown> } | null; done: any; refused: string;
  /** (Stage 9.9f) The opener's: once the push has landed (the dialog still open). */
  onPushed?: (done: { repo: string; branch: string; sha: string }) => void;
};
/** The dialog while it shows. */
export let dlg: Dlg | null = null;
/** The body moves the focus to the first thing to use after its next draw (pshFocus). */
export const focusReq = { on: false };

/** Draws the dialog again (its phase on #psh-body). */
const draw = (): void => drawPhase(dlg ? dlg.phase : "");
const pshPath = (sid: string) => `/api/sessions/${encodeURIComponent(sid)}/push`;
export const pshBusy = (d: Dlg | null): boolean => !!d && (d.phase === "checking" || d.phase === "pushing");
/** Whether the preview can be pushed now: every warning kind acknowledged, the branch typed when it must be. */
export function pshReadyOk(d: Dlg | null): boolean {
  const p = d && d.preview;
  if (!d || !p || p.stage !== "ready") return false;
  return p.needs.acks.every((k: string) => d.acks.has(k)) && (p.needs.retype !== "branch" || pushRetypeOk(p, d.typed));
}
const pshFocus = (): void => { focusReq.on = true; };

/**
 * A POST of the dialog's session: the answer, or the refusal kept in the dialog (d.err; phase "error" while it shows: a
 * closed dialog's push says it in the notice line, pshPush); aborted: nothing.
 */
async function pshPost(d: Dlg, body: object, ctl?: AbortController): Promise<any> {
  try {
    return await api(pshPath(d.sid), { method: "POST", body: JSON.stringify(body), ...(ctl ? { signal: ctl.signal } : {}) });
  } catch (err) {
    const e = err as ApiError;
    if (e.message === "unauthorized" || (ctl && ctl.signal.aborted)) return null;
    d.err = { code: e.code, message: e.message, params: e.params };
    if (dlg === d) d.phase = "error";
    return null;
  }
}
/**
 * A preview the dialog lets go of, cancelled on the server (its mirror refs go; no answer needed). (Stage 11.6g, RV4 #5)
 * One the server did not hear goes to the notice line: that preview ends when it expires.
 */
export function pshCancel(sid: string, token: string): Promise<unknown> {
  return api(pshPath(sid), { method: "POST", body: JSON.stringify({ action: "cancel", token }) }).catch((err) => {
    const e = err as ApiError;
    if (!loggedOut(e)) page.notice(() => t("push.cancelFailed", { error: pushErrorText(e.code, e.message, e.params) }), "info");
  });
}
/** Previews (again): from the start (`remote`: the one picked), or the target typed (`retype`, the stage-"target" token). */
async function pshPreview(extra: { remote?: string; token?: string; retype?: string }): Promise<void> {
  const d = dlg;
  if (!d) return;
  if (d.ctl) d.ctl.abort();
  const ctl = new AbortController();
  const old = !extra.token && d.preview ? d.preview.token : "";
  Object.assign(d, { ctl, phase: "checking", err: null, acks: new Set() });
  if (!extra.token) d.preview = null;
  draw();
  // the preview let go of is cancelled first (a new one that fails early would leave it pushable on the server; awaited:
  // its refs go under the project's lock before the new preview takes it)
  if (old) { await pshCancel(d.sid, old); if (dlg !== d || d.ctl !== ctl) return; }
  const r = await pshPost(d, { action: "preview", ...extra }, ctl);
  if (dlg !== d || d.ctl !== ctl) return;
  d.ctl = null;
  if (r) {
    const p = pushPreview(r);
    if (!p) {
      const tok = r.preview && typeof r.preview.token === "string" && r.preview.token.length <= 64 ? r.preview.token : ""; // (an answer not read: its preview goes too)
      if (tok) void pshCancel(d.sid, tok);
      d.err = { code: "push_failed", message: "" };
      d.phase = "error";
    } else { d.preview = p; d.phase = p.stage; d.typed = ""; if (p.stage === "ready") d.remote = (p as any).remote; }
  }
  pshFocus();
  draw();
}
/** Another remote picked: the old preview goes (the server replaces it), a new one starts. */
export async function pshPreviewAgain(remote: string): Promise<void> {
  const d = dlg;
  if (!d || pshBusy(d)) return;
  d.remote = remote;
  await pshPreview({ remote });
}
/** The ready preview pushed: exactly its commit, with the acknowledged kinds and the typed branch. */
async function pshPush(): Promise<void> {
  const d = dlg;
  if (!d || pshBusy(d) || !pshReadyOk(d)) return;
  const p = d.preview;
  d.phase = "pushing";
  draw();
  const r = await pshPost(d, { action: "push", token: p.token, sha: p.sha, acks: p.needs.acks, ...(p.needs.retype === "branch" ? { retype: d.typed.trim() } : {}) });
  if (dlg !== d) { // closed while pushing: a refusal goes to the notice line (a push that landed: the conversation's note)
    const e = d.err;
    if (!r && e) page.notice(() => t("push.closedFailed", { repo: p.repo, error: pushErrorText(e.code, e.message, e.params) }));
    return;
  }
  if (r) {
    const done = pushResult(r);
    if (done) { d.done = done; d.phase = "done"; d.preview = null; }
    else { d.err = { code: "push_failed", message: "" }; d.phase = "error"; }
  }
  pshFocus();
  draw();
  if (d.phase === "done" && d.onPushed) { const f = d.onPushed; d.onPushed = undefined; try { f(d.done); } catch (e) { console.error(e); } }
}
/** The typed text (the target's or the branch's) and the warnings' checks: Push / Continue follow. */
export function pshType(v: string): void { if (dlg) { dlg.typed = v; draw(); } }
export function pshAck(kind: string, on: boolean): void {
  if (!dlg) return;
  if (on) dlg.acks.add(kind); else dlg.acks.delete(kind);
  draw();
}
/** What the dialog's button `act` does. */
export async function pshDo(act: string): Promise<void> {
  const d = dlg;
  if (!d) return;
  if (act === "close" || act === "cancel") { closePush(true); return; }
  if (act === "extensions") { closePush(false); openExtension("push"); return; }
  if (pshBusy(d)) return;
  if (act === "continue" && d.preview && d.phase === "target" && pushRetypeOk(d.preview, d.typed)) { await pshPreview({ token: d.preview.token, retype: d.typed.trim() }); return; }
  if (act === "push") { await pshPush(); return; }
  if (act === "again") await pshPreview(d.remote ? { remote: d.remote } : {});
}
/** The dialog's first look (GET: the switch, a subagent's session), then the preview. */
async function pshStart(): Promise<void> {
  const d = dlg;
  if (!d) return;
  let r: any;
  try { r = await api(pshPath(d.sid)); } catch (err) {
    const e = err as ApiError;
    if (loggedOut(err) || e.message === "unauthorized" || dlg !== d) return;
    d.err = { code: e.code, message: e.message, params: e.params };
    d.phase = "error";
    draw();
    return;
  }
  if (dlg !== d) return;
  if (typeof r.enabled === "boolean") switchSeen?.(r.enabled);
  if (r.refused === "push_subagent") { d.phase = "refused"; d.refused = "push_subagent"; }
  else if (r.enabled !== true) d.phase = "off";
  else { await pshPreview(d.remote ? { remote: d.remote } : {}); return; }
  pshFocus();
  draw();
}
/** The first chunk's takePushOn (set by ./index.ts): the switch as GET /push says it. */
let switchSeen: ((on: boolean) => void) | undefined;

/** Opens the dialog for session `sid` (`remote`: "/push upstream"'s); `seen`: the switch as an answer says it. */
export function openPush(sid: string, remote: string, seen: (on: boolean) => void, opts: { onPushed?: Dlg["onPushed"] } = {}): void {
  if (dlg || push.getState().open || !sid) return;
  switchSeen = seen;
  // (the sheet first: its opening closes the page's open:overlay overlays, this one's close among them, which must find
  // no dialog yet)
  if (!openSheet(push, { rev: push.getState().rev + 1, phase: "loading" })) return;
  dlg = { sid, remote: remote || "", phase: "loading", preview: null, typed: "", acks: new Set(), ctl: null, err: null, done: null, refused: "", onPushed: opts.onPushed };
  draw();
  void pshStart();
}
/**
 * Closes it; refocus: the focus goes back to where it was opened from. A request still checking is aborted (the server
 * stops its git); a preview shown is cancelled on the server (its mirror refs go). A push under way is left to finish
 * (the transcript's note tells how it went).
 */
export function closePush(refocus: boolean): void {
  const d = dlg;
  if (!d) return;
  dlg = null;
  if (d.phase === "checking" && d.ctl) d.ctl.abort();
  if (d.preview && d.phase !== "pushing" && d.phase !== "done") void pshCancel(d.sid, d.preview.token);
  // (an opener redrawn meanwhile, the session row's ⋯ after the push note: the open session's ⋯, else the composer)
  const o = push.getState().opener;
  const opener = !o || o.isConnected ? o : document.querySelector("#sessions .s-row.active .s-more") || document.getElementById("text");
  closeSheet(push, refocus && !!o, { opener });
}
/** The switch now on (an open "off" dialog previews) or off (a shown preview is cancelled: "off"). */
function switched(on: boolean): void {
  const d = dlg;
  if (!d || pshBusy(d)) return;
  if (on && d.phase === "off") void pshPreview(d.remote ? { remote: d.remote } : {});
  else if (!on && (d.phase === "target" || d.phase === "ready")) { if (d.preview) void pshCancel(d.sid, d.preview.token); d.phase = "off"; d.preview = null; draw(); }
}
dlgLink.close = closePush;
dlgLink.switched = switched;
