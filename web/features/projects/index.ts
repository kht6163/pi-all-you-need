// Settings > Projects (Stage 2.2b, 2.4d, 6.0k; React since Stage 8.5k; was app.d/settings-projects.js). The tab is a
// lazy chunk (D417: index.html's empty <section id="st-projects">); in the first chunk: its store and actions, the
// project menu's entries at the orders they had (headMenu 10 "Default model", 30 "Delete") and what the vanilla page
// and the folder picker reach (deleteProject for window.__piayn, projectAdded for the picker's "add").
// A feature's part of the tab is a part of slot "settingsProjects" (props { args: [] }): order < 20 before the list
// (SSH's line, 19), the rest after it (the cleanup card, 26).
import { legacy, pageLib } from "../../core/globals.ts";
import { entry } from "../../core/entries.ts";
import { provide } from "../../core/bridge.ts";
import { settingsPane } from "../../core/settings.tsx";
import { t } from "../../core/i18n.ts";
import { deleteProject, openProjectModel, projectAdded, type SpRow } from "./store.ts";

settingsPane("projects", () => import("./ProjectsPane.tsx"));
provide("deleteProject", deleteProject);
provide("openProjectModel", openProjectModel);
provide("projectAdded", projectAdded);

type Menu = { item(o: object): void };
if (legacy().on) {
  entry("headMenu", 10, (menu: Menu, p: SpRow) => menu.item({ act: "model", icon: "sparkle", labelClass: "hm-model", text: t("project.model.current", { model: pageLib().projectModelText(p, (legacy() as { modelRows?: unknown[] }).modelRows) }), run: (x: SpRow) => openProjectModel(x) }));
  entry("headMenu", 30, (menu: Menu) => menu.item({ act: "delete", icon: "trash", label: "project.delete", cls: "danger", run: (x: SpRow) => void deleteProject(x, "sidebar") }));
}
