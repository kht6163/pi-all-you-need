"use strict";
// ---- the session cache on the device (Stage 4.3d, D206; lib.d/device-cache.js; after pi-pocket (MIT) 2cf83526
// web/session-cache.js and web/store.js) ----------------------------------------------------------------------------
// A session this browser showed before shows again at once: from this tab's memory (dcMem, the last state of each of
// DEVICE_CACHE_MEMORY sessions) or from IndexedDB ("piayn-sessions": `views` id -> the state as JSON, `info` id ->
// {id, v, owner, build, size, usedAt}), which every tab of the browser shares and a reload, a tab the system closed or
// a server restart with the same code keeps. What is stored is the state the server sent this tab (display-masked
// there), nothing else. A kept state is drawn only into an empty log (render with cached: the log alone, no "state"
// hook) for a listed session of the owner and build /api/me names now (lib deviceCacheCtx / deviceCacheUsable); the
// session's stream then sends its state, which replaces it (reconcile keeps the rows that did not change): since Stage
// 4.5c (D210) only what is new, when the server finds the kept items unchanged (see "only what is new" below), and since
// Stage 4.6a (D212) every later state as only what changed ("every push" there).
// After a load the sessions used last are read back into memory while idle, and records of another owner or build are
// dropped (new code clears the cache). A sign-out (the login form, once /api/me answers 401) and a deleted session drop
// theirs. /api/me cache.device false (PIAYN_SESSION_CACHE=off): memory only, and the database is deleted.
// (Stage 5.7t4, D310) The Mermaid diagrams the render frame drew for a session's log are kept in the same database
// (version 2: `dviews` "<theme>\n<source>" -> the SVG text, `dinfo` -> {id, v, owner, build, size, usedAt, sid}) under
// the same rules ("drawn diagrams" below).
const { deviceCacheCtx, deviceCacheUsable, deviceCacheStale, deviceCacheEvict, deviceCacheWarm, deviceCacheRemember, deviceCacheShown, deviceCacheHave, deviceCacheMerge, deviceCacheIndexRead, deviceCacheIndexText, deviceCacheIsPush, deviceCachePush, DEVICE_CACHE_V, DEVICE_CACHE_LIMIT, DEVICE_CACHE_RECORD_MAX, DEVICE_CACHE_DIAGRAM_MAX, DEVICE_CACHE_DIAGRAM_LIMIT } = window.PiaynLib;
const DC_DB = "piayn-sessions";
const dcMem = new Map(); // session id -> { state, owner, build }, in use order (the newest last)
const dcTimers = new Map(); // session id -> { timer, first }: its state waits a moment before it is stored
let dcSignedOutMe = null; // lastMe as it was at the last sign-out: no cache under it
let dcBooted = false; // this load's prune and warm-up started
let dcGen = 0; // bumped by a sign-out: a write begun before it is not made
let dcOpening = null; // the database being opened (a promise), or null
let dcDb = null; // the database once open (dcOpening's answer), for a write that may not wait for one (dcFlushAll)
let dcLoading = null; // { id, p }: the opening session's state on its way from the device (p: the state, or undefined)
const dcNoHave = new Set(); // sessions whose stream opens again without a cursor or deltas (until their next state)
const dcNoCursor = new Set(); // (Stage 5.7t7) sessions whose stream opens again without a cursor, with deltas (until their next state)
let dcSeq = 0; // bumped by every session stream that opens: a state waiting for an older one's kept state is dropped
let dcResumed = 0; // states made from only what was new (a delta), since the load
let dcPushed = 0; // states made from a push's delta (only what changed since the one before, Stage 4.6a), since the load
let dcGrown = 0; // of those, the ones whose streaming item came as what it grew by (Stage 5.7t6, D311), since the load
/** What kept sessions are good for now (/api/me cache), or null. The first call of a load starts dcBoot. */
function dcCtx() {
  const ctx = deviceCacheCtx(lastMe, dcSignedOutMe);
  if (ctx && !dcBooted) { dcBooted = true; const gen = dcGen; dcIdle(() => dcBoot(ctx, gen)); }
  return ctx;
}
function dcIdle(f) { if (typeof requestIdleCallback === "function") requestIdleCallback(() => f(), { timeout: 3000 }); else setTimeout(f, 200); }
function dcIdb() { try { return typeof indexedDB === "undefined" ? null : indexedDB; } catch { return null; } }
// IndexedDB, as pi-pocket's session-cache.js: every call may fail (a private window, storage full or refused), which
// counts as nothing kept. (Stage 4.9e; after pi-pocket (MIT) 567aeaa3) So does an open that has not answered in
// DC_OPEN_MS: some browsers never answer (old WebKit, storage being deleted), and a session whose stream named a kept
// cursor waited for the device's state for good (dcTake), its log empty. One that answers later is closed unused, and
// the next call opens it again.
const DC_OPEN_MS = 1000;
const DC_STORES = ["views", "info", "dviews", "dinfo"];
function dcOpen() {
  dcOpening ??= new Promise((resolve, reject) => {
    const req = dcIdb().open(DC_DB, 2);
    let late = false;
    const timer = setTimeout(() => { late = true; reject(new Error("the session cache did not open")); }, DC_OPEN_MS);
    // (version 2, Stage 5.7t4: the drawn diagrams' stores; a version 1 database keeps its sessions)
    req.onupgradeneeded = () => { const db = req.result; for (const s of DC_STORES) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s); };
    req.onsuccess = () => {
      clearTimeout(timer);
      const db = req.result;
      if (late) { db.close(); return; } // (given up on: nothing uses it)
      db.onversionchange = () => { db.close(); dcOpening = null; if (dcDb === db) dcDb = null; }; // another tab deletes it: let go
      db.onclose = () => { if (dcDb === db) { dcDb = null; dcOpening = null; } }; // (closed by the browser)
      dcDb = db;
      resolve(db);
    };
    req.onerror = () => { clearTimeout(timer); reject(req.error); };
    req.onblocked = () => { clearTimeout(timer); reject(new Error("the session cache is open in an older tab")); };
  }).catch((e) => { dcOpening = null; throw e; });
  return dcOpening;
}
const dcDone = (tx) => new Promise((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onabort = () => reject(tx.error); tx.onerror = () => reject(tx.error); });
const dcReq = (r) => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
/** A kept session {info, json}, marked used now unless `touch` is false (read ahead); undefined if none is. */
async function dcRead(id, touch) {
  const tx = (await dcOpen()).transaction(["views", "info"], touch ? "readwrite" : "readonly");
  const [info, json] = await Promise.all([dcReq(tx.objectStore("info").get(id)), dcReq(tx.objectStore("views").get(id))]);
  if (touch && info && typeof json === "string") tx.objectStore("info").put({ ...info, usedAt: Date.now() }, id);
  await dcDone(tx);
  return info && typeof json === "string" ? { info, json } : undefined;
}
/** Keep a session's state (`have`: its cursor), then drop the sessions used longest ago until all fits (lib deviceCacheEvict). */
async function dcWrite(id, json, info, gen, have) {
  const db = await dcOpen();
  if (gen !== dcGen) return; // signed out meanwhile
  const tx = db.transaction(["views", "info"], "readwrite"), all = tx.objectStore("info");
  tx.objectStore("views").put(json, id);
  all.put({ id, ...info, usedAt: Date.now() }, id);
  const dropped = deviceCacheEvict(await dcReq(all.getAll()), DEVICE_CACHE_LIMIT);
  for (const drop of dropped) { all.delete(drop); tx.objectStore("views").delete(drop); }
  await dcDone(tx);
  if (gen !== dcGen) return;
  dcIndexEdit((m) => { for (const d of dropped) m.delete(d); if (have && !dropped.includes(id)) m.set(id, have); else m.delete(id); });
}
/** Drop the sessions used longest ago until all kept fits (lib deviceCacheEvict), after dcFlushAll's write. */
async function dcEvict() {
  const tx = (await dcOpen()).transaction(["views", "info"], "readwrite"), all = tx.objectStore("info");
  const dropped = deviceCacheEvict(await dcReq(all.getAll()), DEVICE_CACHE_LIMIT);
  for (const drop of dropped) { all.delete(drop); tx.objectStore("views").delete(drop); }
  await dcDone(tx);
  if (dropped.length) dcIndexEdit((m) => { for (const d of dropped) m.delete(d); });
}
/** Drop the kept sessions `ids`, and the diagrams kept for them (Stage 5.7t4). */
async function dcDrop(ids) {
  if (!ids.length) return;
  const tx = (await dcOpen()).transaction(DC_STORES, "readwrite");
  for (const id of ids) { tx.objectStore("info").delete(id); tx.objectStore("views").delete(id); }
  for (const i of await dcReq(tx.objectStore("dinfo").getAll())) if (i && ids.includes(i.sid)) { tx.objectStore("dinfo").delete(i.id); tx.objectStore("dviews").delete(i.id); }
  await dcDone(tx);
  dcIndexEdit((m) => { for (const id of ids) m.delete(id); });
}
/** Everything kept on the device goes: the database is deleted (other tabs let go of it, see dcOpen), and its index. */
function dcClear() {
  dcIndexEdit((m) => m.clear());
  const idb = dcIdb();
  if (!idb) return;
  dcOpening = null;
  dcDb = null;
  try { idb.deleteDatabase(DC_DB); } catch {}
}
// The cursors of the states kept on the device, by session (Stage 4.5c): in localStorage ("piayn.dcHave", lib
// deviceCacheIndexRead), since a session's stream opens before the device gives its state. Every tab writes it (each
// edit reads it first); what it names is checked against the state the device gives (dcTake).
const DC_INDEX = "piayn.dcHave";
function dcIndexRead() { try { return deviceCacheIndexRead(localStorage.getItem(DC_INDEX)); } catch { return new Map(); } }
function dcIndexEdit(f) {
  try {
    const m = dcIndexRead();
    f(m);
    if (m.size) localStorage.setItem(DC_INDEX, deviceCacheIndexText(m)); else localStorage.removeItem(DC_INDEX);
  } catch {}
}
/**
 * A load's first context: records of another owner or build go, the sessions used last come back into memory. Not
 * after a sign-out (`gen`, Stage 5.5n): one that came while it waited or read would have the database made again.
 */
