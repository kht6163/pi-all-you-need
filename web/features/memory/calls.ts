// Memory outside its settings tab (Stage 3.1b, 3.2f; React since Stage 8.2e — was app.d/memory.js): the header pill
// (the open session's project's proposals that wait: the session state's `memory`), the part under the agent's
// remember call (its proposal with Approve / Edit / Reject, or what became of it, and a badge on the card's line), and
// the state's memory signature that loads the notes again after a change anywhere. In the first chunk (no tab needed).
// The cards read the project's notes (GET /api/memory/<project>, cached here for one project); a failed load is not
// tried again by the cards themselves (`failed`): the next change does.
import { flushSync } from "react-dom";
import { createStore } from "zustand/vanilla";
import { api } from "../../core/api.ts";
import { loggedOut, type ApiError } from "../../core/globals.ts";
import { page } from "../../core/page-ref.ts";
import { t } from "../../core/i18n.ts";
import { masking, maskRev } from "../../core/masking.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { memoryChip, memoryExpect, memoryNotes } from "../../lib/memory-first.ts";

/** The cards' cache (a mutable object, as the e2e reads it: window.__piayn.memCalls). */
export const memCalls = { pid: "", notes: null as unknown[] | null, loading: false, failed: false, seq: 0, busy: 0, msg: null as null | { id: string; fn: () => string } };

export type MemUi = {
  /** Bumped when the cards draw again (memCallsRender). */
  rev: number;
  /** The pill: the project and how many wait, or null (hidden). */
  chip: { projectId: string; pending: number } | null;
  /** The last state's memory signature, and how many times it changed (the tab loads again on it). */
  sig: string;
  changes: number;
  /** The project the last signature named (the tab compares its project with it). */
  sigPid: string;
};
export const memUi = createStore<MemUi>(() => ({ rev: 0, chip: null, sig: "", changes: 0, sigPid: "" }));
export const memCallsRender = () => memUi.setState((s) => ({ rev: s.rev + 1 }));

const currentSession = () => page.currentSession() ?? "";
export const currentProjectId = () => page.currentProjectId() ?? "";

/** The tab's hooks into a decision taken under a call (set by the lazy tab module once it loads). */
export const tabLink: { take?: (pid: string, body: unknown) => void; open?: () => void; switched?: (on: boolean) => void } = {};

/** The cached notes of `pid` (null: not loaded yet; starts the load unless one failed). */
export function memCallNotes(pid: string): unknown[] | null {
  if (memCalls.pid !== pid) Object.assign(memCalls, { pid, notes: null, msg: null, loading: false, failed: false, seq: memCalls.seq + 1 });
  if (!memCalls.notes && !memCalls.loading && !memCalls.failed) void memCallsLoad(pid);
  return memCalls.notes;
}
export async function memCallsLoad(pid: string): Promise<void> {
  const seq = ++memCalls.seq;
  memCalls.loading = true;
  memCalls.failed = false;
  try {
    const r = await api(`/api/memory/${encodeURIComponent(pid)}`);
    if (seq !== memCalls.seq || memCalls.pid !== pid) return;
    memCalls.notes = memoryNotes(r);
  } catch {
    if (seq !== memCalls.seq) return;
    // a failed load (offline, a restart, 401, 404) keeps what the cards show and is not tried again by rendering them
    memCalls.failed = true;
  }
  memCalls.loading = false;
  memCallsRender();
}
/** (Stage 13.0k) The masking switch changed: the notes are as they were masked before, dropped and asked for again. */
masking.subscribe(() => {
  if (!memCalls.pid) return;
  memCalls.notes = null;
  void memCallsLoad(memCalls.pid);
  memCallsRender();
});
/** A change's answer (the project's notes after it): the cards follow at once. */
export function memCallsTake(pid: string, body: unknown): void {
  if (memCalls.pid !== pid) return;
  Object.assign(memCalls, { seq: memCalls.seq + 1, loading: false, failed: false, notes: memoryNotes(body) });
  memCallsRender();
}

