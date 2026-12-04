// Settings > MCP's data (Stage 3.7h, D142; React since Stage 8.2c, D417): the list GET /api/mcp answered (lib mcpView),
// the view (#smc-scope: global, an SSH host's, a project's — localStorage piayn.mcp.scope keeps only that), a change in
// flight, the tab's line, the edit draft and the add card, the "⋯" parts / <details> / diffs that are open, and the logs
// fetched. In the first chunk (not the pane's): the vanilla page's `event: mcp`, the "mcp" switch's `event: extensions`
// and a stream's `open` (app.d/mcp.js forwards them with bridgeCall; no SSE hub before 8.5/8.6) and the project
// header's ⋯ > MCP (openMcp) reach it before the tab was ever shown.
// The drafts are plain objects the pane changes in place (as app.d/mcp.js did) and then calls redraw(): each keystroke
// draws the pane again, and React keeps the caret and the focus (no "set the hint without a render" any more).
import { createStore } from "zustand/vanilla";
import { api } from "../../core/api.ts";
import { pageLib } from "../../core/globals.ts";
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

/** A view picked: its list is loaded; the draft, the line and (an untouched add card's) scope follow. */
export function setScope(pid: string): void {
  try { globalThis.localStorage?.setItem("piayn.mcp.scope", pid); } catch {}
  const add = get().add;
  if (add && !add.dirty) add.scope = pid;
  set({ scope: pid, data: null, draft: null, msg: null }); // (Stage 3.7r) a line about the other view's servers does not stay
  void fetchList();
}

// (Stage 4.8g, D243) The `mcp` events heard while a GET was on its way (the newest request's) are merged into its answer.
let seq = 0;
let heard: unknown[] | null = null;
/** A change began: a GET started before it is left out. */
export const bumpSeq = () => { seq++; };
/** GET the list of the view now. */
export async function fetchList(): Promise<void> {
  const my = ++seq;
  const pid = scopeNow();
  const mine: unknown[] = heard = [];
  let again = false;
  const L = pageLib();
  try {
    const r = await api(`/api/mcp${pid ? `?${isHost(pid) ? "host" : "project"}=${encodeURIComponent(pid)}` : ""}`);
    if (my !== seq) return;
    let data = L.mcpView(r);
    for (const ev of mine) { const m = L.mcpMerge(data, ev); if (m.reload) again = true; else data = m.view; }
    set({ data, loadFailed: false });
  } catch (e) {
    const err = e as { message?: string; code?: string };
    if (err.message === "unauthorized" || my !== seq) return;
    // (wave 7.6) a host view of a host that is gone: the global view
    if (err.code === "mcp_no_host" && isHost(pid)) { if (heard === mine) heard = null; setScope(""); return; }
    set({ data: null, loadFailed: true });
  } finally { if (heard === mine) heard = null; }
  reloadOpenLogs(); // (Stage 3.7r) after a change, a test, an install or a reload: the open log boxes too
  if (again && shown()) void load();
}
/** Loads the list, unless something is typed or in flight (a catch-up on focus too). */
export async function load(): Promise<void> {
  const s = get();
  if (s.busy || s.draft || s.add?.dirty) return;
  await fetchList();
}

// ---- logs
const logSeq = new Map<string, number>();
/** GET a server's log. `quiet` (an open box loaded again): the text shown stays until the answer; an older answer is dropped. */
export async function loadLog(s: any, quiet = false): Promise<void> {
  const n = (logSeq.get(s.id) || 0) + 1;
  logSeq.set(s.id, n);
  const logs = get().logs, had = logs.get(s.id);
  if (!quiet || !had || typeof had !== "object") { logs.set(s.id, "loading"); redraw(); }
  const pid = scopeNow();
  let got: LogBox;
  try {
    const r = await api(`/api/mcp/${encodeURIComponent(s.id)}/log${pid ? `?project=${encodeURIComponent(pid)}` : ""}`);
    got = pageLib().mcpStderrLines(r);
  } catch { got = quiet && had && typeof had === "object" ? had : "failed"; }
  if (logSeq.get(s.id) !== n) return;
  get().logs.set(s.id, got);
  redraw();
}
/** Every open log box loaded again (quietly); `ids`: only those servers'. */
export function reloadOpenLogs(ids?: string[]): void {
  const d = get().data;
  if (!d) return;
  for (const key of get().details) {
    if (!key.endsWith(":log")) continue;
    const s = d.servers.find((x: any) => `${x.id}:log` === key);
    if (s && (!ids || ids.includes(s.id))) void loadLog(s, true);
  }
}

// ---- what the vanilla page forwards (app.d/mcp.js)
/**
 * `event: mcp` {rev, boot, config, instances, install}: a config change (or one missed) loads the list again when the
 * tab shows (else its next showing does); an instance event updates the cards' states in place, with no request.
 */
export function onEvent(ev: { data: unknown }): void {
  if (heard) heard.push(ev.data);
  const d = get().data;
  if (!d) return;
  const m = pageLib().mcpMerge(d, ev.data);
  if (m.reload) { if (shown()) void load(); return; }
  if (m.view === d) return;
  // (Stage 3.7r) a server whose install or instance state changed: its open log box loads again (not on every event)
  const sig = (s: any) => `${s.install.state}|${s.instances.map((i: any) => `${i.project}:${i.state}`).join(",")}`;
  const moved = m.view.servers.filter((s: any) => { const was = d.servers.find((x: any) => x.id === s.id); return !was || sig(was) !== sig(s); }).map((s: any) => s.id);
  set({ data: m.view });
  if (shown() && moved.length) reloadOpenLogs(moved);
}
/** `event: extensions` (its parsed body): the "mcp" switch turned on or off: the banner and every status follow. */
export function onSwitch(body: any): void {
  const d = get().data;
  if (!d) return;
  const row = body && Array.isArray(body.extensions) ? body.extensions.find((x: any) => x && x.id === "mcp") : null;
  if (!row || typeof row.on !== "boolean" || row.on === d.enabled) return;
  set({ data: { ...d, enabled: row.on } });
  if (shown()) void load();
}
/** A stream (re)opened: an event sent while it was down is not replayed, so the tab, when it shows, loads again. */
export function onStreamOpen(): void { if (shown()) void load(); }
/** The project header's "MCP" (headMenu 27): that project's view (./index.ts then opens the tab). */
export function openMcp(pid: string): void {
  if (pid && pid !== get().scope) {
    try { globalThis.localStorage?.setItem("piayn.mcp.scope", pid); } catch {}
    set({ scope: pid, data: null, draft: null });
  }
  set({ msg: null });
}
/** The open listbox's close (web/ui/listbox.tsx sets it while one is open; the "mcp-listbox" overlay calls it). */
export { listboxCloser } from "../../ui/listbox-closer.ts";
