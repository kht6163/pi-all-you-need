import { thinkingOpen } from "../../lib/core-models.ts";
import { groupItems, itemKeys } from "../../lib/core-tools.ts";
import { inChips } from "../queue/in-chips.ts";
// The log's live rows in order (Stage 8.8g3, D432): the open session's items as #col shows them — keyed (lib itemKeys),
// the working row before the queued ones, tool calls in a row under one group (lib groupItems) — without drawing them.
// Transcript.tsx draws these; a feature that needs the rows' order (subagents: a group of spawn cards one right after
// another) reads it here, so it does not wait for the rows' nodes (a lazy row view draws later). (Stage 9.9q) A queued
// message shows once: as its chip in the composer (web/features/queue Chips.tsx), not here; a queued write (no chip) stays.


const opened = new WeakMap<object, any>();
/** A thinking item with whether it shows `open`: the same copy while the item and `open` stay (RV6 #1: a row's
 * signature is kept per item object, Transcript.tsx). */
export function withOpen(it: any, open: boolean): any {
  const c = opened.get(it);
  if (c && c.open === open) return c;
  const n = { ...it, open };
  opened.set(it, n);
  return n;
}

const underLine = new WeakMap<object, any>();
/** (Stage 13.0b) The one running tool, the working row right below it while that row says working (live.working): the
 * same copy per item (its row's signature, as withOpen's) with `liveBelow` — its card leaves its own state word to that
 * row on screen (items.tsx ToolView; a screen reader still hears it). */
function withLiveBelow(it: any): any {
  const c = underLine.get(it);
  if (c) return c;
  const n = { ...it, liveBelow: true };
  underLine.set(it, n);
  return n;
}

/** The live rows' items and keys; `working`: the working row's own fields (what it shows). */
export function liveShown(state: any, working: Record<string, unknown> = {}): { items: any[]; keys: string[] } {
  if (!state || !Array.isArray(state.items)) return { items: [], keys: [] };
  const all = state.items as any[];
  const every: string[] = itemKeys(all), items: any[] = [], keys: string[] = [];
  all.forEach((it, i) => {
    if (inChips(it)) return;
    items.push(it.type === "thinking" ? withOpen(it, thinkingOpen(all, i)) : it);
    keys.push(every[i]!);
  });
  if (state.busy || state.compacting) {
    const qi = items.findIndex((i) => i.queued), at = qi < 0 ? items.length : qi;
    // (Stage 13.0b) the row says working (more.tsx liveLine: active, not compacting or retrying) right under a running tool;
    // (Stage 13.0c) the only one running: of two at work the lower alone without its word looked stopped (all show it)
    const above = items[at - 1], runs = (it: any) => it?.type === "tool" && it.status === "running";
    if (working.active && !working.compacting && !working.retry && runs(above) && items.filter(runs).length === 1) items[at - 1] = withLiveBelow(above);
    items.splice(at, 0, { type: "working", ...working });
    keys.splice(at, 0, "working");
  }
  return groupItems(items, keys);
}