async function dcBoot(ctx, gen) {
  if (!dcIdb() || gen !== dcGen) return;
  if (!ctx.device) { dcClear(); return; }
  try {
    const infos = await dcReq((await dcOpen()).transaction("info").objectStore("info").getAll());
    if (gen !== dcGen) return;
    const stale = deviceCacheStale(infos, ctx);
    await dcDrop(stale);
    await dcDiagramsStale(ctx);
    const kept = new Set(infos.filter((i) => i && !stale.includes(i.id)).map((i) => i.id));
    dcIndexEdit((m) => { for (const id of [...m.keys()]) if (!kept.has(id)) m.delete(id); }); // (a record gone another way)
    for (const id of deviceCacheWarm(infos, ctx).reverse()) { // (oldest use first: the newest ends last in dcMem)
      if (gen !== dcGen) return;
      if (dcMem.has(id)) continue;
      const r = await dcRead(id, false);
      const now = deviceCacheCtx(lastMe, dcSignedOutMe);
      if (r && !dcMem.has(id) && deviceCacheUsable(r.info, now)) dcRemember(id, JSON.parse(r.json), now);
    }
  } catch {}
}
function dcRemember(id, state, ctx) { deviceCacheRemember(dcMem, id, { state, owner: ctx.owner, build: ctx.build }); }
/** A session opens: its kept state shows at once (memory), or as soon as the device gives it, until its own comes. */
function dcShow(id) {
  dcLoading = null;
  const ctx = dcCtx();
  if (!ctx || !knownSessions().some((s) => s.id === id)) return; // (a deleted or unlisted session: wait for the server)
  const m = dcMem.get(id);
  if (m && m.owner === ctx.owner && m.build === ctx.build) { dcRemember(id, m.state, ctx); dcPaint(id, m.state); return; }
  if (!ctx.device || !dcIdb()) return;
  const p = dcRead(id, true).then((r) => {
    const now = deviceCacheCtx(lastMe, dcSignedOutMe);
    if (!r || !deviceCacheUsable(r.info, now)) return undefined;
    const state = JSON.parse(r.json);
    if (!dcMem.has(id)) dcRemember(id, state, now);
    dcPaint(id, state);
    return state;
  }).catch(() => undefined);
  dcLoading = { id, p }; // (the stream that opens next may name it: dcStream)
}
App.on("sessionOpen", dcShow, 157); // (after 150's empty view)
/** Draw a kept state into the open session's empty log; #log[data-cached] says so until the server's state comes. */
function dcPaint(id, state) {
  if (current !== id || lastState || $("col").childElementCount) return; // the server's state came first
  const v = deviceCacheShown(state);
  if (!v || !v.items.length) return;
  render(v, true);
  setView(false);
  $("log").dataset.cached = "1";
  if (stick) $("log").scrollTop = $("log").scrollHeight;
}
/** The server's state: remembered in memory at once, stored on the device a moment after the last one. */
function dcSaw(state) {
  delete $("log").dataset.cached;
  const id = current, ctx = dcCtx();
  if (id) { dcNoHave.delete(id); dcNoCursor.delete(id); }
  if (!id || !ctx || !state || !Array.isArray(state.items)) return;
  dcRemember(id, state, ctx);
  if (ctx.device && dcIdb()) dcLater(id);
}
App.on("state", dcSaw, 197);
App.on("sessionClose", () => { delete $("log").dataset.cached; dcLoading = null; }, 187);
// A state is stored 2 s after the last one, and at least every 15 s while they keep coming (a run streaming), and
// when the tab goes away or hides.
function dcLater(id) {
  const w = dcTimers.get(id) || { first: Date.now(), timer: 0 };
  clearTimeout(w.timer);
  w.timer = setTimeout(() => dcFlush(id), Date.now() - w.first >= 15000 ? 0 : 2000);
  dcTimers.set(id, w);
}
/** The session's waiting state as a record to store ({json, info, have}), or null (none, or not to be stored); its timer goes. */
function dcRecord(id) {
  const w = dcTimers.get(id);
  if (w) clearTimeout(w.timer);
  dcTimers.delete(id);
  const m = dcMem.get(id), ctx = deviceCacheCtx(lastMe, dcSignedOutMe);
  if (!m || !ctx || !ctx.device || m.owner !== ctx.owner || m.build !== ctx.build || !dcIdb()) return null;
  let json;
  try { json = JSON.stringify(m.state); } catch { return null; }
  if (json.length > DEVICE_CACHE_RECORD_MAX) return null; // (kept in memory only)
  return { json, info: { v: DEVICE_CACHE_V, owner: m.owner, build: m.build, size: json.length }, have: deviceCacheHave(m.state) };
}
function dcFlush(id) {
  const r = dcRecord(id);
  if (r) dcWrite(id, r.json, r.info, dcGen, r.have).catch(() => {});
}
/**
 * Every state that waits, stored now: when the tab goes away (pagehide) or hides (`leaving`), and for a test. (Stage
 * 5.5n) With the database open, in one transaction made and committed in this task, nothing of it waiting for an
 * answer, and the eviction a moment after it. A page the browser keeps (Chrome's back/forward cache) is frozen right
 * after its pagehide and runs no more JavaScript: dcWrite's eviction read never got its answer there, so its write never
 * ended (it was lost, its locks held), and one that had to open the database first froze in its upgrade, which held
 * every later page of the origin out of the database (indexedDB.open answered nothing until that page went; the device
 * cache dead meanwhile). Not open yet: `leaving` stores nothing now (the timers stay: they store it if the page comes
 * back or the tab only hid), else each as its timer does.
 */
