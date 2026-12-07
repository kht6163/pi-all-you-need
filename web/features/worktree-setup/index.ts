// "New worktree session…" (Stage 10.3e; design .wt/notes/10.3/design/01-choice-ui.md §2–3): the sheet (#wts-sheet: its
// frame and inside a lazy chunk, fetched at the first idle after boot) and its ways in that live here — the project
// head menu's entry (13) and the launcher's (23, the new-session target's project). The project menu's entry, the
// home's "Worktree settings…" and New session in a project that asks each time open it too (web/features/menus,
// web/features/home, web/features/new-session). Its layer closes with the page's occasions.
import { overlay } from "../../core/layers.ts";
import { part } from "../../core/places.tsx";
import { entry } from "../../core/entries.ts";
import { t } from "../../core/i18n.ts";
import { lazyPart } from "../../core/lazy-part.tsx";
import { withCss } from "../../core/css.ts";
import { page } from "../../core/page-ref.ts";
import { newTarget } from "../new-session/model.ts";
import { closeWorktreeSheet, openWorktreeSheet } from "./store.ts";

part("layers", lazyPart(() => withCss("worktree-setup", import("./Sheet.tsx")).then((m) => m.WtSheet), { early: true }), { order: 163 });

type Menu = { item: (o: object) => void };
if (page.has("on")) {
  entry("headMenu", 13, (menu: Menu, p: { id: string; available?: boolean }) => menu.item({ act: "worktree-new", icon: "git-branch", label: "worktree.newWith", hidden: p.available === false, run: (x: { id: string }) => openWorktreeSheet(x.id) }));
  entry("launcher", 23, (b: { act: (label: string, icon: string, run: () => void, more: object) => void }) => {
    const pid = newTarget();
    if (pid) b.act(t("worktree.newWith"), "git-branch", () => { page.leaveSettings(); openWorktreeSheet(pid); }, { detail: page.projectLabel(page.projectById(pid)) ?? "", keywords: "worktree branch git" });
  });
  overlay("worktree-sheet", () => closeWorktreeSheet(), { login: 93, hashchange: 63, "open:overlay": 63, "open:launcher": 73, "open:settings": 73, settings: 73 });
}
