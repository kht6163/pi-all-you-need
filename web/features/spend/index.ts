// Settings > Spend as a React settings tab (Stage 3.4h; React since Stage 8.2h, D417): drawn into index.html's
// #st-spend, its code fetched when the tab first shows. The Usage dialog, the header chip, the menu entry, /spend and
// the "spend" switch stay app.d/spend.js's: it calls spendTabReload when the open session's usage grows or the switch
// changes, and reads spendPrices (the tab's price list) for its model rows' tooltips. (The tab's name in SETTINGS_TABS
// stays web/lib/spend.ts's registerSettingsTab.)
import { provide } from "../../core/bridge.ts";
import { settingsPane } from "../../core/settings.tsx";
import { reload, spendStore } from "./store.ts";

settingsPane("spend", () => import("./SpendPane.tsx"));
provide("spendTabReload", reload);
provide("spendPrices", () => spendStore.getState().prices);