function dcFlushAll(leaving) {
  const db = dcDb;
  if (!db) { if (!leaving) for (const id of [...dcTimers.keys()]) dcFlush(id); return; }
  const recs = [];
  for (const id of [...dcTimers.keys()]) { const r = dcRecord(id); if (r) recs.push({ id, ...r }); }
  if (!recs.length) return;
  try {
    const tx = db.transaction(["views", "info"], "readwrite");
    for (const r of recs) { tx.objectStore("views").put(r.json, r.id); tx.objectStore("info").put({ id: r.id, ...r.info, usedAt: Date.now() }, r.id); }
    if (typeof tx.commit === "function") tx.commit(); // (now: not once its requests' answers are seen, which a frozen page never does)
  } catch { return; }
  dcIndexEdit((m) => { for (const r of recs) if (r.have) m.set(r.id, r.have); else m.delete(r.id); });
  setTimeout(() => dcEvict().catch(() => {}), 0); // (not before a frozen page wakes: what it stored may exceed the limit until then)
}
addEventListener("pagehide", () => dcFlushAll(true));
document.addEventListener("visibilitychange", () => { if (document.hidden) dcFlushAll(true); });
/** A session deleted (here or elsewhere): what was kept of it goes. */
function dcForget(id) {
  dcMem.delete(id);
  const w = dcTimers.get(id);
  if (w) clearTimeout(w.timer);
  dcTimers.delete(id);
  if (dcIdb()) dcDrop([id]).catch(() => {});
}
App.on("sessionForget", dcForget, 77);
/**
 * The login form shows (a sign-out, a token rotated, any 401): nothing kept shows or is stored under the answer before
 * it; memory goes at once, the device's copy once the server says this browser is signed out (401: not when the server
 * is only unreachable, which shows the form too).
 */
