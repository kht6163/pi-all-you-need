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
 *
 * Stage 4.6a (D212): every later state as only what changed, for a stream that asks for it (`?delta=1`, streamDeltas;
 * see "every push" below). Stage 5.7t5 (D311): with `?delta=2` also a streaming item's text as only what it grew by
 * ("a growing item" below).
 */
import { createHash, randomBytes } from "node:crypto";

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
 * and the view's newest head marker (a compaction or a reset writes a new one), or "-" without one in the view.
 */
export function cursorBind(session: string, build: string, owner: string, value: any): string {
  const marker = Array.isArray(value?.entries) ? value.entries.findLast((e: any) => e?.head !== undefined) : undefined;
  return `${session}\0${build}\0${owner}\0${marker !== undefined ? String(marker.id) : "-"}`;
}

function prefixKey(bind: string, items: readonly any[], from: number, count: number): string {
  return createHash("sha256").update("piayn state cursor 1\0").update(bind).update("\0").update(JSON.stringify(items.slice(from, from + count))).digest("hex").slice(0, 32);
}

/**
 * (Stage 5.3g) What a hub keeps of its last cursor: the bind, the items the key covered, the key. A state whose settled
 * items are those again as JSON (sameJson: the same text, so the same hash) under the same bind gets the key back
 * without hashing them again (a push hashed the whole settled start of its state each time; with the hub's mask memo
 * the strings are mostly the same ones, so comparing is much cheaper). `made`: the keys hashed (tests).
 */
export type CursorMemo = { bind?: string; items?: readonly any[]; key?: string; made: number };
export const cursorMemo = (): CursorMemo => ({ made: 0 });
function memoKey(memo: CursorMemo, bind: string, items: readonly any[], k: number): string {
  const seen = memo.items;
  if (memo.key !== undefined && memo.bind === bind && seen !== undefined && seen.length === k) {
    let same = true;
    for (let i = 0; i < k && same; i++) same = sameJson(items[i], seen[i]);
    if (same) return memo.key;
  }
  memo.made++;
  memo.bind = bind;
  memo.items = items.slice(0, k);
  return (memo.key = prefixKey(bind, items, 0, k));
}

