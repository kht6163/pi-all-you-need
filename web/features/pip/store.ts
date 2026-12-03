// The PiP panel's store and its first-chunk part (Stage 3.3i, D99; 4.7z, 4.8g, 5.0u, 5.6n, 7.9a; React since Stage
// 8.3a, D419). PiP (src/pip.ts) is one session on the server, the owner's assistant over every session; this panel is
// its only UI. Here: the store the panel draws, what the server says about PiP (GET /api/pip, the `extensions` and
// `sessions` events: the header button's switch and dot), what a vanilla host asks of PiP before the panel was ever
// opened (a route on #<PiP's id>, a session deleted, "via PiP" in the log, the pills of Send to PiP, Alt+A), and the
// load's moves of old keys. Everything else (opening, PiP's aux stream, the box, images, model, compactions, quotes)
// is actions.ts, a lazy chunk with the panel: loaded by the first open (`actions()`), then held in `A`.
import { createStore } from "zustand/vanilla";
import { api } from "../../core/api.ts";
import { legacy, pageLib } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";
import { stores } from "../../core/store.ts";
import { pipGet, pipPut, pipStorage } from "./storage.ts";

type Actions = typeof import("./actions.ts");
/** The lazy actions once loaded (the panel shows only after: every handler of a shown panel may use it). */
export let A: Actions | null = null;
/** Loads the actions (once). */
export const actions = (): Promise<Actions> => import("./actions.ts").then((m) => (A = m));

export type PipNow = { enabled: boolean; id: string | null; busy: boolean; endedAt?: number };
/** The line under PiP's log: an error (kind ""), or a compaction's outcome / a hint (kind "info": a status, not an alert). */
export type Line = { fn: () => string; kind: "" | "info" };
export type Shown = { opener: Element | null; sheet: boolean; focus: boolean };
export type Quote = { sid: string; title: string; text: string };
export type PipState = {
  now: PipNow;
  /** While the panel shows: what opened it, the bottom-sheet form (below 900px), whether it takes the focus. */
  shown: Shown | null;
  /** The last state PiP's stream sent. */
  last: any;
  /** "" or "reconnecting" (the stream is down). */
  conn: string;
  err: Line | null;
  sending: boolean;
  /** (Stage 4.9d, D248) the box's own words on their way (not "/pip <text>"): the box holds still until the send ended. */
  boxGoing: boolean;
  /** The box (kept in localStorage piayn.pip.draft). */
  text: string;
  /** Bumped when the images (atts, below) changed: their chips and the send button follow. */
  atts: number;
  /** PiP's quotes (localStorage piayn.pip.quotes), read on first use and after another tab's change. */
  quotes: Quote[] | null;
  /** GET / POST /api/sessions/<PiP>/model's answer, with PiP's id: { id, model, thinkingLevel, modelSet, pinned, state, vision }. */
  modelInfo: any;
  modelOpen: boolean;
  modelMsg: { fn: () => string; kind: string } | null;
  /** Bumped to draw the menu again (pipModelFill: the shared model list changed). */
  modelVer: number;
  /** Bumped when the menu opened: the focus goes into it once drawn. */
  modelFocus: number;
  /** Bumped when the box takes the focus with the caret at its end (a session's "Send to PiP"). */
  focusText: number;
};

export const OPEN = "piayn.pip.open";

export const pipInitial = (): PipState => ({
  now: { enabled: false, id: null, busy: false }, shown: null, last: null, conn: "", err: null, sending: false, boxGoing: false,
  text: "", atts: 0, quotes: null, modelInfo: null, modelOpen: false, modelMsg: null, modelVer: 0, modelFocus: 0, focusText: 0,
});
export const pipStore = createStore<PipState>(() => pipInitial());
const get = () => pipStore.getState();
const set = (p: Partial<PipState>) => pipStore.setState(p);
const L = () => pageLib();
/** What the vanilla page lends PiP (public/app.d/bridge.js legacy; typed loosely: the vanilla shapes). */
const V = () => legacy() as any;
const byId = (id: string) => document.getElementById(id);
let syncSeq = 0, switchN = 0;

/** PiP's id as this browser last knew it (null: none), for the load's route check. */
export const remember = (id: string | null) => pipPut("local", "piayn.pip.id", id || null);
export const rememberedId = () => pipGet("local", "piayn.pip.id");

