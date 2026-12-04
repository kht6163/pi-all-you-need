// The log's React row views by item type (Stage 8.6d): a feature's type is drawn as JSX (its element is the row node),
// registered next to the view's code; the basic types' are items.tsx's itemView, a type with none a note line (Stage
// 8.8a: no vanilla item types or DOM islands left).
import type { RowView } from "./rows.tsx";

const views = new Map<string, RowView>();

/** Registers the row view of log item `type` (once per type). */
export function registerTranscriptView(type: string, view: RowView): void {
  if (views.has(type)) throw new Error(`transcript view ${type} registered twice`);
  views.set(type, view);
}

/** The row view of `type` (undefined: none registered). */
export const transcriptView = (type: string): RowView | undefined => views.get(type);

/** Every type with a row view (tests). */
export const transcriptViewTypes = (): string[] => [...views.keys()].sort();