function dcSignedOut() {
  dcSignedOutMe = lastMe;
  dcGen++;
  dcBooted = false;
  dcMem.clear();
  for (const w of dcTimers.values()) clearTimeout(w.timer);
  dcTimers.clear();
  fetch("/api/me", { credentials: "same-origin" }).then((r) => { if (r.status === 401) dcClear(); }).catch(() => {});
}
App.overlay("device-cache", { close: dcSignedOut, closeOn: { login: 87 } }); // (not a layer: what the login form ends, as aux-streams)
App.onSse("open", () => { dcCtx(); }, { stream: "both", order: 137 }); // a load's first stream: prune and warm up (or delete when off)

// ---- only what is new (Stage 4.5c, D210; after pi-pocket (MIT) 2cf83526 web/store.js `have`) ----------------------
// Every state names a cursor for the start of its items that no longer changes (src/state-cursor.ts). A session this
// tab kept opens its stream with the kept state's cursor (hook "sessionStream": ?have=<cursor>); when the server finds
// those items unchanged in the session now, the stream's first state carries only the items after them and delta
// {from, to}: which of the kept items stay (lib deviceCacheMerge), so the tab ends with exactly the full state; on any
// mismatch it is the full state, as before. The kept state is the one in memory (dcMem), or the one on its way from the
// device (dcShow), whose cursor the index names (a stream opens before the device answers). A delta that comes before
// that state waits for it; one that does not fit, or a state that is not the one the cursor named (another tab stored a
// newer one meanwhile), opens the stream again without a cursor (dcAgain; since Stage 5.7t7 with the deltas still asked
// for: only the cursor was wrong).
// Every push (Stage 4.6a, D212): the stream also asks for every later state as only what changed (delta=1), whether
// or not this tab kept the session and also with the device cache off (the stream's last state is in memory anyway):
// each state it sends names itself (rev), a later one names the state it extends (delta.base) and is merged only into
// that one, the state this stream's message before made (lib deviceCachePush); one that does not fit opens the stream
// again as before 4.6a (dcAgain: no cursor, no deltas: a push that does not fit is a fault of the protocol), unless a
// whole state comes first. (Stage 5.7t6, D311) It asks
// delta=2: a streaming item (a live answer, thinking, a running call's output) also comes as what it grew by
// (delta.grow, lib deviceCachePush); a server that does not know "2" sends every state whole, as without the flag.
/** The session's stream opens (openSession): {query, take} (deltas, and what this tab kept of it), or nothing. */
function dcStream(id) {
  const seq = ++dcSeq;
  if (dcNoHave.has(id)) return undefined;
  const ctx = dcCtx();
  let have = "", base = null;
  if (ctx && !dcNoCursor.has(id) && knownSessions().some((s) => s.id === id)) {
    const m = dcMem.get(id);
    if (m && m.owner === ctx.owner && m.build === ctx.build) { have = deviceCacheHave(m.state); base = m.state; }
    else if (dcLoading && dcLoading.id === id) { have = dcIndexRead().get(id) || ""; base = dcLoading.p; }
  }
  return { query: `${have ? `have=${encodeURIComponent(have)}&` : ""}delta=2`, take: dcTake(id, seq, have, have ? base : null) };
}
App.on("sessionStream", dcStream, 156);
/**
 * What takes the states of the stream opened with cursor `have` (`base`: the kept state, the promise of it, or null for
 * none): a full state as it is; a `have` delta merged into the kept state, which must be the one `have` names; a push's
 * delta merged into the state this stream's message before made (`last`, its base). A `have` delta before the kept
 * state waits for it, and the states after it wait too (in order).
 */
