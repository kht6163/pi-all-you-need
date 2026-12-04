// All designs (Stage 4.5b, D209; React since Stage 8.3j, D418): one list of every design in every session, over the
// app (a modal sheet: #app inert, a back-stack layer; no route of its own). Registers: the sheet (#all-designs, its
// inside a lazy chunk) with its layer's occasions (orders ending in 4: login 74, hashchange 44, open:overlay 44,
// open:launcher 54, open:settings 64, settings 54), its ways in: the launcher's "All designs" (84) and /designs (lib
// all-designs.ts registers the command; its runner here), and openAllDesigns for the vanilla page (bridge provided).
import { createElement } from "react";
import { overlay, provide } from "../../core/bridge.ts";
import { entry } from "../../core/entries.ts";
import { legacy } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";
import { sheetIsland } from "../../core/sheet.tsx";
import { AdSheet } from "./AdSheet.tsx";
import { closeAllDesigns, openAllDesigns } from "./store.ts";

type Lent = { on?: unknown; command?: (name: string, run: (arg: unknown, sid: string) => unknown) => void; leaveSettings?: () => void };
const lent = () => legacy() as Lent;

sheetIsland("allDesigns", () => createElement(AdSheet));
provide("openAllDesigns", openAllDesigns);

if (lent().on) {
  entry("launcher", 84, (L: { act: (label: string, icon: string, run: () => void, more: object) => void }) => L.act(t("ad.menu"), "panel", () => { lent().leaveSettings?.(); openAllDesigns(); }, { keywords: "designs all sessions html archify canvas" }));
  lent().command?.("designs", async () => { lent().leaveSettings?.(); openAllDesigns(); });
  overlay("all-designs", () => closeAllDesigns(), { login: 74, hashchange: 44, "open:overlay": 44, "open:launcher": 54, "open:settings": 64, settings: 54 });
}
