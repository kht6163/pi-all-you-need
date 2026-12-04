// Scheduled messages (Stage 2.5k; Stage 5.0m, D268; React since Stage 8.2k): the header chip's list and the sheet's
// state, and what opens, fills and closes them. POST /api/sessions/:id/schedules {when, zone} or {text, next?, every?,
// zone}, PUT /schedules/<id> {text?, next?, every?, zone?, revision}, POST /schedules/<id> {paused}, DELETE
// /schedules/<id> (src/features/schedules.ts). The state's schedules [{id, text, next, every?, zone, createdAt, runs,
// skipped?, paused?, revision?}] come with /state and the SSE state: the vanilla page writes them here (hook state 150).
import { createStore } from "zustand/vanilla";
import { api } from "../../core/api.ts";
import { i18nApi } from "../../core/globals.ts";
import { page } from "../../core/page-ref.ts";
import { stores } from "../../core/store.ts";
import { t } from "../../core/i18n.ts";
import { closeSheet, openSheet, sheetClosed, type SheetState } from "../../core/sheet.tsx";
import { scheduleCount, scheduleWhen } from "../../lib/core-composer.ts";
import { requestErrorText } from "../../lib/core-errors.ts";

export type Sched = {
  id: string; text: string; next: number; zone?: string; every?: { minutes?: number; at?: string; days?: number[]; window?: unknown };
  paused?: number; revision?: number; compactBefore?: boolean; skipped?: number; [k: string]: unknown;
};
export type Draft = { text: string; kind: "once" | "days" | "every"; date: string; time: string; days: number[]; amount: number | ""; unit: string; win: boolean; from: string; to: string; wdays: number[]; compact: boolean };
/** The open card editor: its schedule ("" for a new one), the schedule as it was opened, the draft, the time's key then. */
export type Edit = { id: string; base: Sched | null; draft: Draft; key0: string; busy: boolean; del: boolean; msg: (() => string) | null };
export type SchState = SheetState & { sid: string; items: Sched[]; edit: Edit | null; msg: (() => string) | null; quick: string; adding: boolean };

export const sch = createStore<SchState>(() => ({ ...sheetClosed(), sid: "", items: [], edit: null, msg: null, quick: "", adding: false }));
/** The header chip: the open session's schedules (none: hidden). */
export const chip = createStore<{ list: Sched[] }>(() => ({ list: [] }));

type ApiError = Error & { code?: string; params?: Record<string, unknown> };
const current = (): string => stores().session.getState().sid || "";
const lastState = (): { schedules?: Sched[] } | null => stores().session.getState().state as { schedules?: Sched[] } | null;
/** The open session's state with these schedules (none: the key goes). */
function setLastSchedules(items: Sched[]): void {
  const ls = stores().session.getState().state as Record<string, unknown> | null;
  if (!ls) return;
  const { schedules: _s, ...rest } = ls;
  stores().session.setState({ state: (items.length ? { ...rest, schedules: items } : rest) as any });
}
export const loggedOut = (err: unknown) => err instanceof Error && err.message === "unauthorized" && !(err as ApiError).code;
export const errText = (err: unknown) => { const e = err as ApiError; return requestErrorText(e?.code, e?.message, e?.params); };

/** The server's clock minus this browser's (Stage 5.0n: from the lists' `now`; 0 until then). */
let clockOffset = 0;
export const serverNow = () => Date.now() + clockOffset;
/**
 * (Stage 5.0n; after pi-pocket (MIT) d92fc3da, 1c008285, a53da81e) The server's clock: the session list's and the
 * `sessions` events' `now` (app.js refreshSessions / onActivity, through bridgeCall) against this browser's, so a
 * countdown is right on a device whose clock is off.
 */
export function noteServerClock(at: unknown): void { if (typeof at === "number" && Number.isFinite(at) && at > 0) clockOffset = at - Date.now(); }
export const lang = () => i18nApi()?.locale() ?? "en";
export const browserZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined; } catch { return undefined; } };

/** Where the focus goes after the next draw of the sheet (a selector; none found: New). */
export const focus = { next: null as string | null };

/** The chip for the open session's state; an open sheet of this session follows the state (hook state 150). */
export function syncSchedules(state: { schedules?: Sched[] } | null): void {
  const cur = current();
  const list = cur && state && Array.isArray(state.schedules) ? state.schedules : [];
  chip.setState({ list: scheduleCount(state) && cur ? list : [] });
  const s = sch.getState();
  if (s.open && s.sid === cur) sch.setState({ items: list });
}
/** Another session opens or none shows: the chip hides (sessionOpen 190, sessionClose 150). */
export function hideChip(): void { chip.setState({ list: [] }); }

/** A route's answer {schedules?}: the open session's state and an open sheet take it until the stream's state brings it. */
export function takeSchedules(sid: string, list: unknown): void {
  const items = Array.isArray(list) ? (list as Sched[]) : [];
  if (sid === current() && lastState()) { setLastSchedules(items); syncSchedules(lastState() ?? null); }
  else { const s = sch.getState(); if (s.open && s.sid === sid) sch.setState({ items }); }
}
/** Set up `text` ("<when> <message>") in session `sid`; a notice says when it goes out. Throws the request's error. */
export async function postSchedule(sid: string, text: string): Promise<unknown> {
  const zone = browserZone();
  const r = (await api(`/api/sessions/${sid}/schedules`, { method: "POST", body: JSON.stringify({ when: text, ...(zone ? { zone } : {}) }) })) as { schedules?: unknown; schedule?: Sched };
  takeSchedules(sid, r.schedules);
  const s = r.schedule;
  if (s) page.notice(() => { const w = scheduleWhen(s, lang()); return w.repeat ? t("sched.addedRepeat", { repeat: t(w.repeat.key, w.repeat.params), next: w.next }) : t("sched.added", { next: w.next }); }, "info");
  return r;
}

/**
 * Open session `id`'s scheduled messages (the open one's from its state, another's fetched first: GET /state); `card`
 * (Stage 5.6l: a line of the session's incoming sheet): that schedule's card focused instead of the quick add.
 */
export async function openSchedules(id: string, card?: string): Promise<void> {
  id = String(id);
  let items: Sched[] = [];
  const last = lastState();
  if (id === current() && last) items = last.schedules || [];
  else {
    try { items = ((await api(`/api/sessions/${id}/state`)) as { schedules?: Sched[] }).schedules || []; }
    catch (err) { if (!loggedOut(err)) page.notice(() => t("ctx.loadFailed", { error: errText(err) })); return; }
  }
  focus.next = card && items.some((s) => String(s.id) === String(card)) ? `#sch-list [data-sch-edit="${CSS.escape(String(card))}"]` : "#sch-quick-text";
  const fresh = { sid: id, items, edit: null, msg: null, quick: "", adding: false };
  if (!openSheet(sch, fresh)) sch.setState(fresh);
}
/** It closes; `refocus`: the focus back to where it was opened from. */
export function closeSchedules(refocus = false): void { closeSheet(sch, refocus, { edit: null }); }
/** The editor ends; the focus on its card (or New). */
export function schEditEnd(focusId?: string): void {
  sch.setState({ edit: null });
  focus.next = focusId ? `#sch-list [data-sch-edit="${CSS.escape(focusId)}"]` : "#sch-new";
}
