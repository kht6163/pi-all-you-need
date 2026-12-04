// (Stage 8.8w2, D432) What the first screen takes of files.ts (its registrations and the names the page's eager modules
// read), apart, so the bundle's main chunk does not hold the rest of files.ts (a chunk takes a module whole); files.ts
// imports these back and exports them as before.
import { registerShortcut } from "./core-ui";

/** The most open folders remembered for one session (the oldest go first). */
export const FILES_OPEN_MAX = 300;
export const openKey = (sid: any) => `piayn.files.open.${sid}`;
/** Stores the open folders of `sid` (none: the key goes). Never throws. */
export function writeOpenFolders(store: any, sid: any, open: any) {
  try {
    if (!store) return;
    const list = [...(open || [])].slice(-FILES_OPEN_MAX);
    if (list.length) store.setItem(openKey(sid), JSON.stringify(list)); else store.removeItem(openKey(sid));
  } catch {}
}
/**
 * Has a run of session `sid` ended since the last state (Stage 3.2d), so its files may have changed? As app.js
 * syncChangesAfter reads the states: once idle again (no answer, no "!" command running: state.shell.running) after
 * a busy state, or with a tool or command ("shell") entry newer than the last idle state's (a quick run's states can
 * all arrive idle); also when its branch or worktree changed (a branch first known after a session opens is no
 * change). `track`: the caller's object, kept between states (reset when `sid` changes).
 */
export function treeRunEnded(track: any, state: any, sid: any) {
  if (!state || typeof state !== "object") return false;
  if (track.sid !== sid) Object.assign(track, { sid, seen: null, busy: false, head: null, moved: false });
  const head = { branch: typeof state.branch === "string" ? state.branch : null, worktree: JSON.stringify(state.worktree ?? null) }, was = track.head;
  if (was && (head.worktree !== was.worktree || (was.branch !== null && head.branch !== null && head.branch !== was.branch))) track.moved = true;
  if (!was || head.branch !== null || head.worktree !== was.worktree) track.head = head;
  if (state.busy || (state.shell && state.shell.running)) { track.busy = true; return false; }
  let top = 0;
  for (const it of Array.isArray(state.items) ? state.items : []) if (it && (it.type === "tool" || it.type === "shell") && typeof it.entryId === "number") top = Math.max(top, it.entryId);
  const ran = track.moved || (track.seen !== null ? top > track.seen : track.busy);
  Object.assign(track, { seen: top, busy: false, moved: false });
  return ran;
}
/**
 * Is this keydown Alt+E (the Files tile)? By e.code, so the layout and the Alt/Option character do not matter; not
 * with AltGr, Ctrl, ⌘ or Shift, not on auto-repeat or during IME composition, and on a Mac not while typing (Option+E
 * types an accent there). env: { mac, typing, altGraph } as for shortcutAction.
 */
export function filesShortcut(e: any, env: any = {}) {
  if (!e || e.repeat || e.isComposing || e.keyCode === 229) return false;
  if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || env.altGraph || (env.mac && env.typing)) return false;
  return String(e.code || "") === "KeyE";
}

let registered = false;
/** (Stage 8.8v, D433) What this module registers in core's registries (once per module copy): install calls it, and the page
 * (web/core/lib-setup.ts) without the export object. */
export function register(): void {
  if (registered) return;
  registered = true;
  registerShortcut("keys.sessions", "Alt E", "keys.files");
}

/** (Stage 8.8w2) index.ts's install: the registrations (files.ts's install puts the names on the object). */
export function install(_root: any): void {
  register();
}
