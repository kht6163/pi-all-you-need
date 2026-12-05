// Antigravity (Stage 9.5m, D451; design .wt/notes/9.5/design-agy.md §6.2): the run view's registrations only — its
// sheet in the layers place (14; drawn once its lazy chunk was asked for: ./open.ts gate), the session stream's
// `bg-output` (154: the open run printed, its steps read again) and `open` (164: events may have been missed), the
// session's close (174), the overlay "agy-run" (login 84, hashchange 54, open:overlay 54, open:launcher 64,
// open:settings 54, settings 64), and openAgyRun for window.__piayn. Everything else is the chunk's (./RunSheet.tsx).
import { createElement, lazy, Suspense } from "react";
import { sse } from "../../core/sse.ts";
import { overlay } from "../../core/layers.ts";
import { part } from "../../core/places.tsx";
import { expose } from "../../core/test-window.ts";
import { onClose } from "../../core/lifecycle.ts";
import { useStore } from "../../core/store.ts";
import { page } from "../../core/page-ref.ts";
import { gate, loadRun, openAgyRun, runMod } from "./open.ts";

const Sheet = lazy(() => loadRun().then((m) => ({ default: m.AgyRunSheet })));
const AgyRunLayer = () => (useStore(gate, (g) => g.on) ? createElement(Suspense, { fallback: null }, createElement(Sheet)) : null);
part("layers", AgyRunLayer, { order: 14 });
expose("openAgyRun", openAgyRun);
if (page.has("on")) {
  sse("bg-output", (ev) => runMod()?.onOutput(ev), 154, "session");
  sse("open", () => runMod()?.onReopen(), 164, "session");
  onClose(174, () => runMod()?.closeRun());
  overlay("agy-run", () => runMod()?.closeRun(), { login: 84, hashchange: 54, "open:overlay": 54, "open:launcher": 64, "open:settings": 54, settings: 64 });
}
