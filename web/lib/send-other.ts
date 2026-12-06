// ---- the composer's send keys (Stage 4.8j, D245) and sending the other way (Stage 4.1l, D199; after pi-pocket (MIT)
// 0.28.0-beta.1 #207 28d2f0fa web/composer.js). Enter is a new line; ⌘+Enter on a Mac (Ctrl+Enter elsewhere) sends, and
// with Shift added sends the other way: while the agent works, the other of Steer and Queue (the chosen chip stays as it
// is; Interrupt is never swapped; with no run it sends as the plain chord does). On a touch screen (a phone, or a tablet
// even with a hardware keyboard) no key sends: only the Send button. (Stage 9.9c, D466, Q4) Alt (Option) + Enter also sends
// the other way, beside the chords above (Shift or not; never with Ctrl or ⌘ too). app.js's composer keydown and form submit and the
// PiP panel's composer (web/features/pip) use it.
import { registerShortcut } from "./core-ui";
/** The other of steer and followUp (POST /messages whenBusy); interrupt (or anything else) stays. */
export function otherMode(mode: any) {
  return mode === "steer" ? "followUp" : mode === "followUp" ? "steer" : mode;
}
/**
 * What a composer keydown does: "send" (Enter with the platform's modifier: ⌘ on a Mac, Ctrl elsewhere; not both),
 * "other" (the same with Shift, or Alt+Enter alone), or null (anything else: a plain Enter is a new line). Never on a
 * touch screen (env.touch) or while composing (IME).
 */
export function sendKey(e: any, env: any = {}) {
  if (!e || env.touch || e.key !== "Enter" || e.isComposing || e.keyCode === 229) return null;
  if (e.altKey) return e.ctrlKey || e.metaKey ? null : "other";
  const mod = env.mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  if (!mod) return null;
  return e.shiftKey ? "other" : "send";
}

let registered = false;
/** (Stage 8.8v, D433) What this module registers in core's registries (once per module copy): install calls it, and the page
 * (web/core/lib-setup.ts) without the export object. */
export function register(): void {
  if (registered) return;
  registered = true;
  registerShortcut("keys.composer", "Mod Shift Enter", "keys.sendOther");
  registerShortcut("keys.composer", "Alt Enter", "keys.sendOther");
}

export function install(root: any): void {
  const api = root.PiaynLib;
  register();
  Object.assign(api, { otherMode, sendKey });
}
