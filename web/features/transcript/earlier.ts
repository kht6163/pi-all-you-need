// The earlier messages (Stage 2.3d; adapted from pi-pocket (MIT) transcript.js History; React host since Stage 8.6d):
// the state holds the newest 400 items of the view, which starts at the last compaction or reset (state.earlier: there
// is more). "Load earlier messages" at the top pages back through GET /history?before=<oldest entryId shown> into #hist,
// above #col, keyed "h:..." (PiaynLib.earlierView), keeping the reading position. anchor: the live list's oldest entry
// when the loaded items end; when the live window moves past it (new items, a compaction) the dropped items are fetched
// back (PiaynLib.mergeEarlier; a line stands for them once that failed), or the loaded ones are dropped if they are too many.
// The loaded items are the session store's `earlier` (a new object on each change); Transcript.tsx draws them.
import { useEffect, useReducer } from "react";
import { flushSync } from "react-dom";
import { api } from "../../core/api.ts";
import { page } from "../../core/page-ref.ts";
import { t } from "../../core/i18n.ts";
import { masking, maskRev } from "../../core/masking.ts";
import { earlierInitial, stores, type EarlierState } from "../../core/store.ts";
import { landLog, syncJump } from "./scroll.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { mergeEarlier, oldestEntryId } from "../../lib/core-sessions.ts";


const S = () => stores().session.getState();
const get = (path: string) => api(path) as Promise<any>;
const errText = (err: any) => requestErrorText(err.code, err.message, err.params);

/**
 * (Stage 11.3j, D574) Where an earlier part lives: the open session's (#log, #hist and #col, the session store's
 * `earlier`: mainBox) or a session preview's (web/features/peek Body.tsx). `fresh`: still the log it was asked for;
 * `set`: a change drawn before it returns (`later`: not flushed — from inside a draw), null: the loaded items dropped;
 * `live`: the live items; `rows`: the drawn rows, top first; `kept`: those of the live items; `land`: a scroll that
 * lands (landLog); `after`: once a gap was filled (the Jump to latest button).
 */
export type EarlierBox = {
  sid: string | null; fresh(): boolean; get(): EarlierState; set(p: Partial<EarlierState> | null, later?: boolean): void;
  live(): any[]; log(): HTMLElement; rows(): Element[]; kept(): Element[]; stick(): boolean; land(f: (l: HTMLElement) => void): void; after(): void;
};
const kids = (id: string) => [...(document.getElementById(id)?.children ?? [])];
function mainBox(): EarlierBox {
  const { sid, gen } = S();
  return {
    sid, fresh: () => S().gen === gen && S().earlier.sid === sid, get: () => S().earlier,
    set: (p, later) => { const f = () => stores().session.setState({ earlier: p ? { ...S().earlier, ...p } : earlierInitial(S().earlier.sid) }); if (later) f(); else flushSync(f); },
    live: () => (S().state ? S().state.items : []), log: () => document.getElementById("log") as HTMLElement, rows: () => [...kids("hist"), ...kids("col")], kept: () => kids("col"),
    stick: () => S().stick, land: landLog, after: syncJump,
  };
}

type Mark = { n: Element | null; at: number; keep: number };
/**
 * (Stage 8.6b, D425) The place read before items come above it (Load earlier, a gap filled): the first item whose end is
 * below the log's top and how far its top is from the log's, or null (an empty log).
 */
export function readingMark(l: HTMLElement, rows: Element[]): Mark {
  const top = l.getBoundingClientRect().top;
  for (const n of rows) { const r = n.getBoundingClientRect(); if (r.bottom > top) return { n, at: r.top - top, keep: l.scrollHeight - l.scrollTop }; }
  return { n: null, at: 0, keep: l.scrollHeight - l.scrollTop };
}
/**
 * That item back at its place once the new items are in. Every item drawn for it (landLog: the items off screen have
 * only estimated heights, content-visibility, web/styles/shell.css; those just put above were drawn a frame later and moved the
 * place read, with a short first window, Stage 8.6b); an item gone meanwhile: the distance from the bottom, as before.
 */
