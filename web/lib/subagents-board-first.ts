// (Stage 8.8w2, D432) What the first screen takes of subagents-board.ts (its registrations and the names the page's eager modules
// read: the Alt+B shortcut; Stage 8.8w3: the board's view, rows and moves are subagents-board.ts's again, the running store's
// requests being lazy), apart, so the bundle's main chunk does not hold the rest of subagents-board.ts (a chunk takes a module whole); subagents-board.ts
// imports these back and exports them as before.
import { registerShortcut } from "./core-ui";

/**
 * Is this keydown Alt+B (the board)? By e.code, so the layout and the Alt/Option character do not matter; not with
 * AltGr, Ctrl, ⌘ or Shift, not on auto-repeat or during IME composition, and on a Mac not while typing (Option+B types
 * a character there). env: { mac, typing, altGraph } as for shortcutAction (lib.d/files.js filesShortcut's rule).
 */
export function boardShortcut(e: any, env: any = {}) {
  if (!e || e.repeat || e.isComposing || e.keyCode === 229) return false;
  if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || env.altGraph || (env.mac && env.typing)) return false;
  return String(e.code || "") === "KeyB";
}

let registered = false;
/** (Stage 8.8v, D433) What this module registers in core's registries (once per module copy): install calls it, and the page
 * (web/core/lib-setup.ts) without the export object. */
export function register(): void {
  if (registered) return;
  registered = true;
  registerShortcut("keys.general", "Alt B", "sb.keys");
}

/** (Stage 8.8w2) index.ts's install: the registrations (subagents-board.ts's install puts the names on the object). */
export function install(_root: any): void {
  register();
}
