// The session overview (Stage 9.9a, D464; design 9.8 §3c 9.9a, F4–F7, mock d5): the right panel's "Overview" tab
// (web/features/aside) — what the top bar's pills said, in three groups: now (what it does, the plan's progress, its
// goal, the queue), this session (context with Summarize and Details — the context panel, Q8 —, usage and cost,
// changes, branch) and settings (memory, instructions, schedules, where it runs, PR watch). Its body (./Body.tsx and
// its stylesheet) is a lazy chunk fetched when the tab first opens; this file is the registration and the meter's
// click (the ring opens and closes it). Each row's button calls the feature's own opener (no new request).
import { asideOpen, asideTab, closeAside, openAside } from "../aside/aside.ts";
import { withCss } from "../../core/css.ts";
import { t } from "../../core/i18n.ts";
import { page } from "../../core/page-ref.ts";

/** Opens the overview, or closes it when it shows. */
export function toggleOverview(): void {
  if (asideOpen() === "overview") closeAside(); else openAside("overview");
}

asideTab("overview", () => t("overview.tab"), () => withCss("overview", import("./Body.tsx")));

if (typeof document !== "undefined" && page.has("on")) {
  const meter = document.getElementById("meter");
  if (meter) meter.onclick = toggleOverview;
}
