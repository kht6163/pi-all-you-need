// Plan progress's data side (Stage 5.2d, D274; 5.9c, D324; React since Stage 8.6h: was public/app.d/progress.js): the
// work chip's popover open or not, and the list rows' "3/7": the open session's own row follows its state at once, the
// `sessions` event patches the rows' numbers in place (no list rebuild beyond the rows that changed), and the numbers a
// row took from an event are kept as a row patch too (web/core/list.ts heard, as titles and tags, D243): a list the
// server made before them and taken after gets them again instead of losing the row's mark until the next event.
import { createStore } from "zustand/vanilla";
import { page } from "../../core/page-ref.ts";
import { pageList } from "../../core/list.ts";
import { stores } from "../../core/store.ts";
import { applyProgress, progressOf } from "../../lib/progress.ts";

/** The popover open or not; (Stage 9.9a, D464) where it is drawn — the overview's box for it while the overview shows
 *  ([host], else beside the chip) — and the button that opened it there ([opener]: the focus goes back to it). */
export const progUi = createStore<{ open: boolean; host?: HTMLElement | null; opener?: HTMLElement | null }>(() => ({ open: false }));

/** The drawn rows of `ids` take their numbers as the rows hold them now (the list draws the rows whose session changed). */
function progRows(ids: Set<string> | undefined): void {
  if (ids && ids.size) page.renderSessions();
}
/** A patch only when the numbers changed (every `sessions` event carries the recent ones; a state comes with each piece). */
const heard: Record<"event" | "state", string> = { event: "", state: "" };
function heardRows(ev: any, from: "event" | "state"): void {
  const got = ev && ev.progress && typeof ev.progress === "object" ? JSON.stringify(ev.progress) : "";
  if (!got || got === heard[from]) return;
  heard[from] = got;
  pageList().heard((rows: any[]) => { applyProgress(rows, ev); });
}
/** The open session's live state (hook state 42): its own row's numbers patched. */
export function progState(state: any): void {
  const sid = stores().session.getState().sid;
  if (!sid) return;
  const p = progressOf(state);
  const ev = { progress: { [sid]: p ? (p.now && !p.nowBlocked ? [p.done, p.total, p.blocked || 0, p.now] : [p.done, p.total, p.blocked || 0]) : 0 } };
  heardRows(ev, "state");
  progRows(applyProgress(pageList().knownSessions().filter((r: any) => r && r.id === sid), ev));
}
/** A `sessions` event (SSE 162, after the row status's 10): the rows' numbers. */
export function onProgressActivity(ev: { data: unknown }): void {
  try {
    const data = JSON.parse(String(ev.data));
    heardRows(data, "event");
    progRows(applyProgress(pageList().knownSessions(), data));
  } catch {}
}
