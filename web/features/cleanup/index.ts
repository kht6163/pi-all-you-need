// What deleting loses with a worktree and the archived sessions' cleanup (Stage 6.0k, D333; 6.0l, D334; React since
// Stage 8.2j, D418). Registers: the delete confirmation's lines (hook deleteConfirm 6), the project delete's look for
// settings-projects.js (bridgeCall cleanupProjectAsk / cleanupSoon / cleanupProjectLines), the sheet (#cu-sheet, its
// inside a lazy chunk) with its layer's occasions, and its ways in: Settings > Projects' card under the project list
// (a part of slot settingsProjects at 26 since 8.5k) and the launcher (86).
import { createElement } from "react";
import { hook } from "../../core/hub.ts";
import { overlay } from "../../core/layers.ts";
import { part } from "../../core/places.tsx";
import { expose } from "../../core/test-window.ts";
import { contribute } from "../../core/slots.ts";
import { entry } from "../../core/entries.ts";
import { t } from "../../core/i18n.ts";
import { CleanupCard } from "./CleanupCard.tsx";
import { CleanupSheet } from "./CleanupSheet.tsx";
import { cleanupDeleteLines, cleanupProjectAsk, cleanupProjectLines, cleanupSoon } from "./lines.ts";
import { closeCleanup, openCleanup } from "./store.ts";
import { page } from "../../core/page-ref.ts";

part("layers", CleanupSheet, { order: 40 }); // (Stage 8.9g, D438)
// (bridge period: web/features/projects reads these from PiaynBridge.provided until it imports ./lines.ts, S1e)
expose("cleanupProjectAsk", cleanupProjectAsk);
expose("cleanupSoon", cleanupSoon);
expose("cleanupProjectLines", cleanupProjectLines);

/** Settings > Projects: the card under the project list (a slot part of the tab since Stage 8.5k). */
function CuCardPart() {
  return createElement("section", { id: "cu-card", className: "card st-card cu-card", "aria-labelledby": "cu-card-title" }, createElement(CleanupCard));
}
contribute("settingsProjects", { order: 26, Component: CuCardPart });

if (page.has("on")) {
  hook("deleteConfirm", 6, cleanupDeleteLines);
  entry("launcher", 86, (L: { act: (label: string, icon: string, run: () => void, more: object) => void }) => L.act(t("cleanup.title"), "archive", () => { page.leaveSettings(); openCleanup(); }, { keywords: "clean up cleanup archived sessions worktrees delete disk space" }));
  overlay("cleanup", () => closeCleanup(), { login: 86, hashchange: 46, "open:overlay": 46, "open:launcher": 56, "open:settings": 56, settings: 66 });
}