/** Opens the panel (the actions loaded first); `focus: false` for a reload's reopening. */
export const openPip = (o?: { focus?: boolean }): Promise<void> => actions().then((a) => a.openPip(o));
/** Closes the panel (shown: the actions are loaded); resolves once the sheet's Back has landed. */
export const closePip = (refocus: boolean): Promise<void> => (A && get().shown ? A.closePip(refocus) : Promise.resolve());
/** The header button, Alt+A: opens it, or closes it when open. */
export function togglePip(): void {
  if (get().shown) void closePip(true);
  else { V().leaveSettings?.(); void openPip(); }
}
/** The line under PiP's log (e2e's pipSetErr): an error, or with kind "info" a status; null clears it. */
export function setErr(fn: (() => string) | null, kind?: string): void {
  set({ err: fn ? { fn, kind: kind === "info" ? "info" : "" } : null });
}

/** PiP's answers this browser has seen: its endedAt when the panel last showed it. */
export function seeNow(): void {
  const s = get();
  if (s.shown && !document.hidden && typeof s.now.endedAt === "number") pipPut("local", "piayn.pip.seen", String(s.now.endedAt));
}
/** The header button's state: "busy", "unread" (its dot) or "". */
export function buttonState(s: PipState): string {
  return s.now.busy ? "busy" : L().pipUnread(s.now, pipGet("local", "piayn.pip.seen"), !!s.shown) ? "unread" : "";
}

// ---- what the server says about PiP
/** `now` (with an id) as a `sessions` event `a` says: PiP's busy and its last run's end. */
export function activity(now: PipNow, a: any): PipNow {
  const id = now.id!;
  const busy = !!a && Array.isArray(a.busy) && a.busy.map(String).includes(id);
  const at = a && a.ended && typeof a.ended[id] === "number" ? a.ended[id] : undefined;
  return { ...now, busy, ...(at !== undefined && !(now.endedAt! >= at) ? { endedAt: at } : {}) };
}
/**
 * GET /api/pip: whether PiP is on and, once it exists, its id (a stream opened or came back: events may be missed).
 * (Stage 4.8g, D243) The answers are taken in the order asked, and what the events said while one was on its way stays:
 * the newest `sessions` event's busy / end for PiP (app.js lastActivity) and the switch's `extensions` event — else an
 * answer the server made before them takes the button's dot or the switch back.
 */
