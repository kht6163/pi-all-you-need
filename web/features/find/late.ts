// Find in session's first-chunk side (Stage 10.9c): what the first screen needs before anyone searches — Ctrl+F / ⌘F
// (its guards, its preventDefault), whether find is offered (the menu's and the launcher's Find), a match's log node
// (window.__piayn.findNode) — and the way to the rest. The search, the way to a match and the marks (./logic.ts) are a
// lazy chunk fetched at the first idle after boot (web/core/after-boot.ts); once it is here the moves below call it at
// once, as before. An opening before it came opens the bar when it comes (the bar stays hidden until then).
import { afterBoot } from "../../core/after-boot.ts";
import { chunk } from "../../core/chunk.ts";
import { pageStores } from "../../core/stores.ts";
import { page } from "../../core/page-ref.ts";
import { findTarget } from "../../lib/core-ui.ts";
import type { Match } from "./store.ts";

type Logic = Pick<typeof import("./logic.ts"), "openFind" | "closeFind" | "findGo" | "findMove" | "typed" | "queuePaint">;
/** ./logic.ts's moves once it loaded (it plugs them in itself: plugLogic; null before). */
export let L: Logic | null = null;
export const plugLogic = (m: Logic): void => { L = m; };
let got: Promise<Logic> | null = null;
/** ./logic.ts (its chunk asked for once). */
export const logic = (): Promise<Logic> => (got ??= chunk(import("./logic.ts")).then((m) => (L = m)));
afterBoot(logic);

const $ = (id: string) => document.getElementById(id);
const current = () => pageStores().session.getState().sid;

/**
 * (Stage 7.3a, D382) Whether find is offered: a session is open and its log shows (data-view "chat"). An empty session
 * (no message yet) shows the empty view instead, which hides #find with the log (a .view-chat part): there is nothing
 * to find. Ctrl+F / ⌘F leaves such a page to the browser's own find; the menu's and the launcher's Find are not there.
 */
export function findShows(): boolean { return !!current() && document.documentElement.dataset.view === "chat"; }

/** The log node of a match (one of its entry's items), or undefined while it is not in the log. */
export function findNode(m: Match): Element | undefined {
  // a step a long group leaves out (Stage 3.8d, groupCut): the group shows whole first, and stays so
  const eid = Number(m.entryId);
  page.groupReveal(eid);
  const lg = $("log");
  if (!lg) return undefined;
  const cands = [...lg.querySelectorAll<HTMLElement>(`[data-eid="${eid}"]`)].map((node) => ({ type: node.dataset.itype, node }));
  return findTarget(cands, m);
}

/** Opens the bar (./logic.ts openFind; before its chunk came: when it comes). */
export function openFind(): void {
  if (L) L.openFind(); else void logic().then((m) => m.openFind());
}
/** Closes the bar (nothing is open before ./logic.ts came). */
export function closeFind(refocus = false): void { L?.closeFind(refocus); }
/** Shows match `i` (./logic.ts findGo). */
export const findGo = (i: number, load: boolean): Promise<void> => (L ? L.findGo(i, load) : logic().then((m) => m.findGo(i, load)));

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
/** Ctrl+F / ⌘F over the chat with a log: the bar (a second one while its box has the focus: the browser's own find). */
export function onFindKey(e: KeyboardEvent): void {
  if ((e.key || "").toLowerCase() !== "f" || e.altKey || e.shiftKey || !(isMac ? e.metaKey : e.ctrlKey)) return;
  const app = $("app") as (HTMLElement & { inert?: boolean }) | null, ui = pageStores().ui.getState();
  if (!app || app.hidden || app.inert || ui.page === "settings" || ui.picker || !current() || document.documentElement.dataset.view !== "chat") return;
  if (document.activeElement === $("find-q")) return; // a second Ctrl+F: the browser's own find
  e.preventDefault();
  openFind();
}
