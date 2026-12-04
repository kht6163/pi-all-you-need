// (Stage 8.8w2, D432) What the first screen takes of webhooks.ts (its registrations and the names the page's eager modules
// read), apart, so the bundle's main chunk does not hold the rest of webhooks.ts (a chunk takes a module whole); webhooks.ts
// imports these back and exports them as before.
import { registerSettingsTab } from "./core-models";

let registered = false;
/** (Stage 8.8v, D433) What this module registers in core's registries (once per module copy): install calls it, and the page
 * (web/core/lib-setup.ts) without the export object. */
export function register(): void {
  if (registered) return;
  registered = true;
  registerSettingsTab("webhooks");
}

/** (Stage 8.8w2) index.ts's install: the registrations (webhooks.ts's install puts the names on the object). */
export function install(_root: any): void {
  register();
}
