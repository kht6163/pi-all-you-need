// Settings > Extensions' data (Stage 3.1a, 3.2e; React since Stage 8.2b, D417): the switches GET /api/extensions
// listed, a save in flight, the tab's line, and the card a link asked for. In the first chunk (not the pane's): the
// vanilla page's `event: extensions` and stream `open` reach it before the tab was ever shown (app.d/extensions.js
// forwards them with bridgeCall; the SSE hub comes in 8.5/8.6), and openExtension names its card before the pane loads.
// Every list the server sends carries its revision ({rev, boot}, lib extensionRev): the newest one seen stays; a GET or
// save answer older than an event is left out, and a list from a restarted server (another boot) is taken.
import { createStore } from "zustand/vanilla";
import { api } from "../../core/api.ts";
import { stores } from "../../core/store.ts";
import { page } from "../../core/page-ref.ts";
import { extSwitches } from "./switches.ts";
import { extensionChoice, extensionList, extensionNewer, extensionRev } from "../../lib/extensions.ts";

export type ExtRow = { id: string; on: boolean; default: boolean; set: boolean; title: string; desc: string; unsupported?: boolean };
/** The tab's line: a save's result (drawn in the language shown), or none. */
export type ExtMsg =
  | { kind: "ok"; id: string; on: boolean; title: string }
  | { kind: "error"; code?: string; message?: string; params?: unknown }
  | null;
export type ExtState = {
  /** The switches shown (null: none loaded yet); a save shows its choice here first. */
  list: ExtRow[] | null;
  /** The last list the server sent (a failed save goes back to it). */
  server: ExtRow[] | null;
  rev: { rev: number; boot: string } | null;
  busy: boolean;
  msg: ExtMsg;
  loadFailed: boolean;
  /** Bumped by a save and an event: a GET started before is left out. */
  seq: number;
  /** The card openExtension asked for: scrolled into view and its switch focused once the list shows. */
  want: string | null;
  /** The card whose chosen option gets the focus back after its save (the buttons were disabled meanwhile). */
  refocus: string | null;
};

export const extInitial = (): ExtState => ({ list: null, server: null, rev: null, busy: false, msg: null, loadFailed: false, seq: 0, want: null, refocus: null });
export const extStore = createStore<ExtState>(() => extInitial());
const set = (p: Partial<ExtState>) => extStore.setState(p);
const get = () => extStore.getState();

/** Whether Settings > Extensions shows now. */
const shown = () => { const u = stores().ui.getState(); return u.page === "settings" && u.settingsTab === "extensions"; };

/** Takes a list the server sent (an answer, or an event: `event`) when it is not older than the one shown; whether it did. */
export function take(body: unknown, event: boolean): boolean {
  const rev = extensionRev(body);
  if (!extensionNewer(rev, get().rev, event)) return false;
  // (without the texts: the lazy pane adds them as it draws; they stay in the dictionaries' rest, Stage 10.3z)
  const rows = extensionList(body) as ExtRow[];
  set({ ...(rev ? { rev } : {}), list: rows, server: rows });
  if (!event) page.extListTaken(body); // (the spend, push and session-tags switches; events reach them themselves)
  return true;
}

/** Loads the list (the GET a stream's open may have under way, app.d/extensions.js extSwitches); not during a save. */
export function load(): Promise<void> | undefined {
  if (get().busy) return;
  const seq = get().seq;
  return extSwitches().then(
    (r) => {
      // (a save started meanwhile: its answer is newer than this list)
      if (seq !== get().seq) return;
      set({ loadFailed: false });
      // (a fresh list, e.g. changed in another tab: the last save's line may no longer match the switches)
      if (take(r, false)) set({ msg: null });
    },
    (err: Error) => { if (err.message === "unauthorized" || seq !== get().seq) return; set({ loadFailed: !get().list }); },
  );
}

/** Saves switch `id` on or off (back at its default it follows the default again); the choice shows at once. */
export async function save(id: string, on: boolean, refocus = false): Promise<void> {
  const s = get();
  const row = s.list?.find((r) => r.id === id);
  // (no early return when the card already shows `on`: it may be stale, changed from another tab; the POST is idempotent)
  if (s.busy || !row) return;
  set({ busy: true, seq: s.seq + 1, list: s.list!.map((r) => (r.id === id ? { ...r, on } : r)) });
  let msg: ExtMsg = null;
  try {
    const r = await api("/api/extensions", { method: "POST", body: JSON.stringify(extensionChoice(row, on)) });
    if (take(r, false)) msg = { kind: "ok", id, on, title: row.title };
    // (an event newer than this answer came meanwhile, a later change from elsewhere: its list stays, no saved line)
    else set({ list: get().server });
  } catch (e) {
    const err = e as { code?: string; message?: string; params?: unknown };
    // (the last list the server sent: an event during the save may have changed it)
    set({ list: get().server });
    if (!(err.message === "unauthorized" && !err.code)) msg = { kind: "error", code: err.code, message: err.message, params: err.params };
  }
  set({ busy: false, msg, refocus: refocus ? id : null });
}

/**
 * `event: extensions` {extensions, rev, boot} (Stage 3.2e): the list changed (here or elsewhere). A newer list replaces
 * the one kept and a GET started before it is left out; no request. A save in flight keeps its disabled buttons.
 */
export function onEvent(body: unknown): void {
  if (!take(body, true)) return; // (nothing new: e.g. this tab's own save, its answer already taken)
  set({ seq: get().seq + 1, loadFailed: false, msg: null });
}

/** A stream opened or reconnected: an event sent while it was down is not sent again, so the tab, when it shows, loads. */
export function onStreamOpen(): void {
  if (shown()) void load();
}

/** openExtension(id): that card in view and its switch focused at the next list. */
export function want(id: string): void { set({ want: typeof id === "string" ? id : null }); }

// Cards a vanilla feature added to (App.emit("extCard")): drawn again at once by renderExtensions (app.d/background.js
// redraws its limit after a save and focuses a button right after).
const redraws = new Set<() => void>();
export function onRedraw(f: () => void): () => void { redraws.add(f); return () => { redraws.delete(f); }; }
export function redraw(): void { for (const f of [...redraws]) f(); }
