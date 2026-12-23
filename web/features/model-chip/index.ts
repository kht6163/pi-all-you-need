// The composer's model chip and its menu as React (Stage 8.7d, D428; design 8.5 §4.4 C2; the thinking chip beside it again since Stage 13.0f, D668): ./ModelChip.tsx
// in #form's #chip-host (the chips) and in #model-menu-host above the composer (the menu), drawn at once (mountNow:
// app.js's boot, app.d/commands.js and the e2e read #model-chip and #model-menu as the page shows). The data is
// web/core/models.ts (the page's one, made by app.js: PiaynLib.pageModels); opening and closing is ./menu.ts. Was app.js's
// chip and menu section and app.d/think-chip.js (the hook "modelChip" is gone with it). The overlays close where they
// closed (the same orders); app.js's openModelMenu / closeModelMenu call these (bridgeCall).
import { overlay } from "../../core/layers.ts";
import { part } from "../../core/places.tsx";
import { fill } from "../../core/ports.ts";
import { page } from "../../core/page-ref.ts";
import { chipMenus, closeAfterPick, closeModelMenu, now, openModelMenu } from "./menu.ts";
import { Chips, ModelMenu } from "./ModelChip.tsx";

part("chip-host", Chips, { props: () => ({}) });
part("model-menu-host", ModelMenu, { props: () => ({}) });
fill({
  modelMenuClose: (refocus?: boolean) => closeModelMenu(!!refocus),
  modelMenuOpen: () => openModelMenu(),
  modelMenuPicked: () => closeAfterPick(),
  modelMenuQuery: (q: string) => now(() => chipMenus.setState({ q })), // (web/core/page/commands.ts: "/model <several>")
});

if (page.has("on")) {
  overlay("model-menu", () => closeModelMenu(false), { login: 25, "open:overlay": 35, "open:launcher": 30, "open:picker": 30, "open:settings": 30, settings: 20 });
}
