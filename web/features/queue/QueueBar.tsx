// The queue bar above the composer (#queue-bar; React since Stage 8.6g). Its rows are its own children, so the bar
// shows while one of them does (web/styles/shell.css `.queue-bar:not(:has(> :not([hidden])))`):
//   - #held-group (Stage 5.0d, D263; 5.6g: the first row): what a person's Stop held (state.held, lib heldItems): how
//     many wait, View (the list: each message's start, who it is from and its mode, with Send, Edit for a person's own
//     words, × to cancel sending it) and Send all. In flight its buttons are aria-disabled (not disabled: the focus stays).
// #queue-row (Stage 3.8b, D145): while something is queued: how many and Cancel all. (Stage 9.9c, D466, Q5: its
// send-mode buttons went - the default is Settings > General's row, each queued message's chip changes its own.)
// (Stage 10.1r, review R100 fix 4) it is #queue-chips' first row, in the composer's glass above the chips (mock d1):
// above the composer it was bare over the log's words ("Retry" read through "1 queued").
// The open session's live state is read from the session store (busy, queuedCount, state.held): a device copy shows none.
import { lazy, Suspense, useState, type ReactNode } from "react";
import { chunk } from "../../core/chunk.ts";
import { useT } from "../../core/i18n.ts";
import { stores, useStore } from "../../core/store.ts";
import { heldAct, queueUi, withdraw } from "./store.ts";
import { heldItems } from "../../lib/held.ts";

type Held = { key: string; mode: string; text: string; from: string; editable: boolean };

function HeldRow({ h, busy }: { h: Held; busy: boolean }): ReactNode {
  const t = useT();
  const mk = (act: "send" | "edit" | "drop", label: string, title: string) => (
    <button type="button" className={`link-btn held-${act}`} data-hkey={h.key} data-hact={act} title={title} aria-label={title}
      aria-disabled={busy ? "true" : undefined} onClick={() => void heldAct(act, h.key)}>{label}</button>
  );
  return (
    <li className="held-item" data-key={h.key}>
      <span className="held-meta">{`${t(`held.from.${h.from}`)} · ${t(h.mode === "steer" ? "held.mode.steer" : "held.mode.followUp")}`}</span>
      <span className="held-text" title={h.text.slice(0, 2000)}>{h.text.replace(/\s+/g, " ").trim().slice(0, 300)}</span>
      <span className="held-acts">
        {mk("send", t("held.send"), t("held.sendTitle"))}
        {h.editable ? mk("edit", t("held.edit"), t("held.editTitle")) : null}
        {mk("drop", "×", t("queue.withdraw"))}
      </span>
    </li>
  );
}

function HeldGroup({ held }: { held: Held[] }): ReactNode {
  const t = useT();
  const [open, setOpen] = useState(false);
  const busy = useStore(queueUi, (s) => s.heldBusy);
  if (open && !held.length) setOpen(false); // (none left: the next ones start folded)
  const shown = open && held.length > 0;
  return (
    <div id="held-group" className="held-group" role="region" aria-label={t("held.region")} hidden={!held.length}>
      <div className="held-head">
        <span id="held-count" className="held-count">{t("held.count", { count: held.length })}</span>
        <button type="button" id="held-view" className="link-btn held-view" aria-controls="held-list" aria-expanded={shown} onClick={() => setOpen(!open)}>
          {t(shown ? "held.hide" : "held.view")}
        </button>
        <button type="button" id="held-send-all" className="link-btn held-send-all" title={t("held.sendAllTitle")} aria-disabled={String(busy) as "true" | "false"}
          onClick={() => void heldAct("send")}>{t("held.sendAll")}</button>
      </div>
      <ul id="held-list" className="held-list" hidden={!shown}>{shown ? held.map((h) => <HeldRow key={h.key} h={h} busy={busy} />) : null}</ul>
    </div>
  );
}

function QueueRow(): ReactNode {
  const t = useT();
  const queued = useStore(stores().session, (s) => s.queuedCount);
  return (
    <div id="queue-row" className="queue-row" hidden={queued === 0}>
      <span id="queue-count" className="queue-count">{queued ? t("queue.count", { count: queued }) : ""}</span>
      <button type="button" id="withdraw-all" className="link-btn" hidden={queued === 0}
        onClick={() => void withdraw()}>{t("queue.cancelAll")}</button>
    </div>
  );
}

// (Stage 9.9c, D466) the composer's chips (./Chips.tsx): a lazy chunk, loaded the first time something is queued
const Chips = lazy(() => chunk(import("./Chips.tsx")).then((m) => ({ default: m.QueueChips })));
/** #queue-chips' part: the count's row, the chips while the open session has queued messages. */
export function QueueChipsPart(): ReactNode {
  const any = useStore(stores().session, (s) => !!s.sid && s.queuedCount > 0);
  return <><QueueRow />{any ? <Suspense fallback={null}><Chips /></Suspense> : null}</>;
}

export function QueueBar(): ReactNode {
  const sid = useStore(stores().session, (s) => s.sid);
  const state = useStore(stores().session, (s) => s.state);
  const held: Held[] = sid ? heldItems(state && state.held) : [];
  return <HeldGroup key={sid ?? ""} held={held} />;
}