/** A state's cursor (its `items` as the state carries them): undefined when no leading item is settled. */
export function stateCursor(items: readonly any[], bind: string, memo?: CursorMemo): string | undefined {
  const k = settledCount(items);
  return k > 0 ? `1.${items[0].entryId}.${k}.${memo ? memoKey(memo, bind, items, k) : prefixKey(bind, items, 0, k)}` : undefined;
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
 * that stateDelta accepts, only the items after the kept ones and `delta: {from, to}`. `memo`: the hub's (stateCursor).
 */
export function cursorState(out: Record<string, any>, bind: string, have?: StateHave, all?: readonly any[], memo?: CursorMemo): Record<string, any> {
  const items: any[] = Array.isArray(out.items) ? out.items : [];
  const cursor = stateCursor(items, bind, memo);
  if (cursor) out.cursor = cursor;
  const d = have && all ? stateDelta(have, all, items, bind) : undefined;
  return d ? { ...out, items: items.slice(d.rest), delta: { from: d.from, to: d.to } } : out;
}

// ---- every push (Stage 4.6a, D212) ----------------------------------------------------------------------------------
// A stream that asks for it (`?delta=1`: a tab running this code, app.d/device-cache.js; one without the flag gets every
// state whole, as before) gets each state after its first as only what changed since the state it got before, its
// base: every state such a stream gets names itself (`rev`, last: `<the hub's token>.<n>`), and a later one that is
// only what changed names the base it extends (`delta: {base, from, to}`): the tab keeps its base's items from..to,
// then the state's items, and every other field is the state's own (always sent: they are small). The tab merges it
// only into the state whose `rev` is `base` (lib deviceCachePush), else it opens the stream again, without the flag.
// The hub (src/server.ts) makes each state once, as always (summarize: the same entry views, masking and cuts, its
// cursor, the contributors), and only then cuts it (pushMessage): the kept items are those of the base equal to the
// state's own as JSON (sameJson), so what a tab merges is, byte for byte, the state with its `rev`. The window moving on
// is `from` (the items dropped first); a compaction or a reset (nothing kept in common), or a base this stream never
// got, is the whole state. Clients of one hub share their base after each push, so one cut serves them all. `rev` and
// `delta` are this protocol's keys: no state field (summarize, a state contributor) may be named so.

/**
 * (Stage 8.6b, D425) A stream's own window (`?win=N`, 1..HAVE_COUNT_MAX): its states hold only the newest N items of the
 * state (src/transcript.ts windowState; the rest through GET /history, "Load earlier messages"), so a long session's
 * first state is small. undefined (anything else): the state's own window, as before. The page asks it on every stream.
 */
export function streamWindow(text: string | null | undefined): number | undefined {
  if (typeof text !== "string" || !/^[1-9][0-9]{0,2}$/.test(text)) return undefined;
  const n = Number(text);
  return n <= HAVE_COUNT_MAX ? n : undefined;
}

/** Whether a stream asked for every later state as only what changed (`?delta=1`, or `?delta=2`: Stage 5.7t5). */
export function streamDeltas(text: string | null | undefined): boolean {
  return text === "1" || text === "2";
}
/** Whether a stream also asked for a growing item as only what it grew by (`?delta=2`, Stage 5.7t5, D311). */
export function streamGrows(text: string | null | undefined): boolean {
  return text === "2";
}
/** A hub's token for its states' `rev` (a base from another hub, or from before a restart, never matches). */
export function revToken(): string {
  return randomBytes(4).toString("hex");
}
/** The state a stream that asked for deltas got last: its `rev` and items (summarize's objects: never changed after). */
export type PushBase = { rev: string; items: readonly any[] };

const plain = (o: object) => { const p = Object.getPrototypeOf(o); return p === Object.prototype || p === null; };
/**
 * Whether `a` and `b` are the same JSON (JSON.stringify gives the same text), without making it: plain objects key by key
 * in their order, arrays item by item, primitives by value. Anything else (a typed array, a class instance) is compared
 * as its JSON. Never true for two values whose JSON differs; false also for some that would give the same text (NaN, a
 * key that is undefined in one and absent in the other): those only cost a bigger message.
 */
export function sameJson(a: any, b: any): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!sameJson(a[i], b[i])) return false;
    return true;
  }
  if (!plain(a) || !plain(b)) return JSON.stringify(a) === JSON.stringify(b);
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i] || !sameJson(a[ka[i]!], b[ka[i]!])) return false;
  return true;
}
/**
 * Where `next` continues `prev`: next = prev[from..to) then next's items from (to - from) on. `from`: prev's first item
 * equal to next's first (the window moved on by `from` items), `to`: the end of the run of equal items from there.
 * undefined when no item of prev is next's first (a compaction, a reset, an empty list): the whole state goes.
 */
export function itemsDelta(prev: readonly any[], next: readonly any[]): { from: number; to: number } | undefined {
  if (!next.length) return undefined;
  for (let f = 0; f < prev.length; f++) {
    if (!sameJson(prev[f], next[0])) continue;
    let j = 1;
    while (f + j < prev.length && j < next.length && sameJson(prev[f + j], next[j])) j++;
    return { from: f, to: f + j };
  }
  return undefined;
}
/** A state's JSON `json` (an object) with `rev` added last: the text JSON.stringify({...state, rev}) gives. */
export function withRev(json: string, rev: string): string {
  return `${json.slice(0, -1)}${json.length > 2 ? "," : ""}"rev":${JSON.stringify(rev)}}`;
}
/**
 * A stream's first state (cursorState's result: the whole state, or a `have` delta) for a stream that asked for deltas:
 * with its `rev` (before the `have` delta's `delta`: what a tab merges ends with `rev`, as withRev).
 */
