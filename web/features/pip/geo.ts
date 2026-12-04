// The PiP window's geometry (Stage 3.6b, D126; React since Stage 8.3a, D419): its head moves it, its edges, corners and
// the top-left grip resize it in px (the arrow keys, Shift+arrows, Home on the grip), docked bottom-right by default
// (the main column keeps clear of it) or floating where a person put it (a double click on its head or #pip-dock puts
// it back). In the first chunk: the values are applied at the load (3.4n's stepped size migrated once) and another
// tab's change is followed from the first open on (3.4n's stepped size is moved at the load: store.ts pipLoadKeys;
// this module is in the panel's lazy chunk). `rest` is what this browser keeps (localStorage
// piayn.pip.geo), `live` what is drawn (the same, or a drag's frame). Both reach web/features/pip/pip.css only through apply():
// <body>'s data-pip-ax / data-pip-ay (floating) and the panel's two adopted stylesheets (their text only from lib.d
// pipGeoCss: integers; no inline style, the CSP). The window's values every frame of a drag, the main column's room
// (--pip-pw) only when it ends: the column never reflows under a drag. (Stage 5.0s, #22) While the window shows, the
// px from the main composer's top to the viewport's bottom is written with the room as --pip-rise (lib.d pipRiseCss).
import { legacy, pageLib } from "../../core/globals.ts";
import { pipGet, pipPut } from "./storage.ts";

export const PIP_GEO_KEY = "piayn.pip.geo";
type Geo = { w?: number; h?: number; x?: number; y?: number; ax?: string; ay?: string };
type Grab = { id: number; node: Element; kind: string; x: number; y: number; rect: { left: number; top: number; width: number; height: number }; geo: Geo; docked: boolean; moved: boolean };
/** The panel's nodes the geometry reads (set while the panel is drawn) and whether the window form shows. */
export type GeoDom = { box: HTMLElement; grip: HTMLElement; text: HTMLElement };

const L = () => pageLib();
let rest: Geo = {};
let live: Geo = {};
let grab: Grab | null = null;
let queued = 0;
let rise: number | null = null;
let riseObs: ResizeObserver | null = null;
let riseQueued = 0;
let dom: GeoDom | null = null;
/** Whether the window (not the sheet) shows: the store's, set by the panel's controller. */
let windowShown = (): boolean => false;
let write = { root: (_t: string) => {}, box: (_t: string) => {} };

/** The panel's two constructable stylesheets, adopted once (appended: another adopted sheet stays); an old browser
    without them gets writers that do nothing (the docked default). No other place adopts or rewrites a stylesheet. */
function sheets(): typeof write {
  try {
    const root = new CSSStyleSheet(), box = new CSSStyleSheet();
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, root, box];
    return { root: (text) => root.replaceSync(text), box: (text) => box.replaceSync(text) };
  } catch {
    return { root: () => {}, box: () => {} };
  }
}
/** <body>'s placement and the window's sheet follow `live`; `commit`: the main column's room follows `rest`. */
function apply(commit: boolean): void {
  const css = L().pipGeoCss(live), b = document.body.dataset;
  if (css.ax) { b.pipAx = css.ax; b.pipAy = css.ay; } else { delete b.pipAx; delete b.pipAy; }
  try {
    write.box(css.box);
    if (commit) write.root(L().pipGeoCss(rest).root + L().pipRiseCss(rise));
  } catch {}
}
const save = () => pipPut("local", PIP_GEO_KEY, L().pipGeoText(rest));
/** A new geometry kept and drawn at once (keys, double clicks, the dock button, another tab); `keep`: remembered. */
function set(next: Geo, keep: boolean): void {
  rest = live = next;
  apply(true);
  if (keep) save();
}
function frame(): void {
  if (queued) return;
  queued = requestAnimationFrame(() => { queued = 0; apply(false); });
}

