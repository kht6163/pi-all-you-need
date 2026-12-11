// related: whole-tree web/core/
// The session cache on the device, browser side (Stage 4.3d, D206; lib.d/device-cache.js, web/core/device-cache.ts): the
// pure parts (context from /api/me, record validity by owner and build, LRU eviction by size, warm-up, memory LRU, the
// cached view), the page's device cache run against a small in-memory IndexedDB (stored only for its owner and build, shown only
// into an empty log of a listed session, evicted, cleared on a sign-out's 401 and with cache.device false), and its
// registrations. In Chrome: tests/e2e.d/device-cache.ts. The server side: tests/device-cache.test.ts.
// Stage 4.5c (D210): only what is new: a kept state's cursor, the delta merged into it (lib deviceCacheMerge), the index
// of the device's cursors, and its stream (the hub's resume; the hook "sessionStream" until 8.6b) (the cursor from memory or the index, a delta that
// waits for the device's state, the stream again without a cursor when it does not fit). Server: tests/state-cursor.test.ts.
// Stage 4.6a (D212): every push: lib deviceCacheIsPush / deviceCachePush (merged only into its base), and the fragment's
// stream asking for deltas (delta=1; delta=2 since Stage 5.7t6: a growing item too) for every session, also with the device cache off or nothing kept; a push merged
// into the stream's last state, in order behind a delta that waits for the device; one that does not fit: the stream
// again without a cursor or deltas.
// Run: bun test tests/ui-device-cache.test.ts
import { describe, expect, test } from "bun:test";
import { createDeviceCache } from "../web/core/device-cache.ts";
import { loadLib } from "./helpers/source.ts";
import { names, pageFiles } from "./helpers/ast-names.ts";
import { pageRegistries } from "./helpers/web-registries.ts";

const L = loadLib();
const B = "0123456789abcdef", O = "0123456789abcdef0123456789abcdef", O2 = "f".repeat(32);
const me = (o: object = {}) => ({ ok: true, cache: { build: B, owner: O, device: true, ...o } });
const CUR = `1.3.2.${"ab".repeat(16)}`, CUR2 = `1.3.2.${"cd".repeat(16)}`;
/** A stand-in localStorage (one per browser, shared by its tabs as the stand-in IndexedDB is). */
function fakeStorage() {
  const m = new Map<string, string>();
  return { m, getItem: (k: string) => (m.has(k) ? m.get(k)! : null), setItem: (k: string, v: string) => { m.set(k, String(v)); }, removeItem: (k: string) => { m.delete(k); } };
}

