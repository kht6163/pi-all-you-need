
import { DEVICE_CACHE_DIAGRAM_LIMIT, DEVICE_CACHE_DIAGRAM_MAX, DEVICE_CACHE_LIMIT, DEVICE_CACHE_RECORD_MAX, DEVICE_CACHE_V, deviceCacheCtx, deviceCacheEvict, deviceCacheHave, deviceCacheIndexRead, deviceCacheIndexText, deviceCacheIsPush, deviceCacheMerge, deviceCachePush, deviceCacheRemember, deviceCacheShown, deviceCacheStale, deviceCacheUsable, deviceCacheWarm } from "../lib/device-cache.ts";
/** (Stage 8.8v) The web/lib names this part reads (env.lib, a test's, stands in for it). */
const LIB: Record<string, any> = { DEVICE_CACHE_DIAGRAM_LIMIT, DEVICE_CACHE_DIAGRAM_MAX, DEVICE_CACHE_LIMIT, DEVICE_CACHE_RECORD_MAX, DEVICE_CACHE_V, deviceCacheCtx, deviceCacheEvict, deviceCacheHave, deviceCacheIndexRead, deviceCacheIndexText, deviceCacheIsPush, deviceCacheMerge, deviceCachePush, deviceCacheRemember, deviceCacheShown, deviceCacheStale, deviceCacheUsable, deviceCacheWarm };// ---- the session cache on the device (Stage 4.3d, D206; Stage 8.6b, D425: was public/app.d/device-cache.js; after
// pi-pocket (MIT) 2cf83526 web/session-cache.js and web/store.js) -------------------------------------------------------
// A session this browser showed before shows again at once: from this tab's memory (mem, the last state of each of
// DEVICE_CACHE_MEMORY sessions) or from IndexedDB ("piayn-sessions": `views` id -> the state as JSON, `info` id ->
// {id, v, owner, build, size, usedAt}), which every tab of the browser shares and a reload, a tab the system closed or
// a server restart with the same code keeps. What is stored is the state the server sent this tab (display-masked
// there), nothing else. A kept state is drawn only into an empty log (env.paint: the log alone, no "state" hook) for a
// listed session of the owner and build /api/me names now (lib deviceCacheCtx / deviceCacheUsable); the session's stream
// then sends its state, which replaces it (reconcile keeps the rows that did not change): since Stage 4.5c (D210) only
// what is new, when the server finds the kept items unchanged (see "only what is new" below), and since Stage 4.6a (D212)
// every later state as only what changed ("every push" there).
// After a load the sessions used last are read back into memory while idle, and records of another owner or build are
// dropped (new code clears the cache). A sign-out (the login form, once /api/me answers 401) and a deleted session drop
// theirs. /api/me cache.device false (PIAYN_SESSION_CACHE=off): memory only, and the database is deleted.
// (Stage 5.7t4, D310) The Mermaid diagrams the render frame drew for a session's log are kept in the same database
// (version 2: `dviews` "<theme>\n<source>" -> the SVG text, `dinfo` -> {id, v, owner, build, size, usedAt, sid}) under
// the same rules ("drawn diagrams" below).
// No DOM and no hub here: app.js gives the page's side as `env` and registers the moments (sessionOpen 157, state 197,
// sessionClose 187, sessionForget 77, the login overlay 87, SSE open 137) and the hub's resume (stream). One instance
// per page (pageDeviceCache, lib.js: before app.js; window.__piayn's dc* names read it); the pure rules are web/lib's
// (PiaynLib deviceCache*).

export type DeviceCacheEnv = {
  /** /api/me's last answer (app.js lastMe). */
  me: () => unknown;
  /** The open session's id, and its last state from the server (null before it). */
  current: () => string | null;
  lastState: () => unknown;
  /** Whether a session is in the lists (a deleted or unlisted one waits for the server). */
  listed: (id: string) => boolean;
  /** Whether the log is empty (the server's state came first otherwise). */
  logEmpty: () => boolean;
  /** Draws a kept state into the open session's empty log (marked as the device's until the server's comes). */
  paint: (state: unknown) => void;
  /** The server's state came: the log is no longer the device's. */
  unmark: () => void;
  /** Draws a state the stream gave after waiting for the kept one. */
  render: (state: unknown) => void;
  /** Opens the session's stream again (the open one closed first). */
  reopen: (id: string) => void;
  /** web/lib; default its named imports, LIB (Stage 8.8v). */
  lib?: () => Record<string, any>;
  /** IndexedDB (default globalThis.indexedDB), localStorage (default globalThis.localStorage), fetch. */
  idb?: () => IDBFactory | null;
  storage?: () => Storage | null;
  fetch?: typeof fetch;
  /** Runs f when the browser is idle (default requestIdleCallback, else 200 ms). */
  idle?: (f: () => void) => void;
};

