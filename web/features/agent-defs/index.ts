// Settings > Agent definitions as a React settings tab (Stage 3.9l, D174; React since Stage 8.2i, D417): drawn into
// index.html's #st-agent-defs, its code fetched when the tab first shows. (Stage 8.7b) The composer's @ list
// (./mentions.ts, hook "mentionItems" 100) and `event: agents` (a save or delete anywhere: the @ lists ask again, the
// open view reloads) are here too (were app.d/agent-defs.js). (The tab's name in SETTINGS_TABS stays web/lib/agent-defs.ts's
// registerSettingsTab; a person's call in the transcript: web/features/transcript/more.tsx.)
import { hook } from "../../core/hub.ts";
import { sse } from "../../core/sse.ts";
import { expose } from "../../core/test-window.ts";
import { onForget } from "../../core/lifecycle.ts";
import { settingsPane } from "../../core/settings.tsx";
import { agMentionItems, agMentionsClear, agMentionsForget } from "./mentions.ts";
import { agStore, reload } from "./state.ts";
import { withCss } from "../../core/css.ts";
import { page } from "../../core/page-ref.ts";

if (page.has("on")) {
  hook("mentionItems", 100, agMentionItems);
  sse("agents", () => { agMentionsClear(); reload(); }, 174); // a definition saved or deleted (Stage 3.9l)
  onForget(76, agMentionsForget);
}

settingsPane("agent-defs", () => withCss("agent-defs", import("./AgentDefsPane.tsx")));
expose("agentDefs", { get agScope() { return agStore.getState().scope; } }); // (the e2e's __piayn.agScope)
