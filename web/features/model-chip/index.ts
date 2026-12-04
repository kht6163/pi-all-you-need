// The composer's model chip, its menu and the thinking chip as React (Stage 8.7d, D428; design 8.5 §4.4 C2): ./ModelChip.tsx
// in #form's #chip-host (the chips) and in #model-menu-host above the composer (the menu), drawn at once (mountNow:
// app.js's boot, app.d/commands.js and the e2e read #model-chip and #model-menu as the page shows). The data is
// web/core/models.ts (the page's one, made by app.js: PiaynLib.pageModels); opening and closing is ./menu.ts. Was app.js's
// chip and menu section and app.d/think-chip.js (the hook "modelChip" is gone with it). The overlays close where they
// closed (the same orders); app.js's openModelMenu / closeModelMenu call these (bridgeCall).
import { mountNow, overlay, provide, registerIsland } from "../../core/bridge.ts";
import { page } from "../../core/page-ref.ts";
import { chipMenus, closeAfterPick, closeModelMenu, closeThinkMenu, now, openModelMenu } from "./menu.ts";
import { Chips, ModelMenu } from "./ModelChip.tsx";

registerIsland("model-chip:chips", Chips);
registerIsland("model-chip:menu", ModelMenu);
provide("modelMenuOpen", () => openModelMenu());
provide("modelMenuClose", (refocus?: boolean) => closeModelMenu(!!refocus));
provide("modelMenuPicked", () => closeAfterPick());
provide("thinkMenuClose", (refocus?: boolean) => closeThinkMenu(!!refocus)); // (window.__piayn.tcClose)
provide("modelMenuQuery", (q: string) => now(() => chipMenus.setState({ q }))); // (app.d/commands.js: "/model <several>")

if (page.has("on")) {
  for (const [id, name] of [["chip-host", "model-chip:chips"], ["model-menu-host", "model-chip:menu"]] as const) {
    const el = document.getElementById(id);
    if (el) mountNow(el, name);
  }
  overlay("model-menu", () => closeModelMenu(false), { login: 25, "open:overlay": 35, "open:launcher": 30, "open:picker": 30, "open:settings": 30, settings: 20 });
  overlay("think-menu", () => closeThinkMenu(false), { login: 26, settings: 21, "open:menu": 11, "open:overlay": 36, "open:launcher": 31, "open:picker": 31, "open:settings": 31 });
}
