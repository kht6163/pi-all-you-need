// Design mode's canvas, its state (Stage 4.0b, D189; React since Stage 8.3l, D420; was app.d/design.js). In the first
// chunk: the "design" switch, each session's design {count, rev} (the pill, the menus) and its memory (the design, the
// version, the size, the mode, the panel's tab, the System view), the canvas as shown (`cv`: what window.__piayn.dsn
// reads; a mutable object as the vanilla page had it, drawn again through `tick`), and opening, showing and closing it.
// The canvas's drawing (Canvas.tsx) and what it does (actions.ts: reading the list and the comments, the page's
// bridge, text edits, compare, restore, Send to Pi) are a lazy chunk. (Stage 9.1g, D442) No request here: opening's
// POST …/design/open is actions.ts's too (openAsk).
// The canvas's two elements are made here once, in <main> (the modal dialogs' #app inert covers them): the grip
// (#design-grip) and the section (#design), the island's root while it shows (unmounted when it closes).
import { createStore } from "zustand/vanilla";
import { flushSync } from "react-dom";
import { chunk } from "../../core/chunk.ts";
import { type ApiError } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";
import { dssClear, dssReset, dssSystem, sysStateFor } from "../design-system/store.ts";
import { page } from "../../core/page-ref.ts";
import { pnlNote } from "../panels/note.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { designListUrl, designSplit } from "../../lib/design-first.ts";

export type Mem = { open: boolean; did: string | null; n: number | null; want: { design?: string; name?: string } | null; sheet: boolean; mode: string; tab: string; asked: number; sys: boolean };
export type Seen = { count: number; rev: number };
/** The canvas as shown (the vanilla page's `dsn`; window.__piayn.dsn). */
export type Canvas = {
  sid: string; list: any; error: string; loading: boolean; seq: number; cseq: number; rev: number | undefined;
  /** (D420) the frame's key: `${sid}/${did}/${n}` (compare: `cmp/…`), "" for none; `gen` grows on a reload */
  frameKey: string; gen: number;
  comments: { did: string; list: any[] } | null; draft: any; editing: string | null;
  port: MessagePort | null; ready: any; navigated: boolean; quiet: boolean; quietTimer: ReturnType<typeof setTimeout> | 0;
  edits: Map<string, { kind: string; id: string; before: string; after: string }>; applying: boolean;
  compare: { a: number; b: number } | null; diff: { key: string; rows: any[] | null; error: string } | null; restoring?: boolean;
  /** the folder's design system as the System view read it (web/features/design-system) */
  readonly system?: unknown; readonly sysState?: unknown;
  /** (Stage 9.3m) drawn: the canvas put a getter on it (Canvas.tsx drawn; the e2e's window.__piayn.dsn.drawn) */
  readonly drawn?: boolean;
};
const cur = (): string => page.currentSession() || "";

/** The switch (null: not known yet), the open session, and a count of changes the canvas and the pill draw again on. */
export const dz = createStore(() => ({ on: null as boolean | null, cur: "", tick: 0 }));
/** Draws the canvas, the pill and the cards again. */
export const render = (): void => dz.setState((s) => ({ tick: s.tick + 1, cur: cur() }));
/** Per session: its state's design {count, rev}. */
export const seen = new Map<string, Seen>();
const mems = new Map<string, Mem>();
export function memOf(sid: string): Mem {
  let m = mems.get(sid);
  if (!m) { m = { open: false, did: null, n: null, want: null, sheet: false, mode: "view", tab: "comments", asked: 0, sys: false }; mems.set(sid, m); }
  return m;
}
/** A deleted session's memory goes. */
export function forget(sid: string): void { mems.delete(sid); seen.delete(sid); }

/** Is the header's pill hidden? (the open session's: the switch on and it has designs, or its canvas shows) */
export function pillHidden(): boolean {
  const sid = cur();
  const open = !!cv && cv.sid === sid;
  return !sid || (!open && (dz.getState().on !== true || !(seen.get(sid)?.count)));
}

/** The canvas as shown, or null. */
export let cv: Canvas | null = null;
/** (web/features/panels) The canvas as it shows ({ sid, sys }), or null. */
export const dsnNow = (): { sid: string; sys: boolean } | null => (cv ? { sid: cv.sid, sys: memOf(cv.sid).sys } : null);
/** (web/features/panels) The switch (null: not known yet). */
export const dsnSwitch = (): boolean | null => dz.getState().on;
/** (web/features/panels) Session `sid`'s design {count, rev} as its state said. */
export const dsnSeenOf = (sid: string): Seen | undefined => seen.get(String(sid));
export const isMobile = (): boolean => typeof matchMedia === "function" && matchMedia("(max-width: 899px)").matches;

