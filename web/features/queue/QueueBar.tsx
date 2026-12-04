// The queue bar above the composer (#queue-bar; React since Stage 8.6g). Its rows are its own children, so the bar
// shows while one of them does (web/styles/shell.css `.queue-bar:not(:has(> :not([hidden])))`):
//   - #held-group (Stage 5.0d, D263; 5.6g: the first row): what a person's Stop held (state.held, lib heldItems): how
//     many wait, View (the list: each message's start, who it is from and its mode, with Send, Edit for a person's own
//     words, × to cancel sending it) and Send all. In flight its buttons are aria-disabled (not disabled: the focus stays).
//   - #queue-row (Stage 3.8b, D145): while the agent works or something is queued: the send mode (steer / followUp,
//     remembered; Interrupt only while it works, one use: app.js setBusyMode / setInterrupt keep the rules), how many
//     are queued and Cancel all.
// The open session's live state is read from the session store (busy, queuedCount, state.held): a device copy shows none.
import { useState, type ReactNode } from "react";
import { legacy, pageLib } from "../../core/globals.ts";
import { useT } from "../../core/i18n.ts";
import { stores, useStore } from "../../core/store.ts";
import { heldAct, queueUi, withdraw } from "./store.ts";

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
  const busy = useStore(stores().session, (s) => s.busy), queued = useStore(stores().session, (s) => s.queuedCount);
  const mode = useStore(stores().composer, (s) => (s.sendInterrupt ? "interrupt" : s.busyMode)); // (the composer's store since Stage 8.7a)
  const pick = (m: string) => {
    (legacy().setBusyMode as ((m: string) => void) | undefined)?.(m);
    if (!matchMedia("(max-width: 899px)").matches) document.getElementById("text")?.focus();
  };
  const seg = (m: string, label: string, title: string, cls = "seg-btn", hidden = false) => (
    <button type="button" className={cls} data-mode={m} aria-pressed={mode === m} title={t(title)} hidden={hidden} onClick={() => pick(m)}>{t(label)}</button>
  );
  return (
    <div id="queue-row" className="queue-row" hidden={!busy && queued === 0}>
      <div className="seg" role="group" aria-label={t("queue.groupLabel")}>
        {seg("steer", "queue.steer", "queue.steerTitle")}
        {seg("followUp", "queue.followUp", "queue.followUpTitle")}
        {/* one use (Stage 3.8b): stops the run as Stop does, then sends; only while the agent works; the queue stays
            behind its message (Stage 5.0a; its title says so while there is one) */}
        {seg("interrupt", "queue.interrupt", queued ? "queue.interruptTitleQueue" : "queue.interruptTitle", "seg-btn seg-interrupt", !busy)}
      </div>
      <span id="queue-count" className="queue-count">{queued ? t("queue.count", { count: queued }) : ""}</span>
      <button type="button" id="withdraw-all" className="link-btn" hidden={queued === 0}
        onClick={() => void withdraw()}>{t("queue.cancelAll")}</button>
    </div>
  );
}

export function QueueBar(): ReactNode {
  const sid = useStore(stores().session, (s) => s.sid);
  const state = useStore(stores().session, (s) => s.state);
  const held: Held[] = sid ? (pageLib() as any).heldItems(state && state.held) : [];
  return (
    <>
      <HeldGroup key={sid ?? ""} held={held} />
      <QueueRow />
    </>
  );
}
