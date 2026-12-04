// A session row's right-click / long-press menu (Stage 4.1f, D194; after pi-pocket (MIT) 0.27.0 #193 9148c4a / ab336ff;
// React since Stage 8.5d): a right-click on a sidebar row opens the session menu at the pointer (web/core/menus.ts open
// with `at`); Shift+right-click keeps the browser's own menu, and so does a right-click in the row's rename box. A finger
// (or pen) held still on a row for ROW_PRESS_MS opens it there too, and the tap that ends the press does not open the
// session. The context-menu key or Shift+F10 on a focused row's link opens it under the link. Its opener stays the
// row's ⋯ (Esc / Tab give it the focus back, as for the ⋯ itself).
// The menu's own entries here (sessionMenu 19, 49, 59): Mark unread / Mark read (this browser; cleared when the session
// is opened), Copy link (the session's #id address in this app), Copy folder path (GET /api/sessions/<id>/folder, asked
// when the menu opens, so the copy runs in the click).
import type { KeyboardEvent, MouseEvent, PointerEvent } from "react";
import { pageList } from "../../core/list.ts";
import { page } from "../../core/page-ref.ts";
import { syncRowStates } from "./marks.ts";
import { t } from "../../core/i18n.ts";
import { open } from "../../core/menus.ts";
import { stores } from "../../core/store.ts";
import { api } from "../../core/api.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { rowStatus } from "../../lib/core-sessions.ts";

export const ROW_PRESS_MS = 500, ROW_PRESS_SLOP = 8;
let quiet = false; // a long press or a key opened it: the contextmenu event the same gesture may raise stays quiet (the next pointer down ends it)
const folders = new Map<string, Promise<string>>(); // session id -> the promise of its folder path (asked when its menu opened)
const presses = new WeakMap<Element, { x: number; y: number; timer: ReturnType<typeof setTimeout> }>();

/** The row of session `id` drawn now. */
const rowOf = (id: string): HTMLElement | null => [...document.querySelectorAll<HTMLElement>("#sessions > .s-row")].find((r) => r.dataset.id === id) ?? null;

/** Opens the session menu for row `row` (session `s`) at x, y (`q`: a long press or a key, whose own contextmenu event, if the browser raises one, only stays quiet). */
export function ctxOpen(s: any, row: HTMLElement, x: number, y: number, q = false): void {
  if (!row.isConnected) row = rowOf(s.id) ?? row; // (the list drawn again under a held finger: the session's row now)
  const more = row.querySelector(".s-more");
  if (!more || !row.isConnected) return;
  quiet = q;
  open("session", s, { button: more, at: { x: Math.round(x), y: Math.round(y) } });
}

function cancel(row: Element): void {
  const p = presses.get(row);
  if (p) { clearTimeout(p.timer); presses.delete(row); }
}
const inBox = (e: { target: EventTarget | null }, sel: string) => { const n = e.target as Element | null; return !!(n && n.closest && n.closest(sel)); };

/** The row's handlers: right-click, a long press, the context-menu key (spread on the .s-row). */
export function ctxProps(s: any) {
  return {
    onContextMenu(e: MouseEvent<HTMLElement>) {
      if (e.shiftKey || inBox(e, "input, textarea")) return; // the browser's own menu
      e.preventDefault();
      cancel(e.currentTarget); // (a browser that raises it for a held finger before ROW_PRESS_MS: opened here, not again)
      if (quiet) { quiet = false; return; } // (the long press or the key that raised it opened the menu)
      ctxOpen(s, e.currentTarget, e.clientX, e.clientY);
    },
    onKeyDown(e: KeyboardEvent<HTMLElement>) {
      if (!(e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) || !inBox(e, "a.session")) return;
      e.preventDefault();
      const r = (e.target as Element).getBoundingClientRect();
      ctxOpen(s, e.currentTarget, r.left + Math.min(24, r.width / 2), r.bottom, true);
    },
    onPointerDown(e: PointerEvent<HTMLElement>) {
      const row = e.currentTarget;
      cancel(row);
      delete row.dataset.pressed; // (a press that ended without a click: this tap is a new one)
      if ((e.pointerType !== "touch" && e.pointerType !== "pen") || !e.isPrimary || inBox(e, "input, textarea, .s-more")) return;
      const x = e.clientX, y = e.clientY;
      presses.set(row, { x, y, timer: setTimeout(() => { presses.delete(row); row.dataset.pressed = "1"; ctxOpen(s, row, x, y, true); }, ROW_PRESS_MS) });
    },
    onPointerMove(e: PointerEvent<HTMLElement>) {
      const p = presses.get(e.currentTarget);
      if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > ROW_PRESS_SLOP) cancel(e.currentTarget);
    },
    onPointerUp(e: PointerEvent<HTMLElement>) { cancel(e.currentTarget); },
    onPointerCancel(e: PointerEvent<HTMLElement>) { cancel(e.currentTarget); },
    // the tap that ends a long press does not open the session (capture: before the link's own click)
    onClickCapture(e: MouseEvent<HTMLElement>) {
      const row = e.currentTarget;
      if (row.dataset.pressed !== "1") return;
      delete row.dataset.pressed;
      e.preventDefault();
      e.stopPropagation();
    },
  };
}
if (typeof addEventListener === "function") addEventListener("pointerdown", () => { quiet = false; }, true);

