// Plan mode and "done when" goals as React (Stage 2.5f, 2.5j; 5.6i, D292; Stage 8.6h: was public/app.d/plan.js):
// the composer's #plan-chip and the bar #plan-bar above it (Plan.tsx), the session ⋯ menu's Plan mode (90) and Goal
// (100), the goal editor and its POST (goal.ts; the work chip's popover calls them too). /plan and /until
// (app.d/commands.js) call planOn, setPlan, editGoal and postGoal through bridgeCall. The goal chip's hide on
// sessionOpen 180 / sessionClose 140 is gone (web/features/progress reads the session store).
import { mountNow, provide, registerIsland } from "../../core/bridge.ts";
import { entry } from "../../core/entries.ts";
import { page } from "../../core/page-ref.ts";
import { t } from "../../core/i18n.ts";
import { editGoal, postGoal } from "./goal.ts";
import { planOn, setPlan } from "./store.ts";
import { lazyPart } from "../../core/lazy-part.tsx";

// (Stage 8.8g2, D432: lazy parts — the components' chunks, asked for at their first mount; registered here)
const PlanBar = lazyPart(() => import("./Plan.tsx").then((m) => m.PlanBar));
const PlanChip = lazyPart(() => import("./Plan.tsx").then((m) => m.PlanChip));

registerIsland("plan:chip", PlanChip);
registerIsland("plan:bar", PlanBar);
provide("planOn", planOn);
provide("setPlan", setPlan);
provide("editGoal", editGoal);
provide("postGoal", postGoal);

type Menu = { item(o: object): void };
if (page.has("on")) {
  entry("sessionMenu", 90, (menu: Menu, s: { id: string }) => menu.item({ act: "plan", icon: "list-checks", text: t(planOn(s.id) ? "menu.planOff" : "menu.planOn"), run: (r: { id: string }) => { setPlan(r.id, !planOn(r.id)).catch(() => {}); } }));
  entry("sessionMenu", 100, (menu: Menu) => menu.item({ act: "goal", icon: "target", label: "menu.goal", run: (r: { id: string }) => { void editGoal(r.id); } }));
  const chip = document.getElementById("plan-chip-host"), bar = document.getElementById("plan-bar");
  if (chip) mountNow(chip, "plan:chip");
  if (bar) mountNow(bar, "plan:bar", { host: bar });
}
