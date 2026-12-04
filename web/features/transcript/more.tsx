// The log's other built-in rows as React (Stage 8.6f): the working row (was app.js fillWorking / syncLiveTimer), a run
// that ended without an answer (was app.d/run-failure.js), a PR watch's message (was app.d/pr-event.js) and a person's
// "@<agent> <work>" (was app.d/agent-defs.js fillAgentCall). Same classes, ARIA and texts as before.
import { useRef, useSyncExternalStore, type ReactNode, type SyntheticEvent } from "react";
import { createStore } from "zustand/vanilla";
import { api } from "../../core/api.ts";
import { loggedOut, type ApiError } from "../../core/globals.ts";
import { page } from "../../core/page-ref.ts";
import { t, useLocale } from "../../core/i18n.ts";
import { Slot } from "../../core/slots.ts";
import { stores, useStore } from "../../core/store.ts";
import { useNow } from "../../core/tick.ts";
import { Icon } from "../../ui/controls.tsx";
import { cardChoice, foldStore, setCardChoice } from "./folds.ts";
import { MsgTime } from "./items.tsx";
import type { RowView } from "./rows.tsx";
import { requestErrorText } from "../../lib/core-errors.ts";
import { liveLine } from "../../lib/core-tools.ts";
import { prWatchUrl } from "../../lib/pr-watch.ts";

const eidOf = (item: any): Record<string, string> => (typeof item.entryId === "number" && !item.queued ? { "data-eid": String(item.entryId), "data-itype": item.type } : {});

/**
 * The working row (adapted from pi-pocket (MIT) transcript.js LiveLine): at the end of the live turn while the agent
 * works, and while a compaction runs in an idle session — what it does (thinking, working on a streaming answer or a
 * running tool, retrying after a provider error with the seconds left, compacting), for how long, the run's newest
 * answer's speed, why it retries. The clock is the session store's (liveNow: the server's, local time); the row ticks
 * each second while it shows. Screen readers hear the state (role=status), not the seconds (aria-hidden). Its slot
 * "workingRow": a feature's line inside it (limits' waiting line, Stage 8.6h).
 */
const WorkingView: RowView = ({ rowKey, rowRef }) => {
  useLocale();
  const now = useNow();
  const S = stores().session;
  const liveNow = useStore(S, (s) => s.liveNow), compacting = useStore(S, (s) => s.compacting), active = useStore(S, (s) => s.liveActive);
  const v = liveLine(liveNow, compacting, now, active);
  const wait = v.wait > 0 ? t("live.retryIn", { seconds: v.wait }) : "", speed = v.speed ? v.speed.text : "";
  return <div ref={rowRef} className="thinking live" data-key={rowKey}>
    <Icon name="sparkle" />
    <span className="shimmer" role="status">{t(v.key)}</span>
    <span className="live-wait" aria-hidden="true" hidden={!wait}>{wait}</span>
    <span className="live-time" aria-hidden="true" hidden={!v.elapsed}>{v.elapsed}</span>
    <span className="live-speed" hidden={!speed} title={v.speed ? v.speed.title : ""}>{speed}</span>
    <span className="live-why" hidden={!v.error} title={v.error ? t("live.retryTitle", { attempt: v.attempt, error: v.error }) : ""}>{v.error}</span>
    <Slot name="workingRow" props={{}} />
  </div>;
};