describe("lib.d/device-cache.js", () => {
  test("deviceCacheCtx: /api/me's cache when well formed, not the answer from before a sign-out", () => {
    const m = me();
    expect(L.deviceCacheCtx(m, null)).toEqual({ build: B, owner: O, device: true });
    expect(L.deviceCacheCtx(me({ device: false }), null).device).toBe(false);
    expect(L.deviceCacheCtx(m, m)).toBe(null);
    for (const bad of [null, {}, { cache: null }, me({ build: "x" }), me({ owner: B }), me({ build: B.toUpperCase() })]) expect(L.deviceCacheCtx(bad, null)).toBe(null);
  });
  test("deviceCacheUsable / deviceCacheStale: the same format, owner and build only", () => {
    const ctx = { build: B, owner: O, device: true };
    const ok = { id: "1", v: L.DEVICE_CACHE_V, owner: O, build: B };
    expect(L.deviceCacheUsable(ok, ctx)).toBe(true);
    expect([{ ...ok, owner: O2 }, { ...ok, build: "f".repeat(16) }, { ...ok, v: 0 }, undefined].map((i) => L.deviceCacheUsable(i, ctx))).toEqual([false, false, false, false]);
    expect(L.deviceCacheUsable(ok, null)).toBe(false);
    expect(L.deviceCacheStale([ok, { ...ok, id: "2", owner: O2 }, { ...ok, id: "3", build: "1".repeat(16) }], ctx)).toEqual(["2", "3"]);
  });
  test("deviceCacheEvict: the ones used longest ago until the rest fits", () => {
    const infos = [{ id: "a", size: 40, usedAt: 3 }, { id: "b", size: 30, usedAt: 1 }, { id: "c", size: 50, usedAt: 2 }];
    expect(L.deviceCacheEvict(infos, 200)).toEqual([]);
    expect(L.deviceCacheEvict(infos, 100)).toEqual(["b"]);
    expect(L.deviceCacheEvict(infos, 60)).toEqual(["b", "c"]);
    expect(L.deviceCacheEvict(infos, 0)).toEqual(["b", "c", "a"]);
  });
  test("deviceCacheWarm: usable ones, newest use first, within the count and the characters", () => {
    const ctx = { build: B, owner: O, device: true }, r = (id: string, usedAt: number, size: number, owner = O) => ({ id, v: L.DEVICE_CACHE_V, owner, build: B, size, usedAt });
    const infos = [r("a", 1, 10), r("b", 5, 10), r("c", 3, 100), r("d", 4, 10, O2), r("e", 2, 10)];
    expect(L.deviceCacheWarm(infos, ctx, 6, 1000)).toEqual(["b", "c", "e", "a"]);
    expect(L.deviceCacheWarm(infos, ctx, 2, 1000)).toEqual(["b", "c"]);
    expect(L.deviceCacheWarm(infos, ctx, 6, 50)).toEqual(["b", "e", "a"]); // (c is too big for what is left)
  });
  test("deviceCacheRemember: a Map in use order, at most max, the one used longest ago dropped", () => {
    const m = new Map();
    expect(L.deviceCacheRemember(m, "a", 1, 2)).toEqual([]);
    expect(L.deviceCacheRemember(m, "b", 2, 2)).toEqual([]);
    expect(L.deviceCacheRemember(m, "a", 3, 2)).toEqual([]); // used again: newest
    expect(L.deviceCacheRemember(m, "c", 4, 2)).toEqual(["b"]);
    expect([...m]).toEqual([["a", 3], ["c", 4]]);
  });
  test("deviceCacheShown: the items without queued ones, nothing working; null for no state", () => {
    const s = { items: [{ type: "user", text: "a" }, { type: "user", text: "b", queued: true }, null], busy: true, compacting: true, live: { startedAt: 1 } };
    expect(L.deviceCacheShown(s)).toEqual({ items: [{ type: "user", text: "a" }], busy: false, compacting: false });
    expect([null, {}, { items: "x" }].map((x) => L.deviceCacheShown(x))).toEqual([null, null, null]);
  });
  test("deviceCacheHave: a state's cursor in the server's form, else nothing", () => {
    expect(L.deviceCacheHave({ items: [], cursor: CUR })).toBe(CUR);
    for (const bad of [null, {}, { cursor: 1 }, { cursor: CUR.toUpperCase() }, { cursor: `${CUR}0` }, { cursor: CUR.replace(/^1/, "2") }, { cursor: "1.0.3." + "a".repeat(32) }]) expect(L.deviceCacheHave(bad)).toBe("");
  });
  test("deviceCacheMerge: a full state as it is; a delta takes the kept items from..to before its own; null when it cannot", () => {
    const base = { items: [{ n: 1 }, { n: 2 }, { n: 3 }, { n: 4, queued: true }], busy: true, cursor: "old" };
    const full = { items: [{ n: 9 }], busy: false };
    expect(L.deviceCacheMerge(base, full)).toBe(full);
    expect(L.deviceCacheMerge(null, full)).toBe(full);
    const delta = { busy: false, items: [{ n: 5 }], cursor: "new", delta: { from: 1, to: 3 } };
    expect(L.deviceCacheMerge(base, delta)).toEqual({ busy: false, items: [{ n: 2 }, { n: 3 }, { n: 5 }], cursor: "new" });
    expect(Object.keys(L.deviceCacheMerge(base, delta))).toEqual(["busy", "items", "cursor"]); // (the server's key order)
    for (const d of [{ from: 0, to: 0 }, { from: 2, to: 1 }, { from: -1, to: 2 }, { from: 0, to: 5 }, { from: 0.5, to: 2 }, { from: "0", to: 2 }, null, 3]) {
      expect([d, L.deviceCacheMerge(base, { ...delta, delta: d })]).toEqual([d, null]);
    }
    expect(L.deviceCacheMerge(null, delta)).toBe(null);
    expect(L.deviceCacheMerge({ items: "x" }, delta)).toBe(null);
    expect(L.deviceCacheMerge(base, { ...delta, items: "x" })).toBe(null);
  });
  test("deviceCacheIsPush / deviceCachePush (Stage 4.6a): a whole state as it is; a push merged only into its base (rev), without delta", () => {
    const last = { busy: true, items: [{ n: 1 }, { n: 2 }, { n: 3 }], cursor: CUR, rev: "ab.1" };
    const push = { busy: true, items: [{ n: 4 }], cursor: CUR2, rev: "ab.2", delta: { base: "ab.1", from: 1, to: 3 } };
    expect([L.deviceCacheIsPush(push), L.deviceCacheIsPush({ ...push, delta: { from: 1, to: 3 } }), L.deviceCacheIsPush({ items: [] }), L.deviceCacheIsPush(null)]).toEqual([true, false, false, false]);
    const got = L.deviceCachePush(last, push);
    expect(got).toEqual({ busy: true, items: [{ n: 2 }, { n: 3 }, { n: 4 }], cursor: CUR2, rev: "ab.2" });
    expect(Object.keys(got)).toEqual(["busy", "items", "cursor", "rev"]);
    expect(got.items[0]).toBe(last.items[1]); // (the tab's own items, kept)
    const whole = { items: [], rev: "ab.3" };
    expect(L.deviceCachePush(last, whole)).toBe(whole);
    expect(L.deviceCachePush(null, whole)).toBe(whole);
    // not its base, no base, a have delta, a base that is not a string, a delta that does not fit
    for (const [b, m] of [[{ ...last, rev: "ab.0" }, push], [{ ...last, rev: undefined }, push], [null, push], [last, { ...push, delta: { from: 1, to: 3 } }],
      [last, { ...push, delta: { base: 1, from: 1, to: 3 } }], [{ ...last, rev: 1 }, { ...push, delta: { base: 1, from: 1, to: 3 } }], [last, { ...push, delta: { base: "ab.1", from: 1, to: 4 } }],
      [last, { ...push, delta: { base: "ab.1", from: 2, to: 2 } }], [last, { ...push, items: "x" }]] as any[][]) expect([b, m, L.deviceCachePush(b, m)]).toEqual([b, m, null]);
  });
  test("deviceCachePush with a growth (Stage 5.7t5, D311): base's item `to` with the text added to its key, its keys in their order, between the kept items and the message's; null when it does not fit", () => {
    const last = { busy: true, items: [{ n: 1 }, { type: "assistant", text: "ab", live: true }, { n: 3 }], cursor: CUR, rev: "ab.1" };
    const push = { busy: true, items: [{ n: 4 }], cursor: CUR2, rev: "ab.2", delta: { base: "ab.1", from: 0, to: 1, grow: { key: "text", at: 2, text: "cd" } } };
    const got = L.deviceCachePush(last, push);
    expect(JSON.stringify(got)).toBe(JSON.stringify({ busy: true, items: [{ n: 1 }, { type: "assistant", text: "abcd", live: true }, { n: 4 }], cursor: CUR2, rev: "ab.2" }));
    expect(last.items[1]!.text).toBe("ab"); // (the tab's state before is not changed)
    const out = { ...last, items: [{ type: "tool", output: "x", status: "running" }], rev: "ab.1" };
    expect(L.deviceCachePush(out, { items: [], rev: "ab.2", delta: { base: "ab.1", from: 0, to: 0, grow: { key: "output", at: 1, text: "y" } } })).toBe(null); // (to > from, as every push)
    expect(L.deviceCacheGrown(out.items, 0, { key: "output", at: 1, text: "y" })).toEqual({ type: "tool", output: "xy", status: "running" });
    // a key not in the list, the length not the base's, no such item, not a string there, a text that is not a string, no growth object
    const bad = [{ key: "live", at: 2, text: "x" }, { key: "text", at: 3, text: "cd" }, { key: "text", at: 2, text: 5 }, "grow", null];
    for (const g of bad) expect([g, L.deviceCachePush(last, { ...push, delta: { ...push.delta, grow: g } })]).toEqual([g, null]);
    expect(L.deviceCachePush(last, { ...push, delta: { ...push.delta, to: 3 } })).toBe(null); // (no item 3 in base)
    expect(L.deviceCachePush(last, { ...push, delta: { ...push.delta, from: 0, to: 2 } })).toBe(null); // (item 2 has no text)
    expect(L.deviceCachePush({ ...last, rev: "ab.0" }, push)).toBe(null); // (not its base)
  });
  test("deviceCacheIndexRead / deviceCacheIndexText: id -> cursor, only entries in the form, at most DEVICE_CACHE_INDEX_MAX", () => {
    const m = L.deviceCacheIndexRead(JSON.stringify({ 1: CUR, 2: "x", 3: 7, ["9".repeat(41)]: CUR, 4: CUR }));
    expect([...m]).toEqual([["1", CUR], ["4", CUR]]);
    expect(L.deviceCacheIndexRead(L.deviceCacheIndexText(m))).toEqual(m);
    for (const bad of [null, "", "{", "[1]", "null", "7"]) expect(L.deviceCacheIndexRead(bad).size).toBe(0);
    const many = Object.fromEntries(Array.from({ length: L.DEVICE_CACHE_INDEX_MAX + 5 }, (_, i) => [String(i + 1), CUR]));
    expect(L.deviceCacheIndexRead(JSON.stringify(many)).size).toBe(L.DEVICE_CACHE_INDEX_MAX);
  });
});

