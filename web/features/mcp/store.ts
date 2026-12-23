// Settings > MCP's requests (Stage 3.7h, D142; React since Stage 8.2c, D417; Stage 8.8w3, D432: the pane's chunk — the
// state is ./state.ts, in the first chunk): the list GET /api/mcp answered (lib mcpView), the `mcp` events merged into it
// (lib mcpMerge), the logs fetched. It plugs onEvent / onSwitch into ./state.ts's `live` as it loads.
import { api } from "../../core/api.ts";
import { mcpMerge, mcpStderrLines, mcpView } from "../../lib/mcp.ts";
import { get, isHost, live, redraw, scopeNow, set, shown, type LogBox } from "./state.ts";

export * from "./state.ts";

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
  try {
    const r = await api(`/api/mcp${pid ? `?${isHost(pid) ? "host" : "project"}=${encodeURIComponent(pid)}` : ""}`);
    if (my !== seq) return;
    let data = mcpView(r);
    for (const ev of mine) { const m = mcpMerge(data, ev); if (m.reload) again = true; else data = m.view; }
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
    got = mcpStderrLines(r);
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
  const m = mcpMerge(d, ev.data);
  if (m.reload) { if (shown()) void load(); return; }
  if (m.view === d) return;
  // (Stage 3.7r) a server whose install or instance state changed: its open log box loads again (not on every event)
  const sig = (s: any) => `${s.install.state}|${s.instances.map((i: any) => `${i.project}:${i.state}`).join(",")}`;
  const moved = m.view.servers.filter((s: any) => { const was = d.servers.find((x: any) => x.id === s.id); return !was || sig(was) !== sig(s); }).map((s: any) => s.id);
  set({ data: m.view });
  if (shown() && moved.length) reloadOpenLogs(moved);
}
/** `event: extensions` (its parsed body): the "mcp" switch turned on or off: the banner and every status follow; "secret-masking" too. */
export function onSwitch(body: any): void {
  const d = get().data;
  if (!d) return;
  const rowOf = (id: string) => (body && Array.isArray(body.extensions) ? body.extensions.find((x: any) => x && x.id === id) : null);
  // (Stage 13.0g) "secret-masking": the cards' masking switch shows only while it is on
  const mask = rowOf("secret-masking"), masking = typeof mask?.on === "boolean" ? mask.on : d.masking;
  if (masking !== d.masking) set({ data: { ...d, masking } });
  const row = rowOf("mcp");
  if (!row || typeof row.on !== "boolean" || row.on === d.enabled) return;
  set({ data: { ...d, masking, enabled: row.on } });
  if (shown()) void load();
}
live.onEvent = onEvent;
live.onSwitch = onSwitch;
/** The open listbox's close (web/ui/listbox.tsx sets it while one is open; the "mcp-listbox" overlay calls it). */
export { listboxCloser } from "../../ui/listbox-closer.ts";
