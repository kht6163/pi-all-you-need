// Settings > Skills (Stage 11.1e, D563): the tab's pane is a lazy chunk (./SkillsPane.tsx with its store ./store.ts and
// ./skills.css); its name is web/lib/skills-first.ts's (right after MCP). In the first chunk: the project header's
// ⋯ > Skills (headMenu 28: that project's view) and `event: skills` (SSE 149, both streams: ./state.ts skillsEvent).
// (Stage 11.1h) The add sheet (#ssk-add) in the layers place (168): nothing of it until the pane's [Add skill] asked for
// it once (./state.ts `sheet`), then its own lazy chunk (./AddSheet.tsx, ./add.ts).
import { createElement, lazy, Suspense } from "react";
import { entry } from "../../core/entries.ts";
import { page } from "../../core/page-ref.ts";
import { part } from "../../core/places.tsx";
import { settingsPane } from "../../core/settings.tsx";
import { sse } from "../../core/sse.ts";
import { useStore } from "../../core/store.ts";
import { withCss } from "../../core/css.ts";
import { chunk } from "../../core/chunk.ts";
import { openSkills, skillsEvent, skillsUi } from "./state.ts";

settingsPane("skills", () => withCss("skills", import("./SkillsPane.tsx")));
const AddSheet = lazy(() => chunk(withCss("skills", import("./AddSheet.tsx"))));
const AddLayer = () => (useStore(skillsUi, (s) => s.sheet) ? createElement(Suspense, { fallback: null }, createElement(AddSheet)) : null);
part("layers", AddLayer, { order: 168 });
if (page.has("on")) {
  entry("headMenu", 28, (menu: { item(o: object): void }) => menu.item({ act: "skills", icon: "wrench", label: "skills.open", run: (p: { id: string }) => { openSkills(p.id); page.openSettings("skills"); } }));
  sse("skills", skillsEvent, 149);
}
