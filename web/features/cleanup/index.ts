// What deleting loses with a worktree and the archived sessions' cleanup (Stage 6.0k, D333; 6.0l, D334; React since
// Stage 8.2j, D418). Registers: the delete confirmation's lines (hook deleteConfirm 6; 39 since Stage 12.9c: how many
// worktrees go with it, the ones agents made among them), the project delete's look for
// Settings > Projects (web/features/projects imports ./lines.ts), the sheet (#cu-sheet, its
// inside a lazy chunk) with its layer's occasions, and its ways in: Settings > Projects' card under the project list
// (a part of slot settingsProjects at 26 since 8.5k) and the launcher (86).
import { createElement } from "react";
import { hook } from "../../core/hub.ts";
import { overlay } from "../../core/layers.ts";
import { part } from "../../core/places.tsx";
import { contribute } from "../../core/slots.ts";
import { entry } from "../../core/entries.ts";
import { t } from "../../core/i18n.ts";
import { CleanupCard } from "./CleanupCard.tsx";
import { CleanupSheet } from "./CleanupSheet.tsx";
import { closeCleanup, DELETE_LINES, openCleanup } from "./store.ts";
import { page } from "../../core/page-ref.ts";
import { chunk } from "../../core/chunk.ts";
import { afterBoot } from "../../core/after-boot.ts";

type Add = (p: Promise<() => [string, string] | null>) => void;
/** (Stage 10.9c) hook deleteConfirm 6: ./lines.ts cleanupDeleteLines, a lazy chunk (with ./plan.ts) asked for when a
 *  session in its own worktree is to be deleted (fetched at the first idle after boot, so it is here by then). */
let linesMod: ReturnType<typeof loadLines> | null = null;
function loadLines() { return chunk(import("./lines.ts")); }
const lines = () => (linesMod ??= loadLines());
afterBoot(lines);
function deleteLines(s: { id: string; worktree?: { branch?: string } } | null, add: Add): void {
  if (!(s && s.worktree && s.worktree.branch)) return;
  const got = lines().then((m) => { const out: Promise<() => [string, string] | null>[] = []; m.cleanupDeleteLines(s, (p) => { out.push(p); }); return out; });
  for (let i = 0; i < DELETE_LINES; i++) add(got.then((out) => out[i] ?? (() => null)));
}

/** (Stage 12.9c, D662) hook deleteConfirm 39: ./lines.ts cleanupMadeLine (how many worktrees go at the trash's end), for any session. */
function madeLine(s: { id: string } | null, add: (p: Promise<unknown>) => void): void {
  if (s && s.id) add(lines().then((m) => m.cleanupMadeLine(s.id)).catch(() => null));
}

part("layers", CleanupSheet, { order: 40 }); // (Stage 8.9g, D438)

/** Settings > Projects: the card under the project list (a slot part of the tab since Stage 8.5k). */
function CuCardPart() {
  return createElement("section", { id: "cu-card", className: "card st-card cu-card", "aria-labelledby": "cu-card-title" }, createElement(CleanupCard));
}
contribute("settingsProjects", { order: 26, Component: CuCardPart });

if (page.has("on")) {
  hook("deleteConfirm", 6, deleteLines);
  hook("deleteConfirm", 39, madeLine);
  entry("launcher", 86, (L: { act: (label: string, icon: string, run: () => void, more: object) => void }) => L.act(t("cleanup.title"), "archive", () => { page.leaveSettings(); openCleanup(); }, { keywords: "clean up cleanup archived sessions worktrees delete disk space orphans parent team members subagents" }));
  overlay("cleanup", () => closeCleanup(), { login: 86, hashchange: 46, "open:overlay": 46, "open:launcher": 56, "open:settings": 56, settings: 66 });
}
