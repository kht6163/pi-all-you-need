// (Stage 11.1e, D563) What the first screen takes of Settings > Skills: its tab's name, right after MCP. The tab itself
// (the list, the load modes) is web/features/skills' lazy pane.
import { registerSettingsTab } from "./core-models";

let registered = false;
/** What this module registers in core's registries (once per module copy): install calls it, and the page (web/core/lib-setup.ts). */
export function register(): void {
  if (registered) return;
  registered = true;
  registerSettingsTab("skills", "mcp");
}

/** web/lib/index.ts's install: the registrations. */
export function install(_root: any): void {
  register();
}
