// The session overview (Stage 9.9a, D464; design 9.8 §3c 9.9a, F4–F7, mock d5): the right panel's "Overview" tab
// (web/features/aside) — what the top bar's pills said, in three groups: now (what it does, the plan's progress, its
// goal, the queue), this session (context with Summarize and New context, what fills it drawn under the row — Stage
// 10.4k, D501: was Details, a panel of its own —, usage and cost with the session's totals, changes, branch) and settings (memory, instructions, schedules, where it runs, PR watch). Its body (./Body.tsx and
// its stylesheet) is a lazy chunk fetched when the tab first opens; this file is the registration and the meter's
// click (the ring opens and closes it). Each row's button calls the feature's own opener; the one request is the
// context's breakdown, read while the body shows (web/features/ctx panel.ts watchCtx).
import { asideOpen, asideTab, closeAside, openAside } from "../aside/aside.ts";
import { withCss } from "../../core/css.ts";
import { t } from "../../core/i18n.ts";
import { page } from "../../core/page-ref.ts";
import { entry, type MenuBuilder } from "../../core/entries.ts";

/** Opens the overview, or closes it when it shows. */
export function toggleOverview(): void {
  if (asideOpen() === "overview") closeAside(); else openAside("overview");
}

// (OV2: the row's bar and the work's popover are progress's parts — their rules come with the work chip's chunk, drawn
// from the start: web/features/progress/index.ts)
asideTab("overview", () => t("overview.tab"), () => withCss("overview", import("./Body.tsx")), 10); // (the first tab, mock d5: Changes after 20)

if (typeof document !== "undefined" && page.has("on")) {
  const meter = document.getElementById("meter");
  if (meter) meter.onclick = toggleOverview;
}
// (Stage 9.9a3, F6) the top bar's ⋯ (#top-more): Overview first — the way in while the ring is hidden (no usage yet)
if (page.has("on")) entry("sessionMenu", 3, (menu: MenuBuilder, s: { top?: boolean }) => menu.item({ act: "overview", icon: "gauge", label: "overview.tab", hidden: !s.top, run: toggleOverview }));
