// ---- the session cache on the device (Stage 4.3d, D206; after pi-pocket (MIT) 2cf83526 web/session-cache.js and
// web/store.js): the pure parts of app.d/device-cache.js. A tab keeps the last state of each session it showed in its
// memory (at most DEVICE_CACHE_MEMORY sessions, the one used longest ago dropped first) and, unless the server says
// PIAYN_SESSION_CACHE=off (/api/me cache.device false), in the browser's IndexedDB for every tab (about
// DEVICE_CACHE_LIMIT JSON characters in all, the session used longest ago dropped first). A kept state is shown only for
// the owner and build /api/me names now (cache.owner: the auth mode, the token's hash, the home; cache.build: the
// server's code), only for a listed session, and only until the server's own state comes, which replaces it.
"use strict";
(function (root) {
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
  const HEX16 = /^[0-9a-f]{16}$/, HEX32 = /^[0-9a-f]{32}$/;

  /**
   * What kept sessions are good for now: /api/me's `cache` as {build, owner, device}, or null (an older server, an odd
   * answer, no answer yet, or `me` is the answer from before a sign-out: `signedOut`).
   */
  function deviceCacheCtx(me, signedOut) {
    const c = me && me !== signedOut ? me.cache : null;
    if (!c || typeof c !== "object" || !HEX16.test(String(c.build)) || !HEX32.test(String(c.owner))) return null;
    return { build: c.build, owner: c.owner, device: c.device !== false };
  }
  /** Whether a kept record (its info {v, owner, build, size, usedAt}) may show under `ctx`. */
  function deviceCacheUsable(info, ctx) {
    return !!info && !!ctx && info.v === DEVICE_CACHE_V && info.owner === ctx.owner && info.build === ctx.build;
  }
  /** The ids of the records no tab may use under `ctx` (another owner or build, an old format): dropped at once. */
  function deviceCacheStale(infos, ctx) {
    return (infos || []).filter((i) => i && !deviceCacheUsable(i, ctx)).map((i) => i.id);
  }
  /**
   * The ids to drop so that what is kept fits in `limit` characters: the ones used longest ago first (`usedAt`), as
   * many as it takes.
   */
  function deviceCacheEvict(infos, limit) {
    const all = (infos || []).filter((i) => i && typeof i.id === "string");
    let total = all.reduce((n, i) => n + (Number(i.size) || 0), 0);
    const out = [];
    for (const i of [...all].sort((a, b) => (Number(a.usedAt) || 0) - (Number(b.usedAt) || 0))) {
      if (total <= limit) break;
      out.push(i.id);
      total -= Number(i.size) || 0;
    }
    return out;
  }
  /** After a load: the ids to read back into memory while idle, newest use first, within `count` and `chars`. */
  function deviceCacheWarm(infos, ctx, count = DEVICE_CACHE_WARM, chars = DEVICE_CACHE_WARM_CHARS) {
    const out = [];
    let used = 0;
    for (const i of (infos || []).filter((x) => deviceCacheUsable(x, ctx)).sort((a, b) => (Number(b.usedAt) || 0) - (Number(a.usedAt) || 0))) {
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
  function deviceCacheRemember(map, id, value, max = DEVICE_CACHE_MEMORY) {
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
  function deviceCacheShown(state) {
    if (!state || typeof state !== "object" || !Array.isArray(state.items)) return null;
    const items = state.items.filter((i) => i && typeof i === "object" && !i.queued);
    return { items, busy: false, compacting: false };
  }
  Object.assign(api, {
    DEVICE_CACHE_V, DEVICE_CACHE_LIMIT, DEVICE_CACHE_RECORD_MAX, DEVICE_CACHE_MEMORY,
    deviceCacheCtx, deviceCacheUsable, deviceCacheStale, deviceCacheEvict, deviceCacheWarm, deviceCacheRemember, deviceCacheShown,
  });
})(typeof window !== "undefined" ? window : globalThis);
