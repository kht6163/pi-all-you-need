// What a person opened or closed in a session's side panels, recorded (Stage 5.0w, D272; Stage 9.0b: out of ./index.ts,
// which imports web/features/design and files — their stores import pnlNote from here, so this module imports neither).
// The canvas as it shows comes through noteShows.design, which ./index.ts sets. A test puts its own pnlNote with
// setNoteStandIn (null: the real one; the binding reassigned, the setter not in the bundle).
import { PANELS_KEY, panelsGet, panelsPut } from "../../lib/panels.ts";

export type Rec = { f?: number; d?: number | "sys" };
const store = (kind: "tab" | "device"): Storage | null => { try { return kind === "tab" ? sessionStorage : localStorage; } catch { return null; } };
export const read = (kind: "tab" | "device"): string | null => { try { return store(kind)?.getItem(PANELS_KEY) ?? null; } catch { return null; } };
export const write = (kind: "tab" | "device", text: string): void => { try { store(kind)?.setItem(PANELS_KEY, text); } catch {} };
/** Session `sid`'s record, or undefined. */
export const panelsOf = (sid: string): Rec | undefined => panelsGet(read("tab"), read("device"), sid);

/** (./index.ts) The canvas of session `sid` as it shows ({d: 1 | "sys"}), or {}. */
export const noteShows: { design: (sid: string) => Rec } = { design: () => ({}) };

/**
 * A person opened or closed panel `k` ("f": Files, "d": Design) in session `sid`: `v` 1 (open), "sys" (the canvas's
 * System view) or 0 (closed). The other panel keeps what the record says, else what shows now.
 */
export let pnlNote = (sid: string, k: "f" | "d", v: unknown): void => {
  if (!sid) return;
  const was = panelsOf(sid) || { ...(document.body.classList.contains("files-open") ? { f: 1 } : {}), ...noteShows.design(sid) };
  const now: Record<string, unknown> = { ...was };
  if (v) now[k] = v; else delete now[k];
  write("tab", panelsPut(read("tab"), sid, now, false));
  write("device", panelsPut(read("device"), sid, now, true));
};
let real: typeof pnlNote | undefined;
/** A test's stand-in for pnlNote (null: back to the real one). */
export function setNoteStandIn(f: typeof pnlNote | null): void { real ??= pnlNote; pnlNote = f ?? real; }
