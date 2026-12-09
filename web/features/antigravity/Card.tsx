// Antigravity's run card (Stage 9.5l, D451; design .wt/notes/9.5/design-agy.md §1.4 (2)), in the settings sheet's lazy
// chunk (./set-open.ts): drawn at the top of an antigravity call's tool card (toolCard 54, ./index.ts: toolCard here). While the call waits for the owner (the setting "a card
// for each run", on by default: the session state's agyAsks, ./asks.ts), it shows what would run — a new run or the
// resume of a conversation, the folder, the permission mode (skip-permissions in red), agy's own isolation, the model
// and agent, the task's start (masked by the server; how much more there is) — with Allow and Decline (POST
// /api/sessions/:id/antigravity/allow {card, allow}; the server logs the peer). The card leaves with the next state.
// Nothing while the call does not wait. Every server string goes in as text.
import { useLayoutEffect, useRef, useState } from "react";
import { api } from "../../core/api.ts";
import { domRender, domUnmount } from "../../core/dom-root.ts";
import { t as tr, useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { agyAsks, type AgyAsk } from "./asks.ts";
import "./errors.ts";

const SANDBOX_FLAG = "--sandbox";

function Waiting({ sid, c }: { sid: string; c: AgyAsk }) {
  const t = useT();
  const [busy, setBusy] = useState<"" | "allow" | "decline">("");
  const [msg, setMsg] = useState("");
  const answer = async (allow: boolean) => {
    setBusy(allow ? "allow" : "decline");
    setMsg("");
    try {
      await api(`/api/sessions/${encodeURIComponent(sid)}/antigravity/allow`, { method: "POST", body: JSON.stringify({ card: c.id, allow }) });
    } catch (e) {
      const x = e as Error & { code?: string; params?: Record<string, unknown> };
      setMsg(requestErrorText(x?.code, x?.message, x?.params));
      setBusy("");
    }
  };
  const more = c.taskChars - c.task.length;
  // (Stage 10.9x, D553: tool cards no longer open while they run) the run waits for the owner: its card opens for it,
  // unless the reader folded it by hand (as memory's and a PR comment's waiting decision do)
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const d = root.current?.closest<HTMLDetailsElement>("details.tool");
    if (d && !d.dataset.user) d.open = true;
  }, []);
  return (
    <div ref={root} className="agy-card" data-state="waiting" data-card={c.id} role="group" aria-labelledby={`agy-card-h-${c.callId}`}>
      <p id={`agy-card-h-${c.callId}`} className="agy-card-title">{t(c.action === "resume" ? "agy.card.titleResume" : "agy.card.title")}</p>
      <dl className="agy-card-facts">
        <div><dt>{t("agy.card.folder")}</dt><dd><code className="agy-card-folder">{c.folder || t("agy.card.folderSession")}</code></dd></div>
        <div><dt>{t("agy.card.mode")}</dt><dd>
          <span className="agy-card-mode">{t(`agy.set.modeName.${c.mode}`)}</span>
          {c.mode === "skip-permissions" ? <> <span className="badge st-fail">{t("agy.set.skipBadge")}</span></> : null}
          {" · "}<span className="agy-card-isolate">{t(c.sandbox ? "agy.card.isolated" : "agy.card.notIsolated", { flag: SANDBOX_FLAG })}</span>
        </dd></div>
        <div><dt>{t("agy.card.model")}</dt><dd>{c.model || t("agy.set.modelDefault")}{c.agent ? ` · ${c.agent}` : ""}</dd></div>
        {c.conversation ? <div><dt>{t("agy.card.conversation")}</dt><dd><code title={c.conversation}>{c.conversation.slice(0, 8)}</code>{c.resumes ? ` (${c.resumes})` : ""}</dd></div> : null}
      </dl>
      <details className="agy-card-task" open={c.task.length <= 400}>
        <summary className="agy-card-task-sum">{t("agy.card.task")}</summary>
        <pre className="agy-card-pre">{c.task}</pre>
        {more > 0 ? <p className="field-hint">{t("agy.card.taskMore", { count: more })}</p> : null}
      </details>
      <div className="agy-card-acts">
        <button className="btn btn-sm agy-card-allow" type="button" disabled={!!busy} onClick={() => void answer(true)}>{t("agy.card.allow")}</button>
        <button className="btn btn-outline btn-sm agy-card-decline" type="button" disabled={!!busy} onClick={() => void answer(false)}>{t("agy.card.decline")}</button>
      </div>
      <p className="agy-card-msg" role="status">{busy ? t(busy === "allow" ? "agy.card.allowing" : "agy.card.declining") : msg}</p>
    </div>
  );
}

/** The part on an antigravity call's tool card: its waiting run card, or nothing. */
export function AgyCard({ callId }: { callId: string }) {
  const { sid, cards } = useStore(agyAsks, (x) => x);
  const c = sid ? cards.find((x) => x.callId === callId) : undefined;
  if (!sid || !c) return null;
  return <Waiting key={c.id} sid={sid} c={c} />;
}

type CardEl = HTMLElement & { __agyHost?: HTMLElement };
/** An antigravity call's tool card (fillTool: again each time it fills it): its run card in a host at the top of the body. */
export function toolCard(n: CardEl, item: { name?: string; id?: string }, body: HTMLElement): void {
  if (item.name !== "antigravity" || typeof item.id !== "string" || !body.isConnected) return;
  let host = body.querySelector<HTMLElement>(":scope > .agy-card-host");
  if (!host) {
    if (n.__agyHost) domUnmount(n.__agyHost); // (the body was rebuilt: its old host is gone)
    host = document.createElement("div");
    host.className = "agy-card-host";
    body.prepend(host);
    n.__agyHost = host;
  }
  domRender(host, AgyCard, { callId: item.id });
}
/** Settings > Extensions: the antigravity switch's card's host (./index.ts extCard 14) gets its Settings button. */
export function extCard(host: HTMLElement, open: () => void): void {
  if (!host.isConnected || host.firstChild) return;
  const b = document.createElement("button");
  b.className = "btn btn-outline btn-sm agy-set-open";
  b.id = "agy-set-open";
  b.type = "button";
  b.setAttribute("aria-haspopup", "dialog");
  b.textContent = tr("agy.set.open");
  b.onclick = open;
  host.append(b);
}