/**
 * A small in-memory IndexedDB: open (with upgrade), object stores, get / put / delete / getAll, deleteDatabase. (Stage
 * 10.5w) A database's transactions run one after another in the order they were made, as IndexedDB runs those over the
 * same stores: a transaction's requests wait until the one made before it completed (before, the requests of two
 * transactions ran interleaved, which no browser does).
 */
function fakeIdb() {
  const dbs = new Map<string, { stores: Map<string, Map<string, any>>; open: Set<any>; version: number; last: Promise<void> }>();
  // (Stage 5.5n) what was asked of it, in order: "open", "tx", "put", "getAll", "commit", "abort", ...
  const asked: string[] = [];
  const later = (f: () => void) => setTimeout(f, 0);
  // (Stage 10.6ar) a frozen page (Chrome's back/forward cache keeps it after its pagehide): the database still does what
  // was asked, but no answer reaches the page; a transaction with an answer the page never saw is not committed (the
  // page commits it once it saw its answers and asked nothing more, or with commit()), so it stays open with its locks
  // until the page goes (gone: what is not done is aborted, its changes never made). `onAsk` runs as a request is asked.
  let frozen = false;
  const live = new Set<() => void>();
  const fake = {
    dbs, asked,
    onAsk: undefined as undefined | ((what: string) => void),
    freeze() { frozen = true; },
    gone() { for (const kill of [...live]) kill(); frozen = false; },
    open(name: string, version = 1) {
      asked.push("open");
      const r: any = {};
      later(() => {
        let d = dbs.get(name);
        const old = d ? d.version : 0;
        if (!d) dbs.set(name, (d = { stores: new Map(), open: new Set(), version, last: Promise.resolve() }));
        const db: any = {
          objectStoreNames: { contains: (n: string) => d!.stores.has(n) },
          createObjectStore: (n: string) => { if (d!.stores.has(n)) throw new Error(`ConstraintError: ${n} exists`); d!.stores.set(n, new Map()); },
          close: () => d!.open.delete(db),
          transaction(names: string | string[]) {
            asked.push("tx");
            let committed = false;
            const tx: any = { commit: () => { asked.push("commit"); committed = true; settle(); }, abort: () => { if (ended) throw new Error("InvalidStateError: the transaction ended"); asked.push("abort"); kill(); if (!frozen) tx.onabort?.(); } };
            // (it starts once the one made before it ended; it completes a moment after its last request answered, its
            // changes made then; an abort drops them)
            let timer: any, started = false, pending = 0, unseen = 0, ended = false, end!: () => void;
            const waiting: (() => void)[] = [], changes: [string, string, any][] = []; // [store, key, value | undefined]
            const prev = d!.last;
            d!.last = new Promise<void>((r) => (end = r));
            const kill = () => { if (ended) return; ended = true; clearTimeout(timer); waiting.length = 0; changes.length = 0; live.delete(kill); end(); };
            live.add(kill);
            const settle = () => { clearTimeout(timer); if (started && !pending && !ended && (committed || !unseen)) timer = setTimeout(() => { if (pending || ended) return; ended = true; live.delete(kill); for (const [n, k, v] of changes) if (v === undefined) d!.stores.get(n)!.delete(k); else d!.stores.get(n)!.set(k, v); end(); if (!frozen) tx.oncomplete?.(); }, 0); };
            void prev.then(() => { started = true; for (const run of waiting.splice(0)) run(); settle(); });
            tx.objectStore = (n: string) => {
              const s = d!.stores.get(n)!;
              /** The store as this transaction sees it (its own changes on top). */
              const seen = () => { const m = new Map(s); for (const [c, k, v] of changes) if (c === n) { if (v === undefined) m.delete(k); else m.set(k, v); } return m; };
              const op = (what: string, f: () => any) => {
                if (ended) throw new Error("TransactionInactiveError: the transaction ended");
                asked.push(what);
                pending++;
                clearTimeout(timer);
                const r: any = {};
                const run = () => queueMicrotask(() => { if (ended) return; let ok = true; try { r.result = f(); } catch (e) { r.error = e; ok = false; } pending--; if (frozen) unseen++; else if (ok) r.onsuccess?.(); else r.onerror?.(); settle(); });
                if (started) run(); else waiting.push(run);
                fake.onAsk?.(what);
                return r;
              };
              return { get: (k: string) => op("get", () => structuredClone(seen().get(k))), put: (v: any, k: string) => op("put", () => { changes.push([n, k, structuredClone(v)]); }), delete: (k: string) => op("delete", () => { changes.push([n, k, undefined]); }), getAll: () => op("getAll", () => [...seen().values()].map((v) => structuredClone(v))) };
            };
            void names;
            return tx;
          },
        };
        d.open.add(db);
        r.result = db;
        // (Stage 5.7t4) an upgrade when the version asked is newer than the database's (none: 0)
        if (version > old) { d.version = version; r.onupgradeneeded?.({ oldVersion: old, newVersion: version }); }
        r.onsuccess?.();
      });
      return r;
    },
    deleteDatabase(name: string) { const d = dbs.get(name); if (d) for (const db of [...d.open]) db.onversionchange?.(); dbs.delete(name); return {}; },
  };
  return fake;
}

/**
 * The page's device cache (web/core/device-cache.ts, Stage 8.6b; was the fragment web/core/device-cache.ts) made with
 * stand-ins for app.js's side (its env, as app.js's DC gives it); `env` changes what it sees. The tab's leaving
 * (pagehide, a hidden tab: app.js's two listeners) is env.listeners, as the fragment's own were.
 */
function runFragment(idb: any, lib: object = {}, storage: any = fakeStorage()) {
  const env: any = { lastMe: me(), current: null, lastState: null, known: [{ id: "1" }, { id: "2" }], painted: [] as any[], col: 0, status: 401, opened: [] as string[], closed: 0, storage, listeners: [] as any[], hidden: false, view: undefined };
  const el = () => ({ dataset: {} as Record<string, string>, scrollTop: 0, scrollHeight: 10, get childElementCount() { return env.col; } });
  const nodes: Record<string, any> = { log: el(), col: el() };
  const render = (v: any, cached?: boolean) => { env.painted.push([env.current, v, cached]); env.col = v.items.length; };
  const dc = createDeviceCache({
    me: () => env.lastMe, current: () => env.current, lastState: () => env.lastState,
    listed: (id) => env.known.some((s: { id: string }) => s.id === id),
    logEmpty: () => !nodes.col.childElementCount,
    paint: (state) => { render(state, true); env.view = false; nodes.log.dataset.cached = "1"; nodes.log.scrollTop = nodes.log.scrollHeight; },
    unmark: () => { delete nodes.log.dataset.cached; },
    render: (state) => render(state),
    reopen: (id) => { env.closed++; env.opened.push(id); },
    lib: () => ({ ...L, ...lib }), idb: () => idb, storage: () => storage,
    fetch: (async () => ({ status: env.status })) as any,
    idle: (f) => setTimeout(f, 0),
  });
  env.listeners.push(["pagehide", () => dc.flushAll(true)], ["document:visibilitychange", () => (env.hidden ? dc.flushAll(true) : undefined)]);
  const api = {
    dcShow: (id: string) => dc.show(id), dcSaw: (st: any) => dc.saw(st), dcSignedOut: () => dc.signedOut(), dcForget: (id: string) => dc.forget(id),
    dcBooting: () => dc.booting, dcReopening: () => dc.reopening, dcWaited: () => dc.waited,
    dcFlushAll: (leaving?: boolean) => dc.flushAll(leaving), dcCtx: () => dc.ctx(), dcMem: dc.mem, dcStream: (id: string) => dc.stream(id)!,
    dcNoHave: dc.noHave, dcNoCursor: dc.noCursor, dcDiagram: (k: string) => dc.diagram(k), dcDiagramKeep: (k: string, svg: unknown, sid: string) => dc.diagramKeep(k, svg, sid),
    resumed: () => dc.resumed, pushed: () => dc.pushed, grown: () => dc.grown,
  };
  return { env, api, nodes };
}
/** A fixed wait: only before "nothing happened" (and for a later Date.now()). What did happen is waited for by the promise
 * that answers once it is done (show, flushAll, forget, signedOut, booting, reopening, waited: Stage 9.2g, 9.3a). */
