// What deleting loses with a worktree and the archived sessions' cleanup (Stage 6.0k, D333; 6.0l, D334; React since
// Stage 8.2j, D418). Registers: the delete confirmation's lines (hook deleteConfirm 6), the project delete's look for
// settings-projects.js (bridgeCall cleanupProjectAsk / cleanupSoon / cleanupProjectLines), the sheet (#cu-sheet, its
// inside a lazy chunk) with its layer's occasions, and its ways in: Settings > Projects' card under the project list
// (hook settingsTab 26) and the launcher (86).
import { createElement } from "react";
import { hook, mount, overlay, provide, registerIsland } from "../../core/bridge.ts";
import { entry } from "../../core/entries.ts";
import { legacy } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";
import { sheetIsland } from "../../core/sheet.tsx";
import { CleanupCard } from "./CleanupCard.tsx";
import { CleanupSheet } from "./CleanupSheet.tsx";
import { cleanupDeleteLines, cleanupProjectAsk, cleanupProjectLines, cleanupSoon } from "./lines.ts";
import { closeCleanup, openCleanup } from "./store.ts";

sheetIsland("cleanup", () => createElement(CleanupSheet));
registerIsland("cleanupCard", CleanupCard);
provide("cleanupProjectAsk", cleanupProjectAsk);
provide("cleanupSoon", cleanupSoon);
provide("cleanupProjectLines", cleanupProjectLines);
provide("openCleanup", openCleanup);

/** Settings > Projects: the card under the project list (once; kept while it is there). */
function cuCard(tab: string): void {
  if (tab !== "projects" || document.getElementById("cu-card")) return;
  const list = document.getElementById("sp-list");
  if (!list || !list.parentNode) return;
  const card = document.createElement("section");
  card.id = "cu-card";
  card.className = "card st-card cu-card";
  card.setAttribute("aria-labelledby", "cu-card-title");
  list.after(card);
  mount(card, "cleanupCard");
}

if (legacy().on) {
  hook("deleteConfirm", 6, cleanupDeleteLines);
  hook("settingsTab", 26, cuCard);
  entry("launcher", 86, (L: { act: (label: string, icon: string, run: () => void, more: object) => void }) => L.act(t("cleanup.title"), "archive", () => { (legacy().leaveSettings as () => void)?.(); openCleanup(); }, { keywords: "clean up cleanup archived sessions worktrees delete disk space" }));
  overlay("cleanup", () => closeCleanup(), { login: 86, hashchange: 46, "open:overlay": 46, "open:launcher": 56, "open:settings": 56, settings: 66 });
}
