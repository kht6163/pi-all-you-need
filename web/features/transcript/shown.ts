import { thinkingOpen } from "../../lib/core-models.ts";
import { groupItems, itemKeys } from "../../lib/core-tools.ts";
// The log's live rows in order (Stage 8.8g3, D432): the open session's items as #col shows them — keyed (lib itemKeys),
// the working row before the queued ones, tool calls in a row under one group (lib groupItems) — without drawing them.
// Transcript.tsx draws these; a feature that needs the rows' order (subagents: a group of spawn cards one right after
// another) reads it here, so it does not wait for the rows' nodes (a lazy row view draws later).


/** The live rows' items and keys; `working`: the working row's own fields (what it shows). */
export function liveShown(state: any, working: Record<string, unknown> = {}): { items: any[]; keys: string[] } {
  if (!state || !Array.isArray(state.items)) return { items: [], keys: [] };
  const all = state.items as any[];
  const items = all.map((it, i) => (it.type === "thinking" ? { ...it, open: thinkingOpen(all, i) } : it));
  const keys: string[] = itemKeys(all);
  if (state.busy || state.compacting) {
    const qi = all.findIndex((i) => i.queued), at = qi < 0 ? all.length : qi;
    items.splice(at, 0, { type: "working", ...working });
    keys.splice(at, 0, "working");
  }
  return groupItems(items, keys);
}
