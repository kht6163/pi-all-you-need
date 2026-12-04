// All designs (Stage 4.5b, D209; React since Stage 8.3j, D418): one list of every design in every session, over the
// app (a modal sheet: #app inert, a back-stack layer; no route of its own). Registers: the sheet (#all-designs, its
// inside a lazy chunk) with its layer's occasions (orders ending in 4: login 74, hashchange 44, open:overlay 44,
// open:launcher 54, open:settings 64, settings 54), its ways in: the launcher's "All designs" (84) and /designs (lib
// all-designs.ts registers the command; its runner here), its sheet a part of place "layers" (Stage 8.9g).
import { overlay } from "../../core/layers.ts";
import { part } from "../../core/places.tsx";
import { entry } from "../../core/entries.ts";
import { t } from "../../core/i18n.ts";
import { AdSheet } from "./AdSheet.tsx";
import { closeAllDesigns, openAllDesigns } from "./store.ts";
import { page } from "../../core/page-ref.ts";

// (Stage 8.9g, D438: the sheet in place "layers"; the sheets' orders keep their old import order, x 10: all-designs 10,
// background 20, branch 30, cleanup 40, fork 50, incoming 60, launcher 70, menus 80, peek 90, pr-watch 100, push 110,
// running 120, schedules 130, spend 140, subagents 150)
part("layers", AdSheet, { order: 10 });

if (page.has("on")) {
  entry("launcher", 84, (L: { act: (label: string, icon: string, run: () => void, more: object) => void }) => L.act(t("ad.menu"), "panel", () => { page.leaveSettings(); openAllDesigns(); }, { keywords: "designs all sessions html archify canvas" }));
  page.command("designs", async () => { page.leaveSettings(); openAllDesigns(); });
  overlay("all-designs", () => closeAllDesigns(), { login: 74, hashchange: 44, "open:overlay": 44, "open:launcher": 54, "open:settings": 64, settings: 54 });
}
