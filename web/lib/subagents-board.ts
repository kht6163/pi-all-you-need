// The subagents board (Stage 3.8i, D152; after pi-pocket (MIT) web/subagents-board.js): the server's answer
// (GET /api/subagents/board, src/features/subagents-board.ts) read safely, and the board's rows, counts, filter,
// search, sub-tiles and arrow moves, without the DOM. The board itself: public/app.d/subagents-board.js.
import { boardWorkflow } from "./workflows";
import { registerShortcut } from "./core";
/** The states, most urgent first: the order of the bar, the pills, a row's squares and its summary (Stage 5.2b, D273:
 * queued, asked and not yet at work). */
export const BOARD_STATES = ["failed", "working", "queued", "stopped", "done"];
/** (Stage 5.8m, D316) A state's word: a subagent card's (sa.status.*), "done" the board's own (a card says "idle"). */
export const boardStateKey = (state: any) => (state === "done" ? "sb.state.done" : `sa.status.${state}`);
/** A row's sub-tiles before "Show N more": two rows of three on a wide screen, three in a phone's column. */
export const BOARD_TILES = 6;
export const BOARD_TILES_PHONE = 3;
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
/** Its model in a few words: "modelId" (", thinking"), the short name a tile shows; the card shows provider/modelId. */
export function boardModelText(m: any, full: any) {
  if (!m) return "";
  return `${full ? `${m.provider}/` : ""}${m.modelId}${m.thinking ? ` · ${m.thinking}` : ""}`;
}
/** Whether a subagent needs you (piayn has no approvals, D152): the server says so (Stage 5.6a, D291: a failure nobody
 * dismissed, a workflow node's once its run is over or paused; the Priority view counts the same). */
export function boardNeeds(a: any) { return !!a && a.needs === true; }
/** What it does now in plain words for the search and a line: the call and its argument, or the words it writes. */
export function boardNowText(a: any) {
  const n = a && a.now;
  if (!n) return "";
  if (n.tool) return n.arg ? `${n.tool} ${n.arg}` : n.tool;
  return n.text || "";
}
/** Whether a subagent passes the filter ("all" or a state) and the search (its name, task, what it does now, error). */
export function boardMatches(a: any, filter: any, query: any) {
  if (filter && filter !== "all" && a.state !== filter) return false;
  const q = String(query || "").trim().toLowerCase();
  if (!q) return true;
  return `${a.name}\n${a.asked}\n${boardNowText(a)}\n${a.error}\n${a.model ? `${a.model.provider}/${a.model.modelId}` : ""}`.toLowerCase().includes(q);
}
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
/** Every state's count over the rows, and the total. */
export function boardCounts(rows: any) {
  const c = Object.fromEntries(BOARD_STATES.map((k) => [k, 0]));
  for (const r of rows || []) for (const k of BOARD_STATES) c[k] += r.counts[k] || 0;
  return { ...c, total: BOARD_STATES.reduce((n, k) => n + c[k], 0) };
}
/** What needs you, in the rows' order. */
export function boardNeedsList(rows: any) { return (rows || []).flatMap((r: any) => r.agents.filter(boardNeeds)); }
/**
 * A row's sub-tiles: its working subagents that pass the filter and search, the first `cap` (BOARD_TILES or, on a
 * phone, BOARD_TILES_PHONE) and the selected one wherever it is, or all of them when unfolded or when only one more
 * would be left out. {tiles, more: how many are left out, all: whether every one shows (the button then folds)}.
 */
export function boardTiles(row: any, opts: any = {}) {
  const cap = opts.phone ? BOARD_TILES_PHONE : BOARD_TILES;
  const active = row.agents.filter((a: any) => a.state === "working" && boardMatches(a, opts.filter, opts.query));
  const all = !!opts.unfolded || active.length <= cap + 1;
  const tiles = all ? active : active.filter((a: any, i: any) => i < cap || a.id === opts.selected);
  return { tiles, more: active.length - tiles.length, all, folds: active.length > cap + 1 };
}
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
/** The state bar's segments: each state with a count, its width in 5 % steps (at least one step), for data-w. */
export function boardBar(counts: any) {
  const total = counts.total || 0;
  if (!total) return [];
  return BOARD_STATES.filter((k) => counts[k] > 0).map((k) => ({ state: k, count: counts[k], w: Math.max(5, Math.round((counts[k] / total) * 20) * 5) }));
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

/** (Stage 4.9j, D254) The choices of Settings > Extensions > Subagents "stalled after" (minutes), the saved one too. */
export const STALL_CHOICES = [10, 15, 30, 60, 120, 240];
export function stallChoices(saved: any) {
  const n = Number(saved);
  return Number.isSafeInteger(n) && n >= 1 && n <= 10080 && !STALL_CHOICES.includes(n) ? [...STALL_CHOICES, n].sort((a, b) => a - b) : STALL_CHOICES.slice();
}

let registered = false;
/** (Stage 8.8v, D433) What this module registers in core's registries (once per module copy): install calls it, and the page
 * (web/core/lib-setup.ts) without the export object. */
export function register(): void {
  if (registered) return;
  registered = true;
  registerShortcut("keys.general", "Alt B", "sb.keys");
}

export function install(root: any): void {
  const api = root.PiaynLib;
  register();
  Object.assign(api, { boardProgress, boardModel, boardModelText, STALL_CHOICES, stallChoices, BOARD_STATES, boardStateKey, BOARD_TILES, BOARD_TILES_PHONE, boardView, boardNeeds, boardNowText, boardMatches, boardRows, boardCounts, boardNeedsList, boardTiles, boardGrid, boardMove, boardBar, boardShortcut });
}
