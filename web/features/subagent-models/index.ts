// Settings > Subagents & team as a React settings tab (Stage 3.8k, D153; React since Stage 8.2g, D417): drawn into
// index.html's #st-agent-models, its code fetched when the tab first shows. The tab's badge and the Models tab's link
// count the allowed models on every settings tab: outside.ts, with the first screen. (The tab's name in SETTINGS_TABS
// stays web/lib/subagent-models.ts's registerSettingsTab.)
import { expose } from "../../core/test-window.ts";
import { settingsPane } from "../../core/settings.tsx";
import { startOutside } from "./outside.ts";
import { smlStore } from "./store.ts";
import { withCss } from "../../core/css.ts";

settingsPane("agent-models", () => withCss("subagent-models", import("./SubagentModelsPane.tsx")));
startOutside();
expose("subagentModels", { store: smlStore, render: () => {} }); // (the e2e's __piayn.smlState; React draws itself)
