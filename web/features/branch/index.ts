// The branch picker (Stage 3.1e, 3.2c, 3.2i; adapted from pi-pocket (MIT) web/sheets/branch.js; React since Stage
// 8.3g): the header's branch pill (app.d/branch.js makes it a button), the session menu, the project header menu, the
// launcher and "/branch [name | -c name]" open a modal with the session folder's local branches. A session without a
// worktree switches the project folder (the picker says how many other sessions work there); a worktree shared with
// subagents, how many share it. Registers at branch.js's orders: launcher 65, sessionMenu 65, headMenu 15, sessionOpen
// 45, sessionClose 65, the overlay "branch-picker"; the state goes through app.d/branch.js (state 185, bridgeCall
// "branchState").
import { createElement } from "react";
import { overlay, provide } from "../../core/bridge.ts";
import { entry } from "../../core/entries.ts";
import { t } from "../../core/i18n.ts";
import { onClose, onOpen } from "../../core/lifecycle.ts";
import { sheetIsland } from "../../core/sheet.tsx";
import { Picker } from "./Picker.tsx";
import { branchState, closeBranchPicker, openBranchPicker, pickable } from "./store.ts";
import { page } from "../../core/page-ref.ts";

sheetIsland("branch", () => createElement(Picker));
provide("openBranchPicker", openBranchPicker);
provide("branchState", branchState);

type Menu = { item: (o: object) => void };
if (page.has("on")) {
  entry("launcher", 65, (l: { act: (label: string, icon: string, run: () => void) => void }) => { if (pickable()) l.act(t("branch.menu"), "git-branch", () => openBranchPicker()); });
  // the open session's, while it shows a branch
  entry("sessionMenu", 65, (menu: Menu, s: { id: string }) => menu.item({ act: "branch", icon: "git-branch", label: "branch.menu", hidden: s.id !== page.currentSession() || !pickable(), run: () => openBranchPicker() }));
  // the project folder's: the open session works in it (no worktree)
  entry("headMenu", 15, (menu: Menu, p: { id: string }) => menu.item({ act: "branch", icon: "git-branch", label: "branch.menu", hidden: !pickable() || page.currentProjectId() !== p.id || !!page.openInWorktree(), run: () => openBranchPicker() }));
  onOpen(45, () => closeBranchPicker());
  onClose(65, () => closeBranchPicker());
  overlay("branch-picker", () => closeBranchPicker(), { login: 55, hashchange: 25, "open:overlay": 15, "open:launcher": 35, "open:settings": 35 });
  page.command("branch", (arg, sid) => import("./actions.ts").then((m) => m.branchCommand(arg, sid)));
}