/** The session's address in this app (the page's own, with its #id). */
export const ctxLink = (s: { id: string }) => `${location.origin}${location.pathname}#${s.id}`;
/** Copy `text` and say so (or why not). */
async function ctxCopy(text: string, done: string): Promise<void> {
  let ok = false;
  try { ok = !!(await page.copyText(text)); } catch { ok = false; }
  page.notice(() => (ok ? t(done) : t("sessions.copyFailed", { error: t("code.copyFailed") })), ok ? "info" : undefined);
}
/** The session's folder path (asked once per menu opening; a failure is asked again next time). */
export function ctxFolder(id: string): Promise<string> {
  let p = folders.get(id);
  if (!p) {
    p = api(`/api/sessions/${id}/folder`).then((r) => (typeof (r as { path?: unknown }).path === "string" ? (r as { path: string }).path : ""));
    p.catch(() => folders.delete(id));
    folders.set(id, p);
  }
  return p;
}
async function ctxCopyFolder(s: { id: string }): Promise<void> {
  let path: string;
  try { path = await ctxFolder(s.id); } catch (err) {
    const e = err as Error & { code?: string; params?: Record<string, unknown> };
    page.notice(() => t("sessions.copyFailed", { error: requestErrorText(e.code, e.message, e.params) }));
    return;
  }
  if (!path) { page.notice(() => t("sessions.copyFailed", { error: t("code.copyFailed") })); return; }
  await ctxCopy(path, "sessions.pathCopied");
}
/** Unread now (a finished run not seen, or marked by hand): the menu offers Mark read. rowStatus, not rowMark (Stage
 * 4.6e, D216): the marks are about the session's own answer, which its linked sessions at work do not change. */
export function ctxUnread(s: { id: string }): boolean {
  const l = stores().list.getState(), row = pageList().knownSessions().find((r) => r.id === s.id) ?? s;
  return rowStatus(row, l.seen, l.since, l.marked) === "unread";
}
/** Mark session `s` unread (by hand) or read (its last run seen and the hand mark gone). */
export function ctxSetUnread(s: { id: string }, on: boolean): void {
  const list = pageList();
  if (on) list.markUnread(s.id, true);
  else {
    list.markUnread(s.id, false);
    const r = list.knownSessions().find((x) => x.id === s.id) as { endedAt?: unknown } | undefined;
    if (r && typeof r.endedAt === "number") list.markSeen(s.id, r.endedAt);
  }
  syncRowStates(); // (the tab title and favicon; the rows and the Priority view follow the store)
}
type Menu = { item: (o: object) => void };
/** sessionMenu 19: Mark unread / Mark read (a card's ⋯ — no list row — has none). */
export const ctxUnreadEntry = (menu: Menu, s: any) => menu.item({ act: "unread", icon: ctxUnread(s) ? "eye" : "eye-off", text: t(ctxUnread(s) ? "menu.markRead" : "menu.markUnread"), hidden: !!s.rowless, run: (x: any) => ctxSetUnread(x, !ctxUnread(x)) });
/** sessionMenu 49: Copy link. */
export const ctxLinkEntry = (menu: Menu) => menu.item({ act: "copy-link", icon: "link", label: "menu.copyLink", run: (s: any) => ctxCopy(ctxLink(s), "sessions.linkCopied") });
/** sessionMenu 59: Copy folder path (asked now: the copy runs in the click). */
export const ctxPathEntry = (menu: Menu, s: any) => { folders.delete(s.id); ctxFolder(s.id).catch(() => {}); menu.item({ act: "copy-path", icon: "copy", label: "menu.copyPath", run: (x: any) => ctxCopyFolder(x) }); };