export async function sync(): Promise<void> {
  const my = ++syncSeq, heard = V().listEvents ?? 0, sw = switchN;
  let r: PipNow;
  try { r = L().pipInfo(await api("/api/pip")); } catch { return; }
  if (my !== syncSeq) return; // (a newer answer is coming)
  const last = V().lastActivity;
  if (r.id && last && (V().listEvents ?? 0) > heard) r = activity(r, last);
  if (switchN > sw) r = { ...r, enabled: get().now.enabled };
  const was = get().now.id;
  set({ now: r }); // (no id: none yet, or deleted elsewhere; an open in flight is connect's, guarded by seq)
  remember(r.id);
  if (r.id) V().unknownBusy?.(r.id); // (its busy id is in no list: never a list refresh for it)
  if (was && r.id !== was) set({ last: null });
  if (!r.enabled) { void closePip(false); pipPut("session", OPEN, null); }
  else if (!get().shown && pipGet("session", OPEN) === "1") void openPip({ focus: false }); // (a reload keeps it open)
  else if (get().shown && r.id !== was) void A?.connect(); // (another PiP meanwhile: its stream)
  notAPage(V().currentSession?.() || "");
}
/** `event: extensions`: the "pip" switch turned off hides the button and closes the panel; on shows the button. */
export function onSwitch(ev: unknown): void {
  let on: boolean | undefined;
  try { on = L().pipSwitch(V().extEventBody(ev)); } catch { return; }
  if (on === undefined) return;
  switchN++;
  if (on === get().now.enabled) return;
  set({ now: { ...get().now, enabled: on } });
  if (!on) { void closePip(false); pipPut("session", OPEN, null); }
  toPipSync();
}
/** `event: sessions`: PiP works / its last run's end, for the button's dot while the panel is closed. */
export function onActivity(ev: { data: unknown }): void {
  if (!get().now.id) return;
  let a: unknown;
  try { a = JSON.parse(String(ev.data)); } catch { return; }
  set({ now: activity(get().now, a) });
  seeNow();
}
export const offerable = () => { const cur = V().currentSession?.() || ""; return get().now.enabled && !!cur && cur !== get().now.id ? cur : ""; };
let toPip: HTMLButtonElement | null = null; // the composer strips' Send to PiP (hook quoteStrips), made on the first draw
let ask: HTMLButtonElement | null = null; // the pill beside Reply (hook quoteOffer), made on the first offer
let askText = "";
/** A Lucide icon from the page's sprite (as app.js icon). */
export function iconNode(name: string, cls?: string): SVGSVGElement {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg"), use = document.createElementNS(NS, "use");
  svg.setAttribute("class", cls ? `i ${cls}` : "i");
  svg.setAttribute("aria-hidden", "true");
  use.setAttribute("href", `#i-${name}`);
  svg.append(use);
  return svg;
}
const span = (cls: string, text: string) => { const s = document.createElement("span"); if (cls) s.className = cls; s.textContent = text; return s; };
/** The quoteOffer hook: the pill in the row (once), shown for a passage. */
export function quoteOffer(row: Element, passage: unknown): void {
  if (!ask) {
    ask = document.createElement("button");
    ask.className = "qr-offer pip-ask";
    ask.type = "button";
    ask.append(iconNode("message"), span("qr-offer-text", ""));
    // pressing it must not take the selection away before the click reads it (as Reply)
    ask.addEventListener("pointerdown", (e) => e.preventDefault());
    ask.addEventListener("mousedown", (e) => e.preventDefault());
    ask.onclick = () => { const p = askText; if (p && offerable()) void actions().then((a) => a.askQuote(p)); };
  }
  if (ask.parentNode !== row) row.append(ask);
  ask.querySelector(".qr-offer-text")!.textContent = t("pip.askQuote");
  askText = String(passage || "");
  ask.hidden = !askText || !offerable();
}
/** The composer's strips' row (hook quoteStrips): Send to PiP, while PiP is on, the session is not PiP and it has quotes. */
export function stripsOffer(row: Element, sid: string, count: number): void {
  if (!toPip) {
    toPip = document.createElement("button");
    toPip.className = "qr-act pip-to-pip";
    toPip.type = "button";
    toPip.onclick = () => { if (offerable()) void actions().then((a) => a.quotesFromComposer()); };
  }
  if (toPip.parentNode !== row) row.append(toPip);
  if (toPip.textContent !== t("quote.toPip")) toPip.textContent = t("quote.toPip");
  toPip.title = t("quote.toPipTitle");
  toPip.hidden = !count || !get().now.enabled || !sid || sid === get().now.id;
  toPip.disabled = !!byId("form")?.hasAttribute("data-sending");
}
/** Send to PiP again when the switch or PiP's id changed: the open session's quotes as the composer keeps them. */
export function toPipSync(): void {
  if (!toPip) return;
  const cur = offerable();
  toPip.hidden = !cur || !(V().qrGet(cur) as unknown[]).length;
}

// ---- PiP is never a page
/** PiP's project id in its /state (src/pip.ts PIP_PROJECT; a project's own ids are p + 10 characters: never this). */
const PIP_PROJECT_ID = "pip";
/**
 * PiP's id as the route (a typed or followed #<its id>): PiP is not a page. Runs first in the app's hashchange (its
 * "hashchange" occasion, before the route is read): the address goes back to the open session's (syncHash) and the
 * panel opens, so no session view (and none of its project requests) starts for PiP.
 */
export function route(): void {
  const id = get().now.id;
  if (!id || location.hash !== `#${id}`) return;
  V().syncHash?.();
  void openPip();
}
/**
 * (Stage 4.7z, D236) The "notAPage" hook: is session `id` PiP? Then it opens no page and the panel shows it instead.
 * `state`: the /state a route read for an id outside the lists, the server's word, so it holds while this page does
 * not know PiP's id yet — the panel then opens once GET /api/pip has answered (sync). No state: PiP's id as known.
 */
