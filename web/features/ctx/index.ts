// The session's context as React (Stage 8.7e; design 8.5 §4.4 C2): the context dialog (#ctx-dialog: ./dialog.ts,
// ./Dialog.tsx), its instructions / compact / reset flows (./flows.ts), the top bar's usage meter (#meter) and its
// context panel (#cxp in #app: ./panel.ts, ./Panel.tsx). Were app.d/ctx-dialog.js, app.d/context-panel.js and app.js's
// renderMeter. The meter is drawn at once (mountComponentNow); the dialog and the panel are lazy chunks, drawn at their
// first opening (each shows once drawn). app.js's
// openCtxDialog, renderCtxDialog, closeCtxDialog, cxFailed, CX_MAX, editInstructions, runCompact, runReset are one-line
// adapters to what is provided here (app.d/commands.js, PiP, plan, session tags and the fork menu call them as before).
// The hooks keep their numbers: sessionMenu 80 / 120 / 130, launcher 60, state 160 (watchCompaction) and 191 (the
// panel's reread), sessionOpen 191, sessionClose 186; the overlays "ctx-dialog" and "cxp" theirs. Gone: relocalize 200
// and 291 (useT), the meter's state 120 / sessionOpen 160 / sessionClose 120 and the instructions chip's state 130 /
// sessionOpen 170 / sessionClose 130 (they follow the session store).
import { mountComponentNow, overlay, provide } from "../../core/bridge.ts";
import { entry } from "../../core/entries.ts";
import { legacy } from "../../core/globals.ts";
import { onClose, onOpen, onState } from "../../core/lifecycle.ts";
import { t } from "../../core/i18n.ts";
import { stores } from "../../core/store.ts";
import { closeCtxDialog, CX_MAX, ctxKeys, cxFailed, openCtxDialog, renderCtxDialog } from "./dialog.ts";
import { compactDialog, editInstructions, resetDialog, runCompact, runReset, stopCompaction, watchCompaction } from "./flows.ts";
import { closeCtxPanel, ctxPanelState, openCtxPanel } from "./panel.ts";
import { Meter } from "./Meter.tsx";

provide("openCtxDialog", openCtxDialog);
provide("closeCtxDialog", closeCtxDialog);
provide("renderCtxDialog", renderCtxDialog);
provide("cxFailed", cxFailed);
provide("cxMax", CX_MAX);
provide("editInstructions", editInstructions);
provide("compactDialog", compactDialog);
provide("resetDialog", resetDialog);
provide("runCompact", runCompact);
provide("runReset", runReset);
provide("stopCompaction", stopCompaction);
provide("openCtxPanel", openCtxPanel);

type Menu = { item(o: object): void };
const current = () => stores().session.getState().sid;

if (typeof document !== "undefined" && legacy().on) {
  const box = document.getElementById("ctx-dialog");
  if (box) box.addEventListener("keydown", ctxKeys); // (its inside: ./Dialog.tsx, a lazy chunk drawn at the first opening)
  const meter = document.getElementById("meter");
  if (meter) { mountComponentNow(meter, Meter); meter.onclick = () => { const id = current(); if (id) openCtxPanel(id); }; }
  const app = document.getElementById("app");
  if (app && !document.getElementById("cxp")) {
    const w = document.createElement("div");
    w.className = "cxp-wrap";
    w.id = "cxp";
    w.hidden = true;
    app.append(w); // (its inside: ./Panel.tsx, a lazy chunk drawn at the first opening)
  }
  // the instructions chip (the session's own instructions are set): shown from the live state, opens the editor
  const chip = document.getElementById("instr-chip");
  if (chip) {
    const sync = () => { const s = stores().session.getState(); chip.hidden = !(s.sid && s.state && s.state.instructions); };
    stores().session.subscribe(sync);
    sync();
    chip.onclick = () => { const id = current(); if (id) void editInstructions(id); };
  }

  entry("sessionMenu", 80, (menu: Menu) => menu.item({ act: "instructions", icon: "file", label: "menu.instructions", run: (s: { id: string }) => { void editInstructions(s.id); } }));
  entry("sessionMenu", 120, (menu: Menu) => menu.item({ act: "compact", icon: "shrink", label: "menu.compact", run: (s: { id: string }) => compactDialog(s.id) }));
  entry("sessionMenu", 130, (menu: Menu) => menu.item({ act: "reset", icon: "rotate-ccw", label: "menu.reset", run: (s: { id: string }) => resetDialog(s.id) }));
  entry("launcher", 60, (Lr: { act: (label: string, icon: string, run: () => void) => void }) => { const id = current(); if (id) Lr.act(t("menu.instructions"), "file", () => { (legacy() as any).leaveSettings?.(); void editInstructions(id); }); });
  onState(160, watchCompaction);
  onState(191, ctxPanelState);
  onOpen(191, () => closeCtxPanel(false));
  onClose(186, () => closeCtxPanel(false));
  overlay("ctx-dialog", closeCtxDialog, { login: 30 });
  overlay("cxp", () => closeCtxPanel(false), { login: 81, hashchange: 41, settings: 51, "open:menu": 21, "open:overlay": 41, "open:ctx-dialog": 41, "open:launcher": 41, "open:picker": 41, "open:settings": 61 });
}
