"use strict";
// ---- the session cache on the device (Stage 4.3d, D206; lib.d/device-cache.js; after pi-pocket (MIT) 2cf83526
// web/session-cache.js and web/store.js) ----------------------------------------------------------------------------
// A session this browser showed before shows again at once: from this tab's memory (dcMem, the last state of each of
// DEVICE_CACHE_MEMORY sessions) or from IndexedDB ("piayn-sessions": `views` id -> the state as JSON, `info` id ->
// {id, v, owner, build, size, usedAt}), which every tab of the browser shares and a reload, a tab the system closed or
// a server restart with the same code keeps. What is stored is the state the server sent this tab (display-masked
// there), nothing else. A kept state is drawn only into an empty log (render with cached: the log alone, no "state"
// hook) for a listed session of the owner and build /api/me names now (lib deviceCacheCtx / deviceCacheUsable); the
// session's stream then sends its full state as always, which replaces it (reconcile keeps the rows that did not change).
// piayn's stream has no cursor, so the server sends the whole state, not only what is new.
// After a load the sessions used last are read back into memory while idle, and records of another owner or build are
// dropped (new code clears the cache). A sign-out (the login form, once /api/me answers 401) and a deleted session drop
// theirs. /api/me cache.device false (PIAYN_SESSION_CACHE=off): memory only, and the database is deleted.
const { deviceCacheCtx, deviceCacheUsable, deviceCacheStale, deviceCacheEvict, deviceCacheWarm, deviceCacheRemember, deviceCacheShown, DEVICE_CACHE_V, DEVICE_CACHE_LIMIT, DEVICE_CACHE_RECORD_MAX } = window.PiaynLib;
const DC_DB = "piayn-sessions";
const dcMem = new Map(); // session id -> { state, owner, build }, in use order (the newest last)
const dcTimers = new Map(); // session id -> { timer, first }: its state waits a moment before it is stored
let dcSignedOutMe = null; // lastMe as it was at the last sign-out: no cache under it
let dcBooted = false; // this load's prune and warm-up started
let dcGen = 0; // bumped by a sign-out: a write begun before it is not made
let dcOpening = null; // the database being opened (a promise), or null
/** What kept sessions are good for now (/api/me cache), or null. The first call of a load starts dcBoot. */
function dcCtx() {
  const ctx = deviceCacheCtx(lastMe, dcSignedOutMe);
  if (ctx && !dcBooted) { dcBooted = true; dcIdle(() => dcBoot(ctx)); }
  return ctx;
}
function dcIdle(f) { if (typeof requestIdleCallback === "function") requestIdleCallback(() => f(), { timeout: 3000 }); else setTimeout(f, 200); }
function dcIdb() { try { return typeof indexedDB === "undefined" ? null : indexedDB; } catch { return null; } }
// IndexedDB, as pi-pocket's session-cache.js: every call may fail (a private window, storage full or refused), which
// counts as nothing kept.
function dcOpen() {
  dcOpening ??= new Promise((resolve, reject) => {
    const req = dcIdb().open(DC_DB, 1);
    req.onupgradeneeded = () => { req.result.createObjectStore("views"); req.result.createObjectStore("info"); };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => { db.close(); dcOpening = null; }; // another tab deletes it: let go
      resolve(db);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("the session cache is open in an older tab"));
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
/** Keep a session's state, then drop the sessions used longest ago until all fits (lib deviceCacheEvict). */
async function dcWrite(id, json, info, gen) {
  const db = await dcOpen();
  if (gen !== dcGen) return; // signed out meanwhile
  const tx = db.transaction(["views", "info"], "readwrite"), all = tx.objectStore("info");
  tx.objectStore("views").put(json, id);
  all.put({ id, ...info, usedAt: Date.now() }, id);
  for (const drop of deviceCacheEvict(await dcReq(all.getAll()), DEVICE_CACHE_LIMIT)) { all.delete(drop); tx.objectStore("views").delete(drop); }
  await dcDone(tx);
}
/** Drop the kept sessions `ids`. */
async function dcDrop(ids) {
  if (!ids.length) return;
  const tx = (await dcOpen()).transaction(["views", "info"], "readwrite");
  for (const id of ids) { tx.objectStore("info").delete(id); tx.objectStore("views").delete(id); }
  await dcDone(tx);
}
/** Everything kept on the device goes: the database is deleted (other tabs let go of it, see dcOpen). */
function dcClear() {
  const idb = dcIdb();
  if (!idb) return;
  dcOpening = null;
  try { idb.deleteDatabase(DC_DB); } catch {}
}
/** A load's first context: records of another owner or build go, the sessions used last come back into memory. */
async function dcBoot(ctx) {
  if (!dcIdb()) return;
  if (!ctx.device) { dcClear(); return; }
  try {
    const infos = await dcReq((await dcOpen()).transaction("info").objectStore("info").getAll());
    const stale = deviceCacheStale(infos, ctx);
    await dcDrop(stale);
    for (const id of deviceCacheWarm(infos, ctx).reverse()) { // (oldest use first: the newest ends last in dcMem)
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
  const ctx = dcCtx();
  if (!ctx || !knownSessions().some((s) => s.id === id)) return; // (a deleted or unlisted session: wait for the server)
  const m = dcMem.get(id);
  if (m && m.owner === ctx.owner && m.build === ctx.build) { dcRemember(id, m.state, ctx); dcPaint(id, m.state); return; }
  if (!ctx.device || !dcIdb()) return;
  dcRead(id, true).then((r) => {
    const now = deviceCacheCtx(lastMe, dcSignedOutMe);
    if (!r || !deviceCacheUsable(r.info, now)) return;
    const state = JSON.parse(r.json);
    if (!dcMem.has(id)) dcRemember(id, state, now);
    dcPaint(id, state);
  }).catch(() => {});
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
  if (!id || !ctx || !state || !Array.isArray(state.items)) return;
  dcRemember(id, state, ctx);
  if (ctx.device && dcIdb()) dcLater(id);
}
App.on("state", dcSaw, 197);
App.on("sessionClose", () => { delete $("log").dataset.cached; }, 187);
// A state is stored 2 s after the last one, and at least every 15 s while they keep coming (a run streaming), and
// when the tab goes away or hides.
function dcLater(id) {
  const w = dcTimers.get(id) || { first: Date.now(), timer: 0 };
  clearTimeout(w.timer);
  w.timer = setTimeout(() => dcFlush(id), Date.now() - w.first >= 15000 ? 0 : 2000);
  dcTimers.set(id, w);
}
function dcFlush(id) {
  const w = dcTimers.get(id);
  if (w) clearTimeout(w.timer);
  dcTimers.delete(id);
  const m = dcMem.get(id), ctx = deviceCacheCtx(lastMe, dcSignedOutMe);
  if (!m || !ctx || !ctx.device || m.owner !== ctx.owner || m.build !== ctx.build || !dcIdb()) return;
  let json;
  try { json = JSON.stringify(m.state); } catch { return; }
  if (json.length > DEVICE_CACHE_RECORD_MAX) return; // (kept in memory only)
  dcWrite(id, json, { v: DEVICE_CACHE_V, owner: m.owner, build: m.build, size: json.length }, dcGen).catch(() => {});
}
function dcFlushAll() { for (const id of [...dcTimers.keys()]) dcFlush(id); }
addEventListener("pagehide", dcFlushAll);
document.addEventListener("visibilitychange", () => { if (document.hidden) dcFlushAll(); });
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