export function elsewhere(id: unknown, state?: { projectId?: string }): boolean {
  const sid = String(id), now = get().now;
  if (!(state ? state.projectId === PIP_PROJECT_ID : !!now.id && sid === now.id)) return false;
  if (now.id === sid) { if (now.enabled) void openPip(); }
  else { pipPut("session", OPEN, "1"); void sync(); }
  return true;
}
/** PiP's own session opened as a page another way all the same: the main view closes and the panel opens instead. */
export function notAPage(id: unknown): void {
  const pip = get().now.id;
  if (!pip || String(id) !== pip) return;
  queueMicrotask(() => {
    const cur = V().currentSession?.() || "";
    if (cur !== get().now.id) return;
    V().emit?.("sessionClose", cur); // (as a deleted open session closes: no stream, no #id, the empty view)
    void openPip();
  });
}
/** PiP deleted here (the sessionForget hook): its attachments too, the panel closes. */
export function forget(id: unknown): void {
  if (String(id) !== get().now.id) return;
  set({ now: { ...get().now, id: null, busy: false }, last: null });
  remember(null);
  A?.attsClear();
  void closePip(false);
  toPipSync();
}
/** A message PiP sent to a session: "via PiP" above its bubble (Stage 3.3h stores via: "pip"; the userCard hook). */
export function userCard(n: Element, item: { via?: string }): void {
  if (item.via !== "pip") return;
  const mk = document.createElement("div");
  mk.className = "pip-via";
  mk.append(iconNode("message"), span("", t("pip.via")));
  n.insertBefore(mk, n.querySelector(":scope > .bubble, :scope > .cmd-msg") || n.firstChild);
}
/** "/pip <text>": opens the panel and sends the text (a function: the composer's line when it did not go). */
export async function command(arg: string): Promise<(() => string) | undefined> {
  if (!get().now.enabled) return () => t("err.pip_off");
  V().leaveSettings?.();
  await openPip();
  if (arg && !(await A!.send(arg))) return () => t("pip.notSent");
  return undefined;
}
/** Alt+A (lib.d pipShortcut): opens the panel, or closes it when open; nothing behind a modal or the picker. */
export function shortcut(e: KeyboardEvent): void {
  const app = byId("app");
  if (!app || app.hidden || app.inert || V().pickerOpen?.() || e.defaultPrevented || !get().now.enabled) return;
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  if (!L().pipShortcut(e, { mac: isMac, typing: L().isTyping(e.target), altGraph: !!(e.getModifierState && e.getModifierState("AltGraph")) })) return;
  e.preventDefault();
  togglePip();
}
/** A window turning into a phone (or back): the panel closes (the sheet's Back entry is only for the sheet form). */
export function formChanged(): void {
  const s = get().shown;
  if (s && s.sheet !== matchMedia("(max-width: 899px)").matches) void closePip(false);
}
/** Test only: a fresh store and this module's state (actions.ts resetActions: its own). */
export function resetPip(): void {
  pipStore.setState(pipInitial(), true);
  syncSeq = 0; switchN = 0; toPip = null; ask = null; askText = "";
  A?.resetActions();
}
/** The `me` store changed (applyMe: an /api/me answer): PiP's chip follows the default (Stage 7.9a; the panel shown: loaded). */
export function watchMe(): () => void {
  return stores().me.subscribe(() => queueMicrotask(() => A?.modelFollow()));
}
/**
 * At the load, before the panel was ever drawn: old keys moved once. (Stage 5.6n) This tab's quote from before (5.0u:
 * one in sessionStorage piayn.pip.quote) goes in front of PiP's list (lib.d pipQuotesMigrate), and that key goes; each
 * tab moves its own. (Stage 3.6b) 3.4n's stepped size becomes the geometry key, unless there is one.
 */
export function pipLoadKeys(): void {
  const old = pipGet("session", L().PIP_OLD_QUOTE_KEY);
  if (old !== null) {
    const r = L().pipQuotesMigrate(old, L().readPipQuotes(pipStorage("local")));
    if (r.moved) L().writePipQuotes(pipStorage("local"), r.list);
    pipPut("session", L().PIP_OLD_QUOTE_KEY, null);
  }
  const size = pipGet("local", "piayn.pip.size");
  if (size !== null) {
    if (pipGet("local", "piayn.pip.geo") === null) pipPut("local", "piayn.pip.geo", L().pipGeoText(L().pipGeoRead(null, size)));
    pipPut("local", "piayn.pip.size", null);
  }
}
