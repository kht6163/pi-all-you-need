// Settings > Agent definitions as a React settings tab (Stage 3.9l, D174; React since Stage 8.2i, D417): drawn into
// index.html's #st-agent-defs, its code fetched when the tab first shows. app.d/agent-defs.js keeps the composer's @
// list, the "agent-call" item and `event: agents`, which reloads the open view through agentDefsReload. (The tab's name
// in SETTINGS_TABS stays web/lib/agent-defs.ts's registerSettingsTab.)
import { provide } from "../../core/bridge.ts";
import { settingsPane } from "../../core/settings.tsx";
import { agStore, reload } from "./store.ts";

settingsPane("agent-defs", () => import("./AgentDefsPane.tsx"));
provide("agentDefsReload", reload);
provide("agentDefs", { get agScope() { return agStore.getState().scope; } }); // (the e2e's __piayn.agScope)
