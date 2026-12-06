// Running now's first-chunk parts (Stage 8.4b): the sidebar's button (#rn-btn: its count, the listed sessions at work)
// and the modal's frame (D418's Sheet, #rn-board: always in the page, hidden while closed; data-tab the tab shown,
// data-fresh an answer since it opened). What it shows (Body.tsx) is a lazy chunk; the frame shows once that chunk is
// there (the first opening fetches it), so a step or a part that sees #rn-board shown finds its tabs and panes in it.
import { useEffect, useState, type ComponentType } from "react";
import { page } from "../../core/page-ref.ts";
import { useT } from "../../core/i18n.ts";
import { Sheet } from "../../core/sheet.tsx";
import { useStore } from "../../core/store.ts";
import { Icon } from "../../ui/controls.tsx";
import { bvStore, closeRunning, openRunning, rnStore, showBoardView } from "./store.ts";
import { withCss } from "../../core/css.ts";
import { chunk } from "../../core/chunk.ts";
import { lazyPart } from "../../core/lazy-part.tsx";

// (Stage 10.0c, D470) the board view: its body and the sidebar's filter are a lazy chunk (with running.css)
const BvView = lazyPart(() => withCss("running", import("./BoardView.tsx")).then((m) => m.BoardView));
const BvFilter = lazyPart(() => withCss("running", import("./BoardView.tsx")).then((m) => m.BoardFilter));

/** The sidebar's "List | Board" (place side.toggle); on the board, the sidebar's filter under it. */
export function BoardToggle() {
  const t = useT();
  const on = useStore(bvStore, (s) => s.on);
  const tab = (id: string, board: boolean, label: string) => (
    <button className="bv-tab" id={id} type="button" role="tab" aria-selected={String(on === board) as "true" | "false"} onClick={() => showBoardView(board)}>{label}</button>
  );
  return (
    <>
      <div className="bv-tog" role="tablist" aria-label={t("board.view")}>{tab("bv-list", false, t("board.list"))}{tab("bv-board", true, t("board.title"))}</div>
      {on ? <BvFilter /> : null}
    </>
  );
}
/** The board itself (place main.board), only while it is chosen. */
export function BoardSlot() {
  return useStore(bvStore, (s) => s.on) ? <BvView /> : null;
}

/** The sidebar's way in, beside its close button. */
export function RnButton() {
  const t = useT();
  const n = useStore(rnStore, (s) => s.count);
  const label = n ? t("rn.openCount", { count: n }) : t("rn.open");
  return (
    <button className="icon-btn rn-btn" id="rn-btn" type="button" aria-haspopup="dialog" aria-label={label} title={label} onClick={() => { page.leaveSettings(); openRunning(); }}>
      <Icon name="activity" />
      <span className="rn-btn-count" id="rn-btn-count" hidden={n === 0} aria-hidden="true">{String(n)}</span>
    </button>
  );
}

let Body: ComponentType | null = null;
const load = (): Promise<void> => chunk(withCss("running", import("./Body.tsx"))).then((m) => { Body = m.default; });
// Tab stays in the panel: the shown tab's stops (the tab not chosen is out of the Tab order: the arrows reach it)
const STOPS = ':is(button:not([disabled]), a[href], input:not([disabled])):not([tabindex="-1"])';

export function RunningSheet() {
  const s = useStore(rnStore, (x) => x);
  const [, loaded] = useState(0);
  useEffect(() => { if (s.open && !Body) void load().then(() => loaded((n) => n + 1)); }, [s.open]);
  const B = Body;
  return (
    <Sheet
      id="rn-board" box="rn-board" panel="rn-panel" title="rn-title" layer="running-now" state={B ? s : { ...s, open: false }} stops={STOPS}
      data={{ tab: s.open && s.tab ? s.tab : undefined, fresh: s.open ? (s.fresh ? "1" : "0") : undefined }}
      onBack={() => closeRunning(true)} onBackdrop={() => closeRunning(true)}
    >
      {B ? <B /> : null}
    </Sheet>
  );
}
