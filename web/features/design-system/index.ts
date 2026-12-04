// The design canvas's System view (Stage 4.2d, D201; React since Stage 8.3k): an island the canvas (app.d/design.js,
// vanilla until its own move) mounts in the board's place (island "designSystem", props {sid, on}; its view a lazy
// chunk). No registrations of its own: the canvas's (state 181, relocalize 281, …) draw it again, and it calls these
// through bridgeCall: dssLoad (with the design list), dssReset (a new canvas), dssSystem / dssSysState (what the
// picker, the title and window.__piayn read), dssOptions (the picker's rows), dssClear (leaving the view: its sheet
// emptied), dssForget (a deleted session's memory).
import { createElement, lazy, Suspense } from "react";
import { provide, registerIsland } from "../../core/bridge.ts";
import { dssClear, dssForget, dssLoad, dssOptions, dssReset, dssSystem, sysStateFor } from "./store.ts";

const View = lazy(() => import("./View.tsx"));

registerIsland("designSystem", (p: { sid: string; on: boolean }) => createElement(Suspense, { fallback: null }, createElement(View, p)));
provide("dssLoad", dssLoad);
provide("dssReset", dssReset);
provide("dssSystem", dssSystem);
provide("dssSysState", (sid: string) => sysStateFor(sid) ?? null);
provide("dssOptions", dssOptions);
provide("dssClear", dssClear);
provide("dssForget", dssForget);
