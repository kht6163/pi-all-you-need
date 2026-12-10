// Settings > Skills (Stage 11.1e, D563): the tab's pane is a lazy chunk (./SkillsPane.tsx with its store ./store.ts and
// ./skills.css); its name is web/lib/skills-first.ts's (right after MCP). In the first chunk: the project header's
// ⋯ > Skills (headMenu 28: that project's view) and `event: skills` (SSE 149, both streams: ./state.ts skillsEvent).
import { entry } from "../../core/entries.ts";
import { page } from "../../core/page-ref.ts";
import { settingsPane } from "../../core/settings.tsx";
import { sse } from "../../core/sse.ts";
import { withCss } from "../../core/css.ts";
import { openSkills, skillsEvent } from "./state.ts";

settingsPane("skills", () => withCss("skills", import("./SkillsPane.tsx")));
if (page.has("on")) {
  entry("headMenu", 28, (menu: { item(o: object): void }) => menu.item({ act: "skills", icon: "wrench", label: "skills.open", run: (p: { id: string }) => { openSkills(p.id); page.openSettings("skills"); } }));
  sse("skills", skillsEvent, 149);
}
