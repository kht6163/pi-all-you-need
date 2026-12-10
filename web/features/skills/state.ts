// Settings > Skills outside its lazy pane (Stage 11.1e, D563): what the first chunk keeps — the project a project
// header's ⋯ > Skills asked for, and the `event: skills` count the shown pane loads again on. In the first chunk (the
// menu entry and the SSE handler need it before the pane's chunk comes).
import { createStore } from "zustand/vanilla";
import { dropCommandLists } from "../composer/commands.ts";

export type SkillsUi = {
  /** The scope ⋯ > Skills asked for (a project id), and how many times it asked (the pane takes each ask once). */
  want: string;
  wantN: number;
  /** `event: skills` seen so far, and the project the last one named ("" : the global overrides changed). */
  events: number;
  evProject: string;
  /** (Stage 11.1h) The add sheet was asked for once: the layers place draws its lazy chunk (./AddSheet.tsx) from then on. */
  sheet: boolean;
};
export const skillsUi = createStore<SkillsUi>(() => ({ want: "", wantN: 0, events: 0, evProject: "", sheet: false }));

/** The project header's ⋯ > Skills: the tab opens on that project (./index.ts then opens the tab). */
export function openSkills(pid: string): void {
  skillsUi.setState((s) => ({ want: pid, wantN: s.wantN + 1 }));
}

/**
 * `event: skills` {project?} (src/features/skills.ts, order 149 on both streams): a load mode changed. The shown pane
 * loads again when it shows that project or the change was global (a project's view shows the global overrides too);
 * the composer's "/" lists are fetched again (an off skill is not offered: GET …/commands leaves it out).
 */
export function skillsEvent(ev: { data: unknown }): void {
  let project = "";
  try {
    const d = JSON.parse(String(ev.data));
    if (d && typeof d === "object" && typeof d.project === "string") project = d.project;
  } catch { /* a body that is not JSON: as a global change */ }
  dropCommandLists();
  skillsUi.setState((s) => ({ events: s.events + 1, evProject: project }));
}
