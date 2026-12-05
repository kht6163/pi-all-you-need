// Settings > Projects (Stage 2.2b, 2.4d, 6.0k; React since Stage 8.5k; was app.d/settings-projects.js). The tab is a
// lazy chunk (D417: index.html's empty <section id="st-projects">) and, since Stage 8.8g2, its store and actions too; here: the
// project menu's entries at the orders they had (headMenu 10 "Default model", 30 "Delete") and what the vanilla page
// and the folder picker reach (deleteProject for window.__piayn, projectAdded for the picker's "add").
// A feature's part of the tab is a part of slot "settingsProjects" (props { args: [] }): order < 20 before the list
// (SSH's line, 19), the rest after it (the cleanup card, 26).
import { page } from "../../core/page-ref.ts";
import { entry } from "../../core/entries.ts";
import { expose } from "../../core/test-window.ts";
import { settingsPane } from "../../core/settings.tsx";
import { t } from "../../core/i18n.ts";
import { chunk } from "../../core/chunk.ts";
import type { SpRow } from "./store.ts";
import { projectModelText } from "../../lib/core-models.ts";

// (Stage 8.8g2, D432) the store and its requests are the tab's lazy chunk (with the pane): these three ask for it
const store = () => chunk(import("./store.ts"));
const deleteProject = (p: SpRow, from: "settings" | "sidebar"): Promise<void> => store().then((m) => m.deleteProject(p, from));
const openProjectModel = (p: SpRow): void => { void store().then((m) => m.openProjectModel(p)); };
const projectAdded = (id: string, added: SpRow | null): void => { void store().then((m) => m.projectAdded(id, added)); };

settingsPane("projects", () => import("./ProjectsPane.tsx"));
expose("deleteProject", deleteProject); // (window.__piayn)
// (Stage 8.9h) the folder picker reads it until it imports it (web/features/picker, Stage 8.9f)
expose("projectAdded", projectAdded);

type Menu = { item(o: object): void };
if (page.has("on")) {
  entry("headMenu", 10, (menu: Menu, p: SpRow) => menu.item({ act: "model", icon: "sparkle", labelClass: "hm-model", text: t("project.model.current", { model: projectModelText(p, page.modelRows) }), run: (x: SpRow) => openProjectModel(x) }));
  entry("headMenu", 30, (menu: Menu) => menu.item({ act: "delete", icon: "trash", label: "project.delete", cls: "danger", run: (x: SpRow) => void deleteProject(x, "sidebar") }));
}
