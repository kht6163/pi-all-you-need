// A queued message's own part (Stage 3.8c, D146; React since Stage 8.6g: was app.js fillUser's queued block and
// queuedActions...queuedAct): its mode, and for a message that can move (an id, steer / followUp) the "…" that opens the
// row under it (or a tap on its bubble, not a text selection), and × (cancel sending it). The row: Edit (4.1g, D195),
// Steer now / Move to queue, Interrupt (asks once more within 4 s). In flight its buttons are aria-disabled, not
// disabled (the focus stays). Esc in the row closes it, the focus back on its "…" (before the composer's Esc-Esc stop,
// which skips a handled Esc). No overlay: the row is part of the bubble. The log's user row draws it (web/features/
// transcript items.tsx UserView, Stage 8.6l: was app.js fillUser + bridgeCall("queuedPart")) after the bubble; a new
// state keeps the same nodes, so a focused control keeps the focus.
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { flushSync } from "react-dom";
import { useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { Icon } from "../../ui/controls.tsx";
import { queuedAct, queueUi, toggleQueued, withdraw } from "./store.ts";

export type QueuedItem = { id?: string; mode?: string; queued?: boolean };
const movable = (item: QueuedItem): item is QueuedItem & { id: string } => !!item.id && (item.mode === "steer" || item.mode === "followUp");

function Row({ item, onEsc }: { item: QueuedItem & { id: string }; onEsc: () => void }): ReactNode {
  const t = useT();
  const busyNow = useStore(queueUi, (s) => s.moving.has(item.id)), armed = useStore(queueUi, (s) => s.armed === item.id);
  const to = item.mode === "steer" ? "followUp" : "steer";
  const btns: [string, string, string, string, string][] = [
    ["q-act q-edit", "queue.edit", "queue.editTitle", "edit", "edit"],
    ["q-act q-move", to === "steer" ? "queue.toSteer" : "queue.toFollowUp", to === "steer" ? "queue.steerTitle" : "queue.followUpTitle", to, "move"],
    ["q-act q-int", armed ? "queue.interruptConfirm" : "queue.interrupt", armed ? "queue.interruptConfirmTitle" : "queue.interruptQueuedTitle", "interrupt", "int"],
  ];
  return (
    <div className="q-actions" role="group" aria-label={t("queue.actions")} onKeyDown={(e) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      onEsc();
    }}>
      {btns.map(([cls, label, title, mode, key]) => (
        <button key={key} type="button" className={cls} title={t(title)} data-qid={item.id} data-to={mode} data-qkey={key}
          data-armed={mode === "interrupt" && armed ? "1" : undefined} aria-disabled={busyNow ? "true" : undefined}
          onClick={() => { if (!busyNow) queuedAct(item.id, mode); }}>{t(label)}</button>
      ))}
    </div>
  );
}

/** `row`: the message's row (a tap on its own bubble opens the row of actions). */
export function QueuedPart({ row, item }: { row: RefObject<HTMLElement | null>; item: QueuedItem }): ReactNode {
  const t = useT();
  const can = movable(item);
  const open = useStore(queueUi, (s) => can && s.open === item.id);
  const [withdrawing, setWithdrawing] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  // a tap on its bubble opens its row too (not a text selection)
  useEffect(() => {
    const n = row.current;
    if (!can || !n) return;
    const tap = (e: MouseEvent) => {
      const b = (e.target as Element | null)?.closest?.(".bubble");
      if (!b || b.parentElement !== n || String(getSelection() || "")) return;
      toggleQueued(item.id!);
    };
    n.addEventListener("click", tap);
    return () => n.removeEventListener("click", tap);
  }, [row, can, item.id]);
  const meta = t(item.mode === "steer" ? "queue.metaSteer" : item.mode === "followUp" ? "queue.metaFollowUp" : "queue.metaOther");
  return (
    <>
      <div className="q-meta">
        <Icon name="clock" /><span>{meta}</span>
        {can ? (
          <>
            <button ref={more} type="button" className="q-more" data-qid={item.id} title={t("queue.actions")} aria-label={t("queue.actions")}
              aria-expanded={open} onClick={() => toggleQueued(item.id!)}><Icon name="more" /></button>
            <button type="button" className="q-withdraw" data-qid={item.id} title={t("queue.withdraw")} aria-label={t("queue.withdraw")} disabled={withdrawing}
              onClick={async () => { setWithdrawing(true); if (!(await withdraw(item.id))) setWithdrawing(false); }}><Icon name="x" /></button>
          </>
        ) : null}
      </div>
      {open && can ? <Row item={item as QueuedItem & { id: string }} onEsc={() => { flushSync(() => toggleQueued(item.id!)); more.current?.focus(); }} /> : null}
    </>
  );
}