const tick = (ms = 20) => Bun.sleep(ms);

describe("web/core/device-cache.ts (a stand-in IndexedDB)", () => {
  test("a state is kept in memory and on the device for its owner and build, shown into an empty log at the next open", async () => {
    const idb = fakeIdb();
    const { env, api, nodes } = runFragment(idb);
    env.current = "1";
    api.dcSaw({ items: [{ type: "user", text: "hi" }, { type: "user", text: "q", queued: true }], busy: true });
    expect(api.dcMem.get("1").owner).toBe(O);
    await api.dcFlushAll(); // (as a hidden tab would, instead of waiting 2 s)
    const db = idb.dbs.get("piayn-sessions")!;
    expect(JSON.parse(db.stores.get("views")!.get("1"))).toEqual({ items: [{ type: "user", text: "hi" }, { type: "user", text: "q", queued: true }], busy: true });
    expect(db.stores.get("info")!.get("1")).toMatchObject({ id: "1", v: L.DEVICE_CACHE_V, owner: O, build: B });
    // memory: at once, the log only (render's second argument), without the queued item and not working
    env.col = 0;
    api.dcShow("1");
    expect(env.painted).toEqual([["1", { items: [{ type: "user", text: "hi" }], busy: false, compacting: false }, true]]);
    expect(nodes.log.dataset.cached).toBe("1");
    expect(env.view).toBe(false);
    // the server's state clears the mark
    api.dcSaw({ items: [] });
    expect(nodes.log.dataset.cached).toBeUndefined();
  });
  test("from the device after a reload (a new tab's memory is empty); not for an unlisted session, a filled log, another owner or build", async () => {
    const idb = fakeIdb();
    const first = runFragment(idb);
    first.env.current = "1";
    first.api.dcSaw({ items: [{ type: "user", text: "kept" }] });
    first.env.current = "2";
    first.api.dcSaw({ items: [{ type: "user", text: "two" }] });
    await first.api.dcFlushAll();
    const { env, api } = runFragment(idb);
    env.current = "1";
    await api.dcShow("1"); // (the device's answer: a new fragment opens the database, then reads)
    expect(env.painted.map((p: any) => p[1].items[0].text)).toEqual(["kept"]);
    // the server's state came first: nothing drawn
    env.painted = [];
    env.col = 0;
    env.lastState = { items: [] };
    api.dcShow("1");
    await tick();
    expect(env.painted).toEqual([]);
    env.lastState = null;
    env.known = [{ id: "2" }];
    api.dcShow("1"); // not listed
    await tick();
    expect(env.painted).toEqual([]);
    env.known = [{ id: "1" }, { id: "2" }];
    const other = runFragment(idb);
    other.env.lastMe = me({ owner: O2 });
    other.env.current = "1";
    await other.api.dcShow("1");
    await other.api.dcBooting(); // (its boot drops the records of another owner)
    expect(other.env.painted).toEqual([]);
    expect([...idb.dbs.get("piayn-sessions")!.stores.get("info")!.keys()]).toEqual([]);
  });
  test("a new build drops what is kept; cache.device false deletes the database and stores nothing", async () => {
    const idb = fakeIdb();
    const a = runFragment(idb);
    a.env.current = "1";
    a.api.dcSaw({ items: [{ type: "user", text: "x" }] });
    await a.api.dcFlushAll();
    const b = runFragment(idb);
    b.env.lastMe = me({ build: "f".repeat(16) });
    b.api.dcCtx();
    await b.api.dcBooting();
    expect(idb.dbs.get("piayn-sessions")!.stores.get("info")!.size).toBe(0);
    a.api.dcSaw({ items: [{ type: "user", text: "y" }] }); // (a stored again, then the server says off)
    await a.api.dcFlushAll();
    const c = runFragment(idb);
    c.env.lastMe = me({ device: false });
    c.env.current = "1";
    c.api.dcCtx();
    await c.api.dcBooting();
    expect(idb.dbs.has("piayn-sessions")).toBe(false);
    c.api.dcSaw({ items: [{ type: "user", text: "z" }] });
    await c.api.dcFlushAll();
    expect(idb.dbs.has("piayn-sessions")).toBe(false);
    expect(c.api.dcMem.has("1")).toBe(true); // memory only
  });
  test("a sign-out: memory at once, no write under the old answer, the device's copy only on a 401; a deleted session's record goes", async () => {
    const idb = fakeIdb();
    const { env, api } = runFragment(idb);
    env.current = "1";
    api.dcSaw({ items: [{ type: "user", text: "x" }] });
    await api.dcFlushAll();
    env.current = "2";
    api.dcSaw({ items: [{ type: "user", text: "two" }] });
    await api.dcForget("2");
    expect([...idb.dbs.get("piayn-sessions")!.stores.get("info")!.keys()]).toEqual(["1"]);
    env.status = 0; // unreachable: the login form shows, the device's copy stays
    api.dcSignedOut();
    await tick();
    expect(api.dcMem.size).toBe(0);
    expect(api.dcCtx()).toBe(null); // the answer from before the sign-out counts no more
    expect(idb.dbs.has("piayn-sessions")).toBe(true);
    env.status = 401;
    await api.dcSignedOut();
    expect(idb.dbs.has("piayn-sessions")).toBe(false);
    env.lastMe = me(); // signed in again: a new answer
    expect(api.dcCtx()).toEqual({ build: B, owner: O, device: true });
  });
  test("(Stage 5.5n) the tab goes away or hides: what waits is written and committed in that task, nothing of it waiting for an answer; with the database not open yet, no open", async () => {
    const idb = fakeIdb(), storage = fakeStorage();
    const { env, api } = runFragment(idb, {}, storage);
    // (each answers once what its listener began ended: Stage 9.3a)
    const on = (t: string) => () => Promise.all(env.listeners.filter(([n]: any) => n === t).map(([, fn]: any) => fn({ persisted: true }))).then(() => {});
    const pagehide = on("pagehide"), hide = () => { env.hidden = true; const p = on("document:visibilitychange")(); env.hidden = false; return p; };
    env.current = "1";
    api.dcSaw({ items: [{ type: "user", text: "one" }], cursor: CUR });
    // not open yet (its boot waits for an idle moment): a frozen page would never see the open's answer, and its upgrade
    // held every later page of the origin out of the database
    void pagehide();
    void hide();
    expect(idb.asked).toEqual([]);
    await api.dcBooting(); // (its boot opened it and read what is kept)
    idb.asked.length = 0;
    // open: one transaction, its puts and its commit before the handler returns; the eviction's read comes after
    for (const leave of [pagehide, hide]) {
      api.dcSaw({ items: [{ type: "user", text: "two" }], cursor: CUR2 });
      env.current = "2";
      api.dcSaw({ items: [{ type: "user", text: "three" }] });
      env.current = "1";
      const left = leave();
      expect(idb.asked).toEqual(["tx", "put", "put", "put", "put", "commit"]);
      expect(JSON.parse(storage.m.get("piayn.dcHave")!)).toEqual({ 1: CUR2 }); // ("2" has no cursor)
      await left; // (the eviction after it read what is kept)
      expect(idb.asked).toContain("getAll");
      expect(JSON.parse(idb.dbs.get("piayn-sessions")!.stores.get("views")!.get("1")).items[0].text).toBe("two");
      idb.asked.length = 0;
    }
    // nothing waits: nothing asked
    await pagehide();
    expect(idb.asked).toEqual([]);
  });
  test("(Stage 10.6ar) a tab that goes while one of its own transactions waits for an answer: that one is let go and what waits is stored; a write or a drop under way is made by the tab's own", async () => {
    // (the e2e device-cache step "stores it as the page went" failed on Linux CI under load, run 48047468073: the load's
    // boot, an idle moment after it (up to 3 s), had its transaction waiting for its read's answer as the page went into
    // the back/forward cache. Frozen, the page never saw that answer, so the boot's transaction never ended; pagehide's
    // own transaction, made behind it on the same stores, never began, and when the frozen page went, both were aborted:
    // what waited was lost. Same behind the 2 s timer's write waiting for its eviction's read, and a deleted session's drop.)
    for (const which of ["boot", "write", "drop"] as const) {
      const idb = fakeIdb(), storage = fakeStorage();
      const { env, api } = runFragment(idb, {}, storage);
      const on = (t: string) => Promise.all(env.listeners.filter(([n]: any) => n === t).map(([, fn]: any) => fn({ persisted: true })));
      env.current = "1";
      let left = false;
      // the page goes (and is frozen at once) as the boot, the write or the drop asks for its read
      const goes = () => { idb.onAsk = (what) => { if (what !== "getAll" || left) return; left = true; void on("pagehide"); idb.freeze(); }; };
      if (which === "boot") goes();
      api.dcSaw({ items: [{ type: "user", text: "waits" }], cursor: CUR }); // (its first context starts the boot)
      if (which !== "boot") await api.dcBooting();
      if (which === "drop") {
        await api.dcFlushAll(); // ("1" kept; "2" waits, and "1" is deleted as the page goes)
        env.current = "2";
        api.dcSaw({ items: [{ type: "user", text: "two" }], cursor: CUR2 });
        goes();
        void api.dcForget("1");
      } else if (which === "write") goes(); // (its 2 s timer's write)
      for (let i = 0; i < 200 && !left; i++) await tick(20);
      expect(left).toBe(true);
      await tick(30); // (what the database does for the frozen page)
      idb.gone(); // (the frozen page goes: what it had not finished is aborted)
      const views = idb.dbs.get("piayn-sessions")!.stores.get("views")!, texts = Object.fromEntries([...views].map(([k, v]) => [k, JSON.parse(v).items[0].text]));
      expect([which, texts, JSON.parse(storage.m.get("piayn.dcHave") ?? "null")]).toEqual(which === "drop" ? [which, { 2: "two" }, { 2: CUR2 }] : [which, { 1: "waits" }, { 1: CUR }]);
    }
  });
  test("(Stage 5.5n) a load's boot that waits for an idle moment does nothing after a sign-out came: the database is not made again", async () => {
    const idb = fakeIdb();
    const { api } = runFragment(idb);
    api.dcCtx(); // (its boot waits for an idle moment)
    api.dcSignedOut(); // (a 401: the device's copy goes)
    await tick(60);
    expect(idb.asked).toEqual([]);
    expect(idb.dbs.has("piayn-sessions")).toBe(false);
  });
  test("eviction: what every tab keeps stays within DEVICE_CACHE_LIMIT, the session used longest ago first; a state over DEVICE_CACHE_RECORD_MAX stays in memory", async () => {
    const idb = fakeIdb();
    const { env, api } = runFragment(idb, { DEVICE_CACHE_LIMIT: 450, DEVICE_CACHE_RECORD_MAX: 200 });
    const big = "x".repeat(100); // (a state: about 140 characters of JSON)
    for (const id of ["1", "2", "3", "4"]) {
      env.current = id;
      api.dcSaw({ items: [{ type: "user", text: big }] });
      await api.dcFlushAll(); // (with the eviction after it)
    }
    expect([...idb.dbs.get("piayn-sessions")!.stores.get("info")!.keys()].sort()).toEqual(["2", "3", "4"]);
    env.current = "5";
    api.dcSaw({ items: [{ type: "user", text: "x".repeat(300) }] });
    await api.dcFlushAll();
    expect(idb.dbs.get("piayn-sessions")!.stores.get("info")!.has("5")).toBe(false);
    expect(api.dcMem.has("5")).toBe(true);
  });
});

