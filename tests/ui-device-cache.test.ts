// The session cache on the device, browser side (Stage 4.3d, D206; lib.d/device-cache.js, app.d/device-cache.js): the
// pure parts (context from /api/me, record validity by owner and build, LRU eviction by size, warm-up, memory LRU, the
// cached view), the fragment run against a small in-memory IndexedDB (stored only for its owner and build, shown only
// into an empty log of a listed session, evicted, cleared on a sign-out's 401 and with cache.device false), and its
// registrations. In Chrome: tests/e2e.d/device-cache.ts. The server side: tests/device-cache.test.ts.
// Run: bun test tests/ui-device-cache.test.ts
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { appSource, fnBody, hookFns, loadLib, overlayRegs, sseRegs } from "./helpers/source.ts";

const L = loadLib();
const B = "0123456789abcdef", O = "0123456789abcdef0123456789abcdef", O2 = "f".repeat(32);
const me = (o: object = {}) => ({ ok: true, cache: { build: B, owner: O, device: true, ...o } });
const FRAG = readFileSync(join(import.meta.dir, "../public/app.d/device-cache.js"), "utf8");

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
});

/** A small in-memory IndexedDB: open (with upgrade), object stores, get / put / delete / getAll, deleteDatabase. */
function fakeIdb() {
  const dbs = new Map<string, { stores: Map<string, Map<string, any>>; open: Set<any> }>();
  const later = (f: () => void) => setTimeout(f, 0);
  const req = (f: () => any) => { const r: any = {}; queueMicrotask(() => { try { r.result = f(); r.onsuccess?.(); } catch (e) { r.error = e; r.onerror?.(); } }); return r; };
  return {
    dbs,
    open(name: string) {
      const r: any = {};
      later(() => {
        let d = dbs.get(name);
        const fresh = !d;
        if (!d) dbs.set(name, (d = { stores: new Map(), open: new Set() }));
        const db: any = {
          createObjectStore: (n: string) => d!.stores.set(n, new Map()),
          close: () => d!.open.delete(db),
          transaction(names: string | string[]) {
            const tx: any = {};
            let timer: any;
            const touch = () => { clearTimeout(timer); timer = setTimeout(() => tx.oncomplete?.(), 0); };
            tx.objectStore = (n: string) => {
              const s = d!.stores.get(n)!;
              const op = (f: () => any) => { touch(); return req(f); };
              return { get: (k: string) => op(() => structuredClone(s.get(k))), put: (v: any, k: string) => op(() => s.set(k, structuredClone(v))), delete: (k: string) => op(() => s.delete(k)), getAll: () => op(() => [...s.values()].map((v) => structuredClone(v))) };
            };
            touch();
            void names;
            return tx;
          },
        };
        d.open.add(db);
        r.result = db;
        if (fresh) r.onupgradeneeded?.();
        r.onsuccess?.();
      });
      return r;
    },
    deleteDatabase(name: string) { const d = dbs.get(name); if (d) for (const db of [...d.open]) db.onversionchange?.(); dbs.delete(name); return {}; },
  };
}

/** The fragment run with stand-ins for what it uses of app.js; `env` changes what it sees. */
function runFragment(idb: any, lib: object = {}) {
  const env: any = { lastMe: me(), current: null, lastState: null, known: [{ id: "1" }, { id: "2" }], painted: [] as any[], col: 0, status: 401, hooks: [] as any[] };
  const el = () => ({ dataset: {} as Record<string, string>, scrollTop: 0, scrollHeight: 10, get childElementCount() { return env.col; } });
  const nodes: Record<string, any> = { log: el(), col: el() };
  const App = { on: (h: string, fn: any, o: number) => env.hooks.push([h, fn, o]), overlay: (n: string, o: any) => env.hooks.push(["overlay:" + n, o.close]), onSse: (e: string, fn: any) => env.hooks.push(["sse:" + e, fn]) };
  const f = new Function("env", "window", "App", "indexedDB", "addEventListener", "document", "fetch", "requestIdleCallback", "$",
    `let stick = true;
     const knownSessions = () => env.known, render = (v, cached) => { env.painted.push([env.current, v, cached]); env.col = v.items.length; }, setView = (e) => { env.view = e; };
     ${FRAG.replace(/\blastMe\b/g, "env.lastMe").replace(/\bcurrent\b/g, "env.current").replace(/\blastState\b/g, "env.lastState")}
     return { dcShow, dcSaw, dcSignedOut, dcForget, dcFlushAll, dcCtx, dcMem };`);
  const api = f(env, { PiaynLib: { ...L, ...lib } }, App, idb, () => {}, { addEventListener: () => {}, hidden: false },
    async () => ({ status: env.status }), (cb: () => void) => setTimeout(cb, 0), (id: string) => nodes[id]);
  return { env, api, nodes };
}
const tick = (ms = 20) => Bun.sleep(ms);