/** Settings > Memory on project `pid` (the pill, a project's menu); `edit`: that proposal's editor. */
export const openWant: { pid: string; edit: number; n: number } = { pid: "", edit: 0, n: 0 };
export function openMemory(pid: string, edit = 0): void {
  Object.assign(openWant, { pid: pid || "", edit, n: openWant.n + 1 });
  tabLink.open?.();
  page.openSettings("memory");
}

/** Approve / Reject under the call: the same requests as the tab, saying what the owner saw (memoryExpect). */
export async function memCallAct(n: HTMLElement, item: { id: string; memory: { id: number } }, note: unknown, act: string): Promise<void> {
  const pid = currentProjectId(), id = item.memory.id;
  if (!pid || memCalls.busy) return;
  memCalls.busy = id;
  memCalls.msg = null;
  flushSync(memCallsRender); // (drawn now: the button goes disabled before lineFocus looks)
  // (Stage 5.5r) the redraw takes the focused button away: the card's line holds it while it is sent
  lineFocus(n);
  const rev = maskRev();
  try {
    const r = await api(`/api/memory/${encodeURIComponent(pid)}/${id}`, { method: "POST", body: JSON.stringify({ action: act === "reject" ? "discard" : "approve", expect: memoryExpect(note) }) });
    memCalls.busy = 0;
    if (rev === maskRev()) memCallsTake(pid, r); else void memCallsLoad(pid); // (Stage 13.0k: masked as before the switch changed)
    tabLink.take?.(pid, r);
  } catch (err) {
    memCalls.busy = 0;
    const e = err as ApiError;
    if (!loggedOut(err)) memCalls.msg = { id: item.id, fn: () => (e.code ? requestErrorText(e.code, e.message, e.params) : t("mem.saveFailed")) };
    // something else waits by now (or it is gone): the card shows what is there now
    if (e.code === "memory_changed" || e.code === "no_such_memory") void memCallsLoad(pid);
    memCallsRender();
  }
  // the buttons are gone: the focus goes to the card's line (drawn now, so it is seen gone)
  flushSync(() => memUi.setState((x) => ({ rev: x.rev + 1 })));
  lineFocus(n);
}
/** The focus on tool card `n`'s line when it was lost (app.js lineFocus; a button React keeps but disabled counts as lost). */
export function lineFocus(n: HTMLElement): void {
  const sm = n.isConnected && n.querySelector<HTMLElement>(":scope > summary");
  const a = document.activeElement;
  if (sm && (!a || a === document.body || !a.isConnected || (a as HTMLButtonElement).disabled)) sm.focus();
}

/** The state hook: the pill, and the signature that loads the notes again (the cards here, the tab through `changes`). */
export function syncMemChip(state: { memory?: { projectId: string; pending: number; approved: number; rev?: number } } | null): void {
  const chip = currentSession() ? memoryChip(state) : null;
  const m = state && state.memory, sig = m ? `${m.projectId}:${m.pending}:${m.approved}:${m.rev}` : "";
  const ui = memUi.getState(), changed = sig !== ui.sig;
  const prevPid = ui.sig.split(":")[0] ?? "";
  const pid = m ? m.projectId : prevPid;
  memUi.setState({ chip, sig, ...(changed ? { changes: ui.changes + 1, sigPid: pid } : {}) });
  // the cards under the agent's calls follow the same change (another tab's or client's decision too)
  if (changed && memCalls.pid && pid === memCalls.pid) void memCallsLoad(memCalls.pid);
}
export const hideChip = () => memUi.setState({ chip: null });
/** Another session (maybe another project): the cache starts again with the cards that come. */
export function resetCalls(): void {
  Object.assign(memCalls, { pid: "", notes: null, loading: false, failed: false, seq: memCalls.seq + 1, busy: 0, msg: null });
}
