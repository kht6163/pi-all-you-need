// What fills the open session's context (Stage 3.9i, D171; React since Stage 8.7e: was app.d/context-panel.js). Since
// Stage 10.4k (D501) drawn in the session overview (web/features/overview Body.tsx) under its context row from the
// start — no panel of its own (it was #cxp at #app's end: shown, it became a third item of .app's grid, a row that
// halved the conversation's, and its popover covered the overview it was opened from). ./Panel.tsx draws it from this
// store, in its own lazy chunk (drawPanel). GET /api/sessions/:id/context (src/features/context-usage.ts) is read when
// the overview's body shows (watchCtx) and again after the context changes while it shows (state hook 191, a debounce:
// never on every state tick, never while an answer runs; the newest read wins); the body gone (the overview closed, the
// session changed): stopCtx, no more reads. The biggest tool outputs jump to their card in the log (earlier history
// loaded when needed, its group opened, scrolled to, marked data-cxp-hit for a moment; under 900 px the overview covers
// the log: it closes first) — the log's folds through the bridge (groupReveal, groupUnfold, landLog, loadEarlier), as
// find does.
import type { ComponentType } from "react";
import { flushSync } from "react-dom";
import { createStore } from "zustand/vanilla";
import { api } from "../../core/api.ts";
import { type ApiError } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";
import { stores } from "../../core/store.ts";
import { chunk } from "../../core/chunk.ts";
import { withCss } from "../../core/css.ts";
import { page } from "../../core/page-ref.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { oldestEntryId } from "../../lib/core-sessions.ts";
import { closeAside } from "../aside/aside.ts";
import { plugPanel } from "./late.ts";

const $ = (id: string) => document.getElementById(id);
export const CXP_REFRESH_MS = 1200, CXP_JUMP_PAGES = 25;

export type CxpState = {
  /** The session it reads for (null: not shown). */
  sid: string | null;
  /** GET /context's answer (null: none yet). */
  data: any;
  error: string;
  loading: boolean;
  /** The kinds whose parts are open. */
  open: readonly string[];
};
export const cxp = createStore<CxpState>(() => ({ sid: null, data: null, error: "", loading: false, open: [] }));
let seq = 0, readAt: number | undefined, timer: ReturnType<typeof setTimeout> | 0 = 0, jumpSeq = 0;

function now(f: () => void): void {
  try { flushSync(f); } catch { f(); }
}

/** (Stage 8.9f, D438) What ./Panel.tsx gave once its chunk came: C the breakdown, U the session's totals. */
export const ctxPanelDrawn = createStore<{ C: ComponentType | null; U: ComponentType | null }>(() => ({ C: null, U: null }));
let drawn: Promise<void> | null = null;
/** ./Panel.tsx (its own chunk and stylesheet, loaded when the overview first draws it — not on the first screen). */
export function drawPanel(): Promise<void> {
  return (drawn ??= chunk(withCss("ctx", import("./Panel.tsx"))).then((m) => { now(() => ctxPanelDrawn.setState({ C: m.Panel, U: m.Usage })); }));
}

/** Reads session `sid`'s breakdown now and keeps it fresh (already for it: nothing; null: stops). */
export function watchCtx(sid: string | null | undefined): void {
  if (!sid) { stopCtx(); return; }
  if (cxp.getState().sid === sid) return;
  stopCtx();
  now(() => cxp.setState({ sid, data: null, error: "", loading: true, open: [] }));
  void loadCtx();
}

/** No more reads (an answer on its way is dropped). */
export function stopCtx(): void {
  if (timer) clearTimeout(timer);
  timer = 0;
  seq++;
  readAt = undefined;
  if (cxp.getState().sid) now(() => cxp.setState({ sid: null, data: null, error: "", loading: false, open: [] }));
}

/** Reads the breakdown (the newest read wins; one for a stopped or other session is dropped). */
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

plugPanel(ctxPanelState); // (Stage 10.9c: the overview's chunk brings this module; ./index.ts's state 191 calls it from now on)

/** A row's parts opened or closed. */
export function toggleKind(kind: string): void {
  now(() => cxp.setState((s) => ({ open: s.open.includes(kind) ? s.open.filter((k) => k !== kind) : [...s.open, kind] })));
}

/** A biggest output's row: its card is shown (under 900 px the overview over the log closes first). */
export function panelJump(eid: number, call: string): void {
  const sid = cxp.getState().sid;
  if (!sid) return;
  if (typeof matchMedia === "function" && matchMedia("(max-width: 899px)").matches) closeAside();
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

/** Test only: the reads stopped and the counters reset. */
export function resetPanel(): void {
  stopCtx();
  seq = 0; readAt = undefined; jumpSeq = 0;
}