export function keepMark(mark: Mark, land: EarlierBox["land"]): void {
  land((x) => {
    if (mark.n && mark.n.isConnected) x.scrollTop += mark.n.getBoundingClientRect().top - x.getBoundingClientRect().top - mark.at;
    else x.scrollTop = x.scrollHeight - mark.keep;
  });
}

/** The "Load earlier messages" button: one more page above the oldest item shown, the reading position kept. */
export const loadEarlier = (): Promise<void> => loadEarlierIn(mainBox());
export async function loadEarlierIn(b: EarlierBox): Promise<void> {
  const sid = b.sid, e = b.get();
  if (!sid || e.sid !== sid || e.loading) return;
  const before = oldestEntryId([...e.items, ...b.live()]);
  if (before === undefined) return;
  const rev = maskRev(); // (Stage 13.0k) another one once the answer is here: masked as before, dropped
  b.set({ loading: true });
  try {
    const r = await get(`/api/sessions/${sid}/history?before=${before}`);
    if (!b.fresh() || !b.get().loading || rev !== maskRev()) return; // another session opened meanwhile (or this one again: Stage 8.6a), or the masking switch changed
    const mark = readingMark(b.log(), b.rows()); // the reading position (Stage 8.6b: an item and its place)
    const now = b.get();
    b.set({
      anchor: now.anchor ?? before, // (the live list's oldest as asked: it may have moved on meanwhile, a gap to fill)
      items: [...(Array.isArray(r.items) ? r.items : []), ...now.items], hasMore: !!r.hasMore, loading: false,
    });
    keepMark(mark, b.land);
  } catch (err) {
    if (b.fresh()) page.notice(() => t("log.loadEarlierFailed", { error: errText(err) }));
  } finally {
    if (b.get().sid === sid && b.get().loading && rev === maskRev()) b.set({ loading: false });
  }
}

/**
 * `event: masking` (Stage 13.0i): the server's "secret-masking" switch changed. The earlier messages loaded before are as
 * they were masked then: dropped ("Load earlier messages" asks again), and the session list is asked for again. (Stage
 * 13.0k) So are the texts other parts asked for by themselves (web/core/masking.ts), and the reading position is kept.
 */
export function maskingChanged(): void {
  dropEarlier(mainBox(), () => masking.setState((s) => ({ rev: s.rev + 1 })));
  page.refreshSessions().catch(() => {});
}
/**
 * (Stage 13.0k) The loaded items of `b` dropped (`more`: what else goes with them), what is read kept in its place, or the
 * end when following: browsers without scroll anchoring (iOS Safari) would jump by the height that went. The place is a
 * live item's, as only those stay: the first one on screen; with none on screen (a loaded item was read) the first of
 * all comes to the top, below the bar over the log (its scroll padding). Nothing moved: no scroll.
 */
export function dropEarlier(b: EarlierBox, more: () => void = () => {}): void {
  const l = b.log(), had = b.get().items.length > 0, end = b.stick();
  const mark = l && b.sid && !end ? readingMark(l, b.kept()) : null;
  more();
  b.set(null);
  if (end) { if (l && had) l.scrollTop = l.scrollHeight; return; }
  if (!mark?.n) return;
  if (mark.at >= l.clientHeight) mark.at = parseFloat(getComputedStyle(l).scrollPaddingTop) || 0;
  if (Math.abs(mark.n.getBoundingClientRect().top - l.getBoundingClientRect().top - mark.at) >= 1) keepMark(mark, b.land);
}

/** How long after a gap's request failed the next one goes: twice as long each time, up to a minute. */
const GAP_RETRY_MS = 5000, GAP_RETRY_MAX_MS = 60000;
/**
 * The live window moved past the loaded items' anchor (`liveMin`, the live list's oldest entry, is newer): the items in
 * between are fetched back, or the loaded ones dropped. Called from the log's draw (no flush for its first change).
 * (Stage 13.2h) Mostly a few items: a short page first, the longest only when that one does not reach the loaded ones. A
 * request that failed drops nothing: the gap stays, a line in the log says so (gapFailed), and it is asked again after a
 * wait (useGapRetry).
 */
