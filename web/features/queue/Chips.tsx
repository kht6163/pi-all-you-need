// The queued messages as chips in the composer (Stage 9.9c, D466; design 02 F12-F13, Q5, sheet s4 Queue, mocks d1 and
// p1): in #form above the box (place form.beforeAtts, #queue-chips), one chip per message waiting while the agent works:
// its mode as a menu button ("After it ⌄" / "Now ⌄"), its words, x (out of the queue). The menu: Now (steer), After it
// (followUp) as radios, then Interrupt (stops the run and sends it; asks once more within 4 s) and Edit (back into the
// box) - the same requests as the bubble's row (./store.ts queuedAct, withdraw). A message that cannot move (no id, a
// report) shows its words with no menu nor x. Keys in the menu: arrows, Home / End, Esc closes it back on its button; a
// pointer down outside or the focus leaving closes it. The default mode for a new message is Settings > General's row.
// (Stage 9.9q) The chip is the one place a queued message shows (the log draws no bubble for it, web/features/transcript
// shown.ts): what the bubble's row of actions did is this menu, and a quote reply's passage (the bubble's quote block,
// quote-reply's userCard) is a quote mark before its words (.q-quote: the passage on one line, all of it in its title).
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useT } from "../../core/i18n.ts";
import { stores, useStore } from "../../core/store.ts";
import { splitQuotes } from "../../lib/quote-reply.ts";
import { Icon } from "../../ui/controls.tsx";
import { inChips } from "./in-chips.ts";
import { queuedAct, queueUi, withdraw } from "./store.ts";

type Item = { id?: string; mode?: string; text?: string; queued?: boolean };
const movable = (i: Item): i is Item & { id: string } => !!i.id && (i.mode === "steer" || i.mode === "followUp");
/** The open session's queued messages (not writes), oldest first. */
export function queuedOf(state: any): Item[] {
  return state && Array.isArray(state.items) ? state.items.filter(inChips) : [];
}
const oneLine = (s: string): string => s.replace(/\s+/g, " ").trim();
/** Its words, and a quote reply's passages (none: null). */
function words(text: string): { quote: string | null; rest: string } {
  const parts = splitQuotes(text);
  return parts ? { quote: parts.passages.join("\n\n"), rest: parts.rest } : { quote: null, rest: text };
}

function Menu({ item, close }: { item: Item & { id: string }; close: (refocus: boolean) => void }): ReactNode {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const armed = useStore(queueUi, (s) => s.armed === item.id), busy = useStore(queueUi, (s) => s.moving.has(item.id));
  useEffect(() => {
    const box = ref.current!;
    (box.querySelector<HTMLElement>('[aria-checked="true"]') ?? box.querySelector<HTMLElement>("button"))?.focus();
    const down = (e: PointerEvent) => { if (!box.parentElement?.contains(e.target as Node)) close(false); };
    addEventListener("pointerdown", down, true);
    return () => removeEventListener("pointerdown", down, true);
  }, []);
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(true); return; }
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>("button")], i = all.indexOf(document.activeElement as HTMLElement);
    const j = e.key === "ArrowDown" ? (i + 1) % all.length : e.key === "ArrowUp" ? (i - 1 + all.length) % all.length : e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : -1;
    if (j < 0) return;
    e.preventDefault();
    all[j]!.focus();
  };
  const pick = (to: string) => {
    if (busy) return;
    if (to === item.mode) { close(true); return; }
    queuedAct(item.id, to);
    if (to !== "interrupt") close(to !== "edit");
  };
  const radio = (to: string, label: string, title: string) => (
    <button type="button" role="menuitemradio" className="q-opt" aria-checked={item.mode === to} data-qid={item.id} data-to={to} title={t(title)}
      aria-disabled={busy ? "true" : undefined} onClick={() => pick(to)}>
      <span className="q-opt-label">{t(label)}</span><Icon name="check" cls="q-opt-check" />
    </button>
  );
  return (
    <div ref={ref} className="menu q-menu" role="menu" aria-label={t("queue.chipMode")} onKeyDown={keys}
      onBlur={(e) => { const to = e.relatedTarget as Node | null; if (to && !e.currentTarget.parentElement?.contains(to)) close(false); }}>
      {radio("steer", "queue.now", "queue.steerTitle")}
      {radio("followUp", "queue.after", "queue.followUpTitle")}
      <div className="menu-sep" role="separator" />
      <button type="button" role="menuitem" className="q-opt q-opt-int" data-qid={item.id} data-to="interrupt" data-armed={armed ? "1" : undefined}
        title={t(armed ? "queue.interruptConfirmTitle" : "queue.interruptQueuedTitle")} aria-disabled={busy ? "true" : undefined} onClick={() => pick("interrupt")}>
        <span className="q-opt-label">{t(armed ? "queue.interruptConfirm" : "queue.interrupt")}</span>
      </button>
      <button type="button" role="menuitem" className="q-opt" data-qid={item.id} data-to="edit" title={t("queue.editTitle")}
        aria-disabled={busy ? "true" : undefined} onClick={() => pick("edit")}>
        <span className="q-opt-label">{t("queue.edit")}</span>
      </button>
    </div>
  );
}

function Chip({ item }: { item: Item }): ReactNode {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [going, setGoing] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const w = words(item.text || ""), text = oneLine(w.rest);
  const quote = w.quote === null ? null : <span className="q-quote" title={w.quote.slice(0, 2000)}>{oneLine(w.quote).slice(0, 300)}</span>;
  if (!movable(item)) {
    return <div className="q-chip" data-qid={item.id}><span className="q-mode q-mode-fixed">{t("queue.metaOther")}</span>{quote}<span className="q-text" title={text.slice(0, 2000)}>{text.slice(0, 300)}</span></div>;
  }
  const close = (refocus: boolean) => { setOpen(false); if (refocus) btn.current?.focus(); };
  return (
    <div className="q-chip" data-qid={item.id}>
      <button ref={btn} type="button" className="q-mode" data-qid={item.id} aria-haspopup="menu" aria-expanded={open} title={t("queue.chipMode")}
        onClick={() => setOpen(!open)}>
        <span>{t(item.mode === "steer" ? "queue.now" : "queue.after")}</span><Icon name="chevron-down" />
      </button>
      {quote}
      <span className="q-text" title={text.slice(0, 2000)}>{text.slice(0, 300)}</span>
      <button type="button" className="icon-btn q-chip-x" data-qid={item.id} title={t("queue.removeChip")} aria-label={t("queue.removeChip")} disabled={going}
        onClick={async () => { setGoing(true); if (!(await withdraw(item.id))) setGoing(false); }}><Icon name="x" /></button>
      {open ? <Menu item={item} close={close} /> : null}
    </div>
  );
}

/** #queue-chips: the open session's queued messages (none: empty, and hidden by its CSS). */
export function QueueChips(): ReactNode {
  const sid = useStore(stores().session, (s) => s.sid);
  const state = useStore(stores().session, (s) => s.state);
  const items = sid ? queuedOf(state) : [];
  return <>{items.map((i, k) => <Chip key={i.id ?? `@${k}`} item={i} />)}</>;
}