// (Stage 5.7t4, D310) Drawn Mermaid diagrams in the same database (version 2: dviews / dinfo), under the same rules.
describe("web/core/device-cache.ts: drawn diagrams (Stage 5.7t4, D310)", () => {
  const K1 = "dark\ngraph TD\n  A --> B", K2 = "light\ngraph TD\n  A --> B", SVG = '<svg xmlns="http://www.w3.org/2000/svg"></svg>';
  const store = (idb: any, n: string) => idb.dbs.get("piayn-sessions")!.stores.get(n)!;
  test("version 1 to 2: the diagrams' stores are added, the kept sessions stay", async () => {
    const idb = fakeIdb();
    const v1 = runFragment(idb);
    v1.env.current = "1";
    v1.api.dcSaw({ items: [{ type: "user", text: "kept" }] });
    await v1.api.dcFlushAll();
    // as a version 1 database left it (the stores of 4.3d only)
    const d = idb.dbs.get("piayn-sessions")!;
    d.version = 1;
    d.stores.delete("dviews");
    d.stores.delete("dinfo");
    for (const db of [...d.open]) db.close();
    const { env, api } = runFragment(idb);
    env.current = "1";
    await api.dcShow("1");
    expect(env.painted[0][1].items[0].text).toBe("kept");
    expect([d.version, [...d.stores.keys()].sort()]).toEqual([2, ["dinfo", "dviews", "info", "views"]]);
  });

  test("a diagram kept for its session, owner and build, read back marked used; not over DEVICE_CACHE_DIAGRAM_MAX; the ones used longest ago go past DEVICE_CACHE_DIAGRAM_LIMIT", async () => {
    const idb = fakeIdb();
    const { env, api } = runFragment(idb, { DEVICE_CACHE_DIAGRAM_MAX: 100, DEVICE_CACHE_DIAGRAM_LIMIT: 120 });
    expect(await api.dcDiagram(K1)).toBeUndefined();
    await api.dcDiagramKeep(K1, SVG, "1");
    expect(store(idb, "dviews").get(K1)).toBe(SVG);
    const info = store(idb, "dinfo").get(K1);
    expect(info).toMatchObject({ id: K1, v: L.DEVICE_CACHE_V, owner: O, build: B, size: SVG.length, sid: "1" });
    const used = info.usedAt;
    await tick(5);
    expect(await api.dcDiagram(K1)).toBe(SVG);
    expect(store(idb, "dinfo").get(K1).usedAt).toBeGreaterThan(used);
    expect(await api.dcDiagram(K2)).toBeUndefined(); // (the other theme: another drawing)
    await api.dcDiagramKeep(K2, "x".repeat(101), "1"); // over the max: not kept
    expect(store(idb, "dinfo").has(K2)).toBe(false);
    // a third of 60 past the limit of 120: the one used longest ago (K1, 48) goes
    await api.dcDiagramKeep(K2, "y".repeat(60), "2");
    await tick(5);
    await api.dcDiagramKeep("dark\nz", "z".repeat(60), "2");
    expect([...store(idb, "dinfo").keys()].sort()).toEqual(["dark\nz", K2].sort());
    // another owner's answer: none shows; the device off: none kept
    env.lastMe = me({ owner: O2 });
    expect(await api.dcDiagram(K2)).toBeUndefined();
    env.lastMe = me({ device: false });
    await api.dcDiagramKeep(K1, SVG, "1");
    expect(store(idb, "dinfo").has(K1)).toBe(false);
  });

  test("a new build's boot drops them; a deleted session's go with it; a sign-out's 401 deletes them with the database", async () => {
    const idb = fakeIdb();
    const a = runFragment(idb);
    await a.api.dcDiagramKeep(K1, SVG, "1");
    await a.api.dcDiagramKeep(K2, SVG, "2");
    await a.api.dcForget("2");
    expect([...store(idb, "dinfo").keys()]).toEqual([K1]);
    expect([...store(idb, "dviews").keys()]).toEqual([K1]);
    const b = runFragment(idb);
    b.env.lastMe = me({ build: "f".repeat(16) });
    b.api.dcCtx(); // (its boot)
    await b.api.dcBooting();
    expect(store(idb, "dinfo").size).toBe(0);
    expect(store(idb, "dviews").size).toBe(0);
    await b.api.dcDiagramKeep(K1, SVG, "1");
    await b.api.dcSignedOut(); // (a 401)
    expect(idb.dbs.has("piayn-sessions")).toBe(false);
    expect(await b.api.dcDiagram(K1)).toBeUndefined();
  });
});