type Ctx = { build: string; owner: string; device: boolean };
type Mem = { state: any; owner: string; build: string };

/**
 * (Stage 8.6b, D425) The session stream's own window (?win=, src/state-cursor.ts streamWindow): its states hold only the
 * newest this many items (cut at an entry boundary), so a long session opens with a small first state; the older ones
 * come through "Load earlier messages" (GET /history), as before past the state's own 400. Answers are not compressed
 * (the policy stays): the first state is smaller instead.
 */
export const STREAM_WINDOW = 60;
const DC_DB = "piayn-sessions";
const DC_STORES = ["views", "info", "dviews", "dinfo"];
// IndexedDB, as pi-pocket's session-cache.js: every call may fail (a private window, storage full or refused), which
// counts as nothing kept. (Stage 4.9e; after pi-pocket (MIT) 567aeaa3) So does an open that has not answered in
// DC_OPEN_MS: some browsers never answer (old WebKit, storage being deleted), and a session whose stream named a kept
// cursor waited for the device's state for good (take), its log empty. One that answers later is closed unused, and
// the next call opens it again.
const DC_OPEN_MS = 1000;
// The cursors of the states kept on the device, by session (Stage 4.5c): in localStorage ("piayn.dcHave", lib
// deviceCacheIndexRead), since a session's stream opens before the device gives its state. Every tab writes it (each
// edit reads it first); what it names is checked against the state the device gives (take).
const DC_INDEX = "piayn.dcHave";

const done = (tx: IDBTransaction) => new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onabort = () => reject(tx.error); tx.onerror = () => reject(tx.error); });
const req = <T>(r: IDBRequest<T>) => new Promise<T>((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });

