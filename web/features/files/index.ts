// The Files tile (Stage 3.1d; React since Stage 8.3f): the open session's folder as a tree with "Go to file". Not a
// modal: an `aside` inside #app (made here at the end of #app, as app.d/files.js made it), docked on the right on wide
// screens, a full-screen sheet on phones. Registers on the vanilla hub at app.d/files.js's orders: state 101 (a run's
// end lists the open tree again), sessionOpen 65, sessionClose 155, sessionForget 50, the launcher 45, the session ⋯
// menu 55, the project header menu 17, the overlay "files" (login 65, settings 30, open:settings 40); Alt+E opens and
// closes it. What the vanilla page calls through bridgeCall: filesOpen, filesClose (panels.js's
// panels put back, window.__piayn).
import { overlay } from "../../core/layers.ts";
import { hostPart } from "../../core/places.tsx";
import { expose } from "../../core/test-window.ts";
import { entry } from "../../core/entries.ts";
import { t } from "../../core/i18n.ts";
import { onClose, onForget, onOpen, onState } from "../../core/lifecycle.ts";
import { stores } from "../../core/store.ts";
import { FilesHost } from "./FilesHost.tsx";
import { closeFiles, files, filesAfterRun, filesSessionClose, filesSessionForget, filesSessionOpen, openFiles } from "./store.ts";
import { page } from "../../core/page-ref.ts";
import { isTyping } from "../../lib/core-ui.ts";
import { filesShortcut } from "../../lib/files-first.ts";

// (Stage 8.9g, D438) the tile at #app's end (place app.end, after ctx's panel 10)
hostPart("app.end", { tag: "aside", id: "files", className: "files", hidden: true, role: "dialog", "aria-labelledby": "ft-title" }, FilesHost, { order: 20 });
expose("filesOpen", openFiles); // (window.__piayn.openFiles / closeFiles)
expose("filesClose", closeFiles);

type Menu = { item: (o: Record<string, unknown>) => void };
type Launcher = { act: (label: string, icon: string, run: () => void, more: object) => void };
const cur = () => page.currentSession() ?? "";
const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

if (page.has("on")) {
  onState(101, filesAfterRun);
  onOpen(65, filesSessionOpen);
  onClose(155, filesSessionClose);
  onForget(50, filesSessionForget);
  entry("launcher", 45, (L: Launcher) => { if (cur()) L.act(t("files.open"), "folder", () => { page.leaveSettings(); openFiles(); }, { keys: "Alt E", keywords: "files tree browse go to file" }); });
  entry("sessionMenu", 55, (menu: Menu, s: { id: string }) => menu.item({ act: "files", icon: "folder", label: "files.open", hidden: s.id !== cur(), run: () => openFiles() })); // (the open session's folder)
  entry("headMenu", 17, (menu: Menu, p: { id: string }) => menu.item({ act: "files", icon: "folder", label: "files.open", hidden: !cur() || page.currentProjectId() !== p.id, run: () => openFiles() })); // (when the open session is in this project)
  overlay("files", () => closeFiles(false), { login: 65, settings: 30, "open:settings": 40 });
  // Alt+E (lib filesShortcut): opens the tile, or closes it when open; nothing behind a modal or the folder picker
  addEventListener("keydown", (e) => {
    const app = document.getElementById("app");
    if (!app || app.hidden || app.inert || page.pickerOpen() || e.defaultPrevented) return;
    if (!filesShortcut(e, { mac: isMac, typing: isTyping(e.target), altGraph: !!(e.getModifierState && e.getModifierState("AltGraph")) })) return;
    if (files.getState().open) { e.preventDefault(); closeFiles(true); return; }
    if (!cur() || stores().ui.getState().page === "settings") return;
    e.preventDefault();
    openFiles();
  });
}
