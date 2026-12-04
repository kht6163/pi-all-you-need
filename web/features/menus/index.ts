// The session menu and the project header menu (Stage 8.5g; were app.js's, Stage 3.0o): the host (./MenuHost.tsx, drawn
// from web/core/menus.ts) and the session menu's own entries at app.js's orders: archive 20, export 40, remove worktree
// 60, the separators 70 and 140, delete 150; the head menu's project settings 20; the launcher's export 50. The overlay
// "session-menu" (the head menu closes with it, as app.js's closeMenu closed both). app.js keeps one-line adapters
// (openMenu, openHeadMenu, closeMenu, closeRowMenu, keepRowMenu: bridgeCall) for its callers until they move.
import { createElement } from "react";
import { overlay, provide } from "../../core/bridge.ts";
import { entry, type LaunchBuilder, type MenuBuilder } from "../../core/entries.ts";
import { legacy } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";
import { close, closeChooser, closeRow, keepRow, open, openMenu } from "../../core/menus.ts";
import { sheetIsland } from "../../core/sheet.tsx";
import type { Row } from "./actions.ts";
import { MenuHost } from "./MenuHost.tsx";

type Lent = { openSettings?: (tab: string) => void; leaveSettings?: () => void; currentSession?: () => string; currentRow?: () => Row; knownSessions?: () => { id: string }[] };
const L = () => legacy() as Lent;
/** The actions (a lazy chunk: asked for only when one runs). */
const run = (f: (a: typeof import("./actions.ts")) => unknown) => { void import("./actions.ts").then(f); };
const exportSession = (s: Row) => run((a) => a.exportSession(s));

sheetIsland("menus", () => createElement(MenuHost));
provide("menuOpen", (kind: "session" | "head", arg: unknown, button?: Element | null, at?: { x: number; y: number } | null) => open(kind, arg, { button, at }));
provide("menuClose", (refocus?: boolean) => close(!!refocus));
provide("menuCloseRow", () => closeRow());
provide("menuKeepRow", (id: string) => keepRow(id, () => L().knownSessions?.() ?? []));
provide("exportSession", (s: Row) => exportSession(s));
provide("menuState", () => openMenu());
provide("closeProjectMenu", (refocus?: boolean) => closeChooser(!!refocus)); // (app.js's closeProjectMenu: newSession, setDrawer's callers) // (window.__piayn.menu: the e2e reads the open menu's session and opener)

if (legacy().on) {
  entry("sessionMenu", 20, (menu: MenuBuilder, s: Row) => menu.item({ act: "archive", icon: s.archived ? "archive-restore" : "archive", text: t(s.archived ? "menu.unarchive" : "menu.archive"), run: (x: Row) => run((a) => a.archive(x, !x.archived)) }));
  // the whole transcript as a Markdown file (Stage 2.2f)
  entry("sessionMenu", 40, (menu: MenuBuilder) => menu.item({ act: "export", icon: "download", label: "menu.export", run: (x: Row) => exportSession(x) }));
  // only a session in its own git worktree (Stage 2.3b)
  entry("sessionMenu", 60, (menu: MenuBuilder, s: Row) => menu.item({ act: "worktree", icon: "git-branch", label: "menu.removeWorktree", hidden: !(s.worktree && s.worktree.branch), run: (x: Row) => run((a) => a.removeWorktree(x)) }));
  // the context group and delete sit after a separator line each
  entry("sessionMenu", 70, (menu: MenuBuilder) => menu.sep());
  entry("sessionMenu", 140, (menu: MenuBuilder) => menu.sep());
  entry("sessionMenu", 150, (menu: MenuBuilder) => menu.item({ act: "delete", icon: "trash", label: "menu.delete", cls: "danger", run: (x: Row) => run((a) => a.removeSession(x)) }));
  entry("headMenu", 20, (menu: MenuBuilder) => menu.item({ act: "settings", icon: "settings", label: "project.openSettings", run: () => L().openSettings?.("projects") }));
  entry("launcher", 50, (b: LaunchBuilder) => { if (L().currentSession?.()) b.act(t("menu.export"), "download", () => { L().leaveSettings?.(); const r = L().currentRow?.(); if (r) exportSession(r); }, { keywords: "markdown" }); });
  overlay("project-menu", () => closeChooser(false), { login: 80, "open:overlay": 20, "open:ctx-dialog": 30, "open:launcher": 20, "open:picker": 10 }); // (Stage 8.5i: the project chooser, ./ProjectMenu.tsx)
  overlay("session-menu", () => close(false), { login: 15, "open:menu": 10, "open:overlay": 10, "open:ctx-dialog": 20, "open:launcher": 10, "open:picker": 20, "open:settings": 20, settings: 10 });
}