/** (Stage 5.0s; after pi-pocket (MIT) 83fb4e14) The composer's height from the viewport's bottom, measured: the root
 *  sheet written again only when its 8 px step changed (so typing rewrites nothing until the box grows a step). */
function riseMeasure(): void {
  const w = windowShown() ? document.querySelector(".main > .composer-wrap") : null;
  const next = w && w.getClientRects().length ? Math.max(0, Math.min(4000, Math.ceil(innerHeight - w.getBoundingClientRect().top))) : null;
  if (L().pipRiseCss(next) === L().pipRiseCss(rise)) { rise = next; return; }
  rise = next;
  apply(true);
}
function riseFrame(): void {
  if (riseQueued) return;
  riseQueued = requestAnimationFrame(() => { riseQueued = 0; riseMeasure(); });
}
/** While the window shows (`on`), the composer is watched (its size: a draft grows or shrinks it); off: the lift goes. */
export function riseWatch(on: boolean): void {
  if (riseObs) { riseObs.disconnect(); riseObs = null; }
  const w = on ? document.querySelector(".main > .composer-wrap") : null;
  if (w && typeof ResizeObserver === "function") { riseObs = new ResizeObserver(riseFrame); riseObs.observe(w); }
  riseMeasure();
}

const shownWindow = () => windowShown() && !!dom;
const rectOf = (n: Element) => { const b = n.getBoundingClientRect(); return { left: b.left, top: b.top, width: b.width, height: b.height }; };
const view = () => ({ w: innerWidth, h: innerHeight });

/** A press in the window: the head (not its buttons) moves it, a strip or the grip resizes it. The handle captures the
    pointer (never the box: a box capture sends the click and dblclick to the box and the resets never fire). */
