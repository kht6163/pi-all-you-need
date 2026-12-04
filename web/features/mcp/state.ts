// Settings > MCP's state (Stage 8.8w3, D432: split from ./store.ts like agent-defs' state.ts) — in the first chunk: the
// store the tab draws (window.__piayn.mcp), the view chosen, the project header's ⋯ > MCP (openMcp), and the doors of
// the page's `event: mcp` / `event: extensions` / a stream's `open`. The list's GET, its merge (lib mcpView, mcpMerge)
// and the logs are ./store.ts, the pane's chunk: an event only needs merging into a list loaded already — that is, once
// ./store.ts is here (it plugs its handlers into `live` as it loads); before, there is nothing to merge into.
// The drafts are plain objects the pane changes in place (as app.d/mcp.js did) and then calls redraw(): each keystroke
// draws the pane again, and React keeps the caret and the focus (no "set the hint without a render" any more).
import { createStore } from "zustand/vanilla";
import { chunk } from "../../core/chunk.ts";
import { page } from "../../core/page-ref.ts";
import { stores } from "../../core/store.ts";

export type Msg = { fn: () => string; kind: string } | null;
export type LogBox = { stderr: string[]; install: string } | "loading" | "failed";
export type McpState = {
  /** The list (lib mcpView; null: none loaded for this view yet). */
  data: any | null;
  /** The view chosen ("" global, an SSH host's id, a project's id). */
  scope: string;
  busy: boolean;
  msg: Msg;
  /** The card being edited (lib mcpDraftOf), or null. */
  draft: any | null;
  /** The add card (#smc-add) while open, or null. */
  add: any | null;
  loadFailed: boolean;
  /** Cards whose "⋯" part is open, the <details> open (`<id>:tools`, `<id>:log`, `<id>:limits`), tools whose diff shows (`<id>:<tool>`). */
  open: Set<string>;
  details: Set<string>;
  diffs: Set<string>;
  /** Logs fetched for open log <details>: id -> {stderr, install} | "loading" | "failed". */
  logs: Map<string, LogBox>;
  /** Selectors: the first one found (and enabled) takes the focus after the next draw. */
  focus: string[] | null;
  /** A control (data-ui-key) a change disabled while it had the focus: it gets it back once enabled (unless the focus moved). */
  focusWait: string | null;
  /** Bumped by redraw() (a draft changed in place). */
  v: number;
};

let saved = "";
try { saved = globalThis.localStorage?.getItem("piayn.mcp.scope") || ""; } catch {}
export const mcpInitial = (): McpState => ({
  data: null, scope: saved, busy: false, msg: null, draft: null, add: null, loadFailed: false,
  open: new Set(), details: new Set(), diffs: new Set(), logs: new Map(), focus: null, focusWait: null, v: 0,
});
export const mcpStore = createStore<McpState>(() => mcpInitial());
export const get = () => mcpStore.getState();
export const set = (p: Partial<McpState>) => mcpStore.setState(p);
/** Draw again (a draft or one of the sets changed in place). */
export const redraw = () => mcpStore.setState((s) => ({ v: s.v + 1 }));
export const setMsg = (fn: (() => string) | null, kind = "") => set({ msg: fn ? { fn, kind } : null });

/** Whether Settings > MCP shows now. */
export const shown = () => { const u = stores().ui.getState(); return u.page === "settings" && u.settingsTab === "mcp"; };
type Project = { id: string; path?: string; name?: string; host?: { id: string; name: string }; [k: string]: unknown };
export const projects = (): Project[] => (page.projects() as Project[] | undefined) ?? [];

/** (wave 7.6) An SSH host's id (the host view's scope value; a project's id starts with p). */
const HID = /^h[a-z0-9]{10}$/;
export const isHost = (v: unknown): v is string => typeof v === "string" && HID.test(v);
/** The view the tab shows: a known project's id, an SSH host's id, or "" (global). */
export function scopeNow(): string {
  const v = get().scope;
  return v && (projects().some((p) => p.id === v) || isHost(v)) ? v : "";
}
/** The project of a project view (null: the global or a host view). */
export const projectOf = (v: string): Project | null => (v && !isHost(v) ? projects().find((p) => p.id === v) || null : null);
/** A host's name from the list (its id when the list does not have it). */
export const hostName = (id: string): string => { const d = get().data; const h = d && d.hosts.find((x: any) => x.id === id); return h ? h.name : id; };

/** ./store.ts's event handlers, set as it loads (until then no list is loaded, so an event has nothing to change). */
export const live: { onEvent?: (ev: { data: unknown }) => void; onSwitch?: (body: any) => void } = {};
/** `event: mcp` (./store.ts onEvent). */
export const mcpEvent = (ev: { data: unknown }): void => live.onEvent?.(ev);
/** `event: extensions` (its parsed body): the "mcp" switch (./store.ts onSwitch). */
export const mcpSwitch = (body: any): void => live.onSwitch?.(body);
/** A stream (re)opened: an event sent while it was down is not replayed, so the tab, when it shows, loads again. */
export function onStreamOpen(): void { if (shown()) void chunk(import("./store.ts")).then((m) => m.load()); }
/** The project header's "MCP" (headMenu 27): that project's view (./index.ts then opens the tab). */
export function openMcp(pid: string): void {
  if (pid && pid !== get().scope) {
    try { globalThis.localStorage?.setItem("piayn.mcp.scope", pid); } catch {}
    set({ scope: pid, data: null, draft: null });
  }
  set({ msg: null });
}