export function createDeviceCache(env: DeviceCacheEnv) {
  const L = () => (env.lib ? env.lib() : LIB) as Record<string, any>;
  const idb = (): IDBFactory | null => { try { return env.idb ? env.idb() : typeof indexedDB === "undefined" ? null : indexedDB; } catch { return null; } };
  const storage = (): Storage | null => { try { return env.storage ? env.storage() : localStorage; } catch { return null; } };
  const idle = env.idle ?? ((f: () => void) => { if (typeof requestIdleCallback === "function") requestIdleCallback(() => f(), { timeout: 3000 }); else setTimeout(f, 200); });
  const mem = new Map<string, Mem>(); // session id -> { state, owner, build }, in use order (the newest last)
  const timers = new Map<string, { timer: any; first: number }>(); // session id -> its state waits a moment before it is stored
  const noHave = new Set<string>(); // sessions whose stream opens again without a cursor or deltas (until their next state)
  const noCursor = new Set<string>(); // (Stage 5.7t7) sessions whose stream opens again without a cursor, with deltas (until their next state)
  let signedOutMe: unknown = null; // lastMe as it was at the last sign-out: no cache under it
  let gen = 0; // bumped by a sign-out: a write begun before it is not made
  let opening: Promise<IDBDatabase> | null = null; // the database being opened, or null
  let db: IDBDatabase | null = null; // the database once open (opening's answer), for a write that may not wait for one (flushAll)
  let loading: { id: string; p: Promise<any> } | null = null; // the opening session's state on its way from the device
  let seq = 0; // bumped by every session stream that opens: a state waiting for an older one's kept state is dropped
  // (Stage 10.6ar) This page's transactions not ended yet (flushAll's own aside), the sessions whose write is under way
  // and those being dropped: a tab that goes lets go of them (flushAll `leaving`) and stores, or drops, those itself.
  const live = new Set<IDBTransaction>(), writing = new Map<string, number>(), dropping = new Set<string>();
  const begin = (d: IDBDatabase, stores: string[], mode: IDBTransactionMode): IDBTransaction => { const tx = d.transaction(stores, mode); live.add(tx); return tx; };
  const ended = (tx: IDBTransaction): Promise<void> => done(tx).finally(() => { live.delete(tx); });
  const dc = {
    mem, timers, noHave, noCursor,
    /** This load's prune and warm-up started. */
    booted: false,
    /** (Stage 9.3a) The last boot started (its idle wait, then its drops and reads): answers once it ended. A test waits for it. */
    booting: null as Promise<void> | null,
    /** (Stage 9.3a) The last reopen asked for by a delta this tab could not use (again): answers once it ran, or was not needed. */
    reopening: null as Promise<void> | null,
    /** (Stage 9.3a) The last stream's wait for the kept state on its way: answers once the states that waited were drawn (or dropped). */
    waited: null as Promise<void> | null,
    /** States made from only what was new (a delta), from a push's delta (Stage 4.6a), and of those the ones whose
     *  streaming item came as what it grew by (Stage 5.7t6, D311), since the load. */
    resumed: 0, pushed: 0, grown: 0,
    get opening() { return opening; },
    /** What kept sessions are good for now (/api/me cache), or null. The first call of a load starts boot. */
    ctx(): Ctx | null {
      const ctx = L().deviceCacheCtx(env.me(), signedOutMe) as Ctx | null;
      if (ctx && !dc.booted) { dc.booted = true; const g = gen; dc.booting = new Promise<void>((r) => idle(r)).then(() => boot(ctx, g)); }
      return ctx;
    },
    open(): Promise<IDBDatabase> {
      opening ??= new Promise<IDBDatabase>((resolve, reject) => {
        const r = idb()!.open(DC_DB, 2);
        let late = false;
        const timer = setTimeout(() => { late = true; reject(new Error("the session cache did not open")); }, DC_OPEN_MS);
        // (version 2, Stage 5.7t4: the drawn diagrams' stores; a version 1 database keeps its sessions)
        r.onupgradeneeded = () => { const d = r.result; for (const s of DC_STORES) if (!d.objectStoreNames.contains(s)) d.createObjectStore(s); };
        r.onsuccess = () => {
          clearTimeout(timer);
          const d = r.result;
          if (late) { d.close(); return; } // (given up on: nothing uses it)
          d.onversionchange = () => { d.close(); opening = null; if (db === d) db = null; }; // another tab deletes it: let go
          d.onclose = () => { if (db === d) { db = null; opening = null; } }; // (closed by the browser)
          db = d;
          resolve(d);
        };
        r.onerror = () => { clearTimeout(timer); reject(r.error); };
        r.onblocked = () => { clearTimeout(timer); reject(new Error("the session cache is open in an older tab")); };
      }).catch((e) => { opening = null; throw e; });
      return opening;
    },
    /** A kept session {info, json}, marked used now unless `touch` is false (read ahead); undefined if none is. */
    async read(id: string, touch?: boolean): Promise<{ info: any; json: string } | undefined> {
      const tx = begin(await dc.open(), ["views", "info"], touch ? "readwrite" : "readonly");
      const [info, json] = await Promise.all([req(tx.objectStore("info").get(id)), req(tx.objectStore("views").get(id))]);
      if (touch && info && typeof json === "string") tx.objectStore("info").put({ ...(info as object), usedAt: Date.now() }, id);
      await ended(tx);
      return info && typeof json === "string" ? { info, json } : undefined;
    },
    /** Everything kept on the device goes: the database is deleted (other tabs let go of it, see open), and its index. */
    clear(): void {
      indexEdit((m) => m.clear());
      const f = idb();
      if (!f) return;
      opening = null;
      db = null;
      try { f.deleteDatabase(DC_DB); } catch {}
    },
    indexRead(): Map<string, string> { try { return L().deviceCacheIndexRead(storage()?.getItem(DC_INDEX) ?? null); } catch { return new Map(); } },
    /**
     * A session opens: its kept state shows at once (memory), or as soon as the device gives it, until its own comes.
     * (Stage 9.3a) It answers once that is done (drawn, or nothing to draw); the page's hook does not wait.
     */
    async show(id: string): Promise<void> {
      loading = null;
      const ctx = dc.ctx();
      if (!ctx || !env.listed(id)) return; // (a deleted or unlisted session: wait for the server)
      const m = mem.get(id);
      if (m && m.owner === ctx.owner && m.build === ctx.build) { remember(id, m.state, ctx); paint(id, m.state); return; }
      if (!ctx.device || !idb()) return;
      const p = dc.read(id, true).then((r) => {
        const now = L().deviceCacheCtx(env.me(), signedOutMe);
        if (!r || !L().deviceCacheUsable(r.info, now)) return undefined;
        const state = JSON.parse(r.json);
        if (!mem.has(id)) remember(id, state, now);
        paint(id, state);
        return state;
      }).catch(() => undefined);
      loading = { id, p }; // (the stream that opens next may name it: stream)
      await p;
    },
    /** The server's state: remembered in memory at once, stored on the device a moment after the last one. */
    saw(state: any): void {
      env.unmark();
      const id = env.current(), ctx = dc.ctx();
      if (id) { noHave.delete(id); noCursor.delete(id); }
      if (!id || !ctx || !state || !Array.isArray(state.items)) return;
      remember(id, state, ctx);
      if (ctx.device && idb()) later(id);
    },
    /** The open session closed. */
    closed(): void { env.unmark(); loading = null; },
    /**
     * Every state that waits, stored now: when the tab goes away (pagehide) or hides (`leaving`), and for a test. (Stage
     * 5.5n) With the database open, in one transaction made and committed in this task, nothing of it waiting for an
     * answer, and the eviction a moment after it. A page the browser keeps (Chrome's back/forward cache) is frozen right
     * after its pagehide and runs no more JavaScript: a write's eviction read never got its answer there, so the write
     * never ended (it was lost, its locks held), and one that had to open the database first froze in its upgrade, which
     * held every later page of the origin out of the database. Not open yet: `leaving` stores nothing now (the timers
     * stay: they store it if the page comes back or the tab only hid), else each as its timer does. (Stage 9.2g) It answers
     * once what it stored is on the device and in the index, the eviction after it done (a test waits for that, not for a
     * fixed time: the writes of a database not open yet end two of its answers later); the page's listeners do not wait.
     * (Stage 10.6ar) Leaving, it first aborts this page's own transactions not ended yet (a load's boot, a show's read, a
     * write or a drop waiting for an answer): frozen, the page would never see that answer, so such a one never ended
     * and the one made here, behind it on the same stores, never began — both were aborted once the frozen page went
     * (Linux CI under load: the boot, an idle moment after the load, was reading as the page went). A write it aborts is
     * made here again (the session's state now), a drop too; the rest is done again at the next load.
     */
    flushAll(leaving?: boolean): Promise<void> {
      const d = db;
      if (!d) return Promise.all(leaving ? [] : [...timers.keys()].map((id) => flush(id))).then(() => {});
      const again = leaving ? [...writing.keys()] : [], gone = leaving ? [...dropping] : [];
      if (leaving) { for (const tx of live) try { tx.abort(); } catch {} live.clear(); }
      const recs: { id: string; json: string; info: object; have: string }[] = [];
      for (const id of new Set([...timers.keys(), ...again])) { const r = record(id); if (r) recs.push({ id, ...r }); }
      if (!recs.length && !gone.length) return Promise.resolve();
      try {
        const tx = d.transaction(["views", "info"], "readwrite");
        for (const id of gone) { tx.objectStore("views").delete(id); tx.objectStore("info").delete(id); }
        for (const r of recs) { tx.objectStore("views").put(r.json, r.id); tx.objectStore("info").put({ id: r.id, ...r.info, usedAt: Date.now() }, r.id); }
        if (typeof tx.commit === "function") tx.commit(); // (now: not once its requests' answers are seen, which a frozen page never does)
      } catch { return Promise.resolve(); }
      indexEdit((m) => { for (const id of gone) m.delete(id); for (const r of recs) if (r.have) m.set(r.id, r.have); else m.delete(r.id); });
      // (not before a frozen page wakes: what it stored may exceed the limit until then)
      return new Promise<void>((resolve) => setTimeout(() => { evict().catch(() => {}).then(resolve); }, 0));
    },
    /** A session deleted (here or elsewhere): what was kept of it goes; answers once it went from the device and the index (Stage 9.2g). */
    forget(id: string): Promise<void> {
      mem.delete(id);
      const w = timers.get(id);
      if (w) clearTimeout(w.timer);
      timers.delete(id);
      return idb() ? drop([id]).catch(() => {}) : Promise.resolve();
    },
    /**
     * The login form shows (a sign-out, a token rotated, any 401): nothing kept shows or is stored under the answer
     * before it; memory goes at once, the device's copy once the server says this browser is signed out (401: not when
     * the server is only unreachable, which shows the form too). (Stage 9.3a) It answers once the server's answer was acted on.
     */
    signedOut(): Promise<void> {
      signedOutMe = env.me();
      gen++;
      dc.booted = false;
      mem.clear();
      for (const w of timers.values()) clearTimeout(w.timer);
      timers.clear();
      return (env.fetch ?? fetch)("/api/me", { credentials: "same-origin" }).then((r) => { if (r.status === 401) dc.clear(); }).catch(() => {});
    },
    // ---- only what is new (Stage 4.5c, D210; after pi-pocket (MIT) 2cf83526 web/store.js `have`) --------------------
    // Every state names a cursor for the start of its items that no longer changes (src/state-cursor.ts). A session this
    // tab kept opens its stream with the kept state's cursor (?have=<cursor>); when the server finds those items unchanged
    // in the session now, the stream's first state carries only the items after them and delta {from, to}: which of the
    // kept items stay (lib deviceCacheMerge), so the tab ends with exactly the full state; on any mismatch it is the full
    // state, as before. The kept state is the one in memory, or the one on its way from the device (show), whose cursor
    // the index names (a stream opens before the device answers). A delta that comes before that state waits for it; one
    // that does not fit, or a state that is not the one the cursor named (another tab stored a newer one meanwhile), opens
    // the stream again without a cursor (again; since Stage 5.7t7 with the deltas still asked for: only the cursor was
    // wrong).
    // Every push (Stage 4.6a, D212): the stream also asks for every later state as only what changed (delta=1), whether or
    // not this tab kept the session and also with the device cache off: each state it sends names itself (rev), a later
    // one names the state it extends (delta.base) and is merged only into that one, the state this stream's message
    // before made (lib deviceCachePush); one that does not fit opens the stream again as before 4.6a (again: no cursor,
    // no deltas), unless a whole state comes first. (Stage 5.7t6, D311) It asks delta=2: a streaming item (a live answer,
    // thinking, a running call's output) also comes as what it grew by (delta.grow); a server that does not know "2"
    // sends every state whole. (Stage 8.6b, D425) The hub's resume calls this directly (was the hook "sessionStream").
    /** The session's stream opens: {query, take} (deltas, and what this tab kept of it), or nothing. */
    stream(id: string): { query: string; take: (msg: any) => any } | undefined {
      const s = ++seq;
      if (noHave.has(id)) return undefined;
      const ctx = dc.ctx();
      let have = "", base: any = null;
      if (ctx && !noCursor.has(id) && env.listed(id)) {
        const m = mem.get(id);
        if (m && m.owner === ctx.owner && m.build === ctx.build) { have = L().deviceCacheHave(m.state); base = m.state; }
        else if (loading && loading.id === id) { have = dc.indexRead().get(id) || ""; base = loading.p; }
      }
      return { query: `${have ? `have=${encodeURIComponent(have)}&` : ""}delta=2&win=${STREAM_WINDOW}`, take: take(id, s, have, have ? base : null) };
    },
    // ---- drawn diagrams (Stage 5.7t4, D310) --------------------------------------------------------------------------
    // A Mermaid diagram the render frame drew for the open session's log (web/features/rich/render.ts) is kept on the device too: its
    // SVG text (what the frame gave, shown only as an <img> of a data: URL: D228) by "<theme>\n<source>", for the owner and
    // build /api/me names (the build is the code and bun.lock: Mermaid's version), at most DEVICE_CACHE_DIAGRAM_MAX
    // characters each and DEVICE_CACHE_DIAGRAM_LIMIT in all (the one used longest ago dropped first). A reload shows it
    // without making the frame (its 29 requests). A load's boot drops those of another owner or build, a deleted
    // session's go with it (drop: the session that kept it last), a sign-out's 401 and cache.device false delete the
    // database.
    /** The kept SVG of a diagram (`key`: "<theme>\n<source>"), marked used now; undefined when none is (or none may be). */
    async diagram(key: string): Promise<string | undefined> {
      const ctx = dc.ctx();
      if (!ctx || !ctx.device || !idb()) return undefined;
      const tx = begin(await dc.open(), ["dviews", "dinfo"], "readwrite");
      const [info, svg] = await Promise.all([req(tx.objectStore("dinfo").get(key)), req(tx.objectStore("dviews").get(key))]);
      const ok = L().deviceCacheUsable(info, L().deviceCacheCtx(env.me(), signedOutMe)) && typeof svg === "string";
      if (ok) tx.objectStore("dinfo").put({ ...(info as object), usedAt: Date.now() }, key);
      await ended(tx);
      return ok ? (svg as string) : undefined;
    },
    /** Keep a diagram the frame drew for session `sid`'s log, then drop the ones used longest ago until all fits. */
    async diagramKeep(key: string, svg: unknown, sid: string): Promise<void> {
      const ctx = dc.ctx(), g = gen;
      if (!ctx || !ctx.device || !idb() || typeof svg !== "string" || svg.length > L().DEVICE_CACHE_DIAGRAM_MAX) return;
      const d = await dc.open();
      if (g !== gen) return; // signed out meanwhile
      const tx = begin(d, ["dviews", "dinfo"], "readwrite"), all = tx.objectStore("dinfo");
      tx.objectStore("dviews").put(svg, key);
      all.put({ id: key, v: L().DEVICE_CACHE_V, owner: ctx.owner, build: ctx.build, size: svg.length, usedAt: Date.now(), sid }, key);
      for (const k of L().deviceCacheEvict(await req(all.getAll()), L().DEVICE_CACHE_DIAGRAM_LIMIT)) { all.delete(k); tx.objectStore("dviews").delete(k); }
      await ended(tx);
    },
  };

  function remember(id: string, state: any, ctx: Ctx): void { L().deviceCacheRemember(mem, id, { state, owner: ctx.owner, build: ctx.build }); }
  /** Draw a kept state into the open session's empty log, unless the server's state came first. */
  function paint(id: string, state: any): void {
    if (env.current() !== id || env.lastState() || !env.logEmpty()) return;
    const v = L().deviceCacheShown(state);
    if (!v || !v.items.length) return;
    env.paint(v);
  }
  function indexEdit(f: (m: Map<string, string>) => void): void {
    try {
      const m = dc.indexRead();
      f(m);
      const st = storage();
      if (!st) return;
      if (m.size) st.setItem(DC_INDEX, L().deviceCacheIndexText(m)); else st.removeItem(DC_INDEX);
    } catch {}
  }
  /** Keep a session's state (`have`: its cursor), then drop the sessions used longest ago until all fits (lib deviceCacheEvict). */
  async function write(id: string, json: string, info: object, g: number, have: string): Promise<void> {
    writing.set(id, (writing.get(id) ?? 0) + 1); // (under way: a tab that goes stores it itself, flushAll)
    try {
      const d = await dc.open();
      if (g !== gen) return; // signed out meanwhile
      const tx = begin(d, ["views", "info"], "readwrite"), all = tx.objectStore("info");
      tx.objectStore("views").put(json, id);
      all.put({ id, ...info, usedAt: Date.now() }, id);
      const dropped: string[] = L().deviceCacheEvict(await req(all.getAll()), L().DEVICE_CACHE_LIMIT);
      for (const x of dropped) { all.delete(x); tx.objectStore("views").delete(x); }
      await ended(tx);
      if (g !== gen) return;
      indexEdit((m) => { for (const x of dropped) m.delete(x); if (have && !dropped.includes(id)) m.set(id, have); else m.delete(id); });
    } finally {
      const n = (writing.get(id) ?? 1) - 1;
      if (n > 0) writing.set(id, n); else writing.delete(id);
    }
  }
  /** Drop the sessions used longest ago until all kept fits (lib deviceCacheEvict), after flushAll's write. */
  async function evict(): Promise<void> {
    const tx = begin(await dc.open(), ["views", "info"], "readwrite"), all = tx.objectStore("info");
    const dropped: string[] = L().deviceCacheEvict(await req(all.getAll()), L().DEVICE_CACHE_LIMIT);
    for (const x of dropped) { all.delete(x); tx.objectStore("views").delete(x); }
    await ended(tx);
    if (dropped.length) indexEdit((m) => { for (const x of dropped) m.delete(x); });
  }
  /** Drop the kept sessions `ids`, and the diagrams kept for them (Stage 5.7t4). */
  async function drop(ids: string[]): Promise<void> {
    if (!ids.length) return;
    for (const id of ids) dropping.add(id); // (under way: a tab that goes drops it itself, flushAll)
    try {
      const tx = begin(await dc.open(), DC_STORES, "readwrite");
      for (const id of ids) { tx.objectStore("info").delete(id); tx.objectStore("views").delete(id); }
      for (const i of await req(tx.objectStore("dinfo").getAll()) as any[]) if (i && ids.includes(i.sid)) { tx.objectStore("dinfo").delete(i.id); tx.objectStore("dviews").delete(i.id); }
      await ended(tx);
      indexEdit((m) => { for (const id of ids) m.delete(id); });
    } finally {
      for (const id of ids) dropping.delete(id);
    }
  }
  /**
   * A load's first context: records (and diagrams) of another owner or build go, the index loses the sessions it names
   * that are not kept, the sessions used last come back into memory. Not after a sign-out (`g`, Stage 5.5n): one that
   * came while it waited or read would have the database made again.
   * (Stage 10.5w) What it reads and drops is one transaction, and the index keeps every entry set after the read began:
   * a write of this tab (its state's 2 s timer, flushAll) can land between the read and the index's edit, which comes
   * an idle moment after the load (requestIdleCallback, up to 3 s under load) — just when a new session's first answer
   * is stored. Before, the boot read the records, then dropped and edited the index in later steps against that read:
   * the session stored meanwhile lost its cursor from the index for good (its record stayed), so the next load's
   * stream named no cursor and got the whole state (the e2e device-cache step that waits for the cursor in the index
   * timed out under load, 10.5o and 10.5t); and a stale record written again meanwhile was dropped as stale.
   */
  async function boot(ctx: Ctx, g: number): Promise<void> {
    if (!idb() || g !== gen) return;
    if (!ctx.device) { dc.clear(); return; }
    try {
      const d = await dc.open();
      if (g !== gen) return;
      // (the index as it is when the read is asked: a write that set an entry before this was made before the read, and
      // the read sees it — IndexedDB runs transactions over the same stores in the order they were made)
      const before = dc.indexRead();
      const tx = begin(d, DC_STORES, "readwrite"), info = tx.objectStore("info"), dinfo = tx.objectStore("dinfo");
      const infos = await req(info.getAll()) as any[];
      const stale: string[] = L().deviceCacheStale(infos, ctx);
      for (const id of stale) { info.delete(id); tx.objectStore("views").delete(id); }
      const dinfos = await req(dinfo.getAll()) as any[];
      const dstale = new Set(L().deviceCacheStale(dinfos, ctx) as string[]);
      for (const i of dinfos) if (i && (dstale.has(i.id) || stale.includes(i.sid))) { dinfo.delete(i.id); tx.objectStore("dviews").delete(i.id); }
      await ended(tx);
      if (g !== gen) return;
      const kept = new Set(infos.filter((i) => i && !stale.includes(i.id)).map((i) => i.id));
      // (a record gone another way: an entry not kept that nothing set again since the read)
      indexEdit((m) => { for (const id of [...m.keys()]) if (!kept.has(id) && m.get(id) === before.get(id)) m.delete(id); });
      for (const id of (L().deviceCacheWarm(infos, ctx) as string[]).reverse()) { // (oldest use first: the newest ends last in mem)
        if (g !== gen) return;
        if (mem.has(id)) continue;
        const r = await dc.read(id, false);
        const now = L().deviceCacheCtx(env.me(), signedOutMe);
        if (r && !mem.has(id) && L().deviceCacheUsable(r.info, now)) remember(id, JSON.parse(r.json), now);
      }
    } catch {}
  }
  // A state is stored 2 s after the last one, and at least every 15 s while they keep coming (a run streaming), and
  // when the tab goes away or hides.
  function later(id: string): void {
    const w = timers.get(id) || { first: Date.now(), timer: 0 };
    clearTimeout(w.timer);
    w.timer = setTimeout(() => flush(id), Date.now() - w.first >= 15000 ? 0 : 2000);
    timers.set(id, w);
  }
  /** The session's waiting state as a record to store ({json, info, have}), or null (none, or not to be stored); its timer goes. */
  function record(id: string): { json: string; info: object; have: string } | null {
    const w = timers.get(id);
    if (w) clearTimeout(w.timer);
    timers.delete(id);
    const m = mem.get(id), ctx = L().deviceCacheCtx(env.me(), signedOutMe) as Ctx | null;
    if (!m || !ctx || !ctx.device || m.owner !== ctx.owner || m.build !== ctx.build || !idb()) return null;
    let json: string;
    try { json = JSON.stringify(m.state); } catch { return null; }
    if (json.length > L().DEVICE_CACHE_RECORD_MAX) return null; // (kept in memory only)
    return { json, info: { v: L().DEVICE_CACHE_V, owner: m.owner, build: m.build, size: json.length }, have: L().deviceCacheHave(m.state) };
  }
  /** Store the session's waiting state now; answers once it is stored (or could not be). */
  function flush(id: string): Promise<void> {
    const r = record(id);
    return r ? write(id, r.json, r.info, gen, r.have).catch(() => {}) : Promise.resolve();
  }
  /**
   * What takes the states of the stream opened with cursor `have` (`base`: the kept state, the promise of it, or null for
   * none): a full state as it is; a `have` delta merged into the kept state, which must be the one `have` names; a push's
   * delta merged into the state this stream's message before made (`last`, its base). A `have` delta before the kept
   * state waits for it, and the states after it wait too (in order).
   */
  function take(id: string, s: number, have: string, base: any): (msg: any) => any {
    let kept = base && typeof base.then === "function" ? undefined : base, last: any = null;
    const waiting: any[] = [];
    const one = (msg: any) => {
      if (!msg || typeof msg !== "object") return msg;
      if (msg.delta === undefined) { last = msg; return msg; }
      const push = L().deviceCacheIsPush(msg);
      let st = null;
      try { st = push ? L().deviceCachePush(last, msg) : have && L().deviceCacheHave(kept) === have ? L().deviceCacheMerge(kept, msg) : null; } catch {}
      if (!st) { again(id, s, push ? "push" : "have"); return null; }
      if (push) { dc.pushed++; if (msg.delta.grow !== undefined) dc.grown++; }
      else dc.resumed++;
      last = st;
      return st;
    };
    if (kept === undefined) dc.waited = (base as Promise<any>).then((x) => x, () => null).then((x) => {
      kept = x || null;
      for (const msg of waiting.splice(0)) {
        if (env.current() !== id || seq !== s) return; // (another stream now)
        const s2 = one(msg);
        if (!s2) return;
        env.render(s2);
      }
    });
    return (msg) => {
      if (waiting.length || (kept === undefined && msg && msg.delta !== undefined && !L().deviceCacheIsPush(msg))) { waiting.push(msg); return null; }
      return one(msg);
    };
  }
  /**
   * A delta this tab cannot use: the session's stream again, unless a full state came meanwhile. (Stage 5.7t7, D311) By
   * its cause: a `have` delta (the kept state is not the one its cursor named, or the delta does not fit it) opens it
   * without the cursor, still asking for deltas; a push's (a base or a growth that does not fit: a fault of the protocol)
   * without a cursor or deltas, as before. Either until the session's next state (saw).
   */
  function again(id: string, s: number, why: "have" | "push"): void {
    (why === "have" ? noCursor : noHave).add(id);
    dc.reopening = new Promise((r) => setTimeout(r, 0)).then(() => {
      if (env.current() !== id || seq !== s || !(noHave.has(id) || noCursor.has(id))) return;
      env.reopen(id);
    });
  }
  return dc;
}

export type DeviceCache = ReturnType<typeof createDeviceCache>;

const KEY = "__piaynPageDeviceCache";
/** The page's one device cache (lib.js makes it for app.js with its page side); `env` is taken by the first call only. */
export function pageDeviceCache(env?: DeviceCacheEnv): DeviceCache {
  const g = globalThis as unknown as Record<string, DeviceCache | undefined>;
  const had = g[KEY];
  if (had) return had;
  if (!env) throw new Error("pageDeviceCache: the page's device cache is not made yet");
  return (g[KEY] = createDeviceCache(env));
}