describe("web/core/device-cache.ts: only what is new (Stage 4.5c)", () => {
  const kept = { items: [{ type: "user", text: "a", entryId: 3 }, { type: "assistant", text: "b", entryId: 4 }, { type: "user", text: "q", queued: true }], busy: true, cursor: CUR };
  const delta = { items: [{ type: "user", text: "c", entryId: 5 }], busy: false, cursor: CUR2, delta: { from: 0, to: 2 } };
  const want = { items: [kept.items[0], kept.items[1], delta.items[0]], busy: false, cursor: CUR2 };
  test("from memory: the kept state's cursor goes in the stream's URL, a delta is merged into it, a full state passes", () => {
    const { env, api } = runFragment(fakeIdb());
    env.current = "1";
    api.dcSaw(kept);
    const via = api.dcStream("1");
    expect(via.query).toBe(`have=${encodeURIComponent(CUR)}&delta=2&win=60`);
    expect(via.take(delta)).toEqual(want);
    expect(api.resumed()).toBe(1);
    const full = { items: [], busy: false };
    expect(via.take(full)).toBe(full);
    // nothing kept with a cursor: no cursor, only deltas (another session, a state without one, an unlisted one, no
    // /api/me cache, the device cache off: Stage 4.6a)
    expect(api.dcStream("2").query).toBe("delta=2&win=60");
    env.current = "2";
    api.dcSaw({ items: [{ type: "user", text: "x" }] });
    expect(api.dcStream("2").query).toBe("delta=2&win=60");
    env.known = [{ id: "2" }];
    expect(api.dcStream("1").query).toBe("delta=2&win=60");
    env.known = [{ id: "1" }, { id: "2" }];
    env.lastMe = me({ device: false });
    expect(api.dcStream("1").query).toBe(`have=${encodeURIComponent(CUR)}&delta=2&win=60`); // (memory only: still kept)
    env.lastMe = { ok: true };
    expect(api.dcStream("1").query).toBe("delta=2&win=60");
  });
  test("a growing item (Stage 5.7t6, D311): the stream asks delta=2; a growth merged into the stream's last state (counted); one that does not fit: the stream again without a cursor or deltas", async () => {
    const { env, api } = runFragment(fakeIdb());
    env.current = "3";
    env.known.push({ id: "3" });
    const via = api.dcStream("3");
    expect(via.query).toBe("delta=2&win=60");
    const first = { busy: true, items: [{ type: "user", text: "go", entryId: 9 }, { type: "assistant", text: "w1", live: true }], rev: "g.1" };
    via.take(first);
    const g2 = { busy: true, items: [], rev: "g.2", delta: { base: "g.1", from: 0, to: 1, grow: { key: "text", at: 2, text: " w2" } } };
    const s2 = via.take(g2);
    expect(JSON.stringify(s2)).toBe(JSON.stringify({ busy: true, items: [first.items[0], { type: "assistant", text: "w1 w2", live: true }], rev: "g.2" }));
    const g3 = { busy: true, items: [], rev: "g.3", delta: { base: "g.2", from: 0, to: 1, grow: { key: "text", at: 5, text: " w3" } } };
    expect(via.take(g3).items[1].text).toBe("w1 w2 w3");
    expect([api.pushed(), api.grown(), env.opened]).toEqual([2, 2, []]);
    // a growth whose length is not the tab's: nothing drawn, the stream again (as any push that does not fit)
    expect(via.take({ busy: true, items: [], rev: "g.4", delta: { base: "g.3", from: 0, to: 1, grow: { key: "text", at: 99, text: "x" } } })).toBe(null);
    await api.dcReopening();
    expect([env.closed, env.opened, api.grown()]).toEqual([1, ["3"], 2]);
  });
  test("every push (Stage 4.6a): merged into the stream's last state; one that does not fit: the stream again without a cursor or deltas, unless a whole state comes first", async () => {
    const { env, api } = runFragment(fakeIdb());
    env.current = "3";
    env.known.push({ id: "3" });
    const via = api.dcStream("3");
    expect(via.query).toBe("delta=2&win=60");
    const first = { busy: true, items: [{ type: "user", text: "go", entryId: 9 }, { type: "assistant", text: "w1", live: true }], rev: "r.1" };
    expect(via.take(first)).toBe(first);
    const p2 = { busy: true, items: [{ type: "assistant", text: "w1 w2", live: true }], rev: "r.2", delta: { base: "r.1", from: 0, to: 1 } };
    const s2 = via.take(p2);
    expect(s2).toEqual({ busy: true, items: [first.items[0], p2.items[0]], rev: "r.2" });
    const p3 = { busy: false, items: [{ type: "assistant", text: "w1 w2 w3", entryId: 10 }], rev: "r.3", delta: { base: "r.2", from: 0, to: 1 } };
    expect(via.take(p3)).toEqual({ busy: false, items: [first.items[0], p3.items[0]], rev: "r.3" });
    expect([api.pushed(), api.resumed(), env.opened]).toEqual([2, 0, []]);
    // a push of another base (one this tab never merged): nothing drawn, the stream again without a cursor or deltas
    expect(via.take({ ...p3, rev: "r.5", delta: { base: "r.4", from: 0, to: 1 } })).toBe(null);
    expect(api.dcNoHave.has("3")).toBe(true);
    await api.dcReopening();
    expect([env.closed, env.opened]).toEqual([1, ["3"]]);
    expect(api.dcStream("3")).toBeUndefined(); // (the stream as before 4.6a, until the session's next state)
    api.dcSaw({ items: [], busy: false });
    expect(api.dcStream("3").query).toBe("delta=2&win=60");
    // a whole state right after one that did not fit: drawn, no reopen, and the next push merges into it
    const v2 = api.dcStream("3");
    v2.take(first);
    expect(v2.take({ ...p2, delta: { base: "r.0", from: 0, to: 1 } })).toBe(null);
    const whole = { busy: true, items: [{ type: "user", text: "go", entryId: 9 }], rev: "q.1" };
    api.dcSaw(v2.take(whole));
    expect(v2.take({ busy: true, items: [{ type: "note", code: "x" }], rev: "q.2", delta: { base: "q.1", from: 0, to: 1 } })).toEqual({ busy: true, items: [whole.items[0], { type: "note", code: "x" }], rev: "q.2" });
    await tick();
    expect(env.opened).toEqual(["3"]);
    // a have delta on a stream opened without a cursor: it cannot be merged
    const v3 = api.dcStream("3");
    expect(v3.take({ items: [], delta: { from: 0, to: 1 } })).toBe(null);
    await api.dcReopening();
    expect(env.opened).toEqual(["3", "3"]);
  });
  test("from the device after a reload: the index names the cursor, a delta before the device's state waits for it", async () => {
    const idb = fakeIdb(), storage = fakeStorage();
    const first = runFragment(idb, {}, storage);
    first.env.current = "1";
    first.api.dcSaw(kept);
    await first.api.dcFlushAll();
    expect(JSON.parse(storage.m.get("piayn.dcHave")!)).toEqual({ 1: CUR });
    const { env, api } = runFragment(idb, {}, storage);
    env.current = "1";
    api.dcShow("1"); // (the device's state is on its way)
    const via = api.dcStream("1");
    expect(via.query).toBe(`have=${encodeURIComponent(CUR)}&delta=2&win=60`);
    expect(via.take({ ...delta, rev: "r.1" })).toBe(null);
    const later = { items: [], busy: true, cursor: CUR2, rev: "r.2", delta: { base: "r.1", from: 0, to: 3 } }; // (Stage 4.6a: a push after it)
    expect(via.take(later)).toBe(null); // (after it, in order)
    await api.dcWaited();
    expect(env.painted.map((p: any) => p[2] ? "cached" : p[1])).toEqual(["cached", { ...want, rev: "r.1" }, { ...want, busy: true, rev: "r.2" }]);
    expect([api.resumed(), api.pushed()]).toEqual([1, 1]);
    expect(via.take(delta)).toEqual(want); // (a reconnect with the same cursor: the same kept state)
    // another session opened meanwhile: what waited is not drawn
    const again = runFragment(idb, {}, storage);
    again.env.current = "1";
    again.api.dcShow("1");
    const v2 = again.api.dcStream("1");
    expect(v2.take(delta)).toBe(null);
    again.env.current = "2";
    await tick();
    expect(again.env.painted.filter((p: any) => !p[2])).toEqual([]);
  });
  test("a delta that does not fit, or a device state the cursor did not name: the stream again without a cursor, still asking for deltas (Stage 5.7t7)", async () => {
    const idb = fakeIdb(), storage = fakeStorage();
    const first = runFragment(idb, {}, storage);
    first.env.current = "1";
    first.api.dcSaw(kept);
    await first.api.dcFlushAll();
    // another tab stored a newer state meanwhile: the index names a cursor the device's state does not have
    storage.setItem("piayn.dcHave", JSON.stringify({ 1: CUR2 }));
    const { env, api } = runFragment(idb, {}, storage);
    env.current = "1";
    api.dcShow("1");
    const via = api.dcStream("1");
    expect(via.query).toBe(`have=${encodeURIComponent(CUR2)}&delta=2&win=60`);
    expect(via.take({ ...delta, cursor: CUR })).toBe(null);
    await api.dcWaited();
    await api.dcReopening();
    expect([env.closed, env.opened]).toEqual([1, ["1"]]);
    // (Stage 5.7t7, D311) only the cursor was wrong: the stream again without it, the deltas still asked for (before:
    // none, and every push of that stream came whole: 17.9 MB for one 38 KB answer)
    expect([api.dcNoCursor.has("1"), api.dcNoHave.has("1")]).toEqual([true, false]);
    expect(api.dcStream("1").query).toBe("delta=2&win=60"); // (until the session's next state)
    api.dcSaw({ items: [], busy: false });
    expect(api.dcNoCursor.has("1")).toBe(false);
    // from memory: a delta past the kept items
    const m = runFragment(fakeIdb());
    m.env.current = "1";
    m.api.dcSaw(kept);
    expect(m.api.dcStream("1").take({ ...delta, delta: { from: 0, to: 9 } })).toBe(null);
    await m.api.dcReopening();
    expect(m.env.opened).toEqual(["1"]);
    // a full state that came before the reopen: no reopen
    const n = runFragment(fakeIdb());
    n.env.current = "1";
    n.api.dcSaw(kept);
    const nv = n.api.dcStream("1");
    expect(nv.take({ ...delta, delta: { from: 0, to: 9 } })).toBe(null);
    n.api.dcSaw(nv.take({ items: [], busy: false }));
    await tick();
    expect(n.env.opened).toEqual([]);
  });
  test("(Stage 9.2g) flushAll and forget answer once what they did is on the device and in the index (not open yet: two of its answers later)", async () => {
    const idb = fakeIdb(), storage = fakeStorage();
    const { env, api } = runFragment(idb, {}, storage);
    for (const id of ["1", "2"]) { env.current = id; api.dcSaw({ ...kept, cursor: id === "1" ? CUR : CUR2 }); }
    const flushed = api.dcFlushAll(); // (the database not open yet: each write opens it, then waits for its transaction)
    expect(storage.m.has("piayn.dcHave")).toBe(false);
    await flushed;
    expect(JSON.parse(storage.m.get("piayn.dcHave")!)).toEqual({ 1: CUR, 2: CUR2 });
    expect([...idb.dbs.get("piayn-sessions")!.stores.get("views")!.keys()].sort()).toEqual(["1", "2"]);
    await api.dcForget("2");
    expect(JSON.parse(storage.m.get("piayn.dcHave")!)).toEqual({ 1: CUR });
    expect([...idb.dbs.get("piayn-sessions")!.stores.get("info")!.keys()]).toEqual(["1"]);
    // open now: stored in this task, answered once the eviction after it read what is kept
    env.current = "1";
    api.dcSaw({ ...kept, cursor: CUR2 });
    idb.asked.length = 0;
    await api.dcFlushAll();
    expect(JSON.parse(storage.m.get("piayn.dcHave")!)).toEqual({ 1: CUR2 });
    expect(idb.asked).toEqual(["tx", "put", "put", "commit", "tx", "getAll"]);
  });
  test("(Stage 9.3a) show, a load's boot, a kept state's wait, a reopen and a sign-out answer once what they did is done", async () => {
    const idb = fakeIdb(), storage = fakeStorage();
    const first = runFragment(idb, {}, storage);
    first.env.current = "1";
    first.api.dcSaw(kept);
    await first.api.dcFlushAll();
    // show: from the device (a new fragment: the open, then the read's transaction)
    const b = runFragment(idb, {}, storage);
    b.env.current = "1";
    const shown = b.api.dcShow("1");
    expect(b.env.painted).toEqual([]);
    await shown;
    expect(b.env.painted.map((p: any) => p[1].items.map((i: any) => i.text))).toEqual([["a", "b"]]);
    // a delta that waited for the device's state: drawn once the stream's wait answers
    const c = runFragment(idb, {}, storage);
    c.env.current = "1";
    void c.api.dcShow("1");
    const via = c.api.dcStream("1");
    expect(via.take({ ...delta, rev: "r.1" })).toBe(null);
    await c.api.dcWaited();
    expect(c.env.painted.map((p: any) => (p[2] ? "cached" : p[1]))).toEqual(["cached", { ...want, rev: "r.1" }]);
    // a push that does not fit: the stream again, once the reopen answers
    expect(via.take({ items: [], rev: "r.3", delta: { base: "r.0", from: 0, to: 1 } })).toBe(null);
    await c.api.dcReopening();
    expect(c.env.opened).toEqual(["1"]);
    // a load's boot under another owner: what is kept goes, once its promise answers
    const d = runFragment(idb, {}, storage);
    d.env.lastMe = me({ owner: O2 });
    d.api.dcCtx();
    await d.api.dcBooting();
    expect([...idb.dbs.get("piayn-sessions")!.stores.get("info")!.keys()]).toEqual([]);
    // a sign-out's 401: the database goes once its answer came
    await c.api.dcSignedOut();
    expect(idb.dbs.has("piayn-sessions")).toBe(false);
  });
  test("the index follows the device: a deleted session's cursor goes, a sign-out's 401 clears it", async () => {
    const idb = fakeIdb(), storage = fakeStorage();
    const { env, api } = runFragment(idb, {}, storage);
    for (const id of ["1", "2"]) { env.current = id; api.dcSaw({ ...kept, cursor: id === "1" ? CUR : CUR2 }); }
    env.current = "3";
    api.dcSaw({ items: [{ type: "user", text: "no cursor" }] });
    env.known.push({ id: "3" });
    await api.dcFlushAll();
    expect(JSON.parse(storage.m.get("piayn.dcHave")!)).toEqual({ 1: CUR, 2: CUR2 });
    await api.dcForget("2");
    expect(JSON.parse(storage.m.get("piayn.dcHave")!)).toEqual({ 1: CUR });
    await api.dcSignedOut();
    expect(storage.m.has("piayn.dcHave")).toBe(false);
  });
  test("(Stage 10.5w) a load's boot drops from the index only what it read as gone: a state stored while it reads keeps its cursor", async () => {
    // (the e2e device-cache step that waits for the new session's cursor in the index timed out under load: the boot,
    // an idle moment after the load, read the records, then the session's first answer was stored, then the boot took
    // its cursor out of the index as "a record gone another way" — for good)
    const idb = fakeIdb(), storage = fakeStorage();
    storage.m.set("piayn.dcHave", JSON.stringify({ 9: CUR })); // (a record gone another way: this one goes)
    let api: any, flushed: Promise<void> | undefined;
    // the write lands right after the boot's read (its stale check runs on what it read)
    const lib = { deviceCacheStale: (infos: any, ctx: any) => { flushed ??= api.dcFlushAll(); return L.deviceCacheStale(infos, ctx); } };
    const f = runFragment(idb, lib, storage);
    api = f.api;
    f.env.current = "1";
    api.dcSaw({ items: [{ type: "user", text: "keep me" }], cursor: CUR2 }); // (its first context starts the boot)
    await api.dcBooting();
    expect(flushed).toBeDefined();
    await flushed;
    expect([...idb.dbs.get("piayn-sessions")!.stores.get("info")!.keys()]).toEqual(["1"]);
    expect(JSON.parse(storage.m.get("piayn.dcHave") ?? "null")).toEqual({ 1: CUR2 });
  });
});

// (Stage 8.9c, D439) The page's registrations run, not read: its hooks (sessionOpen 157, sessionClose 187,
// sessionForget 77, state 197), the login form's close and the tab's leaving (pagehide, a hidden tab):
// tests/web-page-app.test.ts "the device cache"; their numbers (and the SSE open 137): tests/orders.test.ts; shown after
// a reload, the stream's resume (?have=), the login form's drop: tests/e2e.d/device-cache.ts; drawState returning
// after the log for a cached view: tests/web-page-sessions.test.ts "drawState (render's body) …".
describe("registrations and the page", () => {
  test("no sessionStream hook any more (Stage 8.6b: the hub's resume); only the device cache's paint draws a cached view", () => {
    expect(pageRegistries().declared).not.toContain("sessionStream");
    expect(names(pageFiles()).callTexts.filter((c) => /^render\(.*,true\)$/.test(c))).toEqual(["render(state,true)"]);
  });
});
