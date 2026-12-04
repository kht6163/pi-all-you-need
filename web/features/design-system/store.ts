// The design canvas's System view's state (Stage 4.2d, D201; 4.5d, D211; 4.6c, D214; 4.6d, D215; 4.7t, D232; React
// since Stage 8.3k): the open canvas's design system as last read (GET …/design/system with the design list: the
// canvas calls dssLoad; undefined while not read, null when the folder has none) and, per session, the view's memory:
// the mode shown, the edit (lib designEdit*'s state, mutated in place; `tick` counts its changes for the view) and the
// resync panel. The samples' one constructable stylesheet is written only here (paint), from checked rows only
// (lib designSystemSheet). The canvas (web/features/design, React since Stage 8.3l) imports what it reads: the system,
// the picker's rows, the sheet's clearing.
import { createStore } from "zustand/vanilla";
import { api } from "../../core/api.ts";
import { loggedOut } from "../../core/globals.ts";
import { designListUrl, designOptions } from "../../lib/design-first.ts";
import { designSystemOption, designSystemSheet } from "../../lib/design-system-first.ts";

export type SysState = { system: any; base: Record<string, unknown> | null; raw: Record<string, unknown> };
export type Edit = {
  state: SysState; changes: any[]; open: string | null; text: Map<string, string>; bad: Set<string>; problems: any[];
  saving: boolean; adding: Adding | null; renaming: { id: string; text: string; error: string } | null; note: string; next: number;
};
export type Adding = { group: string; name: string; type: string; text: Record<string, string>; also: Record<string, boolean>; error: string };
export type Plan = {
  added: { name: string; type: string; css: string }[]; differ: { name: string; mode: string; system: string; code: string }[];
  missing: string[]; notAdded: { name: string; why: string }[]; modes: string[]; ops: any[]; edits: any[]; more: number; scanned?: number;
};
export type Resync = { busy: boolean; saving: boolean; error: string; plan: Plan | null; read: any; base: any };
export type Mem = { mode: string; edit: Edit | null; resync: Resync | null };
export type DssState = { sid: string; state: SysState | null | undefined; seq: number; tick: number };

export const dss = createStore<DssState>(() => ({ sid: "", state: undefined, seq: 0, tick: 0 }));
const mems = new Map<string, Mem>();
/** Session `sid`'s view memory (made on first use). */
export function memOf(sid: string): Mem {
  let m = mems.get(sid);
  if (!m) { m = { mode: "default", edit: null, resync: null }; mems.set(sid, m); }
  return m;
}
/** The view draws again (an edit or the memory changed in place). */
export const bump = (): void => dss.setState((s) => ({ tick: s.tick + 1 }));
/** (Stage 8.3l) The canvas's draw and close (web/features/design/index.ts sets them; a test its own). */
export const canvas = { render: (): void => {}, close: (_refocus: boolean): void => {} };

/** GET's answer as the view keeps it: {system, base, raw} (base and raw: what a save starts from), or null. */
export const stateOf = (r: any): SysState | null => (r && r.system && typeof r.system === "object" && Array.isArray(r.system.tokens) ? { system: r.system, base: r.base && typeof r.base === "object" ? r.base : null, raw: r.raw && typeof r.raw === "object" ? r.raw : {} } : null);
/** A new edit of `state` (no change yet). */
export const newEdit = (state: SysState): Edit => ({ state, changes: [], open: null, text: new Map(), bad: new Set(), problems: [], saving: false, adding: null, renaming: null, note: "", next: 0 });
/** The open canvas's system state now (another session's, or not read yet: undefined). */
export function sysStateFor(sid: string): SysState | null | undefined {
  const s = dss.getState();
  return s.sid === sid ? s.state : undefined;
}
/** The open canvas's system (undefined: not read; null: the folder has none). */
export function dssSystem(sid: string): unknown {
  const st = sysStateFor(sid);
  return st === undefined ? undefined : st ? st.system : null;
}
/** A new canvas shows for session `sid`: nothing read yet. */
export function dssReset(sid: string): void {
  dss.setState((s) => ({ sid: String(sid), state: undefined, seq: s.seq + 1 }));
}
/** The canvas's state changed outside the view (a save's answer): the system as it is now. */
export function setSysState(sid: string, state: SysState | null): void {
  if (dss.getState().sid !== sid) return;
  dss.setState({ state });
}
/** A deleted session's memory goes. */
export function dssForget(sid: string): void { mems.delete(String(sid)); }

/**
 * Reads session `sid`'s design system (with its design list; the newest read wins). A failed read keeps what was shown.
 * A folder without one: the view (when chosen) shows the way to one, an edit there goes. Then the canvas draws again.
 */
export async function dssLoad(sid: string): Promise<void> {
  sid = String(sid);
  if (dss.getState().sid !== sid) dssReset(sid);
  const seq = dss.getState().seq + 1;
  dss.setState({ seq });
  let r: unknown;
  try { r = await api(`${designListUrl(sid)}/system`); } catch (err) { if (loggedOut(err)) return; r = null; }
  const now = dss.getState();
  if (now.sid !== sid || now.seq !== seq) return;
  if (r === null && now.state !== undefined) return; // (a failed read keeps what was shown)
  const state = stateOf(r);
  const m = memOf(sid);
  if (!state) m.edit = null;
  // (an edit with no change yet follows the files; one with changes keeps what it started from: Save checks it)
  if (m.edit && !m.edit.changes.length && !m.edit.saving && state && state.base) m.edit.state = state;
  dss.setState((s) => ({ state, tick: s.tick + 1 }));
  canvas.render();
}

/** The picker's rows: "Design system" first when the folder has one (or its view, chosen, shows the way to one), then the designs. */
export function dssOptions(list: unknown, sid: string, chosen: boolean): unknown[] {
  const rows = designOptions(list) as unknown[];
  const sys = dssSystem(sid);
  const blank = sys === null && chosen;
  return sys || blank ? [designSystemOption(sys), ...(rows.length ? [{ sep: true }] : []), ...rows] : rows;
}

// ---- the samples' sheet (under the app's CSP, style-src 'self': no style attribute, no inline style element): one
// constructable stylesheet, adopted once, written only by paint with lib designSystemSheet's text — each rule's
// selector from an integer (data-dss-i), its one property fixed by the sample's kind, its value checked again
let write: ((text: string) => void) | null = null;
let last = "";
function sheet(): (text: string) => void {
  if (write) return write;
  try {
    const s = new CSSStyleSheet();
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, s];
    write = (text) => s.replaceSync(text);
  } catch {
    write = () => {}; // (an old browser: the values as text only)
  }
  return write;
}
/** Writes the view's sheet from checked rows only (designSystemSheet); [] empties it. */
export function paint(rows: { i: number; kind: string; css: string; id: string }[]): void {
  const text: string = designSystemSheet(rows);
  if (text === last) return;
  last = text;
  try { sheet()(text); } catch {}
}
/** Leaves the System view: its sheet emptied. */
export function dssClear(): void { if (last) paint([]); }
