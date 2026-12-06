// Spend (Stage 3.4h, the limits 3.4i; docs/spend.md). Settings > Spend is a React settings tab (Stage 8.2h, D417): drawn
// into its section, its code fetched when the tab first shows. Since Stage 8.7f the rest is React too (was
// app.d/spend.js): the Usage dialog (#spend-dialog, its inside a lazy chunk), the header chip (#spend-chip, made here
// right after #goal-chip, where app.d/spend.js put it: before the pills made before #sched-chip), the session menu's
// "Usage" (75), the launcher (75), "/spend" (web/core/commands.ts), the open session's state (195), sessionOpen 205 / sessionClose 165 and the
// "spend" switch (SSE extensions 115, open 125; Settings > Extensions' list through bridgeCall("spendFromExtList")) —
// ./dialog.ts (its requests: ./usage.ts, lazy). The overlay "spend" at the dialog's occasions. (The tab's name in SETTINGS_TABS and /spend's entry stay
// web/lib/spend.ts's.) (Stage 8.9h, D438) The chip (place topbar.afterGoal) and the dialog (layers) are parts of the one
// root; Settings > Extensions' list reaches the switch through the page's port spendFromExtList.
import { sse } from "../../core/sse.ts";
import { overlay } from "../../core/layers.ts";
import { hostPart, part } from "../../core/places.tsx";
import { fill } from "../../core/ports.ts";
import { expose } from "../../core/test-window.ts";
import { command } from "../../core/commands.ts";
import { entry } from "../../core/entries.ts";
import { page } from "../../core/page-ref.ts";
import { stores } from "../../core/store.ts";
import { t } from "../../core/i18n.ts";
import { onClose, onOpen, onState } from "../../core/lifecycle.ts";
import { settingsPane } from "../../core/settings.tsx";
import { spendStore, usage } from "./store.ts";
import { closeSpendDialog, loadSpendSwitch, onSpendSwitch, openSpendDialog, spendClosed, spendCommand, spendFromExtList, spendOpened, syncSpend } from "./dialog.ts";
import { UsageSheet } from "./UsageSheet.tsx";
import { lazyPart } from "../../core/lazy-part.tsx";
import { withCss } from "../../core/css.ts";

const cur = (): string => stores().session.getState().sid || "";

settingsPane("spend", () => withCss("spend", import("./SpendPane.tsx")));
part("layers", UsageSheet, { order: 140 });
/** The chip, right after #goal-chip (before the pills before #sched-chip). (Stage 9.9a, D464) Hidden in the top bar — the
 *  overview's cost row says the usage — so its code is a lazy chunk. */
const SpendChip = lazyPart(() => import("./SpendChip.tsx").then((m) => m.SpendChip));
hostPart("topbar.afterGoal", { tag: "button", id: "spend-chip", className: "pill spend-chip", type: "button", hidden: true, "aria-haspopup": "dialog" }, SpendChip, { props: (el) => ({ el: el as HTMLButtonElement }) });
fill({ spendFromExtList });
// window.__piayn.spendOn / spDlg (app.d/x-piayn-window.js; the e2e forgets the switch to see it read again)
expose("spend", { store: usage, open: openSpendDialog, prices: () => spendStore.getState().prices });

if (page.has("on")) {
  entry("sessionMenu", 75, (menu: { item: (o: object) => void }, s: { top?: boolean }) => menu.item({ act: "spend", icon: "gauge", label: "spend.menu", hidden: usage.getState().on === false || !!s?.top, run: (s: { id: string }) => openSpendDialog(s.id) })); // any session's (its lifetime usage)
  entry("launcher", 75, (l: { act: (label: string, icon: string, run: () => void, more: object) => void }) => { if (cur() && usage.getState().on !== false) l.act(t("spend.launcher"), "gauge", () => { page.leaveSettings(); openSpendDialog(cur()); }, { keywords: "spend usage tokens cost price budget" }); }); // (Settings > Spend: the launcher lists every tab itself)
  onState(195, syncSpend);
  onOpen(205, spendOpened);
  onClose(165, spendClosed);
  overlay("spend", () => closeSpendDialog(false), { login: 75, hashchange: 35, "open:overlay": 25, "open:menu": 25, "open:launcher": 45, "open:settings": 55, settings: 45 });
  sse("extensions", onSpendSwitch as (ev: { data: unknown }) => unknown, 115); // the "spend" switch (Stage 3.4h)
  sse("open", () => loadSpendSwitch(), 125); // the "spend" switch as it is now
  command("spend", spendCommand); // (the page's registry, web/core/commands.ts since Stage 8.7c)
}
