// The settings dialog (Stage 8.7g, D426): drawn into index.html's #settings when the page has it (Frame.tsx), its moves
// (frame.ts) lent to the vanilla page by name — app.js's openSettings, showSettings, selectTab, hideSettings,
// closeSettings, leaveSettings, syncHash and catchUp are one-line adapters — and the page's catching up (back to this
// browser tab) and its Esc. Also the shared listbox's overlay (web/ui/listbox.tsx; app.d/mcp-listbox.js's registration,
// at its numbers: login 77, hashchange 37, open:overlay 27, settings 47, open:settings 57).
import { mountNow, overlay, provide, registerIsland } from "../../core/bridge.ts";
import { page } from "../../core/page-ref.ts";
import { listboxCloser } from "../../ui/listbox-closer.ts";
import { catchUp, closeSettings, hideSettings, leaveSettings, onEscape, openSettings, selectTab, showSettings, syncHash } from "./frame.ts";
import { SettingsFrame } from "./Frame.tsx";

provide("openSettings", openSettings);
provide("showSettings", showSettings);
provide("selectTab", selectTab);
provide("hideSettings", hideSettings);
provide("closeSettings", closeSettings);
provide("leaveSettings", leaveSettings);
provide("syncHash", syncHash);
provide("catchUp", catchUp);
registerIsland("settings", SettingsFrame);
if (typeof document !== "undefined") {
  const host = document.getElementById("settings");
  if (host) mountNow(host, "settings");
  document.addEventListener("visibilitychange", () => { if (!document.hidden) catchUp(); });
  addEventListener("focus", catchUp);
  addEventListener("keydown", onEscape);
}
if (page.has("overlay")) overlay("mcp-listbox", () => listboxCloser.f?.(), { login: 77, hashchange: 37, "open:overlay": 27, settings: 47, "open:settings": 57 });
