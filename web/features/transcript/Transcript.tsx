// The log (Stage 8.6d; design 8.5 §4.3 T1): the open session's items as keyed rows in #col (this root's own element),
// the loaded earlier ones in #hist (a portal), "Load earlier messages" above them. One <Transcript> per open session
// (key = its id): another session starts from an empty log. It draws the session store's `drawn` state (app.js render:
// SESSION.take, then drawNow: synchronous) — only the rows whose signature changed draw again (rows.tsx).
//   A row's signature: the locale, the local day (message times say "8:05" today and "yesterday at 8:05" after
// midnight) and the item's JSON. A thinking item carries whether it shows open (it folds when the answer starts); the
// working row ("thinking live", what the agent does and for how long) goes before the queued bubbles (they wait for the
// work it stands for: summarize puts queued items last; Stage 9.9q: only a queued write's — a queued message is its
// composer chip, shown.ts leaves it out); tool calls in a row fold under one group line (Stage 2.5h).
import { createElement, Fragment, useEffect, useLayoutEffect, useMemo, type ReactNode } from "react";
import { t, useLocale } from "../../core/i18n.ts";
import { stores, useStore } from "../../core/store.ts";
import { earlierNext, fillEarlierGap, gapFailed, useGapRetry } from "./earlier.ts";
import { json, KeyedRows, type Row } from "./rows.tsx";
import { liveShown, withOpen } from "./shown.ts";
import { transcriptStore } from "./store.ts";
import { itemView, NoteView } from "./items.tsx";
import { transcriptView } from "./views.ts";
import { earlierView } from "../../lib/core-sessions.ts";
import { groupItems } from "../../lib/core-tools.ts";

/** An item's React view: a basic type's (items.tsx), a feature's (registerTranscriptView), or — a type nobody
 * registered — one quiet line with its text, as a note. */
export const views = (item: any) => itemView(item) ?? transcriptView(item.type) ?? NoteView; // (and a session preview's, Stage 11.3j)

// (RV6 #1) An item's JSON once per object (rows.tsx json). A group is new each state: its members' JSON, from theirs.
const itemSig = (it: any): string => (it.type === "group" ? `${it.live}|${it.recent}|${it.memberKeys.join(" ")}|${it.members.map(json).join(",")}` : json(it));
const sign = (loc: string, items: any[], keys: string[]): Row[] => keys.map((key, i) => ({ key, item: items[i], sig: loc + itemSig(items[i]) }));

/** The open session's live rows (render's items: thinking open, the working row, the groups). */
export function liveRows(state: any, o: { compacting: boolean; liveActive: boolean; loc: string }): Row[] {
  // the working row's signature: what it shows apart from the ticking seconds (the tick refills those)
  const shown = liveShown(state, { compacting: o.compacting, active: o.liveActive, retry: state?.live?.retry ?? null, startedAt: state?.live?.startedAt ?? null });
  return sign(o.loc, shown.items, shown.keys);
}

/**
 * The loaded earlier rows (earlierView leaves out the live entries; earlier turns are folded unless opened). `gap` (Stage
 * 13.2h): items between them and the live ones could not be fetched yet: a line says so.
 */
export function histRows(earlier: any[], live: any[], loc: string, gap = false): { rows: Row[]; count: number } {
  if (!earlier.length) return { rows: [], count: 0 };
  const v = earlierView(earlier, live);
  const items = v.items.map((it: any) => (it.type === "thinking" ? withOpen(it, false) : it));
  const shown = groupItems(items, v.keys, { recent: false });
  const rows = sign(loc, shown.items, shown.keys);
  if (gap) rows.push(...sign(loc, [{ type: "note", text: t("log.earlierGap") }], ["h:gap"]));
  return { rows, count: items.length };
}

/**
 * (was app.js syncDayTimer, Stage 8.6k) The log drawn again just after the next local midnight while it shows a state,
 * so message times move to "yesterday" (a row's signature carries the day).
 */
function useNewDay(on: boolean, day: string): void {
  useEffect(() => {
    if (!on) return;
    const next = new Date();
    next.setHours(24, 0, 1, 0);
    const timer = setTimeout(() => transcriptStore.setState((s) => ({ rev: s.rev + 1 })), next.getTime() - Date.now());
    return () => clearTimeout(timer);
  }, [on, day]);
}

function Transcript({ col }: { col: HTMLElement }): ReactNode {
  const S = stores().session;
  const drawn = useStore(S, (s) => s.drawn);
  const cached = useStore(S, (s) => s.cached);
  const compacting = useStore(S, (s) => s.compacting);
  const liveActive = useStore(S, (s) => s.liveActive);
  const earlier = useStore(S, (s) => s.earlier);
  useStore(transcriptStore, (s) => s.rev); // (a draw of the same state: a language switch, a new day)
  const day = new Date().toDateString();
  const loc = useLocale() + day;
  useNewDay(!!drawn, day);
  const rows = liveRows(drawn, { compacting, liveActive, loc });
  // the earlier part follows the live state only (a device copy draws the log alone, as before)
  const live: any[] = !cached && drawn ? drawn.items : [];
  // (Stage 5.3j, review fe-perf §1) drawn again only when the loaded items, the live entries among them or the locale
  // and day change: a streaming tick skips it (3,000 loaded items signed on each state cost several ms a tick)
  const ids = useMemo(() => new Set(earlier.items.map((it: any) => it.entryId).filter((id: unknown) => typeof id === "number")), [earlier.items]);
  const shared = ids.size ? live.filter((it) => ids.has(it.entryId)).map((it) => it.entryId).join(",") : "";
  const gapped = gapFailed(live, earlier);
  useGapRetry(live, earlier);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const hist = useMemo(() => histRows(earlier.items, live, loc, gapped), [earlier.items, shared, loc, gapped]);
  const histEl = document.getElementById("hist");
  // the button and the gap, after the rows are in (was app.js syncEarlier, state 10)
  useLayoutEffect(() => {
    if (cached) return;
    const { gap, more } = earlierNext(drawn, live, earlier);
    if (gap !== undefined) void fillEarlierGap(gap);
    const btn = document.getElementById("earlier-btn") as HTMLButtonElement | null;
    if (btn) {
      btn.hidden = !more;
      btn.disabled = earlier.loading;
      const label = btn.querySelector("span");
      if (label) label.textContent = t(earlier.loading ? "log.loadingEarlier" : "log.loadEarlier");
    }
    const box = document.getElementById("earlier");
    if (box) box.hidden = !more && !hist.count;
  });
  return createElement(Fragment, null,
    createElement(KeyedRows, { container: col, rows, views }),
    histEl ? createElement(KeyedRows, { container: histEl, rows: hist.rows, views }) : null);
}

/** The root in #col: one Transcript per open session. */
export function TranscriptHost({ col }: { col: HTMLElement }): ReactNode {
  const sid = useStore(stores().session, (s) => s.sid);
  return createElement(Transcript, { key: sid ?? "", col });
}
