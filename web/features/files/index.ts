// The Files tile (Stage 3.1d; React since Stage 8.3f): the open session's folder as a tree with "Go to file". Not a
// modal: an `aside` inside #app (made here at the end of #app, as app.d/files.js made it), docked on the right on wide
// screens, a full-screen sheet on phones. Registers on the vanilla hub at app.d/files.js's orders: state 101 (a run's
// end lists the open tree again), sessionOpen 65, sessionClose 155, sessionForget 50, the launcher 45, the session ⋯
// menu 55, the project header menu 17, the overlay "files" (login 65, settings 30, open:settings 40); Alt+E opens and
// closes it. What the vanilla page calls through bridgeCall (app.d/file-paths.js): filesOpen, filesClose (panels.js's
// panels put back, window.__piayn).
import { mount, overlay, provide, registerIsland } from "../../core/bridge.ts";
import { entry } from "../../core/entries.ts";
import { legacy, pageLib } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";
import { onClose, onForget, onOpen, onState } from "../../core/lifecycle.ts";
import { stores } from "../../core/store.ts";
import { FilesHost } from "./FilesHost.tsx";
import { closeFiles, files, filesAfterRun, filesSessionClose, filesSessionForget, filesSessionOpen, openFiles } from "./store.ts";

registerIsland("files", FilesHost);
provide("filesOpen", openFiles);
provide("filesClose", closeFiles);
provide("files", files);

type Menu = { item: (o: Record<string, unknown>) => void };
type Launcher = { act: (label: string, icon: string, run: () => void, more: object) => void };
type Lent = { on?: unknown; currentSession?: () => string; currentProjectId?: () => string; leaveSettings?: () => void; pickerOpen?: () => boolean };
const lent = () => legacy() as Lent;
const cur = () => lent().currentSession?.() ?? "";
const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

if (typeof document !== "undefined") {
  const app = document.getElementById("app");
  if (app) {
    const host = document.createElement("aside");
    host.id = "files";
    host.className = "files";
    host.hidden = true;
    host.setAttribute("role", "dialog");
    host.setAttribute("aria-labelledby", "ft-title");
    app.append(host);
    mount(host, "files", { host });
  }
}

if (lent().on) {
  onState(101, filesAfterRun);
  onOpen(65, filesSessionOpen);
  onClose(155, filesSessionClose);
  onForget(50, filesSessionForget);
  entry("launcher", 45, (L: Launcher) => { if (cur()) L.act(t("files.open"), "folder", () => { lent().leaveSettings?.(); openFiles(); }, { keys: "Alt E", keywords: "files tree browse go to file" }); });
  entry("sessionMenu", 55, (menu: Menu, s: { id: string }) => menu.item({ act: "files", icon: "folder", label: "files.open", hidden: s.id !== cur(), run: () => openFiles() })); // (the open session's folder)
  entry("headMenu", 17, (menu: Menu, p: { id: string }) => menu.item({ act: "files", icon: "folder", label: "files.open", hidden: !cur() || lent().currentProjectId?.() !== p.id, run: () => openFiles() })); // (when the open session is in this project)
  overlay("files", () => closeFiles(false), { login: 65, settings: 30, "open:settings": 40 });
  // Alt+E (lib filesShortcut): opens the tile, or closes it when open; nothing behind a modal or the folder picker
  addEventListener("keydown", (e) => {
    const app = document.getElementById("app");
    if (!app || app.hidden || app.inert || lent().pickerOpen?.() || e.defaultPrevented) return;
    const L = pageLib();
    if (!L.filesShortcut(e, { mac: isMac, typing: L.isTyping(e.target), altGraph: !!(e.getModifierState && e.getModifierState("AltGraph")) })) return;
    if (files.getState().open) { e.preventDefault(); closeFiles(true); return; }
    if (!cur() || stores().ui.getState().page === "settings") return;
    e.preventDefault();
    openFiles();
  });
}
