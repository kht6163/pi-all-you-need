// The log's React row views by item type (Stage 8.6d): a type with one is drawn as JSX (its element is the row node);
// any other type is a DOM island drawn by its vanilla App.itemType (rows.tsx). Registered next to the view's code.
import type { RowView } from "./rows.tsx";

const views = new Map<string, RowView>();

/** Registers the row view of log item `type` (once per type). */
export function registerTranscriptView(type: string, view: RowView): void {
  if (views.has(type)) throw new Error(`transcript view ${type} registered twice`);
  views.set(type, view);
}

/** The row view of `type` (undefined: a DOM island). */
export const transcriptView = (type: string): RowView | undefined => views.get(type);

/** Every type with a row view (tests). */
export const transcriptViewTypes = (): string[] => [...views.keys()].sort();
