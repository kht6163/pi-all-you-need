// ---- the session cache on the device (Stage 4.3d, D206; after pi-pocket (MIT) 2cf83526 web/session-cache.js and
// web/store.js): the pure parts of app.d/device-cache.js. A tab keeps the last state of each session it showed in its
// memory (at most DEVICE_CACHE_MEMORY sessions, the one used longest ago dropped first) and, unless the server says
// PIAYN_SESSION_CACHE=off (/api/me cache.device false), in the browser's IndexedDB for every tab (about
// DEVICE_CACHE_LIMIT JSON characters in all, the session used longest ago dropped first). A kept state is shown only for
// the owner and build /api/me names now (cache.owner: the auth mode, the token's hash, the home; cache.build: the
// server's code), only for a listed session, and only until the server's own state comes, which replaces it.
export function install(root: any): void {
  const api = root.PiaynLib;
  /** The record format: a record of another one is dropped as stale. */
  const DEVICE_CACHE_V = 1;
  /** What every tab of this browser keeps in all, in JSON characters (about 100 MB). */
  const DEVICE_CACHE_LIMIT = 100 * 1024 * 1024;
  /** A single session's state over this is not stored on the device (it stays in memory). */
  const DEVICE_CACHE_RECORD_MAX = 25 * 1024 * 1024;
  /** Sessions one tab keeps in its memory. */
  const DEVICE_CACHE_MEMORY = 16;
  /** After a load, the sessions used last read back into memory while idle: at most this many, this many characters. */
  const DEVICE_CACHE_WARM = 6, DEVICE_CACHE_WARM_CHARS = 20 * 1024 * 1024;
  /**
   * (Stage 5.7t4, D310) A drawn Mermaid diagram (its SVG text from the render frame) kept on the device: one over this
   * many characters is not (the frame takes up to 4 MB); all of them within DEVICE_CACHE_DIAGRAM_LIMIT, the one used
   * longest ago dropped first.
   */
  const DEVICE_CACHE_DIAGRAM_MAX = 1024 * 1024, DEVICE_CACHE_DIAGRAM_LIMIT = 16 * 1024 * 1024;
  const HEX16 = /^[0-9a-f]{16}$/, HEX32 = /^[0-9a-f]{32}$/;

  /**
   * What kept sessions are good for now: /api/me's `cache` as {build, owner, device}, or null (an older server, an odd
   * answer, no answer yet, or `me` is the answer from before a sign-out: `signedOut`).
   */
  function deviceCacheCtx(me: any, signedOut: any) {
    const c = me && me !== signedOut ? me.cache : null;
    if (!c || typeof c !== "object" || !HEX16.test(String(c.build)) || !HEX32.test(String(c.owner))) return null;
    return { build: c.build, owner: c.owner, device: c.device !== false };
  }
  /** Whether a kept record (its info {v, owner, build, size, usedAt}) may show under `ctx`. */
  function deviceCacheUsable(info: any, ctx: any) {
    return !!info && !!ctx && info.v === DEVICE_CACHE_V && info.owner === ctx.owner && info.build === ctx.build;
  }
  /** The ids of the records no tab may use under `ctx` (another owner or build, an old format): dropped at once. */
  function deviceCacheStale(infos: any, ctx: any) {
    return (infos || []).filter((i: any) => i && !deviceCacheUsable(i, ctx)).map((i: any) => i.id);
  }
  /**
   * The ids to drop so that what is kept fits in `limit` characters: the ones used longest ago first (`usedAt`), as
   * many as it takes.
   */
  function deviceCacheEvict(infos: any, limit: any) {
    const all = (infos || []).filter((i: any) => i && typeof i.id === "string");
    let total = all.reduce((n: any, i: any) => n + (Number(i.size) || 0), 0);
    const out = [];
    for (const i of [...all].sort((a, b) => (Number(a.usedAt) || 0) - (Number(b.usedAt) || 0))) {
      if (total <= limit) break;
      out.push(i.id);
      total -= Number(i.size) || 0;
    }
    return out;
  }
  /** After a load: the ids to read back into memory while idle, newest use first, within `count` and `chars`. */
  function deviceCacheWarm(infos: any, ctx: any, count = DEVICE_CACHE_WARM, chars = DEVICE_CACHE_WARM_CHARS) {
    const out = [];
    let used = 0;
    for (const i of (infos || []).filter((x: any) => deviceCacheUsable(x, ctx)).sort((a: any, b: any) => (Number(b.usedAt) || 0) - (Number(a.usedAt) || 0))) {
      if (out.length >= count) break;
      if (used + (Number(i.size) || 0) > chars) continue;
      used += Number(i.size) || 0;
      out.push(i.id);
    }
    return out;
  }
  /**
   * Remember `value` for `id` in `map` (a Map in use order, the newest last), at most `max` entries: the ids dropped
   * (used longest ago).
   */
  function deviceCacheRemember(map: any, id: any, value: any, max = DEVICE_CACHE_MEMORY) {
    map.delete(id);
    map.set(id, value);
    const out = [];
    for (const k of map.keys()) {
      if (map.size <= max) break;
      map.delete(k);
      out.push(k);
    }
    return out;
  }
  /**
   * A kept state as the log shows it until the server's comes: its items without the queued ones, nothing working, no
   * live row (what was running then may be over). null for anything that is not a state.
   */
  function deviceCacheShown(state: any) {
    if (!state || typeof state !== "object" || !Array.isArray(state.items)) return null;
    const items = state.items.filter((i: any) => i && typeof i === "object" && !i.queued);
    return { items, busy: false, compacting: false };
  }

  // Only what is new (Stage 4.5c, D210; after pi-pocket (MIT) 2cf83526 web/store.js `have`): every state names a cursor
  // for the start of its items that no longer changes (src/state-cursor.ts); a stream opened with a kept state's cursor
  // starts with a state that leaves those items out when the server found them unchanged (`delta: {from, to}`).
  /** A cursor as the server makes them (src/state-cursor.ts HAVE): `1.<entry id>.<count>.<32 hex>`. */
  const DEVICE_CACHE_HAVE = /^1\.[1-9][0-9]{0,14}\.[1-9][0-9]{0,3}\.[0-9a-f]{32}$/;
  /** Sessions the index of kept cursors names at most (the ones beyond are left out). */
  const DEVICE_CACHE_INDEX_MAX = 2000;
  /** A kept state's cursor (its `cursor`), or "" when it names none in the form. */
  function deviceCacheHave(state: any) {
    const c = state && typeof state === "object" ? state.cursor : undefined;
    return typeof c === "string" && DEVICE_CACHE_HAVE.test(c) ? c : "";
  }
  /**
   * The state a stream's message makes of the kept `base`: a full state (no `delta`) as it is; one with `delta` {from,
   * to} takes base's items from..to before its own (the server checked they are the session's), without `delta`. null:
   * it cannot (no base, a delta that does not fit it).
   */
  function deviceCacheMerge(base: any, msg: any) {
    if (!msg || typeof msg !== "object" || msg.delta === undefined) return msg;
    const d = msg.delta;
    if (!base || typeof base !== "object" || !Array.isArray(base.items) || !Array.isArray(msg.items) || !d || typeof d !== "object") return null;
    const { from, to } = d;
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to <= from || to > base.items.length) return null;
    const out = { ...msg, items: base.items.slice(from, to).concat(msg.items) };
    delete out.delta;
    return out;
  }
  /**
   * The index of the cursors kept on the device (localStorage: a stream opens before the device answers), from its text:
   * a Map session id -> cursor, only entries in the form, at most DEVICE_CACHE_INDEX_MAX.
   */
  function deviceCacheIndexRead(text: any) {
    const out = new Map();
    let o = null;
    try { o = JSON.parse(text || "null"); } catch {}
    if (!o || typeof o !== "object" || Array.isArray(o)) return out;
    for (const [id, c] of Object.entries(o)) {
      if (out.size >= DEVICE_CACHE_INDEX_MAX) break;
      if (id.length <= 40 && typeof c === "string" && DEVICE_CACHE_HAVE.test(c)) out.set(id, c);
    }
    return out;
  }
  /** The index's text (deviceCacheIndexRead's input). */
  function deviceCacheIndexText(map: any) { return JSON.stringify(Object.fromEntries(map)); }

  // Every push (Stage 4.6a, D212; src/state-cursor.ts "every push"): a stream opened with `delta=1` names each state it
  // sends (`rev`) and sends a later one as only what changed since the one before, its base (`delta: {base, from, to}`).
  /** Whether a stream's message is a push's delta (its `delta` names a base), not a whole state or a `have` delta. */
  function deviceCacheIsPush(msg: any) {
    return !!msg && typeof msg === "object" && !!msg.delta && typeof msg.delta === "object" && msg.delta.base !== undefined;
  }
  // A growing item (Stage 5.7t5, D311; src/state-cursor.ts "a growing item"): a stream opened with `delta=2` may send the
  // item right after the kept ones as what it grew by, `delta.grow` {key, at, text}: base's items[to] with `text` added
  // to its `key`, whose length there is `at`; the message's items are the ones after it.
  /** The fields a growing item may grow in (src/state-cursor.ts GROW_KEYS: the same list). */
  const DEVICE_CACHE_GROW_KEYS = ["text", "output"];
  /** base's items[to] grown by `grow`, its keys in their order; null when it does not fit (another key, length, a non-string). */
  function deviceCacheGrown(items: any, to: any, grow: any) {
    if (!grow || typeof grow !== "object" || !DEVICE_CACHE_GROW_KEYS.includes(grow.key) || typeof grow.text !== "string" || !Number.isSafeInteger(grow.at)) return null;
    if (!Number.isSafeInteger(to) || to < 0 || to >= items.length) return null;
    const old = items[to];
    if (!old || typeof old !== "object" || Array.isArray(old) || typeof old[grow.key] !== "string" || old[grow.key].length !== grow.at) return null;
    return { ...old, [grow.key]: old[grow.key] + grow.text };
  }
  /**
   * The state a stream's message makes of `last`, the state its message before made: a message without `delta` as it is;
   * a push's delta takes last's items from..to before its own, without `delta`, only when last is its base (last.rev);
   * with `delta.grow` (Stage 5.7t5) last's item `to` grown, between them. null: it cannot (no last, another base, a delta
   * that does not fit, a growth that does not fit, a `have` delta: that one is deviceCacheMerge's).
   */
  function deviceCachePush(last: any, msg: any) {
    if (!msg || typeof msg !== "object" || msg.delta === undefined) return msg;
    if (!deviceCacheIsPush(msg) || typeof msg.delta.base !== "string" || !last || typeof last !== "object" || last.rev !== msg.delta.base) return null;
    if (msg.delta.grow === undefined) return deviceCacheMerge(last, msg);
    if (!Array.isArray(last.items) || !Array.isArray(msg.items)) return null;
    const grown = deviceCacheGrown(last.items, msg.delta.to, msg.delta.grow);
    return grown ? deviceCacheMerge(last, { ...msg, items: [grown].concat(msg.items) }) : null;
  }
  Object.assign(api, {
    DEVICE_CACHE_V, DEVICE_CACHE_LIMIT, DEVICE_CACHE_RECORD_MAX, DEVICE_CACHE_MEMORY, DEVICE_CACHE_HAVE, DEVICE_CACHE_INDEX_MAX,
    DEVICE_CACHE_DIAGRAM_MAX, DEVICE_CACHE_DIAGRAM_LIMIT,
    deviceCacheCtx, deviceCacheUsable, deviceCacheStale, deviceCacheEvict, deviceCacheWarm, deviceCacheRemember, deviceCacheShown,
    deviceCacheHave, deviceCacheMerge, deviceCacheIndexRead, deviceCacheIndexText, deviceCacheIsPush, deviceCachePush,
    DEVICE_CACHE_GROW_KEYS, deviceCacheGrown,
  });
}
