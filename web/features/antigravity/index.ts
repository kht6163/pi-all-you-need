// Antigravity (D451; design .wt/notes/9.5/design-agy.md §6.2): the registrations only.
// (Stage 9.5m) The run view: its sheet in the layers place (14; drawn once its lazy chunk was asked for: ./open.ts
// gate), the session stream's `bg-output` (154: the open run printed, its steps read again) and `open` (164: events may
// have been missed), the session's close (174), the overlay "agy-run" (login 84, hashchange 54, open:overlay 54,
// open:launcher 64, open:settings 54, settings 64), and openAgyRun for window.__piayn. Everything else is the chunk's
// (./RunSheet.tsx).
// (Stage 9.5l) The settings sheet in the layers place (4; drawn once its lazy chunk was asked for: ./set-open.ts gate),
// and, from the same chunk (fetched the first time one of them is needed): the Settings button on the switch's card of
// Settings > Extensions (extCard 14: a host here, filled by the chunk), the run card on an antigravity call's tool card
// (toolCard 54) and the session state's waiting cards (state 204: the chunk is fetched only once a state has one); the
// overlay "agy-settings" (login 94, hashchange 64, open:overlay 64, open:launcher 74, settings 74), and
// openAgySettings for window.__piayn.
import { createElement, lazy, Suspense } from "react";
import { hook } from "../../core/hub.ts";
import { sse } from "../../core/sse.ts";
import { overlay } from "../../core/layers.ts";
import { part } from "../../core/places.tsx";
import { expose } from "../../core/test-window.ts";
import { onClose, onState } from "../../core/lifecycle.ts";
import { useStore } from "../../core/store.ts";
import { page } from "../../core/page-ref.ts";
import { gate, loadRun, openAgyRun, runMod } from "./open.ts";
import { loadSet, openAgySettings, setGate, setMod } from "./set-open.ts";

const Sheet = lazy(() => loadRun().then((m) => ({ default: m.AgyRunSheet })));
const AgyRunLayer = () => (useStore(gate, (g) => g.on) ? createElement(Suspense, { fallback: null }, createElement(Sheet)) : null);
part("layers", AgyRunLayer, { order: 14 });
expose("openAgyRun", openAgyRun);
const SetSheet = lazy(() => loadSet().then((m) => ({ default: m.AgySettingsSheet })));
const AgySetLayer = () => (useStore(setGate, (g) => g.on) ? createElement(Suspense, { fallback: null }, createElement(SetSheet)) : null);
part("layers", AgySetLayer, { order: 4 });
expose("openAgySettings", openAgySettings);
if (page.has("on")) {
  sse("bg-output", (ev) => runMod()?.onOutput(ev), 154, "session");
  sse("open", () => runMod()?.onReopen(), 164, "session");
  onClose(174, () => runMod()?.closeRun());
  overlay("agy-run", () => runMod()?.closeRun(), { login: 84, hashchange: 54, "open:overlay": 54, "open:launcher": 64, "open:settings": 54, settings: 64 });
  hook("extCard", 14, (row: { id: string }, card: HTMLElement) => {
    if (row.id !== "antigravity") return;
    const host = document.createElement("div");
    host.className = "agy-ext";
    card.append(host);
    void loadSet().then((m) => m.extCard(host));
  });
  hook("toolCard", 54, (n: HTMLElement, item: { name?: string }, body: HTMLElement) => { if (item.name === "antigravity") void loadSet().then((m) => m.toolCard(n, item, body)); });
  let asked = false; // (a state had cards: every later one goes to the chunk, in order)
  onState(204, (s: any) => { if (asked || s?.agyAsks?.length) { asked = true; void loadSet().then((m) => m.asksState(s)); } });
  overlay("agy-settings", () => setMod()?.closeSettings(), { login: 94, hashchange: 64, "open:overlay": 64, "open:launcher": 74, settings: 74 });
}