function dcTake(id, seq, have, base) {
  let kept = base && typeof base.then === "function" ? undefined : base, last = null;
  const waiting = [];
  const one = (msg) => {
    if (!msg || typeof msg !== "object") return msg;
    if (msg.delta === undefined) { last = msg; return msg; }
    const push = deviceCacheIsPush(msg);
    let s = null;
    try { s = push ? deviceCachePush(last, msg) : have && deviceCacheHave(kept) === have ? deviceCacheMerge(kept, msg) : null; } catch {}
    if (!s) { dcAgain(id, seq, push ? "push" : "have"); return null; }
    if (push) { dcPushed++; if (msg.delta.grow !== undefined) dcGrown++; }
    else dcResumed++;
    last = s;
    return s;
  };
  if (kept === undefined) base.then((s) => s, () => null).then((s) => {
    kept = s || null;
    for (const msg of waiting.splice(0)) {
      if (current !== id || dcSeq !== seq) return; // (another stream now)
      const s2 = one(msg);
      if (!s2) return;
      render(s2);
    }
  });
  return (msg) => {
    if (waiting.length || (kept === undefined && msg && msg.delta !== undefined && !deviceCacheIsPush(msg))) { waiting.push(msg); return null; }
    return one(msg);
  };
}
// ---- drawn diagrams (Stage 5.7t4, D310) ----------------------------------------------------------------------------
// A Mermaid diagram the render frame drew for the open session's log (app.d/render.js) is kept on the device too: its
// SVG text (what the frame gave, shown only as an <img> of a data: URL: D228) by "<theme>\n<source>", for the owner and
// build /api/me names (the build is the code and bun.lock: Mermaid's version), at most DEVICE_CACHE_DIAGRAM_MAX
// characters each and DEVICE_CACHE_DIAGRAM_LIMIT in all (the one used longest ago dropped first). A reload shows it
// without making the frame (its 29 requests). A load's boot drops those of another owner or build, a deleted session's
// go with it (dcDrop: the session that kept it last), a sign-out's 401 and cache.device false delete the database.
/** The kept SVG of a diagram (`key`: "<theme>\n<source>"), marked used now; undefined when none is (or none may be). */
async function dcDiagram(key) {
  const ctx = dcCtx();
  if (!ctx || !ctx.device || !dcIdb()) return undefined;
  const tx = (await dcOpen()).transaction(["dviews", "dinfo"], "readwrite");
  const [info, svg] = await Promise.all([dcReq(tx.objectStore("dinfo").get(key)), dcReq(tx.objectStore("dviews").get(key))]);
  const ok = deviceCacheUsable(info, deviceCacheCtx(lastMe, dcSignedOutMe)) && typeof svg === "string";
  if (ok) tx.objectStore("dinfo").put({ ...info, usedAt: Date.now() }, key);
  await dcDone(tx);
  return ok ? svg : undefined;
}
/** Keep a diagram the frame drew for session `sid`'s log, then drop the ones used longest ago until all fits. */
async function dcDiagramKeep(key, svg, sid) {
  const ctx = dcCtx(), gen = dcGen;
  if (!ctx || !ctx.device || !dcIdb() || typeof svg !== "string" || svg.length > DEVICE_CACHE_DIAGRAM_MAX) return;
  const db = await dcOpen();
  if (gen !== dcGen) return; // signed out meanwhile
  const tx = db.transaction(["dviews", "dinfo"], "readwrite"), all = tx.objectStore("dinfo");
  tx.objectStore("dviews").put(svg, key);
  all.put({ id: key, v: DEVICE_CACHE_V, owner: ctx.owner, build: ctx.build, size: svg.length, usedAt: Date.now(), sid }, key);
  for (const drop of deviceCacheEvict(await dcReq(all.getAll()), DEVICE_CACHE_DIAGRAM_LIMIT)) { all.delete(drop); tx.objectStore("dviews").delete(drop); }
  await dcDone(tx);
}
/** A load's boot: the diagrams of another owner or build go. */
async function dcDiagramsStale(ctx) {
  const tx = (await dcOpen()).transaction(["dviews", "dinfo"], "readwrite");
  for (const key of deviceCacheStale(await dcReq(tx.objectStore("dinfo").getAll()), ctx)) { tx.objectStore("dinfo").delete(key); tx.objectStore("dviews").delete(key); }
  await dcDone(tx);
}

/**
 * A delta this tab cannot use: the session's stream again, unless a full state came meanwhile. (Stage 5.7t7, D311) By
 * its cause: a `have` delta (the kept state is not the one its cursor named, or the delta does not fit it) opens it
 * without the cursor, still asking for deltas; a push's (a base or a growth that does not fit: a fault of the protocol)
 * without a cursor or deltas, as before. Either until the session's next state (dcSaw).
 */
function dcAgain(id, seq, why) {
  (why === "have" ? dcNoCursor : dcNoHave).add(id);
  setTimeout(() => {
    if (current !== id || dcSeq !== seq || !(dcNoHave.has(id) || dcNoCursor.has(id))) return;
    if (events) events.close();
    openSession(id);
  }, 0);
}
