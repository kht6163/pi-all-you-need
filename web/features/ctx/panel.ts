// The context panel (Stage 3.9i, D171; React since Stage 8.7e: was app.d/context-panel.js): a click on the top bar's
// meter opens what fills the open session's context (./Panel.tsx draws it from this store). GET
// /api/sessions/:id/context (src/features/context-usage.ts) is read when it opens and again after the context changes
// while it is open (a debounce: never on every state tick; the newest read wins). Non-modal: a click outside, Esc, Back,
// another overlay or session close it. The biggest tool outputs jump to their card in the log (earlier history loaded
// when needed, its group opened, scrolled to, marked data-cxp-hit for a moment) — the log's folds through the bridge
// (groupReveal, groupUnfold, landLog, loadEarlier), as find does.
import type { ComponentType } from "react";
import { flushSync } from "react-dom";
import { createStore } from "zustand/vanilla";
import { api } from "../../core/api.ts";
import { type ApiError } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";
import { stores } from "../../core/store.ts";
import { compactDialog, editInstructions, resetDialog } from "./flows.ts";
import { chunk } from "../../core/chunk.ts";
import { withCss } from "../../core/css.ts";
import { page } from "../../core/page-ref.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { oldestEntryId } from "../../lib/core-sessions.ts";

const $ = (id: string) => document.getElementById(id);
export const CXP_REFRESH_MS = 1200, CXP_JUMP_PAGES = 25;

export type CxpState = {
  /** The session it shows (null: closed). */
  sid: string | null;
  /** GET /context's answer (null: none yet). */
  data: any;
  error: string;
  loading: boolean;
  /** The kinds whose parts are open. */
  open: readonly string[];
  /** One more per opening (the box takes the focus once each). */
  n: number;
};
export const cxp = createStore<CxpState>(() => ({ sid: null, data: null, error: "", loading: false, open: [], n: 0 }));
let seq = 0, readAt: number | undefined, timer: ReturnType<typeof setTimeout> | 0 = 0, jumpSeq = 0;
/** (Stage 9.9a, D464) What had the focus when it opened (the overview's "Details", Q8): the focus goes back there. */
let opener: HTMLElement | null = null;

function now(f: () => void): void {
  try { flushSync(f); } catch { f(); }
}

/** (Stage 8.9f, D438; design 8.9 S1 §2.5) #cxp's inside once its chunk came: the part (./index.ts) draws it. */
export const ctxPanelDrawn = createStore<{ C: ComponentType | null }>(() => ({ C: null }));
let drawn: Promise<void> | null = null;
/** #cxp's inside (./Panel.tsx: its own chunk, loaded at the first opening — the panel is not on the first screen). */
export function drawPanel(): Promise<void> {
  return (drawn ??= chunk(withCss("ctx", import("./Panel.tsx"))).then((m) => { now(() => ctxPanelDrawn.setState({ C: m.Panel })); }));
}

/** Opens the panel for session `sid` (open for it: closes it, the focus back where it was — else on the meter). */
export function openCtxPanel(sid: string | null | undefined): void {
  if (!sid) return;
  const was = cxp.getState().sid;
  if (was) { closeCtxPanel(true); if (was === sid) return; }
  const a = typeof document !== "undefined" ? document.activeElement : null;
  opener = a instanceof HTMLElement && a !== document.body ? a : null;
  page.closeOverlays("open:overlay");
  readAt = undefined;
  now(() => cxp.setState((s) => ({ sid, data: null, error: "", loading: true, open: [], n: s.n + 1 })));
  page.backStack?.open("cxp", () => closeCtxPanel(false));
  addEventListener("pointerdown", outside, true);
  const n = cxp.getState().n;
  // (shown once drawn: Panel.tsx focuses its box at each opening)
  void drawPanel().then(() => { const w = $("cxp"); if (w && cxp.getState().sid && cxp.getState().n === n) { w.hidden = false; ($("cxp-box") as HTMLElement | null)?.focus({ preventScroll: true }); } }, () => {});
  void loadCtx();
}

/** Closes it (closed: nothing); `refocus`: what opened it (else the meter) gets the focus back. */
export function closeCtxPanel(refocus = false): void {
  if (!cxp.getState().sid) return;
  if (timer) clearTimeout(timer);
  timer = 0;
  now(() => cxp.setState({ sid: null }));
  const w = $("cxp");
  if (w) w.hidden = true;
  void page.backStack?.close("cxp");
  removeEventListener("pointerdown", outside, true);
  const m = $("meter"), o = opener;
  opener = null;
  if (!refocus) return;
  if (o && o.isConnected && !o.closest("[hidden]")) o.focus({ preventScroll: true });
  else if (m && !m.hidden) m.focus({ preventScroll: true });
}

function outside(e: Event): void {
  const box = $("cxp-box"), m = $("meter"), tg = e.target as Element | null;
  // (the scrim's own click closes it on a phone; on a desktop the scrim is not shown; its opener's own click toggles it)
  if (box && tg && !box.contains(tg) && !(m && m.contains(tg)) && !(opener && opener.contains(tg)) && !(tg.closest && tg.closest(".cxp-scrim"))) closeCtxPanel(false);
}