export function down(e: PointerEvent): void {
  if (e.button !== 0 || !shownWindow() || grab) return;
  const t = e.target as Element;
  const node = t.closest(".pip-grip, .pip-edge, .pip-head");
  if (!node || (node.classList.contains("pip-head") && t.closest("button, a, input, textarea, select"))) return;
  e.preventDefault(); // (no text selection, no focus move; the click and dblclick still come)
  const kind = node.classList.contains("pip-grip") ? "nw" : node.classList.contains("pip-edge") ? (node as HTMLElement).dataset.edge! : "move";
  grab = { id: e.pointerId, node, kind, x: e.clientX, y: e.clientY, rect: rectOf(dom!.box), geo: rest, docked: !rest.ax, moved: false };
  try { node.setPointerCapture(e.pointerId); } catch {}
  // the focus in the panel, so an Esc during the drag reaches its keydown (the grip keeps its own)
  if (kind === "nw") dom!.grip.focus();
  else if (!dom!.box.contains(document.activeElement)) dom!.text.focus({ preventScroll: true });
}
/** The held handle moves: nothing before the threshold (24 px to take a docked window from its place), then a frame. */
export function move(e: PointerEvent): void {
  const g = grab;
  if (!g || e.pointerId !== g.id) return;
  const dx = e.clientX - g.x, dy = e.clientY - g.y;
  const G = L().PIP_GEO;
  if (!g.moved) {
    if (Math.hypot(dx, dy) < (g.kind === "move" && g.docked ? G.dockSlop : G.slop)) return;
    g.moved = true;
    document.body.classList.add("pip-dragging");
    if (g.docked) document.body.classList.add("pip-hold"); // (the main column keeps its room until the drag ends)
    document.body.dataset.pipDrag = g.kind;
  }
  live = L().pipGeoDrag({ rect: g.rect, geo: g.geo }, g.kind, dx, dy, view());
  frame();
}
function end(g: Grab): void {
  cancelAnimationFrame(queued);
  queued = 0;
  document.body.classList.remove("pip-dragging", "pip-hold");
  delete document.body.dataset.pipDrag;
  try { if (g.node.hasPointerCapture(g.id)) g.node.releasePointerCapture(g.id); } catch {}
}
/** The drag ends (the button up, the capture lost, the window resized): kept and remembered when it moved. */
export function stop(): void {
  const g = grab;
  if (!g) return;
  grab = null; // (before the release: it fires lostpointercapture, which comes back here)
  end(g);
  if (!g.moved) return;
  rest = live;
  apply(true);
  save();
}
/** The drag is called off (Esc, a pointercancel, the panel closed): back to where it was, nothing stored. True if one was on. */
export function cancel(): boolean {
  const g = grab;
  if (!g) return false;
  grab = null;
  end(g);
  live = rest;
  apply(true);
  return true;
}
/** The pointer's own events on the panel: up / lost capture ends a drag, cancel calls it off. */
export function pointerEnd(e: PointerEvent, cancelled: boolean): void {
  if (!grab || e.pointerId !== grab.id) return;
  if (cancelled) cancel(); else stop();
}
/** The grip's keys (lib.d pipGeoKey): arrows move the free edge, Shift+arrows the window, Home all back. Esc goes on to the panel. */
export function keyDown(e: KeyboardEvent): void {
  if (!shownWindow() || grab) return;
  const k = L().pipGeoKey(e, rest);
  if (!k) return;
  e.preventDefault();
  if (k === "reset") { set({}, true); return; }
  set(L().pipGeoDrag({ rect: rectOf(dom!.box), geo: rest }, k.kind, k.dx, k.dy, view()), true);
}
/** A double click: on the grip the default size (the place kept), on the head (not its buttons) back in place. */
export function dbl(e: MouseEvent): void {
  if (!shownWindow() || grab) return;
  const t = e.target as Element;
  if (t.closest(".pip-grip")) set(rest.ax ? { x: rest.x, y: rest.y, ax: rest.ax, ay: rest.ay } : {}, true);
  else if (t.closest(".pip-head") && !t.closest("button, a, input, textarea, select")) dock();
}
/** Back in its place (docked bottom-right), the size kept: the head's double click and #pip-dock. */
export function dock(): void {
  if (!shownWindow()) return;
  const g: Geo = {};
  if (rest.w) g.w = rest.w;
  if (rest.h) g.h = rest.h;
  set(g, true);
}
/** Whether a handle is held (Esc then calls the drag off). */
export const dragging = (): boolean => !!grab;
/** The panel's nodes while it is drawn (null: gone). */
export function bind(d: GeoDom | null): void { dom = d; }

/** At the first open (actions.ts): the stylesheets, the stored values drawn, the listeners. */
export function geoStart(isWindow: () => boolean): void {
  windowShown = isWindow;
  write = sheets();
  rest = live = L().pipGeoRead(pipGet("local", PIP_GEO_KEY), null);
  apply(true);
  const onResize = legacy().onViewportResize as ((f: () => void) => void) | undefined;
  onResize?.(stop); // (Stage 4.8g: only a resize that changed the window's size, app.js D241)
  onResize?.(() => { if (riseObs) riseFrame(); }); // (Stage 5.0s: the composer's top moves with the viewport's height)
  // another tab moved or resized it (null: that tab cleared its storage); ignored while this tab holds a handle (its commit wins)
  addEventListener("storage", (e) => {
    if ((e.key !== PIP_GEO_KEY && e.key !== null) || grab) return;
    set(L().pipGeoRead(pipGet("local", PIP_GEO_KEY), null), false);
  });
}
/** Test only: the stylesheet writers (a test records them), the window form or not, and this module's state from `start`. */
export function geoTest(w: typeof write | null, start: Geo = {}, isWindow?: () => boolean): void {
  if (w) write = w;
  if (isWindow) windowShown = isWindow;
  rest = live = start;
  grab = null;
  queued = 0;
  rise = null;
}
/** Test only: what is kept and what is drawn. */
export const geoNow = () => ({ rest, live, grab });
