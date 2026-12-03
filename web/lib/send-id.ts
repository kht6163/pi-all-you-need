// ---- one request id per message until what came of it is known (Stage 4.9d, D248; after pi-pocket (MIT) 0.28.x
// de882e72 / f4bc61b7 / f1782983 web/composer.js requestFor). POST /messages takes a requestId, and the server admits a
// given id once per session (agent.ts sendMessage: tx.submissionByRequest; a repeat answers with the first submission
// and writes nothing; a refused request stores nothing, so the same id goes as new). A send whose answer was lost (a
// network error, a reload) left its words in the box, and Send made a second message: each press had a new id. Now a
// box asks sendIdFor(storage, sid, fingerprint) for its id: the same message (the fingerprint of its words, files,
// quote and mode) of the same session gets the id kept for it, anything else a new one. The box drops it (sendIdDrop)
// once the server took the message (a 2xx) and when the person edits the words (the same words typed again later are
// a new message). A refusal keeps it (f1782983: a retry the server refuses after the first went must not become a
// second message on the next Send). Kept in the person's storage (one key, piayn.sendIds, the newest SEND_IDS_MAX
// sessions), so a reload while the answer was on its way keeps it too; without storage, for the page's life.
export function install(root: any): void {
  const api = root.PiaynLib;
  const SEND_IDS_KEY = "piayn.sendIds", SEND_IDS_MAX = 20;
  const mem = new Map(); // (no storage: kept for this page only)
  /** A short fingerprint of a message's parts (FNV-1a of their JSON, and its length): what sendIdFor compares. */
  function sendFingerprint(parts: any) {
    const s = JSON.stringify(parts === undefined ? null : parts);
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return `${h.toString(16)}.${s.length}`;
  }
  /** The kept ids, newest first ([{ sid, fp, id }]); null without storage. */
  function readIds(storage: any) {
    if (!storage) return null;
    try {
      const v = JSON.parse(storage.getItem(SEND_IDS_KEY) || "[]");
      return Array.isArray(v) ? v.filter((e) => e && typeof e.sid === "string" && typeof e.fp === "string" && typeof e.id === "string" && e.id) : [];
    } catch { return []; }
  }
  function writeIds(storage: any, list: any) {
    try {
      if (!list.length) storage.removeItem(SEND_IDS_KEY);
      else storage.setItem(SEND_IDS_KEY, JSON.stringify(list.slice(0, SEND_IDS_MAX)));
      return true;
    } catch { return false; }
  }
  /**
   * The request id for the message `fp` (sendFingerprint) of session `sid`: the one kept for that same message, else a
   * new one from mint() (kept from now on, replacing what was kept for that session).
   */
  function sendIdFor(storage: any, sid: any, fp: any, mint: any) {
    const key = String(sid);
    const all = readIds(storage);
    const had = (all && all.find((e) => e.sid === key)) || mem.get(key);
    if (had && had.fp === fp && typeof had.id === "string" && had.id) return had.id;
    const e = { sid: key, fp, id: String(mint()) };
    mem.delete(key);
    if (all && writeIds(storage, [e, ...all.filter((x) => x.sid !== key)])) return e.id;
    mem.set(key, e);
    return e.id;
  }
  /** Forget session `sid`'s kept id (only when it is `id`, if given): sent, or its words changed. */
  function sendIdDrop(storage: any, sid: any, id: any) {
    const key = String(sid);
    const m = mem.get(key);
    if (m && (id === undefined || m.id === id)) mem.delete(key);
    const all = readIds(storage);
    if (!all || !all.some((e) => e.sid === key && (id === undefined || e.id === id))) return;
    writeIds(storage, all.filter((e) => e.sid !== key));
  }
  Object.assign(api, { sendFingerprint, sendIdFor, sendIdDrop, SEND_IDS_KEY });
}
