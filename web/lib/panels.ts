// ---- the side panels a session had open (Stage 5.0w, D272, D86 in part reversed; after pi-pocket (MIT) f2f3e3c4,
// 9f9488ab): per session, whether the Files tile (f: 1) and the Design canvas (d: 1, or "sys": its System view) were
// open when a person last opened or closed them. Kept twice under PANELS_KEY: this tab's sessionStorage (read first)
// and this device's localStorage; each a JSON list of [session id, value], the newest last, PANELS_MAX at most. The
// device keeps no empty value (its entry goes): a tab knows "closed here", another tab or browser starts from what it
// shows. A broken or foreign value is dropped. app.d/panels.js records and restores.
export function install(root: any): void {
  const api = root.PiaynLib;
  const PANELS_KEY = "piayn.panels";
  const PANELS_MAX = 200;
  const SID = /^[1-9]\d{0,14}$/;
  /** A value as kept: { f?: 1, d?: 1 | "sys" } (other fields and values dropped); null when not an object. */
  function panelsValue(v: any) {
    if (!v || typeof v !== "object" || Array.isArray(v)) return null;
    const out: any = {};
    if (v.f === 1) out.f = 1;
    if (v.d === 1 || v.d === "sys") out.d = v.d;
    return out;
  }
  /** The stored list read safely: [[sid, value], …] (bad entries dropped, a session once: its last entry). */
  function panelsList(raw: any) {
    let v = null;
    try { v = typeof raw === "string" ? JSON.parse(raw) : null; } catch { v = null; }
    if (!Array.isArray(v)) return [];
    const out = [];
    for (const e of v) {
      if (!Array.isArray(e) || e.length !== 2 || typeof e[0] !== "string" || !SID.test(e[0])) continue;
      const val = panelsValue(e[1]);
      if (!val) continue;
      const i = out.findIndex((x) => x[0] === e[0]);
      if (i >= 0) out.splice(i, 1);
      out.push([e[0], val]);
    }
    return out.slice(-PANELS_MAX);
  }
  /** Session `sid`'s value: the tab's (`tabRaw`) first, else the device's (`devRaw`); undefined when neither has one. */
  function panelsGet(tabRaw: any, devRaw: any, sid: any) {
    const key = String(sid);
    for (const raw of [tabRaw, devRaw]) {
      const e = panelsList(raw).find((x) => x[0] === key);
      if (e) return e[1];
    }
    return undefined;
  }
  /** The text to store with session `sid` set to `value` (moved to the newest; the oldest past PANELS_MAX go). For the
   * device (`device`), an empty value removes its entry instead. */
  function panelsPut(raw: any, sid: any, value: any, device: any) {
    const key = String(sid), val: any = panelsValue(value) || {};
    const list = panelsList(raw).filter((x) => x[0] !== key);
    if (SID.test(key) && !(device && !val.f && !val.d)) list.push([key, val]);
    return JSON.stringify(list.slice(-PANELS_MAX));
  }
  /** The text to store without session `sid`. */
  function panelsDrop(raw: any, sid: any) {
    return JSON.stringify(panelsList(raw).filter((x) => x[0] !== String(sid)));
  }
  Object.assign(api, { PANELS_KEY, PANELS_MAX, panelsValue, panelsList, panelsGet, panelsPut, panelsDrop });
}