const store = () => { try { return localStorage; } catch { return null; } };
export const read = (k: string): string | null => { try { const s = store(); return s ? s.getItem(k) : null; } catch { return null; } };
export const write = (k: string, v: string): void => { try { const s = store(); if (s) s.setItem(k, v); } catch {} };
/** The board's look, kept in this browser: the split (a whole percent), the light ground, the panel hidden. */
export const look = { split: 38, light: false, panelOff: false };
export function lookRead(): void {
  look.split = designSplit ? designSplit(read("piayn.design.split")) : 38;
  look.light = read("piayn.design.bg") === "light";
  look.panelOff = read("piayn.design.panel") === "off";
}

export function errorText(err: unknown): string {
  const e = err as ApiError;
  if (e && e.code === "too_large") return t("design.err.tooLarge");
  return requestErrorText(e && e.code, e && e.message, e && e.params);
}

/** The split (a whole percent): <main>'s data-dsn-split (the grip's value is the canvas's); `save`: kept. */
export function setSplit(v: unknown, save: boolean): void {
  look.split = designSplit(v);
  const main = document.querySelector<HTMLElement>(".main");
  if (main) main.dataset.dsnSplit = String(look.split);
  if (save) write("piayn.design.split", String(look.split));
  render();
}

/** The canvas and its grip (made once, in <main>). */
/**
 * (Stage 8.9g, D438) The canvas's part (CanvasPart.tsx, place main.end): `made` from the first open on (#design-grip,
 * #design drawn), `open` while the canvas shows in #design.
 */
export const canvasUi = createStore(() => ({ made: false, open: false }));
/** #design's Esc (not while an IME composes, not in a listbox): a person closed it. */
export function closeOnEsc(e: KeyboardEvent): void {
  const x = e.target as Element;
  if (e.key === "Escape" && !e.isComposing && e.keyCode !== 229 && !e.defaultPrevented && !(x.closest && x.closest(".smc-listbox"))) { e.preventDefault(); e.stopPropagation(); close(true); }
}
export function els(): { box: HTMLElement; grip: HTMLElement } {
  if (!canvasUi.getState().made) flushSync(() => canvasUi.setState({ made: true }));
  return { box: document.getElementById("design")!, grip: document.getElementById("design-grip")! };
}

/** The canvas's list read again (the lazy actions' load). */
export const load = (): Promise<void> => chunk(import("./actions.ts")).then((a) => a.load());

/**
 * Opens session `sid`'s canvas (also for other features: App.design.open). `want`: {archify: name} (that Archify
 * diagram, imported as a version when new) | {path} (a project's HTML file, copied as a version) | {design: id} |
 * {name} (an HTML design of that name, else an Archify one) | {system: true} | {} (where it was, else the newest), with
 * `version` and `mark` (also mark the session for the design tool) and `quiet` (a session's panels put back). archify,
 * path and mark ask the server (POST …/design/open, a write: refused while the switch is off); a failure says why under
 * the composer. Another session than the open one is opened first.
 */
export async function openDesign(sid: unknown, want?: any): Promise<void> {
  const id = sid ? String(sid) : "";
  if (!id) return;
  const w = want && typeof want === "object" ? want : {};
  const body = typeof w.archify === "string" ? { archify: w.archify } : typeof w.path === "string" ? { path: w.path } : w.mark && typeof w.design === "string" ? { design: w.design } : w.mark ? {} : null;
  let r: any = {};
  if (body) {
    r = await (await chunk(import("./actions.ts"))).openAsk(id, body);
    if (r === null) return;
  }
  const m = memOf(id);
  m.open = true;
  const v = Number.isInteger(w.version) && w.version > 0 ? w.version : null;
  // (Stage 4.2d) the System view: {system: true}; any design asked for leaves it
  if (w.system === true) m.sys = true;
  else if (r.design || typeof w.design === "string" || typeof w.name === "string") m.sys = false;
  if (r && typeof r.design === "string") { m.did = r.design; m.n = r.added === false && Number.isInteger(r.version) ? r.version : v; m.want = null; }
  else if (typeof w.design === "string" || typeof w.name === "string") { m.want = { design: w.design, name: w.name }; m.n = v; }
  if (id !== cur()) page.openSession(id);
  show(id, w.quiet === true);
}

