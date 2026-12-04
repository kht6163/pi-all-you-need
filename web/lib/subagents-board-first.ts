// (Stage 8.8w2, D432) What the first screen takes of subagents-board.ts (its registrations and the names the page's eager modules
// read), apart, so the bundle's main chunk does not hold the rest of subagents-board.ts (a chunk takes a module whole); subagents-board.ts
// imports these back and exports them as before.
import { boardWorkflow } from "./workflows-first";
import { registerShortcut } from "./core";

/** The states, most urgent first: the order of the bar, the pills, a row's squares and its summary (Stage 5.2b, D273:
 * queued, asked and not yet at work). */
export const BOARD_STATES = ["failed", "working", "queued", "stopped", "done"];
const ID = /^\d{1,15}$/;
const str = (v: any) => (typeof v === "string" ? v : "");
const num = (v: any) => (Number.isSafeInteger(v) && v > 0 ? v : 0);
function nowOf(n: any) {
  if (!n || typeof n !== "object") return null;
  if (typeof n.tool === "string" && n.tool) return { tool: n.tool, ...(typeof n.arg === "string" && n.arg ? { arg: n.arg } : {}) };
  if (typeof n.text === "string" && n.text) return { text: n.text };
  if (n.compacting === true) return { compacting: true };
  if (n.thinking === true) return { thinking: true };
  return null;
}
/**
 * The server's answer, read safely: {sessions: [{id, title, archived, agents: [{name, id, state, asked, askedAt,
 * answeredAt, error, dismissed, needs, now}], older: {done, stopped, failed}}], now}. Anything malformed is left out.
 * (Stage 5.6a, D291) needs and stalled are the server's judgements (the Priority view's and the stall watch's).
 */
export function boardView(data: any) {
  const sessions = [];
  for (const s of data && Array.isArray(data.sessions) ? data.sessions : []) {
    if (!s || !ID.test(String(s.id))) continue;
    const agents = [];
    for (const a of Array.isArray(s.agents) ? s.agents : []) {
      if (!a || !ID.test(String(a.id)) || typeof a.name !== "string" || !BOARD_STATES.includes(a.state)) continue;
      const now = a.state === "working" ? nowOf(a.now) : null;
      agents.push({
        name: a.name, id: String(a.id), sid: String(s.id), state: a.state, asked: str(a.asked), askedAt: num(a.askedAt), answeredAt: num(a.answeredAt),
        error: a.state === "failed" ? str(a.error) : "", dismissed: a.state === "failed" && a.dismissed === true, needs: a.state === "failed" && a.needs === true, ...(now ? { now } : {}),
        // (Stage 4.9j, D254) its waiting messages; a working one's last activity; (Stage 5.6a) since when the stall
        // watch calls it stalled (0: it does not)
        queued: num(a.queued), ...(a.state === "working" && num(a.lastAt) ? { lastAt: num(a.lastAt) } : {}), stalled: a.state === "working" ? num(a.stalled) : 0,
        // (Stage 5.0k, D267) the model it runs on now, when the server knows it
        ...(boardModel(a.model) ? { model: boardModel(a.model) } : {}),
        // (Stage 5.2b, D273) a working one's run so far; its `since` is when the run started
        ...(a.state === "working" && boardProgress(a.progress) ? { progress: boardProgress(a.progress) } : {}),
        // (Stage 5.2l, D276) a workflow node's child: its run and node (lib.d/workflows.js boardWorkflow)
        ...(boardWorkflow && boardWorkflow(a.workflow) ? { workflow: boardWorkflow(a.workflow) } : {}),
      });
    }
    const o = s.older || {};
    sessions.push({ id: String(s.id), title: str(s.title), archived: s.archived === true, agents, older: { done: num(o.done), stopped: num(o.stopped), failed: num(o.failed) } });
  }
  return { sessions, now: num(data && data.now) };
}
/** (Stage 5.2b) A run's progress as the server sent it: {turns, tools, more, since (0: unknown)}, or null. */
export function boardProgress(p: any) {
  if (!p || typeof p !== "object") return null;
  const n = (v: any) => (Number.isSafeInteger(v) && v >= 0 ? v : 0);
  return { turns: n(p.turns), tools: n(p.tools), more: p.more === true, since: num(p.since) };
}
/** (Stage 5.0k) A subagent's model as the server sent it: {provider, modelId, thinking ("" for none), other}, or null. */
export function boardModel(m: any) {
  if (!m || typeof m !== "object" || typeof m.provider !== "string" || !m.provider || typeof m.modelId !== "string" || !m.modelId) return null;
  return { provider: m.provider, modelId: m.modelId, thinking: typeof m.thinking === "string" && m.thinking !== "off" ? m.thinking : "", other: m.other === true };
}
/** Whether a subagent needs you (piayn has no approvals, D152): the server says so (Stage 5.6a, D291: a failure nobody
 * dismissed, a workflow node's once its run is over or paused; the Priority view counts the same). */
