/**
 * The transcript's entry views (Stage 3.0y). src/transcript.ts viewItems turns a conversation's entries into the items
 * the browser shows (summarize, historyItems and the export all read them); each entry goes to the converter registered
 * for its kind instead of a branch of one if/else chain every feature edited. A feature registers its kind in
 * src/transcript.ts's kinds section (Stage 5.7s4, D306: the stored entry's helpers, stamp / userItem / textOf, are
 * transcript.ts locals; until 5.7s3 each kind sat next to its feature's code in src/agent.ts) with the note codes its
 * converter emits. A kind without a converter shows nothing, as before.
 *
 * The table is module-level in src/transcript.ts (viewItems is a plain function, not per openAgent), registered once at
 * load. Converters run in entry order and push to ctx.items; a converter that finds an entry it does not show (its
 * data has the wrong shape) pushes nothing. Kinds are a durable contract (stored entries are read back after a
 * restart): a kind's name never changes.
 *
 * Note codes: every `{type: "note", code}` item the conversion emits carries a code declared on a kind's registration
 * (the answer's notes on pi.assistant, whose helper also makes the live answer's). The browser shows
 * `note.<code>` from the dictionaries; tests/entry-views.test.ts checks that the codes a fixture of every kind emits
 * are exactly the declared ones and that each has a text in every dictionary.
 */

/** Where a transcript item came from: entryId, the pi-durable entry (none for the live answer or a queued input). */
export type Stamp = { entryId?: number; at?: number };

/** What a converter gets besides its entry (the state viewItems keeps while it walks the entries). */
export type EntryViewContext = {
  /** The items so far: a converter pushes its own. */
  items: any[];
  /** Tool cards by call id (an answer's toolCall makes one, its result fills it in). */
  tools: Map<string, any>;
  /** The entry's first model message (entry.model?.[0]); undefined for a display-only entry. */
  message: any;
  /** stamp(entry, message): the entry's id and the message's time. */
  src: Stamp;
  /** The entry's index in value.entries. */
  index: number;
  /** The items of an answer (its text, thinking and tool cards, then its error / cut-off note). */
  assistant: (message: any, isLive: boolean, why?: string, src?: Stamp) => void;
  /** How a cut-off (stopReason "aborted") answer at `index` reads: "resumed" | "aborted" | "cut_off". */
  cutOff: (entry: any, index: number) => string;
};
export type EntryView = (entry: any, ctx: EntryViewContext) => void;
export type EntryViewOpts = {
  view: EntryView;
  /** The note codes `view` emits (the browser's `note.<code>` texts). */
  notes?: readonly string[];
};
/** Registers the converter of one entry kind (throws on a kind or a note code taken twice). */
export type RegisterEntryViewFn = (kind: string, opts: EntryViewOpts) => void;

export function entryViewTable(): {
  register: RegisterEntryViewFn;
  get: (kind: unknown) => EntryView | undefined;
  /** The registered kinds, in registration order. */
  kinds: () => string[];
  /** Every declared note code, in declaration order. */
  noteCodes: () => string[];
} {
  const views = new Map<string, EntryView>();
  const notes = new Map<string, string>();
  const register: RegisterEntryViewFn = (kind, opts) => {
    if (views.has(kind)) throw new Error(`entry view ${kind}: registered twice`);
    for (const c of opts.notes ?? []) if (notes.has(c)) throw new Error(`note code ${c}: declared by ${notes.get(c)} and ${kind}`);
    for (const c of opts.notes ?? []) notes.set(c, kind);
    views.set(kind, opts.view);
  };
  // a Map: an entry whose kind is "toString" or "__proto__" finds no converter
  const get = (kind: unknown) => typeof kind === "string" ? views.get(kind) : undefined;
  return { register, get, kinds: () => [...views.keys()], noteCodes: () => [...notes.keys()] };
}
