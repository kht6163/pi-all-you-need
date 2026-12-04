// Spend (Stage 3.4h, the limits 3.4i; docs/spend.md). Settings > Spend is a React settings tab (Stage 8.2h, D417): drawn
// into its section, its code fetched when the tab first shows. Since Stage 8.7f the rest is React too (was
// app.d/spend.js): the Usage dialog (#spend-dialog, its inside a lazy chunk), the header chip (#spend-chip, made here
// right after #goal-chip, where app.d/spend.js put it: before the pills made before #sched-chip), the session menu's
// "Usage" (75), the launcher (75), "/spend" (web/core/commands.ts), the open session's state (195), sessionOpen 205 / sessionClose 165 and the
// "spend" switch (SSE extensions 115, open 125; Settings > Extensions' list through bridgeCall("spendFromExtList")) —
// ./usage.ts. The overlay "spend" at the dialog's occasions. (The tab's name in SETTINGS_TABS and /spend's entry stay
// web/lib/spend.ts's.)
import { createElement } from "react";
import { mount, overlay, provide, registerIsland, sse } from "../../core/bridge.ts";
import { command } from "../../core/commands.ts";
import { entry } from "../../core/entries.ts";
import { legacy } from "../../core/globals.ts";
import { t } from "../../core/i18n.ts";
import { onClose, onOpen, onState } from "../../core/lifecycle.ts";
import { settingsPane } from "../../core/settings.tsx";
import { sheetIsland } from "../../core/sheet.tsx";
import { reload, spendStore, usage } from "./store.ts";
import { closeSpendDialog, loadSpendSwitch, onSpendSwitch, openSpendDialog, spendClosed, spendCommand, spendFromExtList, spendOpened, syncSpend } from "./usage.ts";
import { SpendChip, UsageSheet } from "./UsageSheet.tsx";
import { withCss } from "../../core/css.ts";

type Lent = { currentSession?: () => string; leaveSettings?: () => void };
const L = () => legacy() as Lent;
const cur = () => L().currentSession?.() || "";

settingsPane("spend", () => withCss("spend", import("./SpendPane.tsx")));
sheetIsland("spend", () => createElement(UsageSheet));
registerIsland("spend:chip", SpendChip);
provide("spendTabReload", reload);
provide("spendFromExtList", spendFromExtList);
// window.__piayn.spendOn / spDlg (app.d/x-piayn-window.js; the e2e forgets the switch to see it read again)
provide("spend", { store: usage, open: openSpendDialog, prices: () => spendStore.getState().prices });

/** The chip, made once right after #goal-chip (before the pills the features make before #sched-chip). */
const goal = typeof document !== "undefined" ? document.getElementById("goal-chip") : null;
if (goal && !document.getElementById("spend-chip")) {
  const b = document.createElement("button");
  b.id = "spend-chip";
  b.className = "pill spend-chip";
  b.type = "button";
  b.hidden = true;
  b.setAttribute("aria-haspopup", "dialog");
  goal.after(b);
  mount(b, "spend:chip", { el: b });
}

if (legacy().on) {
  entry("sessionMenu", 75, (menu: { item: (o: object) => void }) => menu.item({ act: "spend", icon: "gauge", label: "spend.menu", hidden: usage.getState().on === false, run: (s: { id: string }) => openSpendDialog(s.id) })); // any session's (its lifetime usage)
  entry("launcher", 75, (l: { act: (label: string, icon: string, run: () => void, more: object) => void }) => { if (cur() && usage.getState().on !== false) l.act(t("spend.launcher"), "gauge", () => { L().leaveSettings?.(); openSpendDialog(cur()); }, { keywords: "spend usage tokens cost price budget" }); }); // (Settings > Spend: the launcher lists every tab itself)
  onState(195, syncSpend);
  onOpen(205, spendOpened);
  onClose(165, spendClosed);
  overlay("spend", () => closeSpendDialog(false), { login: 75, hashchange: 35, "open:overlay": 25, "open:menu": 25, "open:launcher": 45, "open:settings": 55, settings: 45 });
  sse("extensions", onSpendSwitch as (ev: { data: unknown }) => unknown, 115); // the "spend" switch (Stage 3.4h)
  sse("open", () => loadSpendSwitch(), 125); // the "spend" switch as it is now
  command("spend", spendCommand); // (the page's registry, web/core/commands.ts since Stage 8.7c)
}