// ---- a run that ended without an answer (Stage 4.7l, D224; after pi-pocket (MIT) #248): one line saying why (the
// server's masked detail as text) and, for a reason that can go on, Continue: POST /continue (one requestId per press).
const rfStore = createStore(() => ({ busy: "" }));
async function runContinue(): Promise<void> {
  const id = stores().session.getState().sid;
  if (!id || rfStore.getState().busy === id) return;
  rfStore.setState({ busy: id });
  try {
    await api(`/api/sessions/${encodeURIComponent(id)}/continue`, { method: "POST", body: JSON.stringify({ requestId: `continue:${crypto.randomUUID()}` }) });
  } catch (err) {
    const e = err as ApiError;
    if (!loggedOut(e) && stores().session.getState().sid === id) page.notice(() => t("runfail.failed", { error: requestErrorText(e.code, e.message, e.params) }));
  } finally {
    if (rfStore.getState().busy === id) rfStore.setState({ busy: "" });
  }
}
const RunFailureView: RowView = ({ item, rowKey, rowRef }) => {
  useLocale();
  const busy = useSyncExternalStore(rfStore.subscribe, () => rfStore.getState().busy);
  const sid = useStore(stores().session, (s) => s.sid);
  const key = `runfail.${item.reason}`;
  const I = (globalThis as any).PiaynI18n;
  return <div ref={rowRef} className="note run-failure" data-key={rowKey} {...eidOf(item)}>
    <Icon name="triangle-alert" />
    <span className="rf-text">{I?.has?.(key) ? t(key) : String(item.text || "")}</span>
    {typeof item.detail === "string" && item.detail ? <span className="rf-detail">{item.detail}</span> : null}
    {item.continuable ? <button type="button" className="btn btn-outline btn-sm rf-continue" title={t("runfail.continueHint")} disabled={!!busy && busy === sid} onClick={() => void runContinue()}><Icon name="rotate-ccw" /><span>{t("runfail.continue")}</span></button> : null}
  </div>;
};

// ---- PR watch's message to the agent (Stage 3.3j): a folded card — the PR, what was found (chips), the text it got,
// a link to the PR
const PrEventView: RowView = ({ item, rowKey, rowRef }) => {
  useLocale();
  useStore(foldStore, (s) => s.rev);
  const choice = cardChoice(rowKey);
  const open = choice ?? false;
  const shown = useRef(open);
  shown.current = open;
  const toggle = (e: SyntheticEvent<HTMLDetailsElement>) => { if (e.currentTarget.open !== shown.current) setCardChoice(rowKey, e.currentTarget.open); };
  const failed = Array.isArray(item.failed) ? item.failed.length : 0;
  const url = prWatchUrl(item.url);
  return <details ref={rowRef as (n: HTMLDetailsElement | null) => void} className="tool prw-card" open={open} onToggle={toggle} data-user={choice === undefined ? undefined : "1"} data-key={rowKey} {...eidOf(item)}>
    <summary>
      <Icon name="git-pull-request" cls="ti" /><span className="prw-card-title">{t("prw.card", { number: item.number })}</span>
      {failed ? <span className="chip prw-card-chip" data-kind="failed">{t("prw.cardFailed", { count: failed })}</span> : null}
      {item.conflict ? <span className="chip prw-card-chip" data-kind="conflict">{t("prw.cardConflict")}</span> : null}
      {item.remarks ? <span className="chip prw-card-chip" data-kind="remarks">{t("prw.cardRemarks", { count: item.remarks })}</span> : null}
      <Icon name="chevron" cls="chev" />
    </summary>
    <div className="tool-body">
      {item.at || url ? <div className="prw-card-head"><MsgTime at={item.at} />{url ? <a className="prw-card-link" href={url} target="_blank" rel="noopener noreferrer">{t("prw.openPr")}</a> : null}</div> : null}
      {failed ? <p className="prw-card-failed">{item.failed.join(", ")}</p> : null}
      {item.more ? <p className="prw-card-more">{t("prw.cardMore", { count: item.more })}</p> : null}
      <pre className="term prw-card-text">{item.text || ""}</pre>
      {item.clipped ? <p className="prw-cut">{t("prw.cardCut")}</p> : null}
    </div>
  </details>;
};

// ---- a person's "@<agent> <work>" (Stage 8.2i): their words, the name as a chip, before the spawn card
const AgentCallView: RowView = ({ item, rowKey, rowRef }) => {
  const text = String(item.text || ""), at = `@${item.agent}`;
  return <div ref={rowRef} className="msg-user ag-call" data-key={rowKey} {...eidOf(item)}>
    <div className="bubble">{text.startsWith(at) ? <><span className="ag-at">{at}</span>{text.slice(at.length)}</> : text}</div>
  </div>;
};

/** The views of these types (none: another's). */
export function moreView(type: string): RowView | undefined {
  return type === "working" ? WorkingView : type === "run-failure" ? RunFailureView : type === "pr-event" ? PrEventView : type === "agent-call" ? AgentCallView : undefined;
}