/** Shows the canvas of the open session `sid` (its list read again); its layer goes on the back stack. `quiet`: no
 *  focus and nothing recorded (a session's panels put back); else a person opened it (pnlNote). */
export function show(sid: string, quiet: boolean): void {
  const { box, grip } = els();
  const again = !!cv && cv.sid === sid;
  if (cv && !again) close(false);
  if (!again) {
    page.closeOverlays("open:overlay");
    const c = { sid, list: null, error: "", loading: true, seq: 0, cseq: 0, rev: undefined, frameKey: "", gen: 0, comments: null, draft: null, editing: null, port: null, ready: null, navigated: false, quiet: false, quietTimer: 0, edits: new Map(), applying: false, compare: null, diff: null } as unknown as Canvas;
    // (Stage 8.3k) the folder's design system as the System view read it
    Object.defineProperties(c, { system: { get: () => dssSystem(sid) }, sysState: { get: () => sysStateFor(sid) ?? null } });
    cv = c;
    dssReset(sid);
    box.hidden = false;
    grip.hidden = false;
    document.querySelector(".main")!.classList.add("dsn-open");
    setSplit(look.split, false);
    page.backStack?.open("design", () => { pnlNote(sid, "d", 0); close(false); }); // (Back: a person closed it, Stage 5.0w)
    if (!quiet) pnlNote(sid, "d", memOf(sid).sys ? "sys" : 1);
    canvasUi.setState({ open: true });
  }
  memOf(sid).open = true;
  render();
  if (!quiet && (isMobile() || !again)) box.focus({ preventScroll: true });
  void load();
}

/** The page's port let go (its quiet timer too). */
export function portClose(): void {
  if (!cv) return;
  if (cv.quietTimer) clearTimeout(cv.quietTimer);
  if (cv.port) { try { cv.port.close(); } catch {} }
  cv.port = null;
  cv.ready = null;
}
/** The compare ends (its back-stack layer with it). */
export function compareOff(draw: boolean): void {
  if (!cv || !cv.compare) return;
  cv.compare = null;
  cv.diff = null;
  cv.frameKey = "";
  void page.backStack?.close("design-compare");
  if (draw) render();
}

/** Closes the canvas (what it showed stays in the session's memory for the pill). `refocus`: a person closed it. */
export function close(refocus: boolean): void {
  if (!cv) return;
  const sid = cv.sid;
  if (refocus) pnlNote(sid, "d", 0); // (a person closed it: Esc, Close, the pill; Stage 5.0w)
  compareOff(false);
  portClose();
  dssClear();
  cv = null;
  const m = mems.get(sid);
  if (m) m.open = false;
  const { box, grip } = els();
  flushSync(() => canvasUi.setState({ open: false })); // (the canvas leaves #design before it hides)
  box.hidden = true;
  grip.hidden = true;
  document.querySelector(".main")!.classList.remove("dsn-open");
  void page.backStack?.close("design");
  // (Stage 12.1h) a person's close draws the pill now (the focus goes to it when it shows). Its own drawing is what
  // shows it: a pill whose lazy chunk (Stage 12.1e) has not drawn yet stays hidden, as it had no click then (shown
  // here before, a click on it was lost: tests/e2e.d/design-phone.ts "the same design again")
  if (refocus) flushSync(render);
  else render();
  if (refocus) {
    const p = document.getElementById("design-btn");
    const more = document.getElementById("top-more"); // (Stage 9.9a3: the pill hidden in the top bar, the ⋯ that has it)
    if (p && !p.hidden && p.getClientRects().length) p.focus({ preventScroll: true });
    else if (more && !more.hidden && more.getClientRects().length) more.focus({ preventScroll: true });
    else document.getElementById("text")?.focus({ preventScroll: true });
  }
}

/**
 * Send to Pi's text waiting in the composer: when that message is sent (hook submit 61, index.ts) its comments get
 * their sent mark.
 */
export const sending: { now: { sid: string; did: string; ids: string[]; body: string } | null } = { now: null };

/** The switch as heard (a list of switches, the design list's `on`). */
export function takeSwitch(on: unknown): void {
  if (typeof on !== "boolean" || on === dz.getState().on) return;
  dz.setState({ on });
  if (cv && cv.list) cv.list.on = on;
  render();
}
