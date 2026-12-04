// The subagents board (Stage 3.8i, D152; after pi-pocket (MIT) web/subagents-board.js): the server's answer
// (GET /api/subagents/board, src/features/subagents-board.ts) read safely, and the board's rows, counts, filter,
// search, sub-tiles and arrow moves, without the DOM. The board itself: public/app.d/subagents-board.js.

import { boardView, boardProgress, boardModel, BOARD_STATES, boardRows, boardNeeds, boardNeedsList, boardMove, boardGrid, boardShortcut } from "./subagents-board-first";
export { boardView, boardProgress, boardModel, BOARD_STATES, boardRows, boardNeeds, boardNeedsList, boardMove, boardGrid, boardShortcut };
/** (Stage 5.8m, D316) A state's word: a subagent card's (sa.status.*), "done" the board's own (a card says "idle"). */
export const boardStateKey = (state: any) => (state === "done" ? "sb.state.done" : `sa.status.${state}`);
/** A row's sub-tiles before "Show N more": two rows of three on a wide screen, three in a phone's column. */
export const BOARD_TILES = 6;
export const BOARD_TILES_PHONE = 3;
/** Its model in a few words: "modelId" (", thinking"), the short name a tile shows; the card shows provider/modelId. */
export function boardModelText(m: any, full: any) {
  if (!m) return "";
  return `${full ? `${m.provider}/` : ""}${m.modelId}${m.thinking ? ` · ${m.thinking}` : ""}`;
}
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
/** Every state's count over the rows, and the total. */
export function boardCounts(rows: any) {
  const c = Object.fromEntries(BOARD_STATES.map((k) => [k, 0]));
  for (const r of rows || []) for (const k of BOARD_STATES) c[k] += r.counts[k] || 0;
  return { ...c, total: BOARD_STATES.reduce((n, k) => n + c[k], 0) };
}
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
/** The state bar's segments: each state with a count, its width in 5 % steps (at least one step), for data-w. */
export function boardBar(counts: any) {
  const total = counts.total || 0;
  if (!total) return [];
  return BOARD_STATES.filter((k) => counts[k] > 0).map((k) => ({ state: k, count: counts[k], w: Math.max(5, Math.round((counts[k] / total) * 20) * 5) }));
}

/** (Stage 4.9j, D254) The choices of Settings > Extensions > Subagents "stalled after" (minutes), the saved one too. */
export const STALL_CHOICES = [10, 15, 30, 60, 120, 240];
export function stallChoices(saved: any) {
  const n = Number(saved);
  return Number.isSafeInteger(n) && n >= 1 && n <= 10080 && !STALL_CHOICES.includes(n) ? [...STALL_CHOICES, n].sort((a, b) => a - b) : STALL_CHOICES.slice();
}

export function install(root: any): void {
  const api = root.PiaynLib;
  Object.assign(api, { boardProgress, boardModel, boardModelText, STALL_CHOICES, stallChoices, BOARD_STATES, boardStateKey, BOARD_TILES, BOARD_TILES_PHONE, boardView, boardNeeds, boardNowText, boardMatches, boardRows, boardCounts, boardNeedsList, boardTiles, boardGrid, boardMove, boardBar, boardShortcut });
}
