// Row status, tab title and favicon (Stage 2.5c; React side since Stage 8.5f, was app.js seeOpen / syncRowStates /
// syncTab / syncOwnRow). The list rows carry busy / endedAt (src/activity.ts); every open session stream's `sessions`
// events patch them in place (web/core/list.ts applyActivity), and the open session's own state patches its row first
// (syncOwnRow, state 90). The seen marks (lib readSeen / markSeen, localStorage; the list store's seen / since /
// marked) say which finished runs this browser has looked at: the open session is seen while the tab is visible and
// settings does not cover it (seeOpen), so a run that ends while the tab is hidden (or in another session) leaves a mark
// on its row (List.tsx draws it from the store), "(N)" in the tab title and a dot on the favicon (syncTab: after each
// change of the list store, and when the header's title changed: app.js syncHeader calls it).
import { pageList } from "../../core/list.ts";
import { page } from "../../core/page-ref.ts";
import { stores } from "../../core/store.ts";
import { pageTopbarOf } from "../../core/topbar.ts";
import { activityCounts, faviconFor, tabTitle } from "../../lib/core-sessions.ts";


/** The open session's last run seen (it ended while the tab shows it). Whether a mark moved. Not while this tab deletes
 * it (Stage 11.7j): a run end heard before its `gone` would POST /seen to a session the server no longer has (404). */
export function seeOpen(): boolean {
  const sid = stores().session.getState().sid;
  if (!sid || sid === page.deletingNow() || document.hidden || stores().ui.getState().page === "settings") return false; // (settings covers the session)
  let moved = false;
  for (const r of pageList().knownSessions() as any[]) if (r.id === sid && typeof r.endedAt === "number") moved = pageList().markSeen(sid, r.endedAt) || moved;
  return moved;
}

/** The tab title ("(N) ● title": the header's, piayn with none open) and the favicon's dot, from the rows as they are now. */
export function syncTab(): void {
  const l = stores().list.getState(), sid = stores().session.getState().sid;
  const counts = activityCounts(pageList().knownSessions(), l.seen, l.since, l.marked);
  // (Stage 8.7j) the header's title from the top bar's store (React draws #title later than this runs)
  const shown = pageTopbarOf()?.title() ?? document.getElementById("title")?.textContent ?? "";
  const title: string = tabTitle(sid ? shown : "", counts);
  if (document.title !== title) document.title = title;
  const href: string = faviconFor(counts), link = document.getElementById("favicon");
  if (link && link.getAttribute("href") !== href) link.setAttribute("href", href);
}

/** The seen marks, then the tab's title and favicon (a session opened: sessionOpen 70; the tab shown again; another tab's marks). */
export function syncRowStates(): void {
  seeOpen();
  syncTab();
}

/** The open session's live state (state 90): its row works exactly while the state says so (before the `sessions` event lands). */
export function syncOwnRow(state: { busy?: unknown; compacting?: unknown } | null): void {
  if (!state) return;
  const b = !!state.busy || !!state.compacting, sid = stores().session.getState().sid;
  let changed = false;
  for (const r of pageList().knownSessions() as any[]) if (r.id === sid && !!r.busy !== b) { if (b) r.busy = true; else delete r.busy; changed = true; }
  if (changed) { pageList().touch(); syncRowStates(); }
}

let queued = false;
/** After a change of the list store (rows touched, marks moved): the tab's title and favicon, once per task. */
export function tabSoon(): void {
  if (queued) return;
  queued = true;
  queueMicrotask(() => { queued = false; syncTab(); });
}

/** Another tab of this browser looked at a session (or the storage was cleared): its marks, read again. */
export function onStorage(e: { key: string | null }): void {
  if (e.key === null || e.key.startsWith("piayn.seen") || e.key.startsWith("piayn.unread.")) { pageList().readMarks(); syncRowStates(); }
}