export function revState(state: Record<string, any>, rev: string): Record<string, any> {
  const { delta, ...rest } = state;
  return delta === undefined ? { ...rest, rev } : { ...rest, rev, delta };
}
// ---- a growing item (Stage 5.7t5, D311; D212's "a live answer goes whole every push") ------------------------------
// A stream that asks with `?delta=2` (delta=1 and this) gets the item right after the kept ones, when it only grew at
// the end of one string field (a live answer's or thinking's `text`, a running call's `output`), as what it grew by:
// `delta: {base, from, to, grow: {key, at, text}}`: the tab's next item is base's items[to] with `text` added to its
// `key` (`at`: that string's length in base, a check), and the message's items are the ones after it. The check is made
// on the strings as sent (summarize's display masking done): masking may change what was sent already ("Bearer\n" then
// a token becomes "Bearer [REDACTED]", a newly known secret, a 1 MiB cut's note), and then the item is not a growth
// and goes whole (the item delta above). With every other field the same JSON in the same key order, the tab's merged
// item is the state's own byte for byte. An older tab asks delta=1 and never gets `grow`.
/** The fields a growing item may grow in (public/lib.d/device-cache.js DEVICE_CACHE_GROW_KEYS: the same list). */
export const GROW_KEYS: readonly string[] = ["text", "output"];
/** What a growing item `next` adds to `prev`: one GROW_KEYS string longer at its end, every other field the same JSON, the keys in the same order; else undefined. */
export function itemGrowth(prev: any, next: any): { key: string; at: number; text: string } | undefined {
  if (!prev || !next || typeof prev !== "object" || typeof next !== "object" || Array.isArray(prev) || Array.isArray(next) || !plain(prev) || !plain(next)) return undefined;
  const kp = Object.keys(prev), kn = Object.keys(next);
  if (kp.length !== kn.length) return undefined;
  let key: string | undefined;
  for (let i = 0; i < kn.length; i++) {
    const k = kn[i]!;
    if (kp[i] !== k) return undefined;
    if (sameJson(prev[k], next[k])) continue;
    const a = prev[k], b = next[k];
    if (key !== undefined || !GROW_KEYS.includes(k) || typeof a !== "string" || typeof b !== "string" || b.length <= a.length || !b.startsWith(a)) return undefined;
    key = k;
  }
  return key === undefined ? undefined : { key, at: prev[key].length, text: next[key].slice(prev[key].length) };
}
/**
 * The message a push sends to a stream that asked for deltas: state `out` (its JSON `json`, its cursor last) as
 * `rev`, only what changed since `base` when its items continue base's (itemsDelta), else the whole state with `rev`.
 * `grow` (a stream that asked delta=2, Stage 5.7t5): the item after the kept ones as what it grew by, when it did
 * (itemGrowth of base's next item). `json` may be given as a function (Stage 12.1c): called only when the whole state goes.
 */
export function pushMessage(out: Record<string, any>, json: string | (() => string), rev: string, base?: PushBase, grow = false): string {
  const items: any[] = Array.isArray(out.items) ? out.items : [];
  const d = base ? itemsDelta(base.items, items) : undefined;
  if (!d || !base) return withRev(typeof json === "string" ? json : json(), rev);
  const j = d.to - d.from; // the state's first item that is not one of base's
  const g = grow && j < items.length && d.to < base.items.length ? itemGrowth(base.items[d.to], items[j]) : undefined;
  if (g) return JSON.stringify({ ...out, items: items.slice(j + 1), rev, delta: { base: base.rev, from: d.from, to: d.to, grow: g } });
  return JSON.stringify({ ...out, items: items.slice(j), rev, delta: { base: base.rev, from: d.from, to: d.to } });
}