describe("app.d/device-cache.js (a stand-in IndexedDB)", () => {
  test("a state is kept in memory and on the device for its owner and build, shown into an empty log at the next open", async () => {
    const idb = fakeIdb();
    const { env, api, nodes } = runFragment(idb);
    env.current = "1";
    api.dcSaw({ items: [{ type: "user", text: "hi" }, { type: "user", text: "q", queued: true }], busy: true });
    expect(api.dcMem.get("1").owner).toBe(O);
    api.dcFlushAll(); // (as a hidden tab would, instead of waiting 2 s)
    await tick();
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
    first.api.dcFlushAll();
    await tick();
    const { env, api } = runFragment(idb);
    env.current = "1";
    api.dcShow("1");
    await tick();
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
    other.api.dcShow("1");
    await tick(60); // (its boot drops the records of another owner)
    expect(other.env.painted).toEqual([]);
    expect([...idb.dbs.get("piayn-sessions")!.stores.get("info")!.keys()]).toEqual([]);
  });
  test("a new build drops what is kept; cache.device false deletes the database and stores nothing", async () => {
    const idb = fakeIdb();
    const a = runFragment(idb);
    a.env.current = "1";
    a.api.dcSaw({ items: [{ type: "user", text: "x" }] });
    a.api.dcFlushAll();
    await tick();
    const b = runFragment(idb);
    b.env.lastMe = me({ build: "f".repeat(16) });
    b.api.dcCtx();
    await tick(60);
    expect(idb.dbs.get("piayn-sessions")!.stores.get("info")!.size).toBe(0);
    a.api.dcSaw({ items: [{ type: "user", text: "y" }] }); // (a stored again, then the server says off)
    a.api.dcFlushAll();
    await tick();
    const c = runFragment(idb);
    c.env.lastMe = me({ device: false });
    c.env.current = "1";
    c.api.dcCtx();
    await tick(60);
    expect(idb.dbs.has("piayn-sessions")).toBe(false);
    c.api.dcSaw({ items: [{ type: "user", text: "z" }] });
    c.api.dcFlushAll();
    await tick();
    expect(idb.dbs.has("piayn-sessions")).toBe(false);
    expect(c.api.dcMem.has("1")).toBe(true); // memory only
  });
  test("a sign-out: memory at once, no write under the old answer, the device's copy only on a 401; a deleted session's record goes", async () => {
    const idb = fakeIdb();
    const { env, api } = runFragment(idb);
    env.current = "1";
    api.dcSaw({ items: [{ type: "user", text: "x" }] });
    api.dcFlushAll();
    await tick();
    env.current = "2";
    api.dcSaw({ items: [{ type: "user", text: "two" }] });
    api.dcForget("2");
    await tick();
    expect([...idb.dbs.get("piayn-sessions")!.stores.get("info")!.keys()]).toEqual(["1"]);
    env.status = 0; // unreachable: the login form shows, the device's copy stays
    api.dcSignedOut();
    await tick();
    expect(api.dcMem.size).toBe(0);
    expect(api.dcCtx()).toBe(null); // the answer from before the sign-out counts no more
    expect(idb.dbs.has("piayn-sessions")).toBe(true);
    env.status = 401;
    api.dcSignedOut();
    await tick();
    expect(idb.dbs.has("piayn-sessions")).toBe(false);
    env.lastMe = me(); // signed in again: a new answer
    expect(api.dcCtx()).toEqual({ build: B, owner: O, device: true });
  });
  test("eviction: what every tab keeps stays within DEVICE_CACHE_LIMIT, the session used longest ago first; a state over DEVICE_CACHE_RECORD_MAX stays in memory", async () => {
    const idb = fakeIdb();
    const { env, api } = runFragment(idb, { DEVICE_CACHE_LIMIT: 450, DEVICE_CACHE_RECORD_MAX: 200 });
    const big = "x".repeat(100); // (a state: about 140 characters of JSON)
    for (const id of ["1", "2", "3", "4"]) {
      env.current = id;
      api.dcSaw({ items: [{ type: "user", text: big }] });
      api.dcFlushAll();
      await tick(5);
    }
    await tick();
    expect([...idb.dbs.get("piayn-sessions")!.stores.get("info")!.keys()].sort()).toEqual(["2", "3", "4"]);
    env.current = "5";
    api.dcSaw({ items: [{ type: "user", text: "x".repeat(300) }] });
    api.dcFlushAll();
    await tick();
    expect(idb.dbs.get("piayn-sessions")!.stores.get("info")!.has("5")).toBe(false);
    expect(api.dcMem.has("5")).toBe(true);
  });
});

describe("registrations and app.js", () => {
  const app = appSource();
  test("hooks: shown after the empty view (sessionOpen 157), stored after the state (197), a deleted session (sessionForget 77)", () => {
    expect(hookFns(app, "sessionOpen")).toContain("dcShow");
    expect(hookFns(app, "state")).toContain("dcSaw");
    expect(hookFns(app, "sessionForget")).toContain("dcForget");
    expect(app).toContain('App.on("sessionOpen", dcShow, 157);');
    expect(app).toContain('App.on("sessionOpen", () => { stick = true; setView(true); }, 150);');
    expect(app).toContain('App.on("state", dcSaw, 197);');
    expect(overlayRegs(app).find((o) => o.name === "device-cache")).toMatchObject({ close: "dcSignedOut", closeOn: { login: 87 } });
    expect(sseRegs(app).find((r) => r.fn === "() => { dcCtx(); }")).toMatchObject({ event: "open", stream: "both", order: 137 });
  });
  test("render(state, cached): a cached view reconciles the log and returns before the state hook", () => {
    const r = fnBody(app, "render");
    expect(r).toContain("function render(state, cached) {");
    expect(r.indexOf("if (cached) return;")).toBeGreaterThan(r.indexOf("reconcile("));
    expect(r.indexOf("if (cached) return;")).toBeLessThan(r.indexOf('App.emit("state", state);'));
    // only the fragment draws a cached view; the stream's states render as before
    expect(app).toContain("events.onmessage = (ev) => render(JSON.parse(ev.data));");
    expect([...app.matchAll(/render\([^()]*, true\)/g)].map((m) => m[0])).toEqual(["render(v, true)"]);
  });
});