export const fillEarlierGap = (liveMin: number): Promise<void> => fillGapIn(mainBox(), liveMin);
export async function fillGapIn(b: EarlierBox, liveMin: number): Promise<void> {
  const { sid, anchor } = b.get(), rev = maskRev();
  b.set({ loading: true }, true);
  const moved = () => b.get().sid !== sid || b.get().anchor !== anchor || rev !== maskRev();
  let m: ReturnType<typeof mergeEarlier> = null;
  try {
    for (const limit of [60, 400]) {
      const page = await get(`/api/sessions/${sid}/history?before=${liveMin}&limit=${limit}`);
      if (moved()) return;
      m = mergeEarlier(b.get().items, anchor, liveMin, page);
      if (m) break;
    }
  } catch {
    const fails = b.get().fails ?? 0;
    if (!moved()) b.set({ loading: false, retryAt: Date.now() + Math.min(GAP_RETRY_MS * 2 ** fails, GAP_RETRY_MAX_MS), fails: fails + 1 });
    return;
  }
  // items appear (or go) above what is read: keep the reading position like loadEarlier, or the end when following
  // (browsers without scroll anchoring, iOS Safari, would jump by their height)
  const l = b.log(), mark = b.stick() ? null : readingMark(l, b.rows());
  b.set(m ? { items: m.items, anchor: m.anchor, loading: false, retryAt: undefined, fails: undefined } : null);
  if (b.stick()) l.scrollTop = l.scrollHeight; else keepMark(mark!, b.land);
  b.after();
}

/** The live list's oldest entry when it is newer than the loaded items' anchor: the items between are in neither. */
export function earlierGap(live: any[], e: EarlierState): number | undefined {
  if (!e.items.length || e.anchor === undefined) return undefined;
  const liveMin = oldestEntryId(live);
  return liveMin !== undefined && liveMin > e.anchor ? liveMin : undefined;
}

/** (Stage 13.2s) Whether the log says items are missing: once a request for them failed, not while the first is on its way. */
export const gapFailed = (live: any[], e: EarlierState): boolean => !!e.fails && earlierGap(live, e) !== undefined;

/**
 * (Stage 13.2s) A gap that waits (its request failed, or the tab was hidden) is asked for without a new state too: the
 * log that calls this is drawn again when its wait is over and the tab shows (one timer, a little late: never
 * before retryAt; earlierNext then gives the gap).
 */
export function useGapRetry(live: any[], e: EarlierState): void {
  const [, draw] = useReducer((n: number) => n + 1, 0);
  const at = e.loading || earlierGap(live, e) === undefined ? undefined : e.retryAt ?? 0;
  useEffect(() => {
    if (at === undefined) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = () => {
      clearTimeout(timer);
      if (!document.hidden) timer = setTimeout(draw, Math.max(0, at - Date.now()) + 20);
    };
    arm();
    document.addEventListener("visibilitychange", arm);
    return () => { clearTimeout(timer); document.removeEventListener("visibilitychange", arm); };
  }, [at]);
}

/**
 * What the earlier part needs after a draw of `drawn` (live items `live`): the gap to fill (the live list's oldest entry,
 * newer than the loaded items' anchor) and whether "Load earlier messages" shows — before anything is loaded while the
 * state says there is more, after while the server said so.
 */
export function earlierNext(drawn: any, live: any[], e: EarlierState): { gap: number | undefined; more: boolean } {
  const liveMin = oldestEntryId(live);
  const gap = e.loading || document.hidden || Date.now() < (e.retryAt ?? 0) ? undefined : earlierGap(live, e);
  return { gap, more: liveMin !== undefined && (e.items.length ? e.hasMore : !!(drawn && drawn.earlier)) };
}
