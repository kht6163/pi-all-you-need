// Settings > Subagents & team's marks outside its pane (Stage 3.8k, D153; React since Stage 8.2g): the tab button's
// badge (#sml-badge: the count; a dot on a phone's icon tab) with its words for the tab's description (#sml-badge-sr,
// in the tab's pane once drawn), and the Models tab's link (#sml-link-t, with the count; a click opens the tab) —
// vanilla markup that shows before the pane's chunk is fetched. Every other settings tab's showing loads the list for
// them (the tab's own showing: the pane loads it with the model rows); a change of the list or of the language writes
// them again. Plain code, no component: it runs with the first screen and stays small.
import { i18nApi, legacy, pageLib } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";
import { stores } from "../../core/store.ts";
import { smlLoad, smlStore, TAB } from "./store.ts";

/** Writes the badge, its words and the link from the store (only what changed). */
export function writeOutside(): void {
  if (typeof document === "undefined") return; // (a test's page gone: its language put back after)
  const { state, rows } = smlStore.getState();
  const count = state.loaded ? (pageLib().subagentModelChips?.(rows, state.list, state.max)?.count ?? state.list.length) : 0;
  const set = (id: string, text: string) => { const n = document.getElementById(id); if (n && n.textContent !== text) n.textContent = text; };
  const badge = document.getElementById("sml-badge");
  if (badge) badge.hidden = !count;
  set("sml-badge", count ? String(count) : "");
  set("sml-badge-sr", count ? t("sml.badge", { count }) : "");
  set("sml-link-t", state.loaded ? t("sml.movedCount", { count }) : t("sml.moved"));
}

/** Wires it up (the feature's index.ts, once per page). */
export function startOutside(): void {
  smlStore.subscribe(writeOutside);
  i18nApi()?.onChange(() => writeOutside());
  stores().ui.subscribe((s, was) => {
    if (s.page === "settings" && s.tabShown !== was.tabShown && s.settingsTab !== TAB) void smlLoad(false);
  });
  document.getElementById("sml-link")?.addEventListener("click", () => (legacy().openSettings as ((tab: string) => void) | undefined)?.(TAB));
  writeOutside();
}
