// A session's side panels come back with it (Stage 5.0w, D272, D86 in part reversed; Stage 8.6b, D425: was
// public/app.d/panels.js; after pi-pocket (MIT) f2f3e3c4, 9f9488ab): what a person opened or closed in a session (the
// Files tile, the Design canvas and whether it showed the System view) is kept for it (web/lib/panels.ts: this tab
// first, then this device; web/features/files and web/features/design call pnlNote (provided here, lent to them as
// legacy().pnlNote) when a person opens or closes one — never a close by a session switch, a login or a deleted
// session, nor an open made here). Back in that session, or after a reload, sessionOpen (194, after files' 65 and
// design's 181) puts them as they were: the Files tile without taking the focus (not under 600 px: it would cover the
// chat; the record stays), the canvas where it was (not under 900 px; not while design mode is off and the session has
// no design: a state that tells this later opens it then, state 194). A session with no record keeps what shows (the
// Files tile follows, D86). The records go with the session (sessionForget 84).
import { provide } from "../../core/bridge.ts";
import { bridgeShell, pageLib } from "../../core/globals.ts";
import { page } from "../../core/page-ref.ts";
import { onForget, onOpen, onState } from "../../core/lifecycle.ts";
import { stores } from "../../core/store.ts";

type Rec = { f?: number; d?: number | "sys" };
const lib = () => pageLib() as Record<string, any>;
/** What another feature provided (design's dsnNow / dsnSwitch / dsnSeenOf / openDesign, files' filesOpen / filesClose). */
const call = (name: string, ...a: unknown[]): any => {
  const f = (bridgeShell()?.provided as Record<string, unknown> | undefined)?.[name];
  return typeof f === "function" ? f(...a) : undefined;
};
const current = (): string | null => stores().session.getState().sid;
const store = (kind: "tab" | "device"): Storage | null => { try { return kind === "tab" ? sessionStorage : localStorage; } catch { return null; } };
const read = (kind: "tab" | "device"): string | null => { try { return store(kind)?.getItem(lib().PANELS_KEY) ?? null; } catch { return null; } };
const write = (kind: "tab" | "device", text: string): void => { try { store(kind)?.setItem(lib().PANELS_KEY, text); } catch {} };
/** Session `sid`'s record, or undefined. */
export const panelsOf = (sid: string): Rec | undefined => lib().panelsGet(read("tab"), read("device"), sid);

/** (Stage 8.3l) The canvas of session `sid` as it shows ({d: 1 | "sys"}), or {}. */
function designNowFor(sid: string): Rec {
  const now = call("dsnNow");
  return now && now.sid === String(sid) ? { d: now.sys ? "sys" : 1 } : {};
}
/**
 * A person opened or closed panel `k` ("f": Files, "d": Design) in session `sid`: `v` 1 (open), "sys" (the canvas's
 * System view) or 0 (closed). The other panel keeps what the record says, else what shows now.
 */
export function pnlNote(sid: string, k: "f" | "d", v: unknown): void {
  if (!sid) return;
  const was = panelsOf(sid) || { ...(document.body.classList.contains("files-open") ? { f: 1 } : {}), ...designNowFor(sid) };
  const now: Record<string, unknown> = { ...was };
  if (v) now[k] = v; else delete now[k];
  write("tab", lib().panelsPut(read("tab"), sid, now, false));
  write("device", lib().panelsPut(read("device"), sid, now, true));
}
/** May the canvas open by itself for session `sid`? true / false, or null while neither the switch nor its count is known. */
function designOk(sid: string): boolean | null {
  const on = call("dsnSwitch");
  if (on === true) return true;
  const seen = call("dsnSeenOf", sid);
  if (seen && seen.count > 0) return true;
  return on === false && seen ? false : null;
}
/** Opens the canvas as recorded (never under 900 px). */
function openDesign(sid: string, d: Rec["d"]): void {
  const now = call("dsnNow");
  if (innerWidth < 900 || sid !== current() || (now && now.sid === sid)) return;
  call("openDesign", sid, { quiet: true, ...(d === "sys" ? { system: true } : {}) });
}
/** The canvas waiting for the switch or the session's design count to be known: looked at again on each state and every
 *  250 ms while it waits (the switch may come after the state: no state hook runs then). */
let wait: { sid: string; d: Rec["d"]; tries: number } | null = null, waitTick: ReturnType<typeof setInterval> | 0 = 0;
function waitSet(w: typeof wait): void {
  wait = w;
  if (w && !waitTick) waitTick = setInterval(waitState, 250);
  else if (!w && waitTick) { clearInterval(waitTick); waitTick = 0; }
}
/** sessionOpen: session `id`'s panels as recorded. */
export function pnlRestore(id: string): void {
  waitSet(null);
  const v = panelsOf(id);
  if (!v) return; // (no record: what shows stays)
  const filesOpen = document.body.classList.contains("files-open");
  if (v.f && !filesOpen && innerWidth >= 600) call("filesOpen", { quiet: true });
  else if (!v.f && filesOpen) call("filesClose", false);
  if (!v.d) return;
  const ok = designOk(id);
  if (ok === true) openDesign(id, v.d);
  else if (ok === null) waitSet({ sid: id, d: v.d, tries: 0 });
}
/** A state that tells the switch or the session's designs: the canvas waiting for it opens, or is let go. */
export function waitState(): void {
  const w = wait;
  if (!w) return;
  if (w.sid !== current()) { waitSet(null); return; }
  const ok = designOk(w.sid);
  if (ok === null) { if (++w.tries > 40) waitSet(null); return; } // (not known in about 10 s: let it go)
  waitSet(null);
  if (ok) openDesign(w.sid, w.d);
}

if (page.has("on")) { // (the page, or a test's stand-in hub)
  provide("pnlNote", pnlNote);
  onOpen(194, pnlRestore);
  onState(194, waitState);
  onForget(84, (id) => { write("tab", lib().panelsDrop(read("tab"), id)); write("device", lib().panelsDrop(read("device"), id)); });
}
