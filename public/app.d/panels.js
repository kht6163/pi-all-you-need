"use strict";
// ---- a session's side panels come back with it (Stage 5.0w, D272, D86 in part reversed; after pi-pocket (MIT) f2f3e3c4,
// 9f9488ab): what a person opened or closed in a session (the Files tile, the Design canvas and whether it showed the
// System view) is kept for it (lib.d/panels.js: this tab first, then this device; web/features/files and web/features/design call pnlNote
// when a person opens or closes one — never a close by a session switch, a login or a deleted session, nor an open
// made here). Back in that session, or after a reload, sessionOpen (194, after files' 65 and design's 181) puts them as
// they were: the Files tile without taking the focus (not under 600 px: it would cover the chat; the record stays), the
// canvas where it was (not under 900 px; not while design mode is off and the session has no design: a state that
// tells this later opens it then, state 194). A session with no record keeps what shows (the Files tile follows, D86).
// The records go with the session (sessionForget 84).
const { PANELS_KEY, panelsGet, panelsPut, panelsDrop } = window.PiaynLib;
/** The canvas waiting for the switch or the session's design count to be known: { sid, d } or null; looked at again on
 *  each state and every 250 ms while it waits (the switch may come after the state: no state hook runs then). */
let pnlWait = null, pnlWaitTick = 0;
const pnlStore = (kind) => { try { return kind === "tab" ? sessionStorage : localStorage; } catch { return null; } };
const pnlRead = (kind) => { try { const s = pnlStore(kind); return s ? s.getItem(PANELS_KEY) : null; } catch { return null; } };
const pnlWrite = (kind, text) => { try { const s = pnlStore(kind); if (s) s.setItem(PANELS_KEY, text); } catch {} };
/** Session `sid`'s record, or undefined. */
const pnlGet = (sid) => panelsGet(pnlRead("tab"), pnlRead("device"), sid);
/** A person opened or closed panel `k` ("f": Files, "d": Design) in session `sid`: `v` 1 (open), "sys" (the canvas's
 * System view) or 0 (closed). The other panel keeps what the record says, else what shows now. */
function pnlNote(sid, k, v) {
  if (!sid) return;
  const was = pnlGet(sid) || { ...(document.body.classList.contains("files-open") ? { f: 1 } : {}), ...dsnNowFor(sid) };
  const now = { ...was };
  if (v) now[k] = v; else delete now[k];
  pnlWrite("tab", panelsPut(pnlRead("tab"), sid, now, false));
  pnlWrite("device", panelsPut(pnlRead("device"), sid, now, true));
}
/** (Stage 8.3l) The canvas of session `sid` as it shows ({d: 1 | "sys"}), or {} (web/features/design, through bridgeCall). */
function dsnNowFor(sid) {
  const now = bridgeCall("dsnNow");
  return now && now.sid === String(sid) ? { d: now.sys ? "sys" : 1 } : {};
}
/** May the canvas open by itself for session `sid`? true / false, or null while neither the switch nor its count is known. */
function pnlDesignOk(sid) {
  const on = bridgeCall("dsnSwitch");
  if (on === true) return true;
  const seen = bridgeCall("dsnSeenOf", sid);
  if (seen && seen.count > 0) return true;
  return on === false && seen ? false : null;
}
/** Opens the canvas as recorded (never under 900 px). */
function pnlDesign(sid, d) {
  const now = bridgeCall("dsnNow");
  if (innerWidth < 900 || sid !== current || (now && now.sid === sid)) return;
  bridgeCall("openDesign", sid, { quiet: true, ...(d === "sys" ? { system: true } : {}) });
}
/** sessionOpen: session `id`'s panels as recorded. */
function pnlRestore(id) {
  pnlWaitSet(null);
  const v = pnlGet(id);
  if (!v) return;
  const filesOpen = document.body.classList.contains("files-open");
  if (v.f && !filesOpen && innerWidth >= 600) openFiles({ quiet: true });
  else if (!v.f && filesOpen) closeFiles(false);
  if (!v.d) return;
  const ok = pnlDesignOk(id);
  if (ok === true) pnlDesign(id, v.d);
  else if (ok === null) pnlWaitSet({ sid: id, d: v.d, tries: 0 });
}
/** The canvas waiting (or none), its timer with it. */
function pnlWaitSet(w) {
  pnlWait = w;
  if (w && !pnlWaitTick) pnlWaitTick = setInterval(pnlState, 250);
  else if (!w && pnlWaitTick) { clearInterval(pnlWaitTick); pnlWaitTick = 0; }
}
App.on("sessionOpen", pnlRestore, 194);
/** A state that tells the switch or the session's designs: the canvas waiting for it opens, or is let go. */
function pnlState() {
  const w = pnlWait;
  if (!w) return;
  if (w.sid !== current) { pnlWaitSet(null); return; }
  const ok = pnlDesignOk(w.sid);
  if (ok === null) { if (++w.tries > 40) pnlWaitSet(null); return; } // (not known in about 10 s: let it go)
  pnlWaitSet(null);
  if (ok) pnlDesign(w.sid, w.d);
}
App.on("state", pnlState, 194);
App.on("sessionForget", (id) => { pnlWrite("tab", panelsDrop(pnlRead("tab"), id)); pnlWrite("device", panelsDrop(pnlRead("device"), id)); }, 84);
