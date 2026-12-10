// (Stage 11.4i) What the first screen takes of pr-comment.ts (its registration), apart, so the bundle's main chunk does
// not hold the rest of pr-comment.ts (a chunk takes a module whole; Stage 8.8w2's X-first.ts, as push-first.ts).
import { registerExtensionGroup } from "./extensions";

let registered = false;
/** (Stage 8.8v, D433) What this module registers in core's registries (once per module copy): the page calls it
 * (web/core/lib-setup.ts). */
export function register(): void {
  if (registered) return;
  registered = true;
  registerExtensionGroup("github", "pr-comment"); // its switch on Settings > Extensions' GitHub card (Stage 5.6k, D294)
}
