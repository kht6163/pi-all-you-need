// The agent map pane's inside (Stage 12.0c, D610; was the sheet's frame, Stage 11.9y): #amap-map shown while open, its
// edge (a separator: dragged, or ← → keys) and the map (Body.tsx). On a desktop (900 px and up) it is #app's column
// between the conversation and the right panel (#aside): #app.amap-on and its widths --amap-col (the column: the pane,
// its gap, an open right panel's room) and --amap-r (the pane's right margin), set here on each change of the window,
// the sidebar, the right panel or the pane's width. The rule for three: the pane is the width the person gave it
// (this browser's) within the room the conversation leaves (at least MAIN_MIN beside it), never under MAP_MIN; with
// the right panel open and no room for the conversation, the pane and the panel each at their least, the one opened
// earlier closes. Esc in it, or its Close, closes it, the focus back to where it was opened from; the pane's measured
// width picks the graph or the list (store pw).
// (Stage 12.0d, D611) Under 900 px it is the map screen: the top bar stays (its switch, Toggle.tsx MapSwitch), the pane
// takes the log's and the composer's place (#app.amap-phone: they are hidden, out of the focus order), an open right
// panel (the overview's sheet) closes, and it is one step of history: Back returns to the conversation.
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type PointerEvent } from "react";
import { useT } from "../../core/i18n.ts";
import { useLayer } from "../../core/layers.ts";
import { useStore } from "../../core/store.ts";
import { asideOpen, closeAside, subscribeAside } from "../aside/aside.ts";
import { AgBody } from "./Body.tsx";
import { agm, closeAgentMap } from "./store.ts";
import { MAIN_MIN, MAP_MIN, desktop, hideAgentMap, mapWidth, setMapWidth, subWide } from "./auto.ts";
export { MapSwitch, MapToggle } from "./Toggle.tsx";

const STEP = 16;

/** The room beside the conversation: the pane's most (px; under MAP_MIN: no room for both) and an open right panel's room. */
function room(): { max: number; aside: number } {
  const app = document.getElementById("app"), main = app?.querySelector<HTMLElement>(".main");
  if (!app || !main) return { max: Infinity, aside: 0 };
  const panel = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--panel-w")) || 320;
  const aside = asideOpen() !== null ? Math.min(panel, window.innerWidth - 16) + 16 : 0;
  const left = main.getBoundingClientRect().left - app.getBoundingClientRect().left;
  return { max: Math.floor(app.clientWidth - left - aside - 8 - MAIN_MIN), aside };
}

export function AgPane({ host }: { host: HTMLElement }) {
  const t = useT();
  const open = useStore(agm, (s) => s.open), focus = useStore(agm, (s) => s.focus), seq = useStore(agm, (s) => s.seq);
  const side = useSyncExternalStore(subscribeAside, asideOpen);
  const wide = useSyncExternalStore(subWide, desktop, () => true);
  const [w, setW] = useState(mapWidth);
  const [max, setMax] = useState(Infinity);
  const later = useRef<"map" | "aside">("map"), was = useRef<{ side: string | null; open: boolean }>({ side, open: false }), want = useRef(w);

  // the column's widths on #app (a desktop), checked on each change
  const fit = () => {
    const app = document.getElementById("app");
    if (!app) return;
    const on = open && wide;
    app.classList.toggle("amap-on", on);
    app.classList.toggle("amap-phone", open && !wide);
    if (!on) { app.classList.remove("amap-beside"); app.style.removeProperty("--amap-col"); app.style.removeProperty("--amap-r"); return; }
    const r = room();
    if (r.aside && r.max < MAP_MIN) { if (later.current === "map") closeAside(); else hideAgentMap(); return; }
    const now = Math.max(MAP_MIN, Math.min(want.current, r.max));
    app.classList.toggle("amap-beside", r.aside > 0);
    app.style.setProperty("--amap-col", `${now + 8 + r.aside}px`);
    app.style.setProperty("--amap-r", `${r.aside + 8}px`);
    setW(now);
    setMax(Math.max(MAP_MIN, r.max));
  };
  useLayoutEffect(() => {
    // which of the pane and the right panel opened later (the other closes when both do not fit)
    if (open && !was.current.open) later.current = "map";
    else if (open && side !== null && was.current.side === null) later.current = "aside";
    // a phone: the map screen in place of the conversation — the overview's sheet (from its Map) closes
    if (open && !wide && side !== null && !was.current.open) closeAside();
    was.current = { side, open };
    host.hidden = !open;
    host.tabIndex = -1;
    fit();
  }, [open, wide, side]);
  useEffect(() => {
    if (!open || typeof ResizeObserver !== "function") return;
    const app = document.getElementById("app"), main = app?.querySelector(".main");
    let last = "";
    const ro = new ResizeObserver(() => {
      const k = `${app?.clientWidth} ${main?.getBoundingClientRect().left}`;
      if (k !== last) { last = k; fit(); }
    });
    if (app) ro.observe(app);
    if (main) ro.observe(main);
    const pane = new ResizeObserver(() => { const pw = Math.round(host.getBoundingClientRect().width); if (pw && pw !== agm.getState().pw) agm.setState({ pw }); });
    pane.observe(host);
    return () => { ro.disconnect(); pane.disconnect(); };
  }, [open, wide, side]);
  // a phone's map screen: one step of history (Back: the conversation again, the focus where it was opened from)
  useLayer(open && !wide, "agent-map", () => closeAgentMap(true));
  useEffect(() => () => { const app = document.getElementById("app"); app?.classList.remove("amap-on", "amap-beside", "amap-phone"); app?.style.removeProperty("--amap-col"); app?.style.removeProperty("--amap-r"); }, []);
  // opened by a person: the focus into it (an automatic opening leaves it where it is)
  useLayoutEffect(() => { if (open && focus) host.focus({ preventScroll: true }); }, [open, seq]);
  useEffect(() => {
    const key = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); closeAgentMap(true); } };
    host.addEventListener("keydown", key);
    return () => host.removeEventListener("keydown", key);
  }, [host]);

  const size = (n: number, keep: boolean) => {
    want.current = Math.max(MAP_MIN, Math.min(n, max));
    fit();
    if (keep) setMapWidth(want.current);
  };
  const drag = useRef<{ x: number; w: number } | null>(null);
  const down = (e: PointerEvent<HTMLDivElement>) => { drag.current = { x: e.clientX, w }; e.currentTarget.setPointerCapture?.(e.pointerId); e.preventDefault(); };
  const move = (e: PointerEvent<HTMLDivElement>) => { if (drag.current) size(drag.current.w + drag.current.x - e.clientX, false); };
  const up = () => { if (drag.current) { drag.current = null; setMapWidth(want.current); } };
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    const n = e.key === "ArrowLeft" ? w + STEP : e.key === "ArrowRight" ? w - STEP : e.key === "Home" ? MAP_MIN : e.key === "End" ? max : NaN;
    if (Number.isNaN(n)) return;
    e.preventDefault();
    size(n, true);
  };
  if (!open) return null;
  return (
    <>
      {wide ? (
        <div className="amap-sep" role="separator" tabIndex={0} aria-orientation="vertical" aria-controls="amap-map" aria-label={t("ag.resize")}
          aria-valuenow={w} aria-valuemin={MAP_MIN} aria-valuemax={Number.isFinite(max) ? max : undefined}
          onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onKeyDown={keys} />
      ) : null}
      <AgBody />
    </>
  );
}
