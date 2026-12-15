// The session's context as React (Stage 8.7e; design 8.5 §4.4 C2): the context dialog (#ctx-dialog: ./dialog.ts,
// ./Dialog.tsx), its instructions / compact / reset flows (./flows.ts), the top bar's usage meter (#meter) and what fills
// the context (./panel.ts, ./Panel.tsx — since Stage 10.4k, D501, drawn in the session overview: no panel of its own).
// Were app.d/ctx-dialog.js, app.d/context-panel.js and app.js's renderMeter. The meter is drawn at once
// (mountComponentNow); the dialog and the breakdown are lazy chunks, drawn at their first showing. app.js's
// openCtxDialog, renderCtxDialog, closeCtxDialog, cxFailed, CX_MAX, editInstructions, runCompact, runReset are one-line
// adapters to what is provided here (app.d/commands.js, PiP, plan, session tags and the fork menu call them as before).
// The hooks keep their numbers: sessionMenu 80 / 120 / 130, launcher 60, state 160 (watchCompaction) and 191 (the
// breakdown's reread); the overlay "ctx-dialog" its. Gone: sessionOpen 191, sessionClose 186 and the overlay "cxp"
// (Stage 10.4k, D501: the overview's body starts and stops the reads), relocalize 200
// and 291 (useT), the meter's state 120 / sessionOpen 160 / sessionClose 120 and the instructions chip's state 130 /
// sessionOpen 170 / sessionClose 130 (they follow the session store).
import { createElement, type ComponentType } from "react";
import type { StoreApi } from "zustand/vanilla";
import { overlay } from "../../core/layers.ts";
import { part } from "../../core/places.tsx";
import { lazyPart } from "../../core/lazy-part.tsx";
import { fill } from "../../core/ports.ts";
import { entry } from "../../core/entries.ts";
import { onState } from "../../core/lifecycle.ts";
import { t } from "../../core/i18n.ts";
import { stores, useStore } from "../../core/store.ts";
// (Stage 10.9c) the dialog, the flows and the breakdown are lazy chunks: ./late.ts is their first-chunk side
import { closeCtxDialog, compactDialog, ctxDialogDrawn, ctxKeys, cxFailed, editInstructions, openCtxDialog, panelState, renderCtxDialog, resetDialog, runCompact, runReset, stopCompaction, watchCompaction } from "./late.ts";
import { Meter } from "./Meter.tsx";
import { page } from "../../core/page-ref.ts";

fill({ closeCtxDialog, compactDialog, cxFailed, editInstructions, openCtxDialog, renderCtxDialog, resetDialog, runCompact, runReset, stopCompaction });

/** (Stage 8.9f, D438; design 8.9 S1 §2.5) A part that draws what its chunk gave once it came (nothing before the first opening). */
const drawnPart = (s: StoreApi<{ C: ComponentType | null }>) => function Drawn() {
  const C = useStore(s, (v) => v.C);
  return C ? createElement(C) : null;
};

type Menu = { item(o: object): void };
const current = () => stores().session.getState().sid;

if (typeof document !== "undefined" && page.has("on")) {
  const box = document.getElementById("ctx-dialog");
  if (box) box.addEventListener("keydown", ctxKeys); // (its inside: ./Dialog.tsx, a lazy chunk drawn at the first opening)
  // (Stage 8.9f, D438) the frame's #meter and #ctx-dialog
  part("meter", Meter, { props: () => ({}) });
  // (Stage 12.4o) the same gauge at the composer row's right end (the top one stays)
  part("composer.rowEnd", lazyPart(() => import("./ComposerMeter.tsx").then((m) => m.ComposerMeter)), { order: 10 });
  part("ctx-dialog", drawnPart(ctxDialogDrawn), { props: () => ({}) });
  // (Stage 9.9a, D464) the meter's click opens the session overview (web/features/overview), which draws what fills the
  // context under its context row (Stage 10.4k, D501)
  // the instructions chip (the session's own instructions are set): shown from the live state, opens the editor
  const chip = document.getElementById("instr-chip");
  if (chip) {
    const sync = () => { const s = stores().session.getState(); chip.hidden = !(s.sid && s.state && s.state.instructions); };
    stores().session.subscribe(sync);
    sync();
    chip.onclick = () => { const id = current(); if (id) void editInstructions(id); };
  }

  entry("sessionMenu", 80, (menu: Menu, s: { top?: boolean }) => menu.item({ act: "instructions", icon: "file", label: "menu.instructions", hidden: !!s?.top, run: (s: { id: string }) => { void editInstructions(s.id); } }));
  entry("sessionMenu", 120, (menu: Menu) => menu.item({ act: "compact", icon: "shrink", label: "menu.compact", run: (s: { id: string }) => compactDialog(s.id) }));
  entry("sessionMenu", 130, (menu: Menu) => menu.item({ act: "reset", icon: "rotate-ccw", label: "menu.reset", run: (s: { id: string }) => resetDialog(s.id) }));
  entry("launcher", 60, (Lr: { act: (label: string, icon: string, run: () => void) => void }) => { const id = current(); if (id) Lr.act(t("menu.instructions"), "file", () => { page.leaveSettings(); void editInstructions(id); }); });
  onState(160, watchCompaction);
  onState(191, (state: unknown) => panelState?.(state));
  overlay("ctx-dialog", closeCtxDialog, { login: 30 });
}
