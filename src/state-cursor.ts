/**
 * Only what is new for a tab that kept the session (Stage 4.5c, D210; after pi-pocket (MIT) 2cf83526 src/server/room.ts
 * #kept and http/events.ts keptPart). Every state a session's stream sends names a cursor (`cursor`, stateCursor) for
 * the start of its items that no longer changes: the items of stored entries before the first one still in flight
 * (a live answer, a call without its result, a queued message), whole entries only. A tab that kept a state
 * (public/app.d/device-cache.js) opens the stream with that cursor (`?have=<cursor>`, parseHave). The stream's first
 * state then leaves out the kept items when they are the session's own items now, byte for byte (stateDelta: found by
 * the first one's entry id, hashed again), and says which of them the tab keeps (`delta: {from, to}`: its kept items
 * from..to, then the state's items); for anything else it is the full state, as without a cursor: another session, build
 * or owner, a compaction or a reset since (the view's head marker), any of those items changed (an answer resumed or
 * stopped, a newly known secret masked), the window moved back before them, a cursor that does not parse.
 *
 * The state is made as always (agent.ts summarize: the same entry views, masking and cuts) and cut only then, so what
 * goes out is a part of the full state, never more, and a tab that merges a delta has exactly the full state. The hash
 * (sha256, 128 bits) binds the session, the server's build and the tab's owner (src/device-cache.ts) and the view's head
 * marker (cursorBind), so another session's cursor never matches, not even a fork's whose items start the same. A cursor
 * reveals nothing the tab does not have: it is a hash of display-masked items the same state carries.
 */
import { createHash } from "node:crypto";

/** The longest `have` a stream takes (characters); a longer one, or one not in the form, is no cursor. */
export const HAVE_MAX = 64;
/** The most items a cursor covers: a state holds at most summarize's window (agent.ts MAX_ITEMS). */
export const HAVE_COUNT_MAX = 400;
/** `1.<the first item's entry id>.<how many items>.<32 hex>`. */
const HAVE = /^1\.([1-9][0-9]{0,14})\.([1-9][0-9]{0,3})\.([0-9a-f]{32})$/;

/** A tab's cursor: its kept state's first item's entry id, how many items from there, their hash. */
export type StateHave = { first: number; count: number; key: string };

/** The cursor a stream was opened with (`?have=`): undefined for none, or anything not in the form. */
export function parseHave(text: string | null | undefined): StateHave | undefined {
  if (typeof text !== "string" || text.length > HAVE_MAX) return undefined;
  const m = HAVE.exec(text);
  if (!m) return undefined;
  const first = Number(m[1]), count = Number(m[2]);
  if (!Number.isSafeInteger(first) || count > HAVE_COUNT_MAX) return undefined;
  return { first, count, key: m[3]! };
}

/** Whether an item stays as it is: one of a stored entry, not live, not queued, not a call (or command) in flight. */
const settled = (it: any) =>
  !!it && typeof it === "object" && Number.isSafeInteger(it.entryId) && it.entryId > 0 && it.live !== true && it.queued !== true && it.status !== "pending" && it.status !== "running";

/** How many of a state's leading items a cursor covers: up to the first that may still change, whole entries only. */
export function settledCount(items: readonly any[]): number {
  let k = 0;
  while (k < items.length && k < HAVE_COUNT_MAX && settled(items[k])) k++;
  // (an entry's items are next to each other: one in flight takes the entry's earlier items with it)
  while (k > 0 && k < items.length && items[k]?.entryId === items[k - 1].entryId) k--;
  return k;
}

/**
 * What a cursor's hash binds besides the items: the session (its conversation id), the server's build, the tab's owner
 * and the view's head marker (a compaction or a reset puts a new one first: view.js), or "-" without one.
 */
export function cursorBind(session: string, build: string, owner: string, value: any): string {
  const first = Array.isArray(value?.entries) ? value.entries[0] : undefined;
  return `${session}\0${build}\0${owner}\0${first?.head !== undefined ? String(first.id) : "-"}`;
}

function prefixKey(bind: string, items: readonly any[], from: number, count: number): string {
  return createHash("sha256").update("piayn state cursor 1\0").update(bind).update("\0").update(JSON.stringify(items.slice(from, from + count))).digest("hex").slice(0, 32);
}

/** A state's cursor (its `items` as the state carries them): undefined when no leading item is settled. */
export function stateCursor(items: readonly any[], bind: string): string | undefined {
  const k = settledCount(items);
  return k > 0 ? `1.${items[0].entryId}.${k}.${prefixKey(bind, items, 0, k)}` : undefined;
}

/**
 * What a tab with cursor `have` keeps for this state: its kept items from..to, then the state's items from `rest` on.
 * `all`: every item of the view, masked and clipped, before summarize's window (SummarizeOptions.unwindowed); `shown`:
 * the state's items (all's end). undefined: the full state goes. The kept items must be all's own (the same hash at the
 * first one's place), the window must still start at or after the first of them, and keep at least one.
 */
export function stateDelta(have: StateHave, all: readonly any[], shown: readonly any[], bind: string): { from: number; to: number; rest: number } | undefined {
  const q = all.length - shown.length; // where the state's window starts in `all`
  if (q < 0 || (shown.length > 0 && shown[0] !== all[q])) return undefined;
  const p = all.findIndex((it) => it?.entryId === have.first);
  if (p < 0 || p + have.count > all.length || q < p || q >= p + have.count) return undefined;
  if (prefixKey(bind, all, p, have.count) !== have.key) return undefined;
  return { from: q - p, to: have.count, rest: p + have.count - q };
}

/**
 * The state a stream sends for `out` (its `items` the window summarize gave): with its cursor (last); with a `have`
 * that stateDelta accepts, only the items after the kept ones and `delta: {from, to}`.
 */
export function cursorState(out: Record<string, any>, bind: string, have?: StateHave, all?: readonly any[]): Record<string, any> {
  const items: any[] = Array.isArray(out.items) ? out.items : [];
  const cursor = stateCursor(items, bind);
  if (cursor) out.cursor = cursor;
  const d = have && all ? stateDelta(have, all, items, bind) : undefined;
  return d ? { ...out, items: items.slice(d.rest), delta: { from: d.from, to: d.to } } : out;
}
