// (Stage 8.8w2, D432) What the first screen takes of push.ts (its registrations and the names the page's eager modules
// read), apart, so the bundle's main chunk does not hold the rest of push.ts (a chunk takes a module whole); push.ts
// imports these back and exports them as before.
import { registerCommand } from "./core-composer";
import { registerExtensionGroup } from "./extensions";

/** "/push" (nothing: the folder's origin, else upstream), "/push origin", "/push upstream": {remote?} or {usage: true}. */
export function pushArg(arg: any) {
  const a = String(arg ?? "").trim().toLowerCase();
  if (!a) return {};
  if (a === "origin" || a === "upstream") return { remote: a };
  return { usage: true };
}

let registered = false;
/** (Stage 8.8v, D433) What this module registers in core's registries (once per module copy): install calls it, and the page
 * (web/core/lib-setup.ts) without the export object. */
export function register(): void {
  if (registered) return;
  registered = true;
  registerCommand({ name: "push", args: "[origin|upstream]", session: true });
  registerExtensionGroup("github", "push"); // its switch on Settings > Extensions' GitHub card (Stage 5.6k, D294)
}

/** (Stage 8.8w2) index.ts's install: the registrations (push.ts's install puts the names on the object). */
export function install(_root: any): void {
  register();
}
