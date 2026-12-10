// (Stage 11.3d, D570; the sidebar mock's option B) A lead's team, opened from its row's state squares
// (List.tsx TeamButton): on a wide screen a popover beside the sidebar (#team-pop: a box of its own, as the menus' —
// Esc, a click outside, Back and the page's overlay occasions close it, the focus back on the squares), on a phone (below
// 900 px, the drawer's width) a bottom sheet (#team-sheet: web/core/sheet.tsx Sheet — its layer, Esc, the backdrop).
// The frames are here (the first chunk: the e2e and the keys find them by id); what they show (./TeamPop.tsx: the lead,
// its members by state, "Show members in the list", "Open the Agents group") is a lazy chunk with its rules
// (withCss("sidebar")), fetched at the first idle after boot. The popover shows once that body drew.
import { createElement, useSyncExternalStore, type ReactNode } from "react";
import { createStore } from "zustand/vanilla";
import { afterBoot } from "../../core/after-boot.ts";
import { chunk } from "../../core/chunk.ts";
import { withCss } from "../../core/css.ts";
import { page } from "../../core/page-ref.ts";
import { closeSheet, openSheet, Sheet, sheetClosed, type SheetState } from "../../core/sheet.tsx";
import { useStore } from "../../core/store.ts";

export type TeamState = SheetState & { lead: string | null; pop: boolean };
/** The open team: its lead, and whether it shows as the popover (else the sheet). */
export const teamStore = createStore<TeamState>(() => ({ ...sheetClosed(), lead: null, pop: false }));
const phone = () => typeof matchMedia === "function" && matchMedia("(max-width: 899px)").matches;

type Body = typeof import("./TeamPop.tsx");
let body: Body | null = null, loading: Promise<Body> | null = null;
const seen = new Set<() => void>();
/** The body's chunk, asked for once. */
export const teamChunk = (): Promise<Body> => (loading ??= chunk(withCss("sidebar", import("./TeamPop.tsx"))).then((m) => { body = m; for (const f of seen) f(); return m; }));
afterBoot(teamChunk);
const useBody = () => useSyncExternalStore((f) => { seen.add(f); return () => seen.delete(f); }, () => body);

/** Opens lead `lead`'s team from its squares `button` (open on it already: closes it). */
export function openTeam(lead: string, button: HTMLElement): void {
  const s = teamStore.getState();
  if (s.open && s.lead === lead) { closeTeam(true); return; }
  if (s.open) closeTeam(false);
  void teamChunk();
  if (phone()) { openSheet(teamStore, { lead, pop: false }); return; }
  page.closeOverlays("open:overlay");
  teamStore.setState({ open: true, lead, pop: true, opener: button, refocus: false });
}
/** Closes it; `refocus`: the focus back on the squares it was opened from. */
export function closeTeam(refocus = false): void {
  const s = teamStore.getState();
  if (!s.open) return;
  if (!s.pop) { closeSheet(teamStore, refocus); return; }
  teamStore.setState({ open: false, refocus });
  const by = s.opener;
  if (refocus && by instanceof HTMLElement && by.isConnected) by.focus();
}

const CLOSED = sheetClosed();

/** The popover's box (wide screens): its behavior (the layer, its place, Esc, a click outside) comes with the body's chunk (TeamPop.tsx PopInside). */
function Pop({ s }: { s: TeamState }): ReactNode {
  const m = useBody();
  const shown = s.open && s.pop && !!s.lead && !!m;
  return <div id="team-pop" className="team-pop" role="dialog" aria-labelledby="team-title" hidden={!shown}>
    {shown ? createElement(m!.PopInside, { lead: s.lead!, opener: s.opener, close: closeTeam }) : null}
  </div>;
}

/** The sheet's inside once the body's chunk is here. */
function SheetBody({ lead }: { lead: string }): ReactNode {
  const m = useBody();
  return m ? createElement(m.TeamBody, { lead, close: closeTeam }) : null;
}

/** Both frames (a part of place "layers"). */
export function TeamLayer(): ReactNode {
  const s = useStore(teamStore, (x) => x);
  const sheet = s.pop ? CLOSED : s;
  return <>
    <Sheet id="team-sheet" box="team-sheet" panel="team-sheet-panel" tag="div" title="team-title" layer="team" state={sheet}
      onBack={() => closeTeam(true)} onBackdrop={() => closeTeam(true)}>
      {s.lead ? <SheetBody lead={s.lead} /> : null}
    </Sheet>
    <Pop s={s} />
  </>;
}
