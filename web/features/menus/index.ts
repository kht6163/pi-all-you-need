// The session menu and the project header menu (Stage 8.5g; were app.js's, Stage 3.0o): the host (./MenuHost.tsx, drawn
// from web/core/menus.ts) and the session menu's own entries at app.js's orders: archive 20, export 40, remove worktree
// 60, the separators 70 and 140 (and 4 in the bar's ⋯, after Overview: Stage 10.1c), delete 150; the head menu's project settings 20 and its separator 29 (before Delete
// project, 30); the launcher's export 50. The overlay
// "session-menu" (the head menu closes with it, as app.js's closeMenu closed both). app.js keeps one-line adapters
// (openMenu, openHeadMenu, closeRowMenu, keepRowMenu: ports, Stage 8.9g) for its callers until they move.
import { chunk } from "../../core/chunk.ts";
import { overlay } from "../../core/layers.ts";
import { part } from "../../core/places.tsx";
import { fill } from "../../core/ports.ts";
import { expose } from "../../core/test-window.ts";
import { entry, type LaunchBuilder, type MenuBuilder } from "../../core/entries.ts";
import { page } from "../../core/page-ref.ts";
import { t } from "../../core/i18n.ts";
import { close, closeChooser, closeRow, keepRow, open, openMenu } from "../../core/menus.ts";
import type { Row } from "./actions.ts";
import { MenuHost } from "./MenuHost.tsx";

/** The actions (a lazy chunk: asked for only when one runs). */
const run = (f: (a: typeof import("./actions.ts")) => unknown) => { void chunk(import("./actions.ts")).then(f); };
const exportSession = (s: Row) => run((a) => a.exportSession(s));

part("layers", MenuHost, { order: 80 }); // (Stage 8.9g, D438)
// (Stage 8.9g) the page's calls (web/core/page/*: openMenu, closeRowMenu, keepRowMenu, /export, closeProjectMenu)
fill({
  closeProjectMenu: (refocus?: boolean) => closeChooser(!!refocus),
  exportSession: (s: Row) => exportSession(s),
  menuCloseRow: () => closeRow(),
  menuKeepRow: (id: string) => keepRow(id, () => page.knownSessions() ?? []),
  menuOpen: (kind: "session" | "head", arg: unknown, button?: Element | null, at?: { x: number; y: number } | null) => open(kind, arg, { button, at }),
});
expose("menuState", () => openMenu()); // (window.__piayn.menu: the e2e reads the open menu's session and opener)

if (page.has("on")) {
  entry("sessionMenu", 20, (menu: MenuBuilder, s: Row) => menu.item({ act: "archive", icon: s.archived ? "archive-restore" : "archive", text: t(s.archived ? "menu.unarchive" : "menu.archive"), run: (x: Row) => run((a) => a.archive(x, !x.archived)) }));
  // the whole transcript as a Markdown file (Stage 2.2f)
  entry("sessionMenu", 40, (menu: MenuBuilder) => menu.item({ act: "export", icon: "download", label: "menu.export", run: (x: Row) => exportSession(x) }));
  // only a session in its own git worktree (Stage 2.3b)
  entry("sessionMenu", 60, (menu: MenuBuilder, s: Row) => menu.item({ act: "worktree", icon: "git-branch", label: "menu.removeWorktree", hidden: !(s.worktree && s.worktree.branch), run: (x: Row) => run((a) => a.removeWorktree(x)) }));
  // the context group and delete sit after a separator line each
  entry("sessionMenu", 4, (menu: MenuBuilder, s: Row & { top?: boolean }) => { if (s?.top) menu.sep(); }); // (Stage 10.1c) the bar's ⋯: a line after Overview
  entry("sessionMenu", 70, (menu: MenuBuilder) => menu.sep());
  entry("sessionMenu", 140, (menu: MenuBuilder) => menu.sep());
  entry("sessionMenu", 150, (menu: MenuBuilder) => menu.item({ act: "delete", icon: "trash", label: "menu.delete", cls: "danger", run: (x: Row) => run((a) => a.removeSession(x)) }));
  // (Stage 10.1b, D473; sheet s5) a menu's one red entry is its last, after a separator: Delete project (projects, 30)
  entry("headMenu", 29, (menu: MenuBuilder) => menu.sep());
  entry("headMenu", 20, (menu: MenuBuilder) => menu.item({ act: "settings", icon: "settings", label: "project.openSettings", run: () => page.openSettings("projects") }));
  entry("launcher", 50, (b: LaunchBuilder) => { if (page.currentSession()) b.act(t("menu.export"), "download", () => { page.leaveSettings(); const r = page.currentRow(); if (r) exportSession(r); }, { keywords: "markdown" }); });
  overlay("project-menu", () => closeChooser(false), { login: 80, "open:overlay": 20, "open:ctx-dialog": 30, "open:launcher": 20, "open:picker": 10 }); // (Stage 8.5i: the project chooser, ./ProjectMenu.tsx)
  overlay("session-menu", () => close(false), { login: 15, "open:menu": 10, "open:overlay": 10, "open:ctx-dialog": 20, "open:launcher": 10, "open:picker": 20, "open:settings": 20, settings: 10 });
}