export function boardNeeds(a: any) { return !!a && a.needs === true; }
const lastAt = (a: any) => Math.max(a.answeredAt || 0, a.askedAt || 0);
/**
 * One row per session: those with a subagent that needs you first, then the most at work, then the most recent; in
 * a row the squares by state (most urgent first), the newest first within a state. Each row: {id, title, archived,
 * agents, counts (per state, the older finished ones the server left out included), older (their total), needs}.
 */
export function boardRows(view: any) {
  const rows = (view && view.sessions ? view.sessions : []).filter((s: any) => s.agents.length).map((s: any) => {
    const agents = [...s.agents].sort((a, b) => BOARD_STATES.indexOf(a.state) - BOARD_STATES.indexOf(b.state) || lastAt(b) - lastAt(a) || Number(b.id) - Number(a.id));
    const counts = Object.fromEntries(BOARD_STATES.map((k) => [k, agents.filter((a) => a.state === k).length + (s.older[k] || 0)]));
    const older = (s.older.done || 0) + (s.older.stopped || 0) + (s.older.failed || 0);
    return { id: s.id, title: s.title, archived: s.archived, agents, counts, older, needs: agents.some(boardNeeds), recent: Math.max(0, ...agents.map(lastAt)) };
  });
  return rows.sort((a: any, b: any) => Number(b.needs) - Number(a.needs) || b.counts.working - a.counts.working || b.recent - a.recent || Number(b.id) - Number(a.id));
}
/** What needs you, in the rows' order. */
export function boardNeedsList(rows: any) { return (rows || []).flatMap((r: any) => r.agents.filter(boardNeeds)); }
/** The squares' ids, row by row (the arrows move on this grid). */
export function boardGrid(rows: any) { return (rows || []).map((r: any) => r.agents.map((a: any) => a.id)).filter((ids: any) => ids.length); }
/**
 * The square an arrow key moves to from `selected` on the grid: left/right along a row, wrapping to the row before or
 * after; up/down to the same column of the row above or below (or its last square). The first square when nothing is
 * selected (or the selected one is gone); null for another key or an empty grid.
 */
export function boardMove(grid: any, selected: any, key: any) {
  if (!grid || !grid.length || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(key)) return null;
  let row = grid.findIndex((ids: any) => ids.includes(selected));
  if (row < 0) return grid[0][0];
  let col = grid[row].indexOf(selected);
  if (key === "ArrowRight") { if (col < grid[row].length - 1) col++; else if (row < grid.length - 1) { row++; col = 0; } }
  else if (key === "ArrowLeft") { if (col > 0) col--; else if (row > 0) { row--; col = grid[row].length - 1; } }
  else if (key === "ArrowDown") { if (row < grid.length - 1) { row++; col = Math.min(col, grid[row].length - 1); } }
  else if (row > 0) { row--; col = Math.min(col, grid[row].length - 1); }
  return grid[row][col];
}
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
