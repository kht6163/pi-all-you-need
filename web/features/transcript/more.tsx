// The log's other built-in rows as React (Stage 8.6f): the working row (was app.js fillWorking / syncLiveTimer), a run
// that ended without an answer (was app.d/run-failure.js), a PR watch's message (was app.d/pr-event.js) and a person's
// "@<agent> <work>" (was app.d/agent-defs.js fillAgentCall). Same classes, ARIA and texts as before.
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode, type SyntheticEvent } from "react";
import { chunk } from "../../core/chunk.ts";
import { withCss } from "../../core/css.ts";
import { t, useLocale } from "../../core/i18n.ts";
import { Slot } from "../../core/slots.ts";
import { stores, useStore } from "../../core/store.ts";
import { clockNow, useNow } from "../../core/tick.ts";
import { Icon } from "../../ui/controls.tsx";
import { cardChoice, setCardChoice } from "./folds.ts";
import { MsgTime, useFolds, useScope } from "./items.tsx";
import type { RowView } from "./rows.tsx";
import { liveLine, THINKING_LIVE } from "../../lib/core-tools.ts";
import { prWatchUrl } from "../../lib/pr-watch.ts";

const eidOf = (item: any): Record<string, string> => (typeof item.entryId === "number" && !item.queued ? { "data-eid": String(item.entryId), "data-itype": item.type } : {});

/**
 * The working row (adapted from pi-pocket (MIT) transcript.js LiveLine): at the end of the live turn while the agent
 * works, and while a compaction runs in an idle session — what it does (thinking, working on a streaming answer or a
 * running tool, retrying after a provider error with the seconds left — and, with the backoff's start (Pi 1.9.0, Stage
 * 11.0g, D557), a thin bar of how much of the wait has passed, "5s of 12s" in its title —, compacting), for how long, the run's newest
 * answer's speed, why it retries. The clock is the session store's (liveNow: the server's, local time); the row ticks
 * each second while it shows. Screen readers hear the state (role=status), not the seconds (aria-hidden). Its slot
 * "workingRow": a feature's line inside it (limits' waiting line, Stage 8.6h).
 * (Stage 11.0h) `now` is the shared tick's or the clock read afresh, the later: a new state (a new backoff) that draws
 * the row between two ticks would read a time up to a second old ("9 s left of 8").
 */
const WorkingView: RowView = ({ rowKey, rowRef }) => {
  useLocale();
  const now = Math.max(useNow(), clockNow());
  const S = stores().session;
  const c = useScope()?.clock, m = { liveNow: useStore(S, (s) => s.liveNow), compacting: useStore(S, (s) => s.compacting), liveActive: useStore(S, (s) => s.liveActive) };
  const { liveNow, compacting, liveActive: active } = c ?? m; // (a preview's: its session's, Stage 11.3j)
  const v = liveLine(liveNow, compacting, now, active);
  const wait = v.wait > 0 ? t("live.retryIn", { seconds: v.wait }) : "", speed = v.speed ? v.speed.text : "";
  return <div ref={rowRef} className="thinking live" data-key={rowKey}>
    <Icon name="sparkle" />
    <span className="shimmer" role="status">{v.key ? t(v.key) : THINKING_LIVE}</span>
    <span className="live-wait" aria-hidden="true" hidden={!wait} title={v.total ? t("live.retryWaited", { waited: v.waited, total: v.total }) : undefined}>
      {v.total && liveNow?.retry ? <WaitBar key={liveNow.retry.from} span={liveNow.retry.at - liveNow.retry.from} passed={now - liveNow.retry.from} width={(100 * (v.waited ?? 0)) / v.total} /> : null}{wait}
    </span>
    <span className="live-time" aria-hidden="true" hidden={!v.elapsed}>{v.elapsed}</span>
    <span className="live-speed" hidden={!speed} title={v.speed ? v.speed.title : ""}>{speed}</span>
    <span className="live-why" hidden={!v.error} title={v.error ? t("live.retryTitle", { attempt: v.attempt, error: v.error }) : ""}>{v.error}</span>
    <Slot name="workingRow" props={{}} />
  </div>;
};

/**
 * (Stage 11.0h) A backoff's bar: a new one per backoff (keyed by its start), so it never shrinks from the last one's
 * width. It fills as the backoff (`span` ms) passes — full at its end, between the ticks too. Its width (the whole
 * seconds passed) is what shows without the motion (reduced motion).
 * (Stage 11.7y) An SVG rect's width attribute (a continuous value is an SVG attribute, not a style one: coding rules
 * §3, tests/lint-web-dom.test.ts) with a 1 s linear CSS transition (as the context ring's arc): drawn where the time
 * passed puts it, then, each draw (the row's 1 s tick), where it will be a second later — so it moves on smoothly and
 * is full at the backoff's end. (A SMIL <animate> stood still in a <svg> React inserts, Chrome 143.)
 */
function WaitBar({ span, passed, width }: { span: number; passed: number; width: number }): ReactNode {
  const [still] = useState(() => matchMedia("(prefers-reduced-motion: reduce)").matches), [moving, setMoving] = useState(false);
  const rect = useRef<SVGRectElement>(null);
  useEffect(() => { rect.current?.getBoundingClientRect(); setMoving(true); }, []); // (its first width computed: the change after it transitions)
  const at = still ? width : Math.min(100, (100 * Math.max(0, passed + (moving ? 1000 : 0))) / span);
  return <svg className="live-wait-bar" aria-hidden="true" viewBox="0 0 100 1" preserveAspectRatio="none"><rect ref={rect} height="1" width={at} /></svg>;
}

// ---- a run that ended without an answer (Stage 4.7l, D224): its card, a lazy chunk with the transcript's lazy rules
// (Stage 10.1c: ./RunFailure.tsx — only a failed, idle session draws it)
const RunFailureBody = lazy(() => chunk(withCss("transcript", import("./RunFailure.tsx"))));
const RunFailureView: RowView = (p) => <Suspense fallback={null}><RunFailureBody {...p} /></Suspense>;

// ---- PR watch's message to the agent (Stage 3.3j): a folded card — the PR, what was found (chips), the text it got,
// a link to the PR
const PrEventView: RowView = ({ item, rowKey, rowRef }) => {
  useLocale();
  useFolds(rowKey);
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