/** Reads the breakdown (the newest read wins; one for a closed or other session is dropped). */
export async function loadCtx(): Promise<void> {
  const sid = cxp.getState().sid;
  if (!sid) return;
  const mine = ++seq;
  if (!cxp.getState().loading) now(() => cxp.setState({ loading: true }));
  let r: any, error = "";
  try { r = await api(`/api/sessions/${sid}/context`); } catch (err) { const e = err as ApiError; error = requestErrorText(e.code, e.message, e.params); }
  if (cxp.getState().sid !== sid || mine !== seq) return;
  if (error) now(() => cxp.setState({ loading: false, error }));
  else { readAt = Number(r && r.context) || 0; now(() => cxp.setState({ loading: false, data: r, error: "" })); }
}

/** The open session's state changed (hook state 191): the breakdown read again once the context has settled. */
export function ctxPanelState(state: any): void {
  const s = cxp.getState();
  if (!s.sid || s.sid !== stores().session.getState().sid) return;
  const ctx = Number(state && state.usage && state.usage.context) || 0;
  if (readAt === undefined || ctx === readAt) return;
  if (timer) clearTimeout(timer);
  // (while an answer runs the context grows every step: read again once it settles)
  timer = setTimeout(() => {
    timer = 0;
    const st = stores().session.getState().state;
    if (cxp.getState().sid && !(st && st.busy)) void loadCtx();
  }, CXP_REFRESH_MS);
}

/** A row's parts opened or closed. */
export function toggleKind(kind: string): void {
  now(() => cxp.setState((s) => ({ open: s.open.includes(kind) ? s.open.filter((k) => k !== kind) : [...s.open, kind] })));
}

/** A footer button or the close button. */
export function panelAct(act: string): void {
  const sid = cxp.getState().sid;
  if (!sid) return;
  if (act === "close") { closeCtxPanel(true); return; }
  closeCtxPanel(false);
  if (act === "compact") compactDialog(sid);
  else if (act === "reset") resetDialog(sid);
  else if (act === "instructions") void editInstructions(sid);
}

/** A biggest output's row: the panel closes, its card is shown. */
export function panelJump(eid: number, call: string): void {
  const sid = cxp.getState().sid;
  if (!sid) return;
  closeCtxPanel(false);
  void cxpJump(sid, eid, call);
}

/** The log card of tool call `call` (made by entry `eid`), or undefined while it is not in the log. */
function cxpNode(eid: number, call: string): HTMLElement | undefined {
  page.groupReveal(eid);
  const log = $("log");
  if (!log) return undefined;
  const cands = [...log.querySelectorAll<HTMLElement>(`[data-eid="${eid}"]`)].filter((n) => n.dataset.itype === "tool");
  return cands.find((n) => (n as any).__item && (n as any).__item.id === call) || cands[0];
}

/** Shows a tool output's card: earlier history loaded until it is in the log, its group opened, scrolled to, marked. */
export async function cxpJump(sid: string, eid: number, call: string): Promise<void> {
  const mine = ++jumpSeq;
  const session = () => stores().session.getState();
  const oldest = () => { const s = session(); return oldestEntryId([...s.earlier.items, ...(s.state ? s.state.items : [])]); };
  let node = cxpNode(eid, call);
  for (let k = 0; !node && k < CXP_JUMP_PAGES; k++) {
    const s = session(), was = oldest();
    const more = s.earlier.items.length ? s.earlier.hasMore : !!(s.state && s.state.earlier);
    if (was === undefined || was <= eid || !more) break;
    if (s.earlier.loading) await new Promise((r) => setTimeout(r, 120));
    else await page.loadEarlier();
    if (session().sid !== sid || mine !== jumpSeq) return; // (another session or a newer jump meanwhile)
    if (!session().earlier.loading && oldest() === was) break; // (the load failed)
    node = cxpNode(eid, call);
  }
  if (session().sid !== sid || mine !== jumpSeq) return;
  if (!node) { page.notice(() => t("cxp.notShown"), "info"); return; }
  const el = node;
  page.groupUnfold(el);
  if (el.tagName === "DETAILS" && !(el as HTMLDetailsElement).open) { (el as HTMLDetailsElement).open = true; el.dataset.user = "1"; } // (its card opened, as find does)
  const smooth = !(typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches);
  const land = () => el.scrollIntoView({ block: "center", behavior: smooth ? "smooth" : "auto" }); // (on the items' real heights)
  if (page.has("landLog")) page.landLog(land); else land();
  for (const n of $("log")?.querySelectorAll<HTMLElement>("[data-cxp-hit]") ?? []) delete n.dataset.cxpHit;
  el.dataset.cxpHit = "1";
  setTimeout(() => { delete el.dataset.cxpHit; }, 2400);
  const sm = el.querySelector<HTMLElement>(":scope > summary");
  (sm || el).focus({ preventScroll: true });
}

/** Test only: the panel closed and its counters reset. */
export function resetPanel(): void {
  closeCtxPanel(false);
  seq = 0; readAt = undefined; jumpSeq = 0;
}
