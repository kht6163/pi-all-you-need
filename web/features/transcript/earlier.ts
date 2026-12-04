// The earlier messages (Stage 2.3d; adapted from pi-pocket (MIT) transcript.js History; React host since Stage 8.6d):
// the state holds the newest 400 items of the view, which starts at the last compaction or reset (state.earlier: there
// is more). "Load earlier messages" at the top pages back through GET /history?before=<oldest entryId shown> into #hist,
// above #col, keyed "h:..." (PiaynLib.earlierView), keeping the reading position. anchor: the live list's oldest entry
// when the loaded items end; when the live window moves past it (new items, a compaction) the dropped items are fetched
// back (PiaynLib.mergeEarlier), or the loaded ones are dropped if a gap would remain. The loaded items are the session
// store's `earlier` (a new object on each change); Transcript.tsx draws them.
import { flushSync } from "react-dom";
import { api } from "../../core/api.ts";
import { page } from "../../core/page-ref.ts";
import { t } from "../../core/i18n.ts";
import { earlierInitial, stores, type EarlierState } from "../../core/store.ts";
import { landLog, syncJump } from "./scroll.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { mergeEarlier, oldestEntryId } from "../../lib/core-sessions.ts";

const S = () => stores().session.getState();
const get = (path: string) => api(path) as Promise<any>;
const errText = (err: any) => requestErrorText(err.code, err.message, err.params);
const log = () => document.getElementById("log") as HTMLElement;
/** A change of the loaded items, drawn before it returns (the reading position is measured around it). */
const patch = (p: Partial<EarlierState>) => stores().session.setState({ earlier: { ...S().earlier, ...p } });
const patchNow = (p: Partial<EarlierState>) => flushSync(() => patch(p));

type Mark = { n: Element | null; at: number; keep: number };
/**
 * (Stage 8.6b, D425) The place read before items come above it (Load earlier, a gap filled): the first item whose end is
 * below the log's top and how far its top is from the log's, or null (an empty log).
 */
export function readingMark(l: HTMLElement): Mark {
  const top = l.getBoundingClientRect().top;
  const rows = [...(document.getElementById("hist")?.children ?? []), ...(document.getElementById("col")?.children ?? [])];
  for (const n of rows) { const r = n.getBoundingClientRect(); if (r.bottom > top) return { n, at: r.top - top, keep: l.scrollHeight - l.scrollTop }; }
  return { n: null, at: 0, keep: l.scrollHeight - l.scrollTop };
}
/**
 * That item back at its place once the new items are in. Every item drawn for it (landLog: the items off screen have
 * only estimated heights, content-visibility, web/styles/shell.css; those just put above were drawn a frame later and moved the
 * place read, with a short first window, Stage 8.6b); an item gone meanwhile: the distance from the bottom, as before.
 */
export function keepMark(l: HTMLElement, mark: Mark): void {
  landLog((x) => {
    if (mark.n && mark.n.isConnected) x.scrollTop += mark.n.getBoundingClientRect().top - x.getBoundingClientRect().top - mark.at;
    else x.scrollTop = x.scrollHeight - mark.keep;
  });
}

/** The "Load earlier messages" button: one more page above the oldest item shown, the reading position kept. */
export async function loadEarlier(): Promise<void> {
  const sid = S().sid, gen = S().gen, e = S().earlier;
  if (!sid || e.sid !== sid || e.loading) return;
  const live = S().state ? S().state.items : [];
  const before = oldestEntryId([...e.items, ...live]);
  if (before === undefined) return;
  patchNow({ loading: true });
  try {
    const r = await get(`/api/sessions/${sid}/history?before=${before}`);
    if (S().gen !== gen || S().earlier.sid !== sid) return; // another session opened meanwhile (or this one again: Stage 8.6a)
    const l = log(), mark = readingMark(l); // the reading position (Stage 8.6b: an item and its place)
    const now = S().earlier, state = S().state;
    patchNow({
      anchor: now.anchor === undefined ? oldestEntryId(state ? state.items : live) : now.anchor,
      items: [...(Array.isArray(r.items) ? r.items : []), ...now.items], hasMore: !!r.hasMore, loading: false,
    });
    keepMark(l, mark);
  } catch (err) {
    if (S().sid === sid) page.notice(() => t("log.loadEarlierFailed", { error: errText(err) }));
  } finally {
    if (S().earlier.sid === sid && S().earlier.loading) patchNow({ loading: false });
  }
}

/**
 * The live window moved past the loaded items' anchor (`liveMin`, the live list's oldest entry, is newer): the items in
 * between are fetched back, or the loaded ones dropped. Called from the log's draw (no flush for its first change).
 */
export async function fillEarlierGap(liveMin: number): Promise<void> {
  const { sid, anchor } = S().earlier;
  patch({ loading: true });
  let page = null;
  try { page = await get(`/api/sessions/${sid}/history?before=${liveMin}&limit=400`); } catch { page = null; }
  if (S().earlier.sid !== sid || S().earlier.anchor !== anchor) return;
  // items appear (or go) above what is read: keep the reading position like loadEarlier, or the end when following
  // (browsers without scroll anchoring, iOS Safari, would jump by their height)
  const l = log(), mark = S().stick ? null : readingMark(l);
  const m = page ? mergeEarlier(S().earlier.items, anchor, liveMin, page) : null;
  if (m) patchNow({ items: m.items, anchor: m.anchor, loading: false });
  else flushSync(() => stores().session.setState({ earlier: earlierInitial(sid) }));
  if (S().stick) l.scrollTop = l.scrollHeight; else keepMark(l, mark!);
  syncJump();
}
